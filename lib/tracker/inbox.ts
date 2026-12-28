import { ImapFlow } from "imapflow";
import { simpleParser, type ParsedMail, type AddressObject } from "mailparser";
import { v4 as uuidv4 } from "uuid";
import { hasFullAccess } from "@/lib/auth/server";
import { driveDb } from "@/lib/drive/server";
import { getEnvVar } from "@/lib/env";
import { getStorageProvider } from "@/lib/storage";
import { EMAIL_MAX_BYTES } from "./types";
import { sendToUser } from "./push";

/**
 * Tracker inbox: people forward emails to a dedicated Gmail address; this reads that
 * mailbox over IMAP and files each email under the person who forwarded it.
 * It runs only when someone presses Check now (or opens the inbox): no scheduled job.
 *
 * Env (Cloud Run): TRACKER_MAIL_USER (the Gmail address) and TRACKER_MAIL_APP_PASSWORD
 * (a Google app password, not the account password).
 *
 * Safety:
 *  - Only mail from a registered full-access user's address is accepted.
 *  - The sender must be genuine: Gmail's own DMARC/DKIM/SPF check has to pass for the
 *    From domain, so nobody can fake a colleague's address to create tasks.
 *  - Nothing is moved or deleted: mail stays in the Gmail inbox, labelled "FileShare" (added)
 *    or "FileShare skipped" (not accepted), so it is read only once.
 */

export const inboxAddress = () => getEnvVar("TRACKER_MAIL_USER")?.trim().toLowerCase() || null;
export const inboxConfigured = () => !!(getEnvVar("TRACKER_MAIL_USER") && getEnvVar("TRACKER_MAIL_APP_PASSWORD"));

const MAX_PER_RUN = 25;
const SNIPPET = 400;

export interface InboxRow {
  id: string;
  from_name: string | null;
  from_email: string | null;
  subject: string;
  snippet: string;
  received_at: string | null;
  size: number;
  created_at: string;
}
export const INBOX_COLUMNS = "id, from_name, from_email, subject, snippet, received_at, size, created_at";

const firstAddress = (a: AddressObject | AddressObject[] | undefined) => {
  const list = Array.isArray(a) ? a : a ? [a] : [];
  const v = list.flatMap((x) => x.value)[0];
  return { name: v?.name?.trim() || "", email: (v?.address || "").trim().toLowerCase() };
};

/** Did Gmail confirm the From domain? (DMARC pass, or DKIM/SPF pass for that domain.) */
export function senderVerified(mail: ParsedMail, fromEmail: string): boolean {
  const domain = fromEmail.split("@")[1];
  if (!domain) return false;
  const raw = mail.headers.get("authentication-results");
  const lines = (Array.isArray(raw) ? raw : raw ? [raw] : []).map((x) => String(x).toLowerCase());
  // Only trust Google's own verdict (added on receipt), not headers the sender wrote.
  const google = lines.filter((l) => l.trimStart().startsWith("mx.google.com"));
  const aligned = (d: string) => d === domain || d.endsWith(`.${domain}`) || domain.endsWith(`.${d}`);
  for (const l of google) {
    const dmarc = /dmarc=pass[^;]*header\.from=([^\s;)]+)/.exec(l);
    if (dmarc && aligned(dmarc[1])) return true;
    for (const m of l.matchAll(/dkim=pass[^;]*header\.(?:i|d)=@?([^\s;)]+)/g)) if (aligned(m[1])) return true;
    const spf = /spf=pass[^;]*smtp\.mailfrom=(?:[^@\s;]*@)?([^\s;)]+)/.exec(l);
    if (spf && aligned(spf[1])) return true;
  }
  return false;
}

/** The forwarded original: an attached .eml (Outlook "Forward as attachment"), else the forward itself. */
async function original(mail: ParsedMail, raw: Buffer): Promise<{ raw: Buffer; mail: ParsedMail; attached: boolean }> {
  const att = mail.attachments.find((a) => a.contentType === "message/rfc822" && a.content?.length);
  if (att) {
    try {
      return { raw: att.content, mail: await simpleParser(att.content), attached: true };
    } catch {
      /* fall through to the forward itself */
    }
  }
  return { raw, mail, attached: false };
}

/** For an inline forward, the original sender from the "From: …" line under the forward marker. */
export function forwardedFrom(text: string): { name: string; email: string } | null {
  const at = text.search(/(-{3,}\s*(forwarded message|original message)\s*-{3,})|(^\s*from:\s.+$)/im);
  if (at < 0) return null;
  const m = /^\s*\*?from:\*?\s*(.+)$/im.exec(text.slice(at, at + 1500));
  if (!m) return null;
  const line = m[1].trim();
  const email = (/<([^>]+@[^>]+)>/.exec(line)?.[1] || /[\w.+-]+@[\w-]+\.[\w.-]+/.exec(line)?.[0] || "").toLowerCase();
  const name = line.replace(/<[^>]*>/g, "").replace(/["']/g, "").replace(email, "").trim();
  return name || email ? { name: name.slice(0, 200), email } : null;
}

const cleanSubject = (s: string) => s.replace(/^\s*((re|fw|fwd)\s*:\s*)+/i, "").replace(/\s+/g, " ").trim().slice(0, 300);

async function userIdsByEmail(): Promise<Map<string, string>> {
  const { data } = await driveDb().from("profiles").select("id, email").not("email", "is", null).limit(5000);
  return new Map((data || []).map((p: { id: string; email: string }) => [p.email.trim().toLowerCase(), p.id]));
}

/** Gmail labels for mail FileShare has read: added to the Tracker, or not accepted. */
const DONE_LABEL = "FileShare";
const SKIP_LABEL = "FileShare skipped";

let running: Promise<InboxRunResult> | null = null;

export interface InboxRunResult {
  checked: number;
  added: number;
  rejected: number;
  skipped?: string;
}

/**
 * Reads new mail now. If a read is already under way on this instance, the caller shares it
 * instead of opening a second Gmail connection. `requesterId` isn't sent a push for their own mail.
 */
export function checkInbox(site: string, requesterId: string): Promise<InboxRunResult> {
  if (!inboxConfigured()) return Promise.resolve({ checked: 0, added: 0, rejected: 0, skipped: "not configured" });
  if (running) return running;
  running = readMailbox(site, requesterId).finally(() => {
    running = null;
  });
  return running;
}

async function readMailbox(site: string, requesterId: string): Promise<InboxRunResult> {
  const res: InboxRunResult = { checked: 0, added: 0, rejected: 0 };
  const client = new ImapFlow({
    host: "imap.gmail.com",
    port: 993,
    secure: true,
    auth: { user: getEnvVar("TRACKER_MAIL_USER")!, pass: getEnvVar("TRACKER_MAIL_APP_PASSWORD")!.replace(/\s+/g, "") },
    logger: false,
  });
  await client.connect();
  try {
    // Mail stays in the Gmail inbox (so other mail apps on this account still see it); a label
    // marks what FileShare has already looked at, so it isn't read twice.
    const boxes = await client.list();
    for (const label of [DONE_LABEL, SKIP_LABEL]) {
      if (!boxes.some((b) => b.path === label)) await client.mailboxCreate(label).catch(() => {});
    }

    const lock = await client.getMailboxLock("INBOX");
    try {
      const metas: { uid: number; size: number; emailId?: string }[] = [];
      const fresh = await client.search({ gmraw: `in:inbox newer_than:30d -label:"${DONE_LABEL}" -label:"${SKIP_LABEL}"` }, { uid: true });
      const uids = (fresh || []).sort((a, b) => a - b).slice(0, MAX_PER_RUN);
      if (!uids.length) return res;
      for await (const m of client.fetch(uids.join(","), { uid: true, size: true, emailId: true }, { uid: true })) {
        metas.push({ uid: m.uid, size: m.size ?? 0, emailId: m.emailId });
      }

      const users = await userIdsByEmail();
      const db = driveDb();
      const storage = getStorageProvider();
      const keep: number[] = [];
      const drop: number[] = [];
      const notify = new Map<string, string[]>();

      for (const meta of metas) {
        res.checked++;
        if (meta.size > EMAIL_MAX_BYTES) {
          drop.push(meta.uid);
          res.rejected++;
          continue;
        }
        const msg = await client.fetchOne(String(meta.uid), { source: true }, { uid: true });
        const raw = msg && msg.source;
        if (!raw) continue;
        const mail = await simpleParser(raw);
        const sender = firstAddress(mail.from);
        const userId = users.get(sender.email);
        if (!userId || !senderVerified(mail, sender.email) || !(await hasFullAccess(userId))) {
          console.warn("[inbox] rejected mail from", sender.email || "(no sender)");
          drop.push(meta.uid);
          res.rejected++;
          continue;
        }

        const sourceId = meta.emailId || mail.messageId || `${sender.email}-${mail.date?.toISOString()}-${mail.subject}`;
        const { data: dupe } = await db.from("tracker_inbox").select("id").eq("source_id", sourceId).maybeSingle();
        if (dupe) {
          keep.push(meta.uid);
          continue;
        }

        const orig = await original(mail, raw);
        const text = (orig.mail.text || "").replace(/\r\n?/g, "\n");
        const fwd = orig.attached ? null : forwardedFrom(text);
        const origFrom = orig.attached ? firstAddress(orig.mail.from) : fwd;
        // The note above the forward (if any), else the start of the email.
        const lead = orig.attached ? (mail.text || "").trim() : text.split(/-{3,}\s*(forwarded message|original message)/i)[0].trim();
        const snippet = (lead || text).replace(/\s+/g, " ").trim().slice(0, SNIPPET);

        const id = uuidv4();
        const key = `tracker-inbox/${userId}/${id}.eml`;
        if (!storage.uploadDirect) throw new Error("Storage provider can't store files");
        await storage.uploadDirect({ key, body: new Uint8Array(orig.raw), contentType: "message/rfc822" });
        const subject = cleanSubject(orig.mail.subject || mail.subject || "") || "(no subject)";
        const { error } = await db.from("tracker_inbox").insert({
          id,
          user_id: userId,
          source_id: sourceId,
          from_name: origFrom?.name || null,
          from_email: origFrom?.email || null,
          subject,
          snippet,
          received_at: (orig.mail.date || mail.date || new Date()).toISOString(),
          storage_key: key,
          size: orig.raw.length,
        });
        if (error) {
          await storage.deleteObject(key).catch(() => {});
          if (/duplicate|unique/i.test(error.message)) {
            keep.push(meta.uid);
            continue;
          }
          throw new Error(error.message);
        }
        keep.push(meta.uid);
        res.added++;
        notify.set(userId, [...(notify.get(userId) || []), subject]);
      }

      // Label, don't move: everything stays in the inbox, unread as it was.
      if (keep.length) await client.messageFlagsAdd(keep.join(","), [DONE_LABEL], { uid: true, useLabels: true }).catch((e) => console.warn("[inbox] label failed", e));
      if (drop.length) await client.messageFlagsAdd(drop.join(","), [SKIP_LABEL], { uid: true, useLabels: true }).catch((e) => console.warn("[inbox] label failed", e));

      // Someone else's check picked up your email: let you know. (The person checking sees it on screen.)
      for (const [userId, subjects] of notify) {
        if (userId === requesterId) continue;
        const body = subjects.length === 1 ? subjects[0] : `${subjects.length} new emails`;
        await sendToUser(userId, { title: "📩 New in your Tracker inbox", body: `${body} · Tap to turn it into a task`, url: "/tracker?inbox=1", tag: "tracker-inbox" }, site).catch(() => {});
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }

  // Tidy up: items added or dismissed over 30 days ago.
  await driveDb()
    .from("tracker_inbox")
    .delete()
    .neq("status", "new")
    .lt("handled_at", new Date(Date.now() - 30 * 86_400_000).toISOString());
  console.log("[inbox]", res);
  return res;
}

import { NextRequest, NextResponse } from "next/server";
import nodemailer from "nodemailer";
import { simpleParser, type AddressObject, type ParsedMail } from "mailparser";
import { driveDb } from "@/lib/drive/server";
import { getEnvVar } from "@/lib/env";
import { getStorageProvider } from "@/lib/storage";
import { forwardedFrom, inboxAddress, inboxConfigured } from "@/lib/tracker/inbox";
import { cleanText, displayNames, getVisibleTask, requireTrackerUser } from "@/lib/tracker/server";

export const dynamic = "force-dynamic";

/**
 * Reply to an email kept in the Tracker (a task's email or an inbox item), sent from the
 * inbox Gmail. The recipient is never chosen by the browser: it is always the person the
 * email came from (Reply-To, else From; for an inline forward, the original sender).
 * Your work address is set as Reply-To, so answers come back to you.
 */

const UUID = /^[0-9a-f-]{36}$/i;
const MAX_BODY = 10_000;
const PER_HOUR = 30;
const sent = new Map<string, number[]>();

type Source = { task?: string | null; inbox?: string | null };

async function loadEmail(src: Source, userId: string): Promise<{ raw: Buffer; owner: string } | null> {
  let key: string | null = null;
  let owner = userId;
  if (src.task && UUID.test(src.task)) {
    const t = await getVisibleTask(src.task, userId);
    key = t?.email_key ?? null;
    owner = t?.owner_id ?? userId;
  } else if (src.inbox && UUID.test(src.inbox)) {
    const { data } = await driveDb().from("tracker_inbox").select("storage_key").eq("id", src.inbox).eq("user_id", userId).maybeSingle();
    key = data?.storage_key ?? null;
  }
  if (!key) return null;
  const storage = getStorageProvider();
  if (!storage.getObjectStream) throw new Error("Storage can't read files");
  const { stream } = await storage.getObjectStream({ key });
  if (!stream) return null;
  return { raw: Buffer.from(await new Response(stream).arrayBuffer()), owner };
}

const first = (a: AddressObject | AddressObject[] | undefined) => {
  const v = (Array.isArray(a) ? a : a ? [a] : []).flatMap((x) => x.value)[0];
  return v?.address ? { name: (v.name || "").trim(), email: v.address.trim().toLowerCase() } : null;
};

async function emailOf(id: string): Promise<string | null> {
  const { data } = await driveDb().from("profiles").select("email").eq("id", id).maybeSingle();
  return (data?.email as string | undefined)?.trim().toLowerCase() || null;
}

/** Who a reply goes to, and how to thread it. */
async function replyTarget(mail: ParsedMail, own: (string | null)[]) {
  let to = first(mail.replyTo) || first(mail.from);
  // An inline forward is "from" one of us: reply to the person in the forwarded message instead.
  const mine = new Set(own.filter(Boolean) as string[]);
  const inbox = inboxAddress();
  if (inbox) mine.add(inbox);
  let threaded = true;
  if (!to || mine.has(to.email)) {
    const fwd = forwardedFrom((mail.text || "").replace(/\r\n?/g, "\n"));
    to = fwd?.email ? { name: fwd.name, email: fwd.email } : null;
    threaded = false;
  }
  const subject = (mail.subject || "").replace(/^\s*((re|fw|fwd)\s*:\s*)+/i, "").trim();
  return {
    to,
    subject: `Re: ${subject || "your email"}`.slice(0, 300),
    inReplyTo: threaded ? mail.messageId || undefined : undefined,
    references: threaded ? [...(Array.isArray(mail.references) ? mail.references : mail.references ? [mail.references] : []), mail.messageId].filter(Boolean).join(" ") || undefined : undefined,
  };
}

const src = (u: URL | Record<string, unknown>): Source =>
  u instanceof URL ? { task: u.searchParams.get("task"), inbox: u.searchParams.get("inbox") } : { task: u.task as string, inbox: u.inbox as string };

/** GET ?task=… | ?inbox=… → who the reply would go to. */
export async function GET(request: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  if (!inboxConfigured()) return NextResponse.json({ available: false });
  try {
    const e = await loadEmail(src(new URL(request.url)), auth.userId);
    if (!e) return NextResponse.json({ error: "Email not found" }, { status: 404 });
    const mail = await simpleParser(e.raw);
    const t = await replyTarget(mail, [auth.email?.toLowerCase() ?? null, await emailOf(e.owner)]);
    return NextResponse.json({ available: !!t.to, to: t.to, subject: t.subject, from: inboxAddress(), replyTo: auth.email });
  } catch (err) {
    console.error("GET /api/tracker/mail/reply:", err);
    return NextResponse.json({ error: "Couldn't read that email." }, { status: 500 });
  }
}

/** POST { task | inbox, body, copy } → send the reply. */
export async function POST(request: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  if (!inboxConfigured()) return NextResponse.json({ error: "Replies need the inbox Gmail to be set up." }, { status: 503 });

  const now = Date.now();
  const recent = (sent.get(auth.userId) || []).filter((t) => now - t < 3_600_000);
  if (recent.length >= PER_HOUR) return NextResponse.json({ error: "That's a lot of replies this hour. Try again later." }, { status: 429 });

  try {
    const body = await request.json().catch(() => ({}));
    const text = cleanText(body.body, MAX_BODY);
    if (!text) return NextResponse.json({ error: "Write a reply first." }, { status: 400 });

    const e = await loadEmail(src(body), auth.userId);
    if (!e) return NextResponse.json({ error: "Email not found" }, { status: 404 });
    const mail = await simpleParser(e.raw);
    const t = await replyTarget(mail, [auth.email?.toLowerCase() ?? null, await emailOf(e.owner)]);
    if (!t.to) return NextResponse.json({ error: "Couldn't find who sent this email." }, { status: 422 });

    const me = (await displayNames([auth.userId])).get(auth.userId) || auth.email?.split("@")[0] || "FileShare";
    const when = mail.date ? mail.date.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "";
    const quoted = (mail.text || "").replace(/\r\n?/g, "\n").trim().slice(0, 4000).split("\n").map((l) => `> ${l}`).join("\n");
    const original = `${when ? `On ${when}, ` : ""}${t.to.name || t.to.email} wrote:\n${quoted}`;
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

    const user = getEnvVar("TRACKER_MAIL_USER")!;
    const transport = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: { user, pass: getEnvVar("TRACKER_MAIL_APP_PASSWORD")!.replace(/\s+/g, "") },
    });
    await transport.sendMail({
      from: { name: `${me} via FileShare`, address: user },
      to: { name: t.to.name || t.to.email, address: t.to.email },
      replyTo: auth.email || undefined,
      bcc: body.copy && auth.email ? auth.email : undefined,
      subject: t.subject,
      inReplyTo: t.inReplyTo,
      references: t.references,
      text: `${text}\n\n${original}`,
      html:
        `<div style="font:14px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;white-space:pre-wrap">${esc(text)}</div>` +
        `<br><div style="color:#6e6e73;font:13px/1.45 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">${esc(when ? `On ${when}, ` : "")}${esc(t.to.name || t.to.email)} wrote:</div>` +
        `<blockquote style="margin:6px 0 0;padding-left:12px;border-left:3px solid #d2d2d7;color:#424245;white-space:pre-wrap;font:13px/1.45 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">${esc((mail.text || "").trim().slice(0, 4000))}</blockquote>`,
    });
    sent.set(auth.userId, [...recent, now]);
    return NextResponse.json({ ok: true, to: t.to });
  } catch (err) {
    const e = (err || {}) as Error & { responseCode?: number; code?: string };
    console.error("POST /api/tracker/mail/reply:", e.message, { code: e.code, responseCode: e.responseCode });
    const authFail = e.code === "EAUTH" || e.responseCode === 535;
    return NextResponse.json({ error: authFail ? "Gmail refused the sign-in for sending. Check the app password in Cloud Run." : "Couldn't send the reply. Try again." }, { status: 502 });
  }
}

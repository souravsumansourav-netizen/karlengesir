import { timingSafeEqual } from "crypto";
import webpush, { type PushSubscription, WebPushError } from "web-push";
import { driveDb } from "@/lib/drive/server";
import { getEnvVar } from "@/lib/env";

/** Reminders follow Indian time: "today" and "9:30 AM" are IST. */
export const REMINDER_TZ = "Asia/Kolkata";

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

interface SubRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export const vapidPublicKey = () => getEnvVar("VAPID_PUBLIC_KEY");

/** Cloud Scheduler calls the cron routes with  Authorization: Bearer <CRON_SECRET>. */
export function cronAuthorised(header: string | null): boolean {
  const secret = getEnvVar("CRON_SECRET");
  if (!secret) return false;
  const a = Buffer.from(header?.replace(/^Bearer\s+/i, "") ?? "");
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

let configured = false;
function configure(subject: string): boolean {
  const pub = getEnvVar("VAPID_PUBLIC_KEY");
  const priv = getEnvVar("VAPID_PRIVATE_KEY");
  if (!pub || !priv) return false;
  if (!configured) {
    // Push services want a contact for the sender: a mailto: or the site's https address.
    webpush.setVapidDetails(getEnvVar("VAPID_SUBJECT") || subject, pub, priv);
    configured = true;
  }
  return true;
}

/** Sends to every device the user turned notifications on for. Dead subscriptions are removed. */
export async function sendToUser(userId: string, payload: PushPayload, siteUrl: string) {
  if (!configure(siteUrl)) throw new Error("Push keys are not set (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY).");
  const db = driveDb();
  const { data, error } = await db
    .from("tracker_push_subscriptions")
    .select("id, user_id, endpoint, p256dh, auth")
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  const subs = (data || []) as SubRow[];

  let sent = 0;
  const dead: string[] = [];
  await Promise.all(
    subs.map(async (s) => {
      const sub: PushSubscription = { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } };
      try {
        // TTL: if the device is offline, a reminder older than 12 hours is no longer useful.
        await webpush.sendNotification(sub, JSON.stringify(payload), { TTL: 12 * 3600, urgency: "normal" });
        sent++;
      } catch (e) {
        // 404/410: the browser dropped this subscription (notifications turned off, app removed…).
        if (e instanceof WebPushError && (e.statusCode === 404 || e.statusCode === 410)) dead.push(s.id);
        else console.error("[push] send failed", e instanceof WebPushError ? `${e.statusCode} ${e.body}` : e);
      }
    })
  );
  if (dead.length) await db.from("tracker_push_subscriptions").delete().in("id", dead);
  return { devices: subs.length, sent, removed: dead.length };
}

/** YYYY-MM-DD for a date in IST, shifted by whole days. */
export function istDate(offsetDays = 0, now = new Date()): string {
  const d = new Date(now.getTime() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: REMINDER_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

export interface DueTask {
  title: string;
  due_date: string;
}

/** The daily summary text, or null if nothing is overdue, due today or due tomorrow. */
export function buildDigest(tasks: DueTask[], today: string): PushPayload | null {
  const tomorrow = istDate(1, new Date(`${today}T12:00:00+05:30`));
  const overdue = tasks.filter((t) => t.due_date < today).sort((a, b) => a.due_date.localeCompare(b.due_date));
  const dueToday = tasks.filter((t) => t.due_date === today);
  const dueTomorrow = tasks.filter((t) => t.due_date === tomorrow);
  if (!overdue.length && !dueToday.length && !dueTomorrow.length) return null;

  const parts = [
    overdue.length && `${overdue.length} overdue`,
    dueToday.length && `${dueToday.length} due today`,
    dueTomorrow.length && `${dueTomorrow.length} due tomorrow`,
  ].filter(Boolean);

  const clip = (s: string) => (s.length > 60 ? `${s.slice(0, 59)}…` : s);
  const lines = [
    ...overdue.map((t) => {
      const late = daysBetween(t.due_date, today);
      return `${clip(t.title)} — ${late === 1 ? "1 day late" : `${late} days late`}`;
    }),
    ...dueToday.map((t) => `${clip(t.title)} — today`),
    ...dueTomorrow.map((t) => `${clip(t.title)} — tomorrow`),
  ];
  const shown = lines.slice(0, 4);
  if (lines.length > shown.length) shown.push(`+${lines.length - shown.length} more`);

  return { title: `Tracker: ${parts.join(" · ")}`, body: shown.join("\n"), url: "/tracker", tag: `digest-${today}` };
}

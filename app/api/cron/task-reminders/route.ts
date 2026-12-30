import { NextResponse, type NextRequest } from "next/server";
import { driveDb } from "@/lib/drive/server";
import { getEnvVar } from "@/lib/env";
import { cronAuthorised, istDate, sendToUser, REMINDER_TZ } from "@/lib/tracker/push";

export const dynamic = "force-dynamic";

/**
 * Task reminders at a chosen time. Google Cloud Scheduler calls this every 30 minutes with
 *   Authorization: Bearer <CRON_SECRET>
 * Reminders are set on the half hour, so each one goes out on the run at (or just after) its time.
 * A reminder is marked sent before the push goes out, so a retried run never sends it twice.
 */
const GRACE_MS = 3 * 60_000; // a run that fires a little early still catches the reminders for its slot

interface Due {
  id: string;
  user_id: string;
  task_id: string;
  remind_at: string;
  tracker_tasks: { title: string; status: string; due_date: string | null; space: string; owner_id: string } | null;
}

function dueText(due: string | null): string {
  if (!due) return "No due date";
  const today = istDate(0);
  const days = Math.round((Date.parse(due) - Date.parse(today)) / 86_400_000);
  if (days < 0) return `Overdue by ${-days} ${-days === 1 ? "day" : "days"}`;
  if (days === 0) return "Due today";
  if (days === 1) return "Due tomorrow";
  const d = new Date(`${due}T12:00:00+05:30`).toLocaleDateString("en-IN", { timeZone: REMINDER_TZ, weekday: "short", day: "numeric", month: "short" });
  return `Due ${d}`;
}

async function run(req: NextRequest) {
  if (!getEnvVar("CRON_SECRET")) return NextResponse.json({ error: "CRON_SECRET is not set." }, { status: 503 });
  if (!cronAuthorised(req.headers.get("authorization"))) return NextResponse.json({ error: "Unauthorised." }, { status: 401 });

  const db = driveDb();
  const now = new Date();
  const { data, error } = await db
    .from("tracker_task_reminders")
    .select("id, user_id, task_id, remind_at, tracker_tasks(title, status, due_date, space, owner_id)")
    .is("sent_at", null)
    .lte("remind_at", new Date(now.getTime() + GRACE_MS).toISOString())
    .order("remind_at")
    .limit(500);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const site = new URL(req.url).origin;
  const res = { due: 0, sent: 0, skipped: 0, failed: 0 };
  for (const r of (data || []) as unknown as Due[]) {
    res.due++;
    // Claim it first: only the run that flips sent_at sends it.
    const { data: claimed } = await db
      .from("tracker_task_reminders")
      .update({ sent_at: now.toISOString() })
      .eq("id", r.id)
      .is("sent_at", null)
      .select("id");
    if (!claimed?.length) continue;

    const t = r.tracker_tasks;
    const canSee = t && (t.space === "shared" || t.owner_id === r.user_id);
    if (!t || !canSee || t.status === "done") {
      res.skipped++;
      continue;
    }
    try {
      const out = await sendToUser(
        r.user_id,
        { title: `⏰ ${t.title.length > 70 ? `${t.title.slice(0, 69)}…` : t.title}`, body: `${dueText(t.due_date)} · Tap to open`, url: `/tracker?task=${r.task_id}`, tag: `rem-${r.id}` },
        site
      );
      if (out.sent) res.sent++;
      else res.failed++;
    } catch (e) {
      console.error("[task-reminders] send failed", e);
      res.failed++;
    }
  }

  // Personal tasks: same idea, only ever sent to their owner.
  const { data: personal } = await db
    .from("tracker_personal_reminders")
    .select("id, user_id, personal_id, remind_at, tracker_personal(title, body, done_at)")
    .is("sent_at", null)
    .lte("remind_at", new Date(now.getTime() + GRACE_MS).toISOString())
    .order("remind_at")
    .limit(500);
  for (const r of (personal || []) as unknown as { id: string; user_id: string; personal_id: string; tracker_personal: { title: string; body: string; done_at: string | null } | null }[]) {
    res.due++;
    const { data: claimed } = await db.from("tracker_personal_reminders").update({ sent_at: now.toISOString() }).eq("id", r.id).is("sent_at", null).select("id");
    if (!claimed?.length) continue;
    const p = r.tracker_personal;
    if (!p || p.done_at) {
      res.skipped++;
      continue;
    }
    const title = p.title.trim() || "Personal task";
    const first = p.body.split("\n").find((l) => l.trim())?.trim() || "Personal · Tap to open";
    try {
      const out = await sendToUser(
        r.user_id,
        { title: `🔒 ${title.length > 70 ? `${title.slice(0, 69)}…` : title}`, body: first.length > 110 ? `${first.slice(0, 109)}…` : first, url: `/tracker?personal=${r.personal_id}`, tag: `prem-${r.id}` },
        site
      );
      if (out.sent) res.sent++;
      else res.failed++;
    } catch (e) {
      console.error("[task-reminders] personal send failed", e);
      res.failed++;
    }
  }
  await db.from("tracker_personal_reminders").delete().lt("sent_at", new Date(now.getTime() - 7 * 86_400_000).toISOString());

  // Keep the table small: drop reminders that went out more than a week ago.
  await db.from("tracker_task_reminders").delete().lt("sent_at", new Date(now.getTime() - 7 * 86_400_000).toISOString());

  console.log("[task-reminders]", now.toISOString(), res);
  return NextResponse.json({ at: now.toISOString(), ...res });
}

export const POST = run;
export const GET = run;

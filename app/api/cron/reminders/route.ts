import { NextResponse, type NextRequest } from "next/server";
import { driveDb } from "@/lib/drive/server";
import { getEnvVar } from "@/lib/env";
import { buildDigest, cronAuthorised, istDate, sendToUser, type DueTask } from "@/lib/tracker/push";

export const dynamic = "force-dynamic";

/**
 * Daily deadline reminders. Google Cloud Scheduler calls this at 9:30 AM IST with
 *   Authorization: Bearer <CRON_SECRET>
 * Each person gets one summary of the open tasks on their board (their own, plus shared
 * tasks they added) that are overdue, due today or due tomorrow. A log row per person per day makes a
 * retried run harmless.
 */
const authorised = (req: NextRequest) => cronAuthorised(req.headers.get("authorization"));

async function run(req: NextRequest) {
  if (!getEnvVar("CRON_SECRET")) return NextResponse.json({ error: "CRON_SECRET is not set." }, { status: 503 });
  if (!authorised(req)) return NextResponse.json({ error: "Unauthorised." }, { status: 401 });

  const db = driveDb();
  const today = istDate(0);
  const tomorrow = istDate(1);

  const { data: tasks, error } = await db
    .from("tracker_tasks")
    .select("id, owner_id, space, title, due_date")
    .neq("status", "done")
    .not("due_date", "is", null)
    .lte("due_date", tomorrow)
    .limit(5000);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // Everyone who has the task on their board: its owner, plus anyone who added a shared task.
  type Row = DueTask & { id: string; owner_id: string; space: string };
  const rows = (tasks || []) as Row[];
  const sharedIds = rows.filter((t) => t.space === "shared").map((t) => t.id);
  const adders = new Map<string, string[]>();
  for (let i = 0; i < sharedIds.length; i += 300) {
    const { data: b } = await db.from("tracker_board").select("task_id, user_id").in("task_id", sharedIds.slice(i, i + 300));
    for (const r of (b || []) as { task_id: string; user_id: string }[]) adders.set(r.task_id, [...(adders.get(r.task_id) || []), r.user_id]);
  }
  const byOwner = new Map<string, DueTask[]>();
  for (const t of rows) {
    for (const person of new Set([t.owner_id, ...(adders.get(t.id) || [])])) {
      const list = byOwner.get(person) ?? [];
      list.push({ title: t.title, due_date: t.due_date });
      byOwner.set(person, list);
    }
  }
  if (!byOwner.size) return NextResponse.json({ day: today, people: 0, sent: 0 });

  // Only people who turned notifications on somewhere.
  const { data: subs, error: subErr } = await db
    .from("tracker_push_subscriptions")
    .select("user_id")
    .in("user_id", [...byOwner.keys()]);
  if (subErr) return NextResponse.json({ error: subErr.message }, { status: 500 });
  const subscribed = new Set((subs || []).map((s: { user_id: string }) => s.user_id));

  const site = new URL(req.url).origin;
  const results: { people: number; sent: number; skipped: number; failed: number } = { people: 0, sent: 0, skipped: 0, failed: 0 };

  for (const [userId, list] of byOwner) {
    if (!subscribed.has(userId)) continue;
    const digest = buildDigest(list, today);
    if (!digest) continue;
    results.people++;

    // Claim today's slot first; if it already exists this person was reminded today.
    const { error: logErr } = await db.from("tracker_reminder_log").insert({ user_id: userId, day: today, task_count: list.length });
    if (logErr) {
      if (logErr.code === "23505") results.skipped++;
      else {
        console.error("[reminders] log failed", logErr.message);
        results.failed++;
      }
      continue;
    }

    try {
      const r = await sendToUser(userId, digest, site);
      if (r.sent) results.sent++;
      else {
        // Nothing reached any device: free the slot so a retry can try again.
        await db.from("tracker_reminder_log").delete().eq("user_id", userId).eq("day", today);
        results.failed++;
      }
    } catch (e) {
      console.error("[reminders] send failed", e);
      await db.from("tracker_reminder_log").delete().eq("user_id", userId).eq("day", today);
      results.failed++;
    }
  }

  console.log(`[reminders] ${today}`, results);
  return NextResponse.json({ day: today, ...results });
}

export const POST = run;
export const GET = run;

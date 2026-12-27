import { timingSafeEqual } from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import { driveDb } from "@/lib/drive/server";
import { getEnvVar } from "@/lib/env";
import { buildDigest, istDate, sendToUser, type DueTask } from "@/lib/tracker/push";

export const dynamic = "force-dynamic";

/**
 * Daily deadline reminders. Google Cloud Scheduler calls this at 9:30 AM IST with
 *   Authorization: Bearer <CRON_SECRET>
 * Each task's owner gets one summary of their open tasks that are overdue, due today
 * or due tomorrow (shared and private alike). A log row per person per day makes a
 * retried run harmless.
 */
function authorised(req: NextRequest): boolean {
  const secret = getEnvVar("CRON_SECRET");
  if (!secret) return false;
  const given = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function run(req: NextRequest) {
  if (!getEnvVar("CRON_SECRET")) return NextResponse.json({ error: "CRON_SECRET is not set." }, { status: 503 });
  if (!authorised(req)) return NextResponse.json({ error: "Unauthorised." }, { status: 401 });

  const db = driveDb();
  const today = istDate(0);
  const tomorrow = istDate(1);

  const { data: tasks, error } = await db
    .from("tracker_tasks")
    .select("owner_id, title, due_date")
    .neq("status", "done")
    .not("due_date", "is", null)
    .lte("due_date", tomorrow)
    .limit(5000);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const byOwner = new Map<string, DueTask[]>();
  for (const t of (tasks || []) as (DueTask & { owner_id: string })[]) {
    const list = byOwner.get(t.owner_id) ?? [];
    list.push({ title: t.title, due_date: t.due_date });
    byOwner.set(t.owner_id, list);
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

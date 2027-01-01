import { createHash, timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { driveDb } from "@/lib/drive/server";
import { getEnvVar } from "@/lib/env";
import { todayIST } from "@/lib/tracker/server";
import type { TaskStatus } from "@/lib/tracker/types";

export const dynamic = "force-dynamic";

/**
 * GET /api/widget/<WIDGET_TOKEN> → a read-only summary of one person's Tracker board
 * for a phone widget. No login: the long secret in the URL is the key.
 *
 * Env (Cloud Run only, never in the repo):
 *   WIDGET_TOKEN       long random string (24+ characters); unset or shorter → every request 404s
 *   WIDGET_USER_EMAIL  whose board to summarise
 *
 * Only counts, short titles, status and due dates go out. No emails, user IDs,
 * file links, descriptions, milestones or Personal notes. Any other string → 404.
 *
 * All dates are India time (Asia/Kolkata): "date", Today, overdue, due_today, and
 * done_this_week (since Monday 00:00 IST). GET only; other methods get 405 from Next.
 */

/** Sent on every response, including 404s and errors. */
const HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };

const notFound = () => new NextResponse("Not found", { status: 404, headers: HEADERS });

/** Monday 00:00 of the current week in India, as an ISO instant. `day` is today's IST date. */
function startOfWeekIST(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  const monday = new Date(Date.UTC(y, m - 1, d - ((weekday + 6) % 7)));
  return new Date(`${monday.toISOString().slice(0, 10)}T00:00:00+05:30`).toISOString();
}

/** Compare hashes so the check takes the same time whatever the length. */
function tokenMatches(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

let cachedUser: { email: string; id: string } | null = null;

async function userIdFor(email: string): Promise<string | null> {
  if (cachedUser?.email === email) return cachedUser.id;
  const db = driveDb();
  for (let page = 1; page <= 10; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(error.message);
    const hit = data.users.find((u) => u.email?.toLowerCase() === email);
    if (hit) {
      cachedUser = { email, id: hit.id };
      return hit.id;
    }
    if (data.users.length < 200) break;
  }
  return null;
}

const short = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

type Row = { id: string; title: string; status: TaskStatus; due_date: string | null; completed_at: string | null; owner_id: string; space: string };

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const expected = getEnvVar("WIDGET_TOKEN");
  const email = getEnvVar("WIDGET_USER_EMAIL")?.trim().toLowerCase();
  const { token } = await params;
  if (!expected || expected.length < 24 || !email || !tokenMatches(token || "", expected)) return notFound();

  try {
    const userId = await userIdFor(email);
    if (!userId) return notFound();
    const db = driveDb();
    const cols = "id, title, status, due_date, completed_at, owner_id, space";

    // The person's board: their own tasks plus shared ones they added.
    const [own, board, todayRes] = await Promise.all([
      db.from("tracker_tasks").select(cols).eq("owner_id", userId).limit(2000),
      db.from("tracker_board").select("task_id").eq("user_id", userId),
      db.from("tracker_today").select("task_id, position").eq("user_id", userId).order("position"),
    ]);
    if (own.error) throw new Error(own.error.message);
    const addedIds = (board.data || []).map((r: { task_id: string }) => r.task_id);
    let added: Row[] = [];
    if (addedIds.length) {
      const { data, error } = await db.from("tracker_tasks").select(cols).in("id", addedIds.slice(0, 1000)).eq("space", "shared");
      if (error) throw new Error(error.message);
      added = (data || []) as Row[];
    }
    const tasks = [...((own.data || []) as Row[]), ...added];
    const byId = new Map(tasks.map((t) => [t.id, t]));

    const day = todayIST();
    const startOfToday = new Date(`${day}T00:00:00+05:30`).toISOString();
    const startOfWeek = startOfWeekIST(day);
    const open = tasks.filter((t) => t.status !== "done");
    const overdue = open.filter((t) => t.due_date && t.due_date < day);
    const dueToday = open.filter((t) => t.due_date === day);

    const item = (t: Row) => ({ title: short(t.title), status: t.status, due: t.due_date });

    // Same rule as the Today tab: unfinished items carry over; ones finished before today (IST) drop off.
    const plannedToday = (todayRes.data || [])
      .map((r: { task_id: string }) => byId.get(r.task_id))
      .filter((t): t is Row => !!t && (t.status !== "done" || (!!t.completed_at && t.completed_at >= startOfToday)));
    const today = plannedToday.slice(0, 10).map(item);

    // Next up: overdue first, then by due date, then in-progress before to-do.
    const upNext = [...open]
      .sort((a, b) => {
        const da = a.due_date || "9999-12-31";
        const dbb = b.due_date || "9999-12-31";
        if (da !== dbb) return da < dbb ? -1 : 1;
        return a.status === b.status ? 0 : a.status === "doing" ? -1 : 1;
      })
      .slice(0, 5)
      .map(item);

    return NextResponse.json(
      {
        date: day,
        counts: {
          todo: tasks.filter((t) => t.status === "todo").length,
          doing: tasks.filter((t) => t.status === "doing").length,
          done_this_week: tasks.filter((t) => t.status === "done" && t.completed_at && t.completed_at >= startOfWeek).length,
          overdue: overdue.length,
          due_today: dueToday.length,
          today_planned: plannedToday.length,
          today_done: plannedToday.filter((t) => t.status === "done").length,
        },
        today,
        up_next: upNext,
        updated_at: new Date().toISOString(),
      },
      { headers: HEADERS }
    );
  } catch (err) {
    console.error("[widget]", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Could not load the summary." }, { status: 500, headers: HEADERS });
  }
}

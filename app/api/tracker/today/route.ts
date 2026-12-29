import { NextRequest, NextResponse } from "next/server";
import { driveDb } from "@/lib/drive/server";
import { cleanDate, getEditableTask, logEvent, requireTrackerUser, todayIST } from "@/lib/tracker/server";
import type { TodayItem } from "@/lib/tracker/types";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f-]{36}$/i;
const table = () => driveDb().from("tracker_today");

/** Start of today in India, as an ISO instant (tasks finished before this drop off the list). */
function startOfTodayIST(day: string): string {
  return new Date(`${day}T00:00:00+05:30`).toISOString();
}

/**
 * GET /api/tracker/today → { today, items }
 * Items for tasks the caller can still see. Tasks finished before today are
 * removed (they were done); unfinished ones from earlier days stay — carried over.
 */
export async function GET() {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  try {
    const day = todayIST();
    const { data, error } = await table()
      .select("task_id, planned_on, position, tracker_tasks(space, owner_id, status, completed_at)")
      .eq("user_id", auth.userId)
      .order("position")
      .order("added_at");
    if (error) throw new Error(error.message);

    type Row = TodayItem & { tracker_tasks: { space: string; owner_id: string; status: string; completed_at: string | null } | null };
    const rows = (data || []) as unknown as Row[];
    const cutoff = startOfTodayIST(day);
    const stale: string[] = [];
    const items: TodayItem[] = [];
    for (const r of rows) {
      const t = r.tracker_tasks;
      const visible = t && (t.space === "shared" || t.owner_id === auth.userId);
      const finishedEarlier = t?.status === "done" && (!t.completed_at || t.completed_at < cutoff);
      if (!visible || finishedEarlier) stale.push(r.task_id);
      else items.push({ task_id: r.task_id, planned_on: r.planned_on, position: r.position });
    }
    if (stale.length) await table().delete().eq("user_id", auth.userId).in("task_id", stale);
    return NextResponse.json({ today: day, items });
  } catch (err) {
    console.error("GET /api/tracker/today:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not load Today" }, { status: 500 });
  }
}

/**
 * POST /api/tracker/today { taskId, day?, focus?, suggested? }
 *  - Plans a task for a day (default today). Days in the past aren't allowed.
 *  - Already planned and no day given: it keeps its original day (so carry-over still shows).
 *  - With a day: it moves to that day. With focus: it goes to the top (the day's main focus).
 */
export async function POST(request: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  try {
    const body = await request.json().catch(() => ({}));
    const taskId = typeof body.taskId === "string" && UUID.test(body.taskId) ? body.taskId : null;
    if (!taskId) return NextResponse.json({ error: "Which task?" }, { status: 400 });
    const now = todayIST();
    const day = body.day == null ? null : cleanDate(body.day);
    if (day === undefined || (day && day < now)) return NextResponse.json({ error: "Pick today or a later day." }, { status: 400 });
    if (!(await getEditableTask(taskId, auth.userId))) return NextResponse.json({ error: "Task not found." }, { status: 404 });

    const edge = async (ascending: boolean) => {
      const { data } = await table().select("position").eq("user_id", auth.userId).order("position", { ascending }).limit(1).maybeSingle();
      return data?.position as number | undefined;
    };
    const { data: existing } = await table().select("task_id, planned_on, position").eq("user_id", auth.userId).eq("task_id", taskId).maybeSingle();
    const position = body.focus ? ((await edge(true)) ?? 1) - 1 : ((await edge(false)) ?? -1) + 1;

    if (existing) {
      const patch: Record<string, unknown> = {};
      if (day && day !== existing.planned_on) patch.planned_on = day;
      if (body.focus || patch.planned_on) patch.position = position;
      if (Object.keys(patch).length) {
        const { error } = await table().update(patch).eq("user_id", auth.userId).eq("task_id", taskId);
        if (error) throw new Error(error.message);
      }
    } else {
      const { error } = await table().insert({ user_id: auth.userId, task_id: taskId, planned_on: day || now, position });
      if (error && !/duplicate|unique/i.test(error.message)) throw new Error(error.message);
      await logEvent(auth.userId, taskId, body.suggested ? "accepted" : "planned");
    }
    const { data } = await table().select("task_id, planned_on, position").eq("user_id", auth.userId).eq("task_id", taskId).single();
    return NextResponse.json({ item: data });
  } catch (err) {
    console.error("POST /api/tracker/today:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not plan it" }, { status: 500 });
  }
}

/** PATCH /api/tracker/today { order: taskId[] } — the caller's own order. */
export async function PATCH(request: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  try {
    const body = await request.json().catch(() => ({}));
    const order: string[] = Array.isArray(body.order) ? body.order.filter((x: unknown) => typeof x === "string" && UUID.test(x)).slice(0, 300) : [];
    if (!order.length) return NextResponse.json({ error: "Nothing to reorder." }, { status: 400 });
    await Promise.all(order.map((taskId, position) => table().update({ position }).eq("user_id", auth.userId).eq("task_id", taskId)));
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("PATCH /api/tracker/today:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not reorder" }, { status: 500 });
  }
}

/** DELETE /api/tracker/today?taskId=… — remove from the caller's Today list (the task itself is untouched). */
export async function DELETE(request: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const taskId = request.nextUrl.searchParams.get("taskId") || "";
  if (!UUID.test(taskId)) return NextResponse.json({ error: "Which task?" }, { status: 400 });
  const { error } = await table().delete().eq("user_id", auth.userId).eq("task_id", taskId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  await logEvent(auth.userId, taskId, "unplanned");
  return NextResponse.json({ ok: true });
}

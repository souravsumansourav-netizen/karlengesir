import { NextRequest, NextResponse } from "next/server";
import { driveDb } from "@/lib/drive/server";
import { getEditableTask, requireTrackerUser } from "@/lib/tracker/server";
import type { TaskReminder } from "@/lib/tracker/types";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f-]{36}$/i;
const MAX_PER_TASK = 5;
const table = () => driveDb().from("tracker_task_reminders");

/** GET /api/tracker/reminders → { items } — the caller's reminders that haven't gone out yet. */
export async function GET() {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const { data, error } = await table()
    .select("id, task_id, remind_at")
    .eq("user_id", auth.userId)
    .is("sent_at", null)
    .order("remind_at")
    .limit(500);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ items: (data || []) as TaskReminder[] });
}

/** POST /api/tracker/reminders { taskId, remindAt } — remind the caller about a task at that time. */
export async function POST(req: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  try {
    const body = await req.json().catch(() => ({}));
    const taskId = typeof body.taskId === "string" && UUID.test(body.taskId) ? body.taskId : null;
    const at = typeof body.remindAt === "string" ? Date.parse(body.remindAt) : NaN;
    if (!taskId) return NextResponse.json({ error: "Which task?" }, { status: 400 });
    if (!Number.isFinite(at)) return NextResponse.json({ error: "Pick a time." }, { status: 400 });
    if (at < Date.now() - 60_000) return NextResponse.json({ error: "That time has already passed." }, { status: 400 });
    if (at > Date.now() + 366 * 86_400_000) return NextResponse.json({ error: "Pick a time within the next year." }, { status: 400 });
    if (!(await getEditableTask(taskId, auth.userId))) return NextResponse.json({ error: "Task not found." }, { status: 404 });

    const { count } = await table()
      .select("id", { count: "exact", head: true })
      .eq("user_id", auth.userId)
      .eq("task_id", taskId)
      .is("sent_at", null);
    if ((count ?? 0) >= MAX_PER_TASK) return NextResponse.json({ error: `Up to ${MAX_PER_TASK} reminders per task.` }, { status: 400 });

    const { data, error } = await table()
      .insert({ task_id: taskId, user_id: auth.userId, remind_at: new Date(at).toISOString() })
      .select("id, task_id, remind_at")
      .single();
    if (error) throw new Error(error.message);
    return NextResponse.json({ item: data as TaskReminder });
  } catch (err) {
    console.error("POST /api/tracker/reminders:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not add the reminder" }, { status: 500 });
  }
}

/** DELETE /api/tracker/reminders?id= — remove one of the caller's reminders. */
export async function DELETE(req: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!UUID.test(id)) return NextResponse.json({ error: "Which reminder?" }, { status: 400 });
  const { error } = await table().delete().eq("id", id).eq("user_id", auth.userId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

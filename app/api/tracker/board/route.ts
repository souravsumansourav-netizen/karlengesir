import { NextRequest, NextResponse } from "next/server";
import { driveDb } from "@/lib/drive/server";
import { getVisibleTask, leaveBoard, requireTrackerUser } from "@/lib/tracker/server";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f-]{36}$/i;
const taskIdOf = (v: unknown) => (typeof v === "string" && UUID.test(v) ? v : null);

/** POST /api/tracker/board { taskId } — add someone's shared task to your board (it stays in sync). */
export async function POST(request: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  try {
    const body = await request.json().catch(() => ({}));
    const taskId = taskIdOf(body.taskId);
    if (!taskId) return NextResponse.json({ error: "Which task?" }, { status: 400 });
    const task = await getVisibleTask(taskId, auth.userId);
    if (!task || task.space !== "shared") return NextResponse.json({ error: "That task isn't shared any more." }, { status: 404 });
    if (task.owner_id === auth.userId) return NextResponse.json({ added: true });
    const { error } = await driveDb()
      .from("tracker_board")
      .upsert({ user_id: auth.userId, task_id: taskId }, { onConflict: "user_id,task_id", ignoreDuplicates: true });
    if (error) throw new Error(error.message);
    return NextResponse.json({ added: true });
  } catch (err) {
    console.error("POST /api/tracker/board:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Couldn't add it to your board" }, { status: 500 });
  }
}

/** DELETE /api/tracker/board { taskId } — take a shared task off your board (the owner's copy is untouched). */
export async function DELETE(request: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  try {
    const body = await request.json().catch(() => ({}));
    const taskId = taskIdOf(body.taskId);
    if (!taskId) return NextResponse.json({ error: "Which task?" }, { status: 400 });
    await leaveBoard(taskId, [auth.userId]);
    return NextResponse.json({ removed: true });
  } catch (err) {
    console.error("DELETE /api/tracker/board:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Couldn't remove it" }, { status: 500 });
  }
}

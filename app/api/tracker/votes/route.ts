import { NextRequest, NextResponse } from "next/server";
import { driveDb } from "@/lib/drive/server";
import { getVisibleTask, requireTrackerUser } from "@/lib/tracker/server";

export const dynamic = "force-dynamic";

/** GET /api/tracker/votes → { votes: { [taskId]: 1 | -1 } } — the caller's own votes. */
export async function GET() {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const { data, error } = await driveDb().from("tracker_votes").select("task_id, vote").eq("user_id", auth.userId).limit(2000);
  if (error) return NextResponse.json({ votes: {} });
  return NextResponse.json({ votes: Object.fromEntries((data || []).map((r: { task_id: string; vote: number }) => [r.task_id, r.vote])) });
}

/** POST /api/tracker/votes { taskId, vote: 1 | -1 | 0 } — 0 clears the vote. */
export async function POST(request: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const body = await request.json().catch(() => ({}));
  const taskId = typeof body.taskId === "string" && /^[0-9a-f-]{36}$/i.test(body.taskId) ? body.taskId : null;
  const vote = body.vote === 1 || body.vote === -1 ? body.vote : 0;
  if (!taskId) return NextResponse.json({ error: "Which task?" }, { status: 400 });
  if (!(await getVisibleTask(taskId, auth.userId))) return NextResponse.json({ error: "Task not found." }, { status: 404 });
  const t = driveDb().from("tracker_votes");
  const { error } = vote
    ? await t.upsert({ user_id: auth.userId, task_id: taskId, vote, updated_at: new Date().toISOString() }, { onConflict: "user_id,task_id" })
    : await t.delete().eq("user_id", auth.userId).eq("task_id", taskId);
  if (error) return NextResponse.json({ error: "Couldn't save your vote." }, { status: 500 });
  return NextResponse.json({ ok: true, vote });
}

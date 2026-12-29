import { NextRequest, NextResponse } from "next/server";
import { aiConfigured, breakDown } from "@/lib/tracker/ai";
import { getEditableTask, publicTask, requireTrackerUser } from "@/lib/tracker/server";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f-]{36}$/i;

/**
 * POST /api/tracker/ai/unstuck { taskId } → { steps: string[], provider }.
 * Only suggests steps; the app saves the ones the person keeps as milestones.
 */
export async function POST(request: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const body = await request.json().catch(() => ({}));
  const taskId = typeof body.taskId === "string" && UUID.test(body.taskId) ? body.taskId : null;
  if (!taskId) return NextResponse.json({ error: "Which task?" }, { status: 400 });
  if (!aiConfigured()) return NextResponse.json({ error: "AI isn't set up yet." }, { status: 503 });
  try {
    const row = await getEditableTask(taskId, auth.userId);
    if (!row) return NextResponse.json({ error: "Task not found." }, { status: 404 });
    const out = await breakDown(publicTask(row));
    if (!out) return NextResponse.json({ error: "The AI is busy right now. Try again in a bit." }, { status: 503 });
    return NextResponse.json(out);
  } catch (err) {
    console.error("POST /api/tracker/ai/unstuck:", err);
    return NextResponse.json({ error: "Couldn't break it down." }, { status: 500 });
  }
}

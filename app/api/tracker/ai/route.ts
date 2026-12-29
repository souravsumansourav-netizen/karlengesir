import { NextRequest, NextResponse } from "next/server";
import { aiConfigured, dayPlan, dismissSuggestion } from "@/lib/tracker/ai";
import { logEvent, requireTrackerUser } from "@/lib/tracker/server";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f-]{36}$/i;

/** GET /api/tracker/ai → today's order for the caller ({ day, provider, ranking, dismissed, ai }). */
export async function GET() {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  try {
    return NextResponse.json({ ...(await dayPlan(auth.userId)), ai: aiConfigured() });
  } catch (err) {
    console.error("GET /api/tracker/ai:", err);
    return NextResponse.json({ error: "Couldn't work out today's order." }, { status: 500 });
  }
}

/** POST /api/tracker/ai { action: "refresh" } re-sorts now; { action: "dismiss", taskId } removes a suggestion. */
export async function POST(request: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  try {
    const body = await request.json().catch(() => ({}));
    if (body.action === "dismiss") {
      const taskId = typeof body.taskId === "string" && UUID.test(body.taskId) ? body.taskId : null;
      if (!taskId) return NextResponse.json({ error: "Which task?" }, { status: 400 });
      await dismissSuggestion(auth.userId, taskId);
      await logEvent(auth.userId, taskId, "dismissed");
      return NextResponse.json({ ok: true });
    }
    if (body.action === "refresh") return NextResponse.json({ ...(await dayPlan(auth.userId, { refresh: true })), ai: aiConfigured() });
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (err) {
    console.error("POST /api/tracker/ai:", err);
    return NextResponse.json({ error: "Couldn't re-sort right now." }, { status: 500 });
  }
}

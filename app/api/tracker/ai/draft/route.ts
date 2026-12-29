import { NextRequest, NextResponse } from "next/server";
import { aiConfigured, draftFromEmail } from "@/lib/tracker/ai";
import { requireTrackerUser } from "@/lib/tracker/server";

export const dynamic = "force-dynamic";

/**
 * POST /api/tracker/ai/draft { subject, text, date, categories: [{id, name}] }
 * → a suggested task (title, summary, milestones, timeline, due, categoryId). Nothing is saved;
 * the person reviews it and adds it themselves.
 */
export async function POST(request: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  if (!aiConfigured()) return NextResponse.json({ error: "AI isn't set up yet." }, { status: 503 });
  const body = await request.json().catch(() => ({}));
  const subject = typeof body.subject === "string" ? body.subject : "";
  const text = typeof body.text === "string" ? body.text : "";
  if (!subject.trim() && !text.trim()) return NextResponse.json({ error: "That email is empty." }, { status: 400 });
  const date = typeof body.date === "string" ? body.date : null;
  const categories = Array.isArray(body.categories)
    ? body.categories
        .filter((c: unknown): c is { id: string; name: string } => !!c && typeof (c as { id?: unknown }).id === "string" && typeof (c as { name?: unknown }).name === "string")
        .slice(0, 40)
    : [];
  try {
    const draft = await draftFromEmail({ subject, text, date, categories });
    if (!draft) return NextResponse.json({ error: "The AI couldn't draft this one. Try again, or add it yourself." }, { status: 503 });
    return NextResponse.json(draft);
  } catch (err) {
    console.error("POST /api/tracker/ai/draft:", err);
    return NextResponse.json({ error: "Couldn't draft the task." }, { status: 500 });
  }
}

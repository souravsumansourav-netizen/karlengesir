import { NextRequest, NextResponse } from "next/server";
import { aiConfigured, aiUsage } from "@/lib/tracker/ai";
import { requireTrackerUser } from "@/lib/tracker/server";
import { chat, tasksFrom, type ChatInput } from "@/lib/ai/chat";

export const dynamic = "force-dynamic";

/**
 * POST /api/ai/chat
 *   { question, history, context }      → { answer, query, by }
 *   { mode: "tasks", question, answer } → { tasks, by }
 * File contents are read in the browser; only a profile (sheets) or trimmed text is sent here.
 */
/** GET /api/ai/chat → today's AI allowance left across Gemini, OpenRouter and Groq. */
export async function GET() {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  return NextResponse.json(await aiUsage());
}

export async function POST(request: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  if (!aiConfigured()) return NextResponse.json({ error: "AI isn't set up yet." }, { status: 503 });
  const body = await request.json().catch(() => ({}));
  try {
    if (body.mode === "tasks") {
      const out = await tasksFrom(String(body.question || ""), String(body.answer || ""));
      if (!out) return NextResponse.json({ error: "The AI is busy right now. Try again in a bit.", usage: await aiUsage() }, { status: 503 });
      return NextResponse.json({ ...out, usage: await aiUsage() });
    }
    const question = typeof body.question === "string" ? body.question.trim() : "";
    if (!question) return NextResponse.json({ error: "Type a question." }, { status: 400 });
    const history = (Array.isArray(body.history) ? body.history : [])
      .filter((m: { role?: unknown; text?: unknown }) => (m?.role === "user" || m?.role === "ai") && typeof m.text === "string")
      .slice(-6);
    const c = body.context;
    let context: ChatInput["context"] = null;
    if (c?.kind === "sheet" && Array.isArray(c.profiles)) context = { kind: "sheet", name: String(c.name || "sheet"), profiles: c.profiles.slice(0, 6) };
    else if (c?.kind === "text" && typeof c.text === "string") context = { kind: "text", name: String(c.name || "document"), text: c.text, source: c.source === "email" ? "email" : "file" };
    const out = await chat({ question, history, context });
    if (!out) {
      const usage = await aiUsage();
      const error = usage.left ? "The AI is busy right now. Try again in a bit." : "Today's free AI allowance is used up on all three services. It resets at midnight.";
      return NextResponse.json({ error, usage }, { status: 503 });
    }
    return NextResponse.json({ answer: out.answer, query: out.query, by: out.by, usage: await aiUsage() });
  } catch (err) {
    console.error("POST /api/ai/chat:", err);
    return NextResponse.json({ error: "Couldn't get an answer." }, { status: 500 });
  }
}

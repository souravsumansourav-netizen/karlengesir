import { NextRequest, NextResponse } from "next/server";
import { driveDb } from "@/lib/drive/server";
import { requireTrackerUser } from "@/lib/tracker/server";

export const dynamic = "force-dynamic";

/** Each person keeps their last 5 Ask AI chats. File contents are never stored — only the questions, answers and which file it was about. */
const KEEP = 5;
const isId = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f-]{36}$/i.test(s);

export async function GET() {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const { data, error } = await driveDb().from("ai_chats").select("id, title, source, messages, updated_at").eq("user_id", auth.userId).order("updated_at", { ascending: false }).limit(KEEP);
  if (error) return NextResponse.json({ chats: [], error: "Chat history isn't set up yet." });
  return NextResponse.json({ chats: data || [] });
}

export async function POST(request: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const body = await request.json().catch(() => ({}));
  const messages = (Array.isArray(body.messages) ? body.messages : []).slice(-40);
  if (!messages.length) return NextResponse.json({ error: "Nothing to save." }, { status: 400 });
  const json = JSON.stringify(messages);
  if (json.length > 400_000) return NextResponse.json({ error: "That chat is too long to save." }, { status: 413 });
  const row = {
    user_id: auth.userId,
    title: String(body.title || "Chat").slice(0, 120),
    source: body.source && typeof body.source === "object" ? body.source : null,
    messages,
    updated_at: new Date().toISOString(),
  };
  const db = driveDb();
  const q = isId(body.id)
    ? db.from("ai_chats").update(row).eq("id", body.id).eq("user_id", auth.userId).select("id").maybeSingle()
    : db.from("ai_chats").insert(row).select("id").single();
  const { data, error } = await q;
  if (error || !data) return NextResponse.json({ error: "Couldn't save the chat." }, { status: 500 });
  // Keep only the newest few.
  const { data: all } = await db.from("ai_chats").select("id").eq("user_id", auth.userId).order("updated_at", { ascending: false });
  const old = (all || []).slice(KEEP).map((r: { id: string }) => r.id);
  if (old.length) await db.from("ai_chats").delete().in("id", old).eq("user_id", auth.userId);
  return NextResponse.json({ id: data.id });
}

export async function DELETE(request: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const id = request.nextUrl.searchParams.get("id");
  if (!isId(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  await driveDb().from("ai_chats").delete().eq("id", id).eq("user_id", auth.userId);
  return NextResponse.json({ ok: true });
}

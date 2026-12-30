import { NextRequest, NextResponse } from "next/server";
import { driveDb } from "@/lib/drive/server";
import { requireTrackerUser } from "@/lib/tracker/server";

export const dynamic = "force-dynamic";

/** Reminders on Personal tasks — same rules as task reminders (up to 5 each, within a year). */
const UUID = /^[0-9a-f-]{36}$/i;
const MAX_PER_NOTE = 5;
const table = () => driveDb().from("tracker_personal_reminders");

export async function GET() {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const { data, error } = await table().select("id, personal_id, remind_at").eq("user_id", auth.userId).is("sent_at", null).order("remind_at").limit(500);
  if (error) return NextResponse.json({ items: [] });
  return NextResponse.json({ items: data || [] });
}

export async function POST(req: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const body = await req.json().catch(() => ({}));
  const personalId = typeof body.personalId === "string" && UUID.test(body.personalId) ? body.personalId : null;
  const at = typeof body.remindAt === "string" ? Date.parse(body.remindAt) : NaN;
  if (!personalId) return NextResponse.json({ error: "Which task?" }, { status: 400 });
  if (!Number.isFinite(at)) return NextResponse.json({ error: "Pick a time." }, { status: 400 });
  if (at < Date.now() - 60_000) return NextResponse.json({ error: "That time has already passed." }, { status: 400 });
  if (at > Date.now() + 366 * 86_400_000) return NextResponse.json({ error: "Pick a time within the next year." }, { status: 400 });
  const db = driveDb();
  const { data: note } = await db.from("tracker_personal").select("id").eq("id", personalId).eq("user_id", auth.userId).maybeSingle();
  if (!note) return NextResponse.json({ error: "Task not found." }, { status: 404 });
  const { count } = await table().select("id", { count: "exact", head: true }).eq("personal_id", personalId).is("sent_at", null);
  if ((count ?? 0) >= MAX_PER_NOTE) return NextResponse.json({ error: `Up to ${MAX_PER_NOTE} reminders per task.` }, { status: 400 });
  const { data, error } = await table().insert({ personal_id: personalId, user_id: auth.userId, remind_at: new Date(at).toISOString() }).select("id, personal_id, remind_at").single();
  if (error) return NextResponse.json({ error: "Couldn't add the reminder." }, { status: 500 });
  return NextResponse.json({ item: data });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const id = req.nextUrl.searchParams.get("id") || "";
  if (!UUID.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  await table().delete().eq("id", id).eq("user_id", auth.userId);
  return NextResponse.json({ ok: true });
}

import { NextRequest, NextResponse } from "next/server";
import { driveDb } from "@/lib/drive/server";
import { requireTrackerUser } from "@/lib/tracker/server";
import { cleanCategory, cleanTools } from "@/lib/learning/analyse";
import { LEARNING_BUCKET, withImageUrls } from "@/lib/learning/images";
import { LEARNING_COLUMNS, type LearningItem } from "@/lib/learning/types";

export const dynamic = "force-dynamic";

const validId = (id: string) => /^[0-9a-f-]{36}$/i.test(id);

/** PATCH /api/learning/:id { topic?, category?, tools? } — your edits to a saved card. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  if (!validId(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = await req.json().catch(() => ({}));
  const patch: Record<string, unknown> = {};
  if (typeof body.topic === "string") patch.topic = body.topic.replace(/\s+/g, " ").trim().slice(0, 140);
  if ("category" in body) patch.category = cleanCategory(body.category);
  if (Array.isArray(body.tools)) patch.tools = cleanTools(body.tools);
  if (!Object.keys(patch).length) return NextResponse.json({ error: "Nothing to change." }, { status: 400 });
  const db = driveDb();
  const { data, error } = await db.from("learning_items").update(patch).eq("id", id).eq("user_id", auth.userId).select(LEARNING_COLUMNS).maybeSingle();
  if (error) return NextResponse.json({ error: /column/i.test(error.message) ? "Run supabase/learning-categories-screenshots.sql first." : "Couldn't save." }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const [item] = await withImageUrls(db, [data as LearningItem]);
  return NextResponse.json({ item });
}

/** DELETE /api/learning/:id — remove one of your saved links (and its screenshots). */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  if (!validId(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const db = driveDb();
  const { data } = await db.from("learning_items").select("images").eq("id", id).eq("user_id", auth.userId).maybeSingle();
  const { error } = await db.from("learning_items").delete().eq("id", id).eq("user_id", auth.userId);
  if (error) return NextResponse.json({ error: "Couldn't delete it." }, { status: 500 });
  const paths = (data as { images?: string[] } | null)?.images || [];
  if (paths.length) await db.storage.from(LEARNING_BUCKET).remove(paths).catch(() => null);
  return NextResponse.json({ ok: true });
}

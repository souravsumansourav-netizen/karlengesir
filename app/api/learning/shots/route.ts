import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { driveDb } from "@/lib/drive/server";
import { requireTrackerUser } from "@/lib/tracker/server";
import { LEARNING_BUCKET, withImageUrls } from "@/lib/learning/images";
import { parseLink } from "@/lib/learning/link";
import { LEARNING_COLUMNS, type LearningItem } from "@/lib/learning/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_FILES = 12;
const MAX_BYTES = 8 * 1024 * 1024;
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "image/gif": "gif" };

/**
 * POST /api/learning/shots (form data: files[], url?, note?, id?) → { item }
 * Saves screenshots of a picture post or carousel as a card. No AI, no credits.
 * With `id`, the screenshots are added to that saved card instead.
 */
export async function POST(req: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "Couldn't read the upload." }, { status: 400 });
  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) return NextResponse.json({ error: "Add at least one screenshot." }, { status: 400 });
  if (files.length > MAX_FILES) return NextResponse.json({ error: `Up to ${MAX_FILES} screenshots at a time.` }, { status: 400 });
  for (const f of files) {
    if (!EXT[f.type]) return NextResponse.json({ error: "Only pictures can be added." }, { status: 400 });
    if (f.size > MAX_BYTES) return NextResponse.json({ error: "One of the pictures is too large (8 MB max)." }, { status: 400 });
  }
  const id = String(form.get("id") || "");
  const rawUrl = String(form.get("url") || "").trim().slice(0, 2000);
  const note = String(form.get("note") || "").trim().slice(0, 6000);
  const db = driveDb();

  // Which card: the one you tapped, else the one for this link (if saved before), else a new one.
  const link = rawUrl ? parseLink(rawUrl) : null;
  let existing: LearningItem | null = null;
  if (/^[0-9a-f-]{36}$/i.test(id)) {
    const { data } = await db.from("learning_items").select(LEARNING_COLUMNS).eq("id", id).eq("user_id", auth.userId).maybeSingle();
    existing = data as LearningItem | null;
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
  } else if (link) {
    const { data } = await db.from("learning_items").select(LEARNING_COLUMNS).eq("user_id", auth.userId).eq("link_key", link.key).maybeSingle();
    existing = data as LearningItem | null;
  }

  const paths: string[] = [];
  for (const f of files) {
    const path = `${auth.userId}/${randomUUID()}.${EXT[f.type]}`;
    const { error } = await db.storage.from(LEARNING_BUCKET).upload(path, Buffer.from(await f.arrayBuffer()), { contentType: f.type, cacheControl: "31536000" });
    if (error) {
      if (paths.length) await db.storage.from(LEARNING_BUCKET).remove(paths).catch(() => null);
      const setup = /bucket|not found/i.test(error.message);
      return NextResponse.json({ error: setup ? "Run supabase/learning-categories-screenshots.sql first." : "Couldn't upload the screenshots." }, { status: setup ? 503 : 500 });
    }
    paths.push(path);
  }

  const topicFromNote = note.split("\n")[0].slice(0, 140);
  let result;
  if (existing) {
    const patch: Record<string, unknown> = { images: [...(existing.images || []), ...paths] };
    if (existing.status === "failed") Object.assign(patch, { status: "ready", error: null, transcript_source: "screenshot" });
    if (note && !existing.note) patch.note = note;
    if (!existing.topic && topicFromNote) patch.topic = topicFromNote;
    result = await db.from("learning_items").update(patch).eq("id", existing.id).eq("user_id", auth.userId).select(LEARNING_COLUMNS).single();
  } else {
    result = await db
      .from("learning_items")
      .insert({
        user_id: auth.userId,
        url: link?.url || "",
        link_key: link?.key || `shot:${randomUUID()}`,
        platform: link?.platform || "web",
        note,
        topic: topicFromNote,
        transcript_source: "screenshot",
        images: paths,
        status: "ready",
      })
      .select(LEARNING_COLUMNS)
      .single();
  }
  if (result.error) {
    await db.storage.from(LEARNING_BUCKET).remove(paths).catch(() => null);
    console.error("POST /api/learning/shots:", result.error.message);
    return NextResponse.json({ error: /column/i.test(result.error.message) ? "Run supabase/learning-categories-screenshots.sql first." : "Couldn't save the screenshots." }, { status: 500 });
  }
  const [item] = await withImageUrls(db, [result.data as LearningItem]);
  return NextResponse.json({ item });
}

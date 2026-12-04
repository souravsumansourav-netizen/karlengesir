import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth/server";
import { cleanName, driveDb } from "@/lib/drive/server";
import { resolveUploadOwner, storageKeyBelongsTo } from "@/lib/drive/upload-server";
import { getStorageProvider } from "@/lib/storage";
import { ITEM_COLUMNS } from "@/lib/drive/types";

export const dynamic = "force-dynamic";

/** POST { storageKey, uploadId?, parts?, name, size, mimeType, parentId } → create the Drive file */
export async function POST(request: NextRequest) {
  const session = await requireUser();
  if (session instanceof NextResponse) return session;

  try {
    const body = await request.json();
    const name = cleanName(body.name);
    const parentId: string | null = body.parentId || null;
    if (!name) return NextResponse.json({ error: "Invalid file name." }, { status: 400 });

    const db = driveDb();
    const owner = await resolveUploadOwner(db, parentId, session.user.id);
    if (owner instanceof NextResponse) return owner;
    if (!storageKeyBelongsTo(body.storageKey, owner.ownerId)) {
      return NextResponse.json({ error: "Invalid upload." }, { status: 400 });
    }

    if (body.uploadId) {
      await getStorageProvider().completeUpload({
        key: body.storageKey,
        uploadId: body.uploadId,
        parts: Array.isArray(body.parts) ? body.parts : [],
      });
    }

    const { data, error } = await db
      .from("drive_items")
      .insert({
        owner_id: owner.ownerId,
        created_by: session.user.id,
        parent_id: parentId,
        type: "file",
        name,
        storage_key: body.storageKey,
        mime_type: body.mimeType || null,
        size_bytes: Math.max(0, Number(body.size) || 0),
      })
      .select(ITEM_COLUMNS)
      .single();
    if (error) throw error;

    if (parentId) await db.from("drive_items").update({ updated_at: new Date().toISOString() }).eq("id", parentId);
    return NextResponse.json({ item: data });
  } catch (err) {
    console.error("POST /api/drive/upload/complete:", err);
    const message = err instanceof Error ? err.message : "Could not finish upload";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

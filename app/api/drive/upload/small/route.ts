import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth/server";
import { driveDb } from "@/lib/drive/server";
import { DRIVE_SINGLE_MAX_BYTES, resolveUploadOwner, storageKeyBelongsTo } from "@/lib/drive/upload-server";
import { B2Provider, getStorageProvider } from "@/lib/storage";

export const dynamic = "force-dynamic";

/**
 * Fallback for small files when the browser can't reach B2 directly.
 * multipart/form-data: file, storageKey, parentId. Only stores the object;
 * the client then calls /api/drive/upload/complete as usual.
 */
export async function POST(request: NextRequest) {
  const session = await requireUser();
  if (session instanceof NextResponse) return session;

  try {
    const form = await request.formData();
    const file = form.get("file") as File | null;
    const storageKey = form.get("storageKey");
    const parentId = (form.get("parentId") as string | null) || null;
    if (!file) return NextResponse.json({ error: "Missing file" }, { status: 400 });
    if (file.size > DRIVE_SINGLE_MAX_BYTES) {
      return NextResponse.json({ error: "File too large for this route" }, { status: 413 });
    }

    const owner = await resolveUploadOwner(driveDb(), parentId, session.user.id);
    if (owner instanceof NextResponse) return owner;
    if (!storageKeyBelongsTo(storageKey, owner.ownerId)) {
      return NextResponse.json({ error: "Invalid upload." }, { status: 400 });
    }

    const provider = getStorageProvider();
    if (!(provider instanceof B2Provider)) {
      return NextResponse.json({ error: "Unsupported storage provider" }, { status: 400 });
    }
    await provider.uploadDirect({
      key: storageKey,
      body: new Uint8Array(await file.arrayBuffer()),
      contentType: file.type || "application/octet-stream",
    });
    return NextResponse.json({ stored: true });
  } catch (err) {
    console.error("POST /api/drive/upload/small:", err);
    const message = err instanceof Error ? err.message : "Upload failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

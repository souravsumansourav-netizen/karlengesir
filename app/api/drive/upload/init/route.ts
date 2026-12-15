import { NextRequest, NextResponse } from "next/server";
import { cleanAbandonedUploadsSoon } from "@/lib/storage/housekeeping";
import { v4 as uuidv4 } from "uuid";
import { requireUser } from "@/lib/auth/server";
import { cleanName, driveDb } from "@/lib/drive/server";
import { DRIVE_SINGLE_MAX_BYTES, resolveUploadOwner } from "@/lib/drive/upload-server";
import { getStorageProvider } from "@/lib/storage";
import { getStorageQuotaInfo, validateUploadFitsQuota } from "@/lib/quota";
import { MAX_FILE_SIZE_BYTES, MULTIPART_PART_SIZE_BYTES } from "@/lib/constants";
import { formatBytes, sanitizeFilename } from "@/lib/utils";

export const dynamic = "force-dynamic";

/** POST { name, size, mimeType, parentId } → presigned upload URL(s) */
export async function POST(request: NextRequest) {
  const session = await requireUser();
  if (session instanceof NextResponse) return session;

  try {
    const body = await request.json();
    const name = cleanName(body.name);
    const size = Number(body.size);
    const parentId: string | null = body.parentId || null;
    if (!name) return NextResponse.json({ error: "Invalid file name." }, { status: 400 });
    if (!Number.isFinite(size) || size < 0) return NextResponse.json({ error: "Invalid file size." }, { status: 400 });
    if (size > MAX_FILE_SIZE_BYTES) {
      return NextResponse.json(
        { error: `"${name}" is larger than the ${formatBytes(MAX_FILE_SIZE_BYTES, 0)} limit.` },
        { status: 400 }
      );
    }

    const db = driveDb();
    const owner = await resolveUploadOwner(db, parentId, session.user.id);
    if (owner instanceof NextResponse) return owner;

    cleanAbandonedUploadsSoon();
    const quota = await getStorageQuotaInfo();
    const fits = validateUploadFitsQuota(quota.totalBytes, size);
    if (!fits.allowed) return NextResponse.json({ error: fits.message }, { status: 400 });

    const storageKey = `drive/${owner.ownerId}/${uuidv4()}-${sanitizeFilename(name) || "file"}`;
    const provider = getStorageProvider();
    const result = await provider.createUpload({
      key: storageKey,
      contentType: body.mimeType || "application/octet-stream",
      sizeBytes: Math.max(size, 1),
      partSize: MULTIPART_PART_SIZE_BYTES,
      multipartThreshold: DRIVE_SINGLE_MAX_BYTES,
    });

    return NextResponse.json({ storageKey, ...result });
  } catch (err) {
    console.error("POST /api/drive/upload/init:", err);
    const message = err instanceof Error ? err.message : "Could not start upload";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

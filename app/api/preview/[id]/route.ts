import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { serveError, serveStoredFile } from "@/lib/storage/serve";

export const dynamic = "force-dynamic";

/** GET /api/preview/:id — the file shown inline (thumbnails and the preview modal). */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    if (!id) return NextResponse.json({ error: "Missing file id" }, { status: 400 });

    const { data: file, error } = await createAdminClient()
      .from("files")
      .select("file_name, mime_type, size_bytes, storage_key, storage_path")
      .eq("id", id)
      .single();
    if (error || !file) return NextResponse.json({ error: "File not found" }, { status: 404 });

    return await serveStoredFile(request, {
      key: file.storage_key || file.storage_path || "",
      filename: file.file_name,
      mime: file.mime_type,
      size: file.size_bytes,
      disposition: "inline",
      kind: "preview",
      cache: "immutable", // a file's stored object never changes
    });
  } catch (err) {
    return serveError("GET /api/preview/[id]", err, "Preview failed");
  }
}

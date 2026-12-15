import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { serveError, serveStoredFile } from "@/lib/storage/serve";

export const dynamic = "force-dynamic";

/** GET /api/download/:id — download a shared file (streamed through the server). */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    if (!id) return NextResponse.json({ error: "Missing file id" }, { status: 400 });

    const supabase = createAdminClient();
    const { data: file, error } = await supabase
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
      disposition: "attachment",
      kind: "download",
      cache: "immutable",
      // Count only downloads that actually happen.
      onServed: () => supabase.rpc("increment_download_count", { file_id: id }),
    });
  } catch (err) {
    return serveError("GET /api/download/[id]", err, "Download failed");
  }
}

import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/server";
import { driveDb, getAncestors, getItem, linkRootDepth, resolveAccess } from "@/lib/drive/server";
import { serveStoredFile } from "@/lib/storage/serve";

export const dynamic = "force-dynamic";

/**
 * GET /api/drive/download/:id[?inline=1][&token=<share link token>]
 * Streams the file through the server (avoids B2 being blocked on some networks).
 */
export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const token = request.nextUrl.searchParams.get("token");
  const inline = request.nextUrl.searchParams.get("inline") === "1";
  const db = driveDb();

  try {
    let allowed = false;
    if (token) {
      const chain = await getAncestors(db, id);
      allowed = linkRootDepth(chain, token) >= 0 && !chain.some((c) => c.trashed_at);
    }
    if (!allowed) {
      const user = await getSessionUser();
      if (user) allowed = !!(await resolveAccess(db, id, user.id)).role;
    }
    if (!allowed) return NextResponse.json({ error: "File not found" }, { status: 404 });

    const item = await getItem(db, id);
    if (!item || item.type !== "file" || !item.storage_key) {
      return NextResponse.json({ error: "File not found" }, { status: 404 });
    }

    return await serveStoredFile(request, {
      key: item.storage_key,
      filename: item.name,
      mime: item.mime_type,
      size: (item as { size_bytes?: number | null }).size_bytes,
      disposition: inline ? "inline" : "attachment",
      kind: inline ? "preview" : "download",
      cache: "immutable", // an item's stored object never changes
    });
  } catch (err) {
    console.error("GET /api/drive/download/[id]:", err);
    return NextResponse.json({ error: "Download failed" }, { status: 500 });
  }
}

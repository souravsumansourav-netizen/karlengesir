import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/server";
import { driveDb, getAncestors, getItem, linkRootDepth, resolveAccess } from "@/lib/drive/server";
import { getStorageProvider } from "@/lib/storage";
import { formatContentDisposition } from "@/lib/utils";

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

    const provider = getStorageProvider();
    if (provider.getObjectStream) {
      const { stream, contentType, contentLength } = await provider.getObjectStream({ key: item.storage_key });
      if (stream) {
        return new Response(stream, {
          headers: {
            "Content-Type": item.mime_type || contentType || "application/octet-stream",
            "Content-Disposition": formatContentDisposition(inline ? "inline" : "attachment", item.name),
            ...(contentLength ? { "Content-Length": String(contentLength) } : {}),
            "Cache-Control": "private, max-age=600",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }
    }

    const url = await provider.getDownloadUrl({ key: item.storage_key, originalFilename: item.name, expiresInSeconds: 300 });
    return NextResponse.redirect(url, { status: 302 });
  } catch (err) {
    console.error("GET /api/drive/download/[id]:", err);
    return NextResponse.json({ error: "Download failed" }, { status: 500 });
  }
}

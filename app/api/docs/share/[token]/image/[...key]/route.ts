import { NextRequest, NextResponse } from "next/server";
import { db, isShareToken } from "@/lib/docs/server";
import { serveError, serveStoredFile } from "@/lib/storage/serve";

export const dynamic = "force-dynamic";

/**
 * GET /api/docs/share/:token/image/notes-images/… — an image inside a shared doc.
 * Served only if that doc really contains the image, so a link never exposes other images.
 */
export async function GET(request: NextRequest, ctx: { params: Promise<{ token: string; key: string[] }> }) {
  try {
    const { token, key: parts } = await ctx.params;
    const key = Array.isArray(parts) ? parts.join("/") : "";
    if (!isShareToken(token) || !key.startsWith("notes-images/") || key.includes("..")) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    const { data, error } = await db().select("content").eq("share_token", token).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data || !JSON.stringify((data as { content: unknown }).content).includes(`/api/notes/image/${key}`)) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    return await serveStoredFile(request, {
      key,
      filename: key.split("/").pop() || "image.jpg",
      disposition: "inline",
      kind: "preview",
      cache: "immutable",
    });
  } catch (err) {
    return serveError("GET /api/docs/share/:token/image", err, "Failed to load image");
  }
}

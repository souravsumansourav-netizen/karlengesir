import { NextRequest, NextResponse } from "next/server";
import { serveError, serveStoredFile } from "@/lib/storage/serve";

export const dynamic = "force-dynamic";

/** GET /api/notes/image/[...key] — images inside notes (keys are unique, so cached for a year). */
export async function GET(request: NextRequest, context: { params: Promise<{ key: string[] }> }) {
  try {
    const { key: parts } = await context.params;
    const key = Array.isArray(parts) ? parts.join("/") : "";
    if (!key || !key.startsWith("notes-images/") || key.includes("..")) {
      return NextResponse.json({ error: "Invalid image key" }, { status: 400 });
    }
    return await serveStoredFile(request, {
      key,
      filename: key.split("/").pop() || "image.jpg",
      disposition: "inline",
      kind: "preview",
      cache: "immutable",
      publicCache: true,
    });
  } catch (err) {
    return serveError("GET /api/notes/image/[...key]", err, "Failed to load note image");
  }
}

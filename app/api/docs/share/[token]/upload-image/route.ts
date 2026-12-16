import { NextRequest, NextResponse } from "next/server";
import { db, isShareToken } from "@/lib/docs/server";
import { POST as uploadNoteImage } from "@/app/api/notes/upload-image/route";

export const dynamic = "force-dynamic";

/** POST /api/docs/share/:token/upload-image — image upload for people editing through a link. */
export async function POST(request: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  if (!isShareToken(token)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { data } = await db().select("share_mode").eq("share_token", token).maybeSingle();
  if (!data || (data as { share_mode: string }).share_mode !== "edit") {
    return NextResponse.json({ error: "This link can't add images." }, { status: 403 });
  }
  return uploadNoteImage(request); // same checks, size limit and rate limit as note images
}

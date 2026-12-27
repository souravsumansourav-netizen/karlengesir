import { NextRequest, NextResponse } from "next/server";
import { driveDb } from "@/lib/drive/server";
import { serveError, serveStoredFile } from "@/lib/storage/serve";
import { requireTrackerUser } from "@/lib/tracker/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/tracker/inbox/:id/eml → the forwarded email, to read or turn into a task. */
export async function GET(request: NextRequest, ctx: Ctx) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  try {
    const { data } = await driveDb().from("tracker_inbox").select("storage_key, subject").eq("id", id).eq("user_id", auth.userId).maybeSingle();
    if (!data?.storage_key) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const name = `${(data.subject || "email").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 80)}.eml`;
    return await serveStoredFile(request, {
      key: data.storage_key,
      filename: name,
      mime: "message/rfc822",
      disposition: "attachment",
      kind: "download",
      cache: "revalidate",
    });
  } catch (err) {
    return serveError("GET /api/tracker/inbox/[id]/eml", err, "Could not open the email");
  }
}

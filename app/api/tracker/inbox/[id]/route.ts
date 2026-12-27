import { NextRequest, NextResponse } from "next/server";
import { driveDb } from "@/lib/drive/server";
import { getStorageProvider } from "@/lib/storage";
import { requireTrackerUser } from "@/lib/tracker/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const UUID = /^[0-9a-f-]{36}$/i;

/**
 * PATCH /api/tracker/inbox/:id { status: "added", taskId } | { status: "dismissed" }
 * Marks an email handled and removes its stored copy (a task keeps its own copy).
 */
export async function PATCH(request: NextRequest, ctx: Ctx) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });

  try {
    const body = await request.json().catch(() => ({}));
    const status = body.status === "added" || body.status === "dismissed" ? body.status : null;
    if (!status) return NextResponse.json({ error: "Invalid status." }, { status: 400 });
    const taskId = status === "added" && typeof body.taskId === "string" && UUID.test(body.taskId) ? body.taskId : null;

    const db = driveDb();
    const { data: item, error: readErr } = await db.from("tracker_inbox").select("id, storage_key").eq("id", id).eq("user_id", auth.userId).maybeSingle();
    if (readErr) throw new Error(readErr.message);
    if (!item) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const { error } = await db
      .from("tracker_inbox")
      .update({ status, task_id: taskId, storage_key: null, handled_at: new Date().toISOString() })
      .eq("id", id)
      .eq("user_id", auth.userId);
    if (error) throw new Error(error.message);
    if (item.storage_key) await getStorageProvider().deleteObject(item.storage_key).catch(() => {});
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("PATCH /api/tracker/inbox/[id]:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not update" }, { status: 500 });
  }
}

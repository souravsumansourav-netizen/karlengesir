import { NextRequest, NextResponse } from "next/server";
import { driveDb } from "@/lib/drive/server";
import { requireTrackerUser } from "@/lib/tracker/server";

export const dynamic = "force-dynamic";

/** DELETE /api/learning/:id — remove one of your saved links. */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { error } = await driveDb().from("learning_items").delete().eq("id", id).eq("user_id", auth.userId);
  if (error) return NextResponse.json({ error: "Couldn't delete it." }, { status: 500 });
  return NextResponse.json({ ok: true });
}

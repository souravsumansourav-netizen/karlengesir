import { NextRequest, NextResponse } from "next/server";
import { driveDb } from "@/lib/drive/server";
import { requireTrackerUser } from "@/lib/tracker/server";
import { PERSONAL_COLUMNS, isPersonalColor } from "@/lib/tracker/personal";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const isId = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

export async function PATCH(request: NextRequest, ctx: Ctx) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  if (!isId(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = await request.json().catch(() => ({}));
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (typeof body.title === "string") patch.title = body.title.slice(0, 300);
  if (typeof body.body === "string") patch.body = body.body.slice(0, 20000);
  if (isPersonalColor(body.color)) patch.color = body.color;
  if (typeof body.done === "boolean") patch.done_at = body.done ? new Date().toISOString() : null;
  const { data, error } = await driveDb().from("tracker_personal").update(patch).eq("id", id).eq("user_id", auth.userId).select(PERSONAL_COLUMNS).maybeSingle();
  if (error) return NextResponse.json({ error: "Couldn't save." }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(data);
}

export async function DELETE(_request: NextRequest, ctx: Ctx) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  if (!isId(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  await driveDb().from("tracker_personal").delete().eq("id", id).eq("user_id", auth.userId);
  return NextResponse.json({ ok: true });
}

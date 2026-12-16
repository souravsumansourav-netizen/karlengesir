import { NextRequest, NextResponse } from "next/server";
import { db, newShareToken, requireDocsUser } from "@/lib/docs/server";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** POST /api/docs/:id/share { mode: "view" | "edit" } — turns the link on (keeps the same link if already on). */
export async function POST(request: NextRequest, ctx: Ctx) {
  const auth = await requireDocsUser();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  try {
    const body = await request.json().catch(() => ({}));
    const mode = body.mode === "edit" ? "edit" : "view";
    const { data: cur, error: e1 } = await db().select("share_token").eq("id", id).maybeSingle();
    if (e1) throw new Error(e1.message);
    if (!cur) return NextResponse.json({ error: "Doc not found" }, { status: 404 });
    const token = (cur as { share_token: string | null }).share_token || newShareToken();
    const { error } = await db().update({ share_token: token, share_mode: mode }).eq("id", id);
    if (error) throw new Error(error.message);
    return NextResponse.json({ share: { token, mode } });
  } catch (err) {
    console.error("POST /api/docs/:id/share:", err);
    return NextResponse.json({ error: "Could not share the doc" }, { status: 500 });
  }
}

/** DELETE /api/docs/:id/share — the link stops working straight away. */
export async function DELETE(_request: NextRequest, ctx: Ctx) {
  const auth = await requireDocsUser();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  try {
    const { error } = await db().update({ share_token: null, share_mode: "view" }).eq("id", id);
    if (error) throw new Error(error.message);
    return NextResponse.json({ share: null });
  } catch (err) {
    console.error("DELETE /api/docs/:id/share:", err);
    return NextResponse.json({ error: "Could not stop sharing" }, { status: 500 });
  }
}

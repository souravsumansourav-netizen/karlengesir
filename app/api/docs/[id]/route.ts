import { NextRequest, NextResponse } from "next/server";
import { DOC_COLUMNS, db, publicDoc, readDocPatch, requireDocsUser, saveDoc, type DocRow } from "@/lib/docs/server";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };
const isId = (id: string) => /^[0-9a-f-]{36}$/i.test(id);

/** GET /api/docs/:id — the full doc. `?meta=1` returns only its version (cheap check for newer edits). */
export async function GET(request: NextRequest, ctx: Ctx) {
  const auth = await requireDocsUser();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  if (!isId(id)) return NextResponse.json({ error: "Doc not found" }, { status: 404 });
  try {
    const meta = request.nextUrl.searchParams.get("meta") === "1";
    const { data, error } = await db().select(meta ? "version, updated_at" : DOC_COLUMNS).eq("id", id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return NextResponse.json({ error: "Doc not found" }, { status: 404 });
    const headers = { "Cache-Control": "no-store" };
    if (meta) return NextResponse.json(data, { headers });
    return NextResponse.json({ doc: publicDoc(data as unknown as DocRow) }, { headers });
  } catch (err) {
    console.error("GET /api/docs/:id:", err);
    return NextResponse.json({ error: "Could not load the doc" }, { status: 500 });
  }
}

/** PATCH /api/docs/:id { baseVersion, title?, content?, excerpt?, icon?, cover? } — 409 if someone saved first. */
export async function PATCH(request: NextRequest, ctx: Ctx) {
  const auth = await requireDocsUser();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  if (!isId(id)) return NextResponse.json({ error: "Doc not found" }, { status: 404 });
  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const patch = readDocPatch(body, { allowLook: true });
    if (typeof patch === "string") return NextResponse.json({ error: patch }, { status: 400 });
    const saved = await saveDoc({ id }, body.baseVersion, patch);
    if (saved === "missing") return NextResponse.json({ error: "This doc was deleted." }, { status: 404 });
    if (saved === "conflict") return NextResponse.json({ error: "This doc was changed somewhere else.", code: "conflict" }, { status: 409 });
    return NextResponse.json({ version: saved.version, updated_at: saved.updated_at });
  } catch (err) {
    console.error("PATCH /api/docs/:id:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not save" }, { status: 500 });
  }
}

/** DELETE /api/docs/:id — also ends any share link. Images stay (notes may use them too). */
export async function DELETE(_request: NextRequest, ctx: Ctx) {
  const auth = await requireDocsUser();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  if (!isId(id)) return NextResponse.json({ error: "Doc not found" }, { status: 404 });
  try {
    const { error } = await db().delete().eq("id", id);
    if (error) throw new Error(error.message);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("DELETE /api/docs/:id:", err);
    return NextResponse.json({ error: "Could not delete the doc" }, { status: 500 });
  }
}

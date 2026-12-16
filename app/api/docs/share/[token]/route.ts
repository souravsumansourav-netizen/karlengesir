import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/rateLimit";
import { DOC_COLUMNS, db, isShareToken, readDocPatch, saveDoc, sharedDoc, type DocRow } from "@/lib/docs/server";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ token: string }> };
const gone = () => NextResponse.json({ error: "This link doesn't work any more. Ask the owner for a new one." }, { status: 404 });
const ip = (r: NextRequest) => r.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || r.headers.get("x-real-ip") || "0.0.0.0";

/** GET /api/docs/share/:token — the shared doc (public). `?meta=1` → version only. */
export async function GET(request: NextRequest, ctx: Ctx) {
  const { token } = await ctx.params;
  if (!isShareToken(token)) return gone();
  try {
    const meta = request.nextUrl.searchParams.get("meta") === "1";
    const { data, error } = await db().select(meta ? "version, share_mode" : DOC_COLUMNS).eq("share_token", token).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return gone();
    const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
    if (meta) return NextResponse.json(data, { headers });
    return NextResponse.json({ doc: sharedDoc(data as unknown as DocRow) }, { headers });
  } catch (err) {
    console.error("GET /api/docs/share/:token:", err);
    return NextResponse.json({ error: "Could not load the doc" }, { status: 500 });
  }
}

/** PATCH /api/docs/share/:token { baseVersion, title?, content?, excerpt? } — only when the link allows editing. */
export async function PATCH(request: NextRequest, ctx: Ctx) {
  const { token } = await ctx.params;
  if (!isShareToken(token)) return gone();
  const rl = checkRateLimit(`doc-edit:${ip(request)}`);
  if (!rl.success) return NextResponse.json({ error: `Too many saves. Wait ${rl.reset} seconds.` }, { status: 429 });
  try {
    const { data: cur, error: e1 } = await db().select("share_mode").eq("share_token", token).maybeSingle();
    if (e1) throw new Error(e1.message);
    if (!cur) return gone();
    if ((cur as { share_mode: string }).share_mode !== "edit") {
      return NextResponse.json({ error: "This link is view only now.", code: "view_only" }, { status: 403 });
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const patch = readDocPatch(body, { allowLook: false });
    if (typeof patch === "string") return NextResponse.json({ error: patch }, { status: 400 });
    const saved = await saveDoc({ share_token: token }, body.baseVersion, patch);
    if (saved === "missing") return gone();
    if (saved === "conflict") return NextResponse.json({ error: "This doc was changed somewhere else.", code: "conflict" }, { status: 409 });
    return NextResponse.json({ version: saved.version, updated_at: saved.updated_at });
  } catch (err) {
    console.error("PATCH /api/docs/share/:token:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not save" }, { status: 500 });
  }
}

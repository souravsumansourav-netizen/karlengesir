import { NextRequest, NextResponse } from "next/server";
import { displayNames } from "@/lib/tracker/server";
import { DOC_COLUMNS, db, publicDoc, readDocPatch, requireDocsUser, type DocRow } from "@/lib/docs/server";
import type { DocSummary } from "@/lib/docs/types";

export const dynamic = "force-dynamic";

/** GET /api/docs — every doc, newest first (no content). */
export async function GET() {
  const auth = await requireDocsUser();
  if (auth instanceof NextResponse) return auth;
  try {
    const { data, error } = await db()
      .select("id, title, icon, cover, excerpt, updated_at, created_by, share_token, share_mode")
      .order("updated_at", { ascending: false })
      .limit(500);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as (Omit<DocSummary, "shared" | "created_by_name"> & {
      created_by: string | null;
      share_token: string | null;
      share_mode: "view" | "edit";
    })[];
    const names = await displayNames(rows.map((r) => r.created_by).filter((x): x is string => !!x));
    const docs: DocSummary[] = rows.map(({ created_by, share_token, share_mode, ...r }) => ({
      ...r,
      created_by_name: created_by ? names.get(created_by) : undefined,
      shared: share_token ? share_mode : null,
    }));
    return NextResponse.json({ docs }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("GET /api/docs:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not load docs" }, { status: 500 });
  }
}

/** POST /api/docs { title?, content?, excerpt?, icon?, cover?, sourceNote? } */
export async function POST(request: NextRequest) {
  const auth = await requireDocsUser();
  if (auth instanceof NextResponse) return auth;
  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const patch = readDocPatch(body, { allowLook: true });
    if (typeof patch === "string") return NextResponse.json({ error: patch }, { status: 400 });
    const sourceNote = typeof body.sourceNote === "string" && /^[0-9a-f-]{36}$/i.test(body.sourceNote) ? body.sourceNote : null;
    const { data, error } = await db()
      .insert({ ...patch, created_by: auth.userId, source_note: sourceNote })
      .select(DOC_COLUMNS)
      .single();
    if (error) throw new Error(error.message);
    return NextResponse.json({ doc: publicDoc(data as DocRow) }, { status: 201 });
  } catch (err) {
    console.error("POST /api/docs:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not create doc" }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from "next/server";
import { driveDb } from "@/lib/drive/server";
import {
  CATEGORY_COLUMNS,
  cleanColour,
  cleanText,
  getCategory,
  publicCategory,
  requireTrackerUser,
} from "@/lib/tracker/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

async function editable(id: string, userId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const cat = await getCategory(id);
  if (!cat) return null;
  return publicCategory(cat, userId).editable ? cat : false;
}

/** PATCH /api/tracker/categories/:id { name?, color? } */
export async function PATCH(request: NextRequest, ctx: Ctx) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  try {
    const cat = await editable(id, auth.userId);
    if (cat === null) return NextResponse.json({ error: "Category not found" }, { status: 404 });
    if (cat === false) return NextResponse.json({ error: "Built-in categories can't be changed." }, { status: 403 });

    const body = await request.json().catch(() => ({}));
    const patch: Record<string, unknown> = {};
    if ("name" in body) {
      const name = cleanText(body.name, 40).replace(/\s+/g, " ");
      if (!name) return NextResponse.json({ error: "Give the category a name." }, { status: 400 });
      patch.name = name;
    }
    if ("color" in body) {
      const color = cleanColour(body.color);
      if (!color) return NextResponse.json({ error: "Invalid colour." }, { status: 400 });
      patch.color = color;
    }
    if (!Object.keys(patch).length) return NextResponse.json({ error: "Nothing to update." }, { status: 400 });

    const { data, error } = await driveDb().from("tracker_categories").update(patch).eq("id", id).select(CATEGORY_COLUMNS).single();
    if (error) throw new Error(error.message);
    return NextResponse.json({ category: publicCategory(data as Parameters<typeof publicCategory>[0], auth.userId) });
  } catch (err) {
    console.error("PATCH /api/tracker/categories/[id]:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not update the category" }, { status: 500 });
  }
}

/** DELETE /api/tracker/categories/:id — its tasks stay, as Uncategorised (FK on delete set null). */
export async function DELETE(_request: NextRequest, ctx: Ctx) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  try {
    const cat = await editable(id, auth.userId);
    if (cat === null) return NextResponse.json({ error: "Category not found" }, { status: 404 });
    if (cat === false) return NextResponse.json({ error: "Built-in categories can't be removed." }, { status: 403 });
    const { error } = await driveDb().from("tracker_categories").delete().eq("id", id);
    if (error) throw new Error(error.message);
    return NextResponse.json({ deleted: true });
  } catch (err) {
    console.error("DELETE /api/tracker/categories/[id]:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not remove the category" }, { status: 500 });
  }
}

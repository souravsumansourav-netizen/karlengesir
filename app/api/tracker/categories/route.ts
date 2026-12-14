import { NextRequest, NextResponse } from "next/server";
import { driveDb } from "@/lib/drive/server";
import {
  CATEGORY_COLUMNS,
  cleanColour,
  cleanText,
  publicCategory,
  requireTrackerUser,
  visibleCategories,
} from "@/lib/tracker/server";
import { CATEGORY_COLOURS, isSpace } from "@/lib/tracker/types";

export const dynamic = "force-dynamic";

/** GET /api/tracker/categories → built-ins, shared ones and the caller's private ones. */
export async function GET() {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  try {
    const rows = await visibleCategories(auth.userId);
    return NextResponse.json({ categories: rows.map((r) => publicCategory(r, auth.userId)) });
  } catch (err) {
    console.error("GET /api/tracker/categories:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not load categories" }, { status: 500 });
  }
}

/** POST /api/tracker/categories { name, color, space } — space is where it was added (shared or private). */
export async function POST(request: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  try {
    const body = await request.json().catch(() => ({}));
    const name = cleanText(body.name, 40).replace(/\s+/g, " ");
    if (!name) return NextResponse.json({ error: "Give the category a name." }, { status: 400 });
    if (!isSpace(body.space)) return NextResponse.json({ error: "Pick Shared or Private." }, { status: 400 });
    const color = cleanColour(body.color) ?? CATEGORY_COLOURS[0];

    const existing = await visibleCategories(auth.userId);
    const clash = existing.find(
      (c) => c.name.toLowerCase() === name.toLowerCase() && (c.space === "both" || c.space === body.space)
    );
    if (clash) return NextResponse.json({ error: `“${clash.name}” already exists.` }, { status: 409 });
    if (existing.length >= 60) return NextResponse.json({ error: "That's a lot of categories — remove one first." }, { status: 400 });

    const { data, error } = await driveDb()
      .from("tracker_categories")
      .insert({ space: body.space, owner_id: auth.userId, name, color, position: 100 + existing.length })
      .select(CATEGORY_COLUMNS)
      .single();
    if (error) throw new Error(error.message);
    return NextResponse.json({ category: publicCategory(data as Parameters<typeof publicCategory>[0], auth.userId) }, { status: 201 });
  } catch (err) {
    console.error("POST /api/tracker/categories:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not add the category" }, { status: 500 });
  }
}

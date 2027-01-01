import { NextResponse } from "next/server";
import { driveDb } from "@/lib/drive/server";
import { requireTrackerUser } from "@/lib/tracker/server";
import { askJson } from "@/lib/tracker/ai";
import { cleanCategory, userCategories } from "@/lib/learning/analyse";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST /api/learning/categorise → { updated: [{ id, category }] }
 * Gives a category to saved cards that don't have one yet (cards saved before categories existed).
 * One small AI call for up to 40 cards, from their topic, bullets and tools — no transcripts.
 */
export async function POST() {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const db = driveDb();
  const { data, error } = await db
    .from("learning_items")
    .select("id, topic, title, summary, tools")
    .eq("user_id", auth.userId)
    .eq("status", "ready")
    .is("category", null)
    .neq("transcript_source", "screenshot")
    .limit(40);
  if (error) return NextResponse.json({ updated: [] });
  const rows = (data || []) as { id: string; topic: string; title: string; summary: string[]; tools: { name: string }[] }[];
  if (!rows.length) return NextResponse.json({ updated: [] });

  const cats = await userCategories(auth.userId);
  const out = await askJson(
    "Group saved social videos into categories. Reply with JSON only: {\"items\":[{\"n\":<number>,\"category\":\"<1-3 words, Title case, e.g. Video editing, Local AI, Coding, Productivity>\"}]}. " +
      "Use few, broad categories and reuse the same name for similar videos." +
      (cats.length ? ` Reuse these existing categories when they fit: ${cats.join(", ")}.` : ""),
    rows
      .map((r, i) => `${i + 1}. ${r.topic || r.title} — ${(r.summary || []).slice(0, 3).join("; ")}${r.tools?.length ? ` — tools: ${r.tools.map((t) => t.name).join(", ")}` : ""}`)
      .join("\n")
  );
  const list = ((out?.data as { items?: { n?: unknown; category?: unknown }[] } | undefined)?.items || []) as { n?: unknown; category?: unknown }[];
  const updated: { id: string; category: string }[] = [];
  for (const it of list) {
    const row = rows[Number(it.n) - 1];
    const category = cleanCategory(it.category);
    if (!row || !category) continue;
    const { error: e } = await db.from("learning_items").update({ category }).eq("id", row.id).eq("user_id", auth.userId).is("category", null);
    if (!e) updated.push({ id: row.id, category });
  }
  return NextResponse.json({ updated });
}

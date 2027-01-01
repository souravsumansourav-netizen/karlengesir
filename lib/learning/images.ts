import type { SupabaseClient } from "@supabase/supabase-js";
import type { LearningItem } from "./types";

export const LEARNING_BUCKET = "learning";

/** Swap stored screenshot paths for signed links (valid a day) — one storage call for the whole list. */
export async function withImageUrls(db: SupabaseClient, items: LearningItem[]): Promise<LearningItem[]> {
  const paths = [...new Set(items.flatMap((i) => (Array.isArray(i.images) ? i.images : [])))];
  if (!paths.length) return items.map((i) => ({ ...i, images: [] }));
  const { data } = await db.storage.from(LEARNING_BUCKET).createSignedUrls(paths, 60 * 60 * 24);
  const url = new Map<string, string>();
  for (const r of data || []) if (r.path && r.signedUrl) url.set(r.path, r.signedUrl);
  return items.map((i) => ({ ...i, images: (Array.isArray(i.images) ? i.images : []).map((p) => url.get(p)).filter((u): u is string => !!u) }));
}

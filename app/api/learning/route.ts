import { NextRequest, NextResponse } from "next/server";
import { driveDb } from "@/lib/drive/server";
import { requireTrackerUser } from "@/lib/tracker/server";
import { analyse, LearnError } from "@/lib/learning/analyse";
import { withImageUrls } from "@/lib/learning/images";
import { proxiesConfigured, supadataConfigured } from "@/lib/learning/transcript";
import { LEARNING_COLUMNS, SUPADATA_FREE_CREDITS, type LearningItem } from "@/lib/learning/types";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** GET /api/learning → { items, supadata: { configured, used, limit }, proxies } */
export async function GET() {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const db = driveDb();
  const { data, error } = await db.from("learning_items").select(LEARNING_COLUMNS).eq("user_id", auth.userId).order("created_at", { ascending: false }).limit(500);
  if (error) return NextResponse.json({ error: /column/i.test(error.message) ? "Run supabase/learning-categories-screenshots.sql in Supabase." : /relation|does not exist|schema cache/i.test(error.message) ? "Learning isn't set up yet — run supabase/learning.sql." : error.message }, { status: 503 });
  // Supadata credits used this month (everyone's: it's one account).
  const month = new Date();
  month.setUTCDate(1);
  month.setUTCHours(0, 0, 0, 0);
  const { data: used } = await db.from("learning_items").select("supadata_credits").gt("supadata_credits", 0).gte("created_at", month.toISOString()).limit(5000);
  const credits = (used || []).reduce((a: number, r: { supadata_credits: number }) => a + (r.supadata_credits || 0), 0);
  return NextResponse.json({
    items: await withImageUrls(db, (data || []) as LearningItem[]),
    supadata: { configured: supadataConfigured(), used: credits, limit: Number(process.env.SUPADATA_MONTHLY_CREDITS) || SUPADATA_FREE_CREDITS },
    proxies: proxiesConfigured(),
  });
}

/** POST /api/learning { url, note?, retry? } → { item } — saves the link and summarises it now. */
export async function POST(req: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const body = await req.json().catch(() => ({}));
  const url = typeof body.url === "string" ? body.url.trim().slice(0, 2000) : "";
  if (!url) return NextResponse.json({ error: "Paste a link." }, { status: 400 });
  try {
    const item = await analyse(auth.userId, url, { note: typeof body.note === "string" ? body.note : "", retry: body.retry === true });
    const [withUrls] = await withImageUrls(driveDb(), [item]);
    return NextResponse.json({ item: withUrls });
  } catch (e) {
    const status = e instanceof LearnError ? e.status : 500;
    console.error("POST /api/learning:", e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "Couldn't save that link." }, { status });
  }
}

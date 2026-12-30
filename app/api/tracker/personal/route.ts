import { NextRequest, NextResponse } from "next/server";
import { driveDb } from "@/lib/drive/server";
import { requireTrackerUser } from "@/lib/tracker/server";
import { PERSONAL_COLUMNS, isPersonalColor } from "@/lib/tracker/personal";

export const dynamic = "force-dynamic";

/** Personal tasks: private to their owner, separate from every other Tracker list. */
const DAY = 24 * 3_600_000;

export async function GET() {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const db = driveDb();
  // Completed more than 24 hours ago → gone.
  await db.from("tracker_personal").delete().eq("user_id", auth.userId).lt("done_at", new Date(Date.now() - DAY).toISOString());
  const { data, error } = await db.from("tracker_personal").select(PERSONAL_COLUMNS).eq("user_id", auth.userId).order("updated_at", { ascending: false }).limit(500);
  if (error) return NextResponse.json({ error: "Personal tasks aren't set up yet.", items: [] }, { status: 503 });
  return NextResponse.json({ items: data || [] });
}

export async function POST(request: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const body = await request.json().catch(() => ({}));
  const row = {
    user_id: auth.userId,
    title: typeof body.title === "string" ? body.title.slice(0, 300) : "",
    body: typeof body.body === "string" ? body.body.slice(0, 20000) : "",
    color: isPersonalColor(body.color) ? body.color : "blue",
  };
  const { data, error } = await driveDb().from("tracker_personal").insert(row).select(PERSONAL_COLUMNS).single();
  if (error || !data) return NextResponse.json({ error: "Couldn't create it." }, { status: 500 });
  return NextResponse.json(data);
}

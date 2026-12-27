import { NextResponse } from "next/server";
import { driveDb } from "@/lib/drive/server";
import { INBOX_COLUMNS, inboxAddress, inboxConfigured } from "@/lib/tracker/inbox";
import { requireTrackerUser } from "@/lib/tracker/server";

export const dynamic = "force-dynamic";

/** GET /api/tracker/inbox → the caller's forwarded emails waiting to become tasks, and where to forward to. */
export async function GET() {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  try {
    const configured = inboxConfigured();
    if (!configured) return NextResponse.json({ configured, address: null, items: [] });
    const { data, error } = await driveDb()
      .from("tracker_inbox")
      .select(INBOX_COLUMNS)
      .eq("user_id", auth.userId)
      .eq("status", "new")
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw new Error(error.message);
    return NextResponse.json({ configured, address: inboxAddress(), items: data || [] });
  } catch (err) {
    console.error("GET /api/tracker/inbox:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not load the inbox" }, { status: 500 });
  }
}

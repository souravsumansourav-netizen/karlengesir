import { NextResponse, type NextRequest } from "next/server";
import { requireTrackerUser } from "@/lib/tracker/server";
import { sendToUser } from "@/lib/tracker/push";

export const dynamic = "force-dynamic";

/** Sends a sample notification to all of the user's devices. */
export async function POST(req: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  try {
    const r = await sendToUser(
      auth.userId,
      { title: "Tracker reminders are on", body: "You'll get a summary of due tasks every day at 9:30 AM.", url: "/tracker", tag: "test" },
      new URL(req.url).origin
    );
    if (!r.sent) return NextResponse.json({ error: "No device is subscribed. Turn notifications on first." }, { status: 404 });
    return NextResponse.json(r);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Could not send." }, { status: 500 });
  }
}

import { NextResponse, type NextRequest } from "next/server";
import { checkInbox } from "@/lib/tracker/inbox";
import { requireTrackerUser } from "@/lib/tracker/server";

export const dynamic = "force-dynamic";

/** POST /api/tracker/inbox/check → read the mailbox now. */
export async function POST(request: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  try {
    const res = await checkInbox(new URL(request.url).origin, auth.userId);
    return NextResponse.json(res);
  } catch (err) {
    console.error("POST /api/tracker/inbox/check:", err);
    const msg = err instanceof Error ? err.message : "";
    const auth = /auth|credential|password|login/i.test(msg);
    return NextResponse.json(
      { error: auth ? "Couldn't sign in to the inbox Gmail. Check TRACKER_MAIL_USER and the app password." : "Couldn't check the inbox right now." },
      { status: 502 }
    );
  }
}

import { NextResponse, type NextRequest } from "next/server";
import { checkInbox } from "@/lib/tracker/inbox";
import { requireTrackerUser } from "@/lib/tracker/server";

export const dynamic = "force-dynamic";

type ImapError = Error & { code?: string; authenticationFailed?: boolean; responseText?: string; serverResponseCode?: string };

/** A message that says what actually went wrong (never the password). */
function explain(err: unknown): string {
  const e = (err || {}) as ImapError;
  const said = (e.responseText || "").replace(/\s+/g, " ").trim().slice(0, 160);
  if (e.authenticationFailed || e.serverResponseCode === "AUTHENTICATIONFAILED") {
    return (
      `Gmail refused the sign-in${said ? ` (“${said}”)` : ""}. ` +
      "Check TRACKER_MAIL_USER is the full Gmail address and TRACKER_MAIL_APP_PASSWORD is a 16-letter app password " +
      "(not the normal password), with 2-Step Verification on for that account. Then deploy a new revision."
    );
  }
  if (e.code && /ENOTFOUND|ETIMEDOUT|ECONNREFUSED|ECONNRESET|EAI_AGAIN/.test(e.code)) {
    return `Couldn't reach Gmail (${e.code}). Try again in a minute.`;
  }
  if (said) return `Gmail said: “${said}”`;
  const msg = (e.message || "").replace(/\s+/g, " ").trim().slice(0, 160);
  return msg ? `Couldn't check the inbox: ${msg}` : "Couldn't check the inbox right now.";
}

/** POST /api/tracker/inbox/check → read the mailbox now. */
export async function POST(request: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  try {
    const res = await checkInbox(new URL(request.url).origin, auth.userId);
    return NextResponse.json(res);
  } catch (err) {
    const e = (err || {}) as ImapError;
    console.error("POST /api/tracker/inbox/check:", e.message, { code: e.code, serverResponseCode: e.serverResponseCode, responseText: e.responseText }, e.stack);
    return NextResponse.json({ error: explain(err) }, { status: 502 });
  }
}

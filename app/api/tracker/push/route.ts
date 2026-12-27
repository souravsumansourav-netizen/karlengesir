import { NextResponse, type NextRequest } from "next/server";
import { driveDb } from "@/lib/drive/server";
import { requireTrackerUser } from "@/lib/tracker/server";
import { vapidPublicKey } from "@/lib/tracker/push";

export const dynamic = "force-dynamic";

/** The public key the browser needs to subscribe. */
export async function GET() {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const publicKey = vapidPublicKey();
  if (!publicKey) return NextResponse.json({ error: "Notifications aren't set up on the server yet." }, { status: 503 });
  return NextResponse.json({ publicKey });
}

const str = (v: unknown, max: number) => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null);

/** Save (or refresh) this device's subscription for the signed-in user. */
export async function POST(req: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const body = await req.json().catch(() => null);
  const endpoint = str(body?.endpoint, 1000);
  const p256dh = str(body?.keys?.p256dh, 200);
  const key = str(body?.keys?.auth, 100);
  if (!endpoint || !endpoint.startsWith("https://") || !p256dh || !key) {
    return NextResponse.json({ error: "Invalid subscription." }, { status: 400 });
  }
  const { error } = await driveDb()
    .from("tracker_push_subscriptions")
    .upsert(
      {
        user_id: auth.userId,
        endpoint,
        p256dh,
        auth: key,
        user_agent: (req.headers.get("user-agent") || "").slice(0, 300),
        last_seen: new Date().toISOString(),
      },
      { onConflict: "endpoint" }
    );
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

/** Turn notifications off for this device. */
export async function DELETE(req: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const body = await req.json().catch(() => null);
  const endpoint = str(body?.endpoint, 1000);
  if (!endpoint) return NextResponse.json({ error: "Missing endpoint." }, { status: 400 });
  const { error } = await driveDb()
    .from("tracker_push_subscriptions")
    .delete()
    .eq("user_id", auth.userId)
    .eq("endpoint", endpoint);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

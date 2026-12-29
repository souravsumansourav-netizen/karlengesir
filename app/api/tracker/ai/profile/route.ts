import { NextRequest, NextResponse } from "next/server";
import { boardTasks, getProfile, saveProfile } from "@/lib/tracker/ai";
import { requireTrackerUser } from "@/lib/tracker/server";

export const dynamic = "force-dynamic";

/** GET /api/tracker/ai/profile → what the AI knows about how the caller works. */
export async function GET() {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  try {
    return NextResponse.json(await getProfile(auth.userId, await boardTasks(auth.userId)));
  } catch (err) {
    console.error("GET /api/tracker/ai/profile:", err);
    return NextResponse.json({ error: "Couldn't load your profile." }, { status: 500 });
  }
}

/** PUT /api/tracker/ai/profile { profile } saves your own text; { profile: null } goes back to automatic. */
export async function PUT(request: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  try {
    const body = await request.json().catch(() => ({}));
    const text = typeof body.profile === "string" ? body.profile.replace(/\r\n/g, "\n").trim() : null;
    await saveProfile(auth.userId, text || null);
    return NextResponse.json(await getProfile(auth.userId, await boardTasks(auth.userId)));
  } catch (err) {
    console.error("PUT /api/tracker/ai/profile:", err);
    return NextResponse.json({ error: "Couldn't save your profile." }, { status: 500 });
  }
}

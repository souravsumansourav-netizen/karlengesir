import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth/server";
import { driveDb } from "@/lib/drive/server";
import type { DriveMe } from "@/lib/drive/types";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await requireUser();
  if (session instanceof NextResponse) return session;
  const db = driveDb();
  const { user } = session;

  const [{ data: profile }, { data: used }] = await Promise.all([
    db.from("profiles").select("username").eq("id", user.id).maybeSingle(),
    db.rpc("drive_usage", { p_owner: user.id }),
  ]);

  const me: DriveMe = {
    id: user.id,
    email: user.email ?? null,
    username: profile?.username || user.email?.split("@")[0] || "me",
    fullAccess: session.fullAccess,
    usedBytes: Number(used || 0),
  };
  return NextResponse.json(me);
}

import { NextRequest, NextResponse } from "next/server";
import { driveDb } from "@/lib/drive/server";

export const dynamic = "force-dynamic";

const USERNAME_RE = /^[a-z0-9_.]{3,30}$/;

/** GET /api/auth/username?u=name → { available } */
export async function GET(request: NextRequest) {
  const u = (request.nextUrl.searchParams.get("u") || "").trim().toLowerCase();
  if (!USERNAME_RE.test(u)) {
    return NextResponse.json({
      available: false,
      reason: "Use 3–30 characters: letters, numbers, dots or underscores.",
    });
  }
  const { data, error } = await driveDb().from("profiles").select("id").ilike("username", u).maybeSingle();
  if (error) {
    console.error("GET /api/auth/username:", error.message);
    return NextResponse.json({ available: null, reason: null }, { status: 500 });
  }
  return NextResponse.json({ available: !data, reason: data ? "That username is taken." : null });
}

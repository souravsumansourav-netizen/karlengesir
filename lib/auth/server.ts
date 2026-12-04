import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import type { User } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchUser, readSession } from "./edge";

export interface SessionInfo {
  user: User;
}

/**
 * Current signed-in user from the request cookies, or null.
 * Verifies the access token with Supabase Auth via a single fetch (no SDK setup).
 * The middleware refreshes expired tokens before the request reaches a route.
 */
export async function getSessionUser(): Promise<User | null> {
  const session = readSession((await cookies()).getAll());
  if (!session) return null;
  return fetchUser<User>(session.access_token);
}

/** Full access = row in `admins` (home page, Notes Board, Drive and Admin panel). */
export async function hasFullAccess(userId: string): Promise<boolean> {
  const admin = createAdminClient();
  const { data } = await admin.from("admins").select("user_id").eq("user_id", userId).maybeSingle();
  return !!data;
}

/**
 * For API routes: returns the session, or a 401 response to return directly.
 * Usage: const s = await requireUser(); if (s instanceof NextResponse) return s;
 */
export async function requireUser(): Promise<SessionInfo | NextResponse> {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  }
  return { user };
}

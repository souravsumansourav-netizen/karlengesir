import { NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export interface SessionInfo {
  user: User;
  fullAccess: boolean;
}

/** Current signed-in user from the request cookies, or null. */
export async function getSessionUser(): Promise<User | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user ?? null;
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
  return { user, fullAccess: await hasFullAccess(user.id) };
}

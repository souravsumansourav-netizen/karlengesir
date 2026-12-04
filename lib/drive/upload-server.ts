import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { resolveAccess, roleAtLeast } from "./server";

/** Small files go up in one request; their server fallback stays well inside Worker memory. */
export const DRIVE_SINGLE_MAX_BYTES = 8 * 1024 * 1024; // 8 MB

/**
 * Check the user may add files to `parentId` (null = their own My Drive).
 * Returns the owner the new file will belong to, or an error response.
 */
export async function resolveUploadOwner(
  db: SupabaseClient,
  parentId: string | null,
  userId: string
): Promise<{ ownerId: string } | NextResponse> {
  if (!parentId) return { ownerId: userId };
  const access = await resolveAccess(db, parentId, userId);
  const folder = access.chain[0];
  if (!folder || folder.type !== "folder" || folder.trashed_at || !roleAtLeast(access.role, "editor")) {
    return NextResponse.json({ error: "You can't upload to this folder." }, { status: 403 });
  }
  return { ownerId: folder.owner_id };
}

export function storageKeyBelongsTo(key: unknown, ownerId: string): key is string {
  return typeof key === "string" && key.startsWith(`drive/${ownerId}/`) && !key.includes("..");
}

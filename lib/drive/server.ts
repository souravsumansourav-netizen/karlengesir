import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getEnvVar } from "@/lib/env";
import type { Crumb, DriveItem, DriveRole } from "./types";
import { ITEM_COLUMNS } from "./types";

let _db: SupabaseClient | null = null;

/**
 * Untyped service-role client for Drive tables (not in database.types).
 * Created once per Worker isolate and reused — building a client costs CPU.
 */
export function driveDb(): SupabaseClient {
  if (_db) return _db;
  const url = getEnvVar("NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_URL");
  const key = getEnvVar(
    "SUPABASE_SERVICE_ROLE_KEY",
    "SUPABASE_SERVICE_KEY",
    "SUPABASE_SECRET_KEY",
    "SUPABASE_ADMIN_KEY",
    "SERVICE_ROLE_KEY"
  );
  if (!url || !key) throw new Error("Missing Supabase service configuration");
  _db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return _db;
}

export interface AncestorRow {
  id: string;
  name: string;
  parent_id: string | null;
  owner_id: string;
  type: "folder" | "file";
  link_enabled: boolean;
  link_token: string | null;
  trashed_at: string | null;
  depth: number;
}

const ROLE_RANK: Record<DriveRole, number> = { viewer: 1, editor: 2, owner: 3 };

export function roleAtLeast(role: DriveRole | null, needed: DriveRole): boolean {
  return !!role && ROLE_RANK[role] >= ROLE_RANK[needed];
}

export async function getAncestors(db: SupabaseClient, itemId: string): Promise<AncestorRow[]> {
  const { data, error } = await db.rpc("drive_ancestors", { p_item: itemId });
  if (error) throw new Error(error.message);
  return ((data as AncestorRow[]) || []).sort((a, b) => a.depth - b.depth);
}

export interface Access {
  role: DriveRole | null;
  chain: AncestorRow[];
  /** Index in chain (depth) of the topmost ancestor this user can reach — breadcrumbs stop there. */
  topDepth: number;
}

/** Work out what `userId` may do with `itemId` (owner, or shared on the item or any parent). */
export async function resolveAccess(db: SupabaseClient, itemId: string, userId: string): Promise<Access> {
  const chain = await getAncestors(db, itemId);
  if (chain.length === 0) return { role: null, chain, topDepth: 0 };

  if (chain[0].owner_id === userId) {
    return { role: "owner", chain, topDepth: chain.length - 1 };
  }

  const { data: shares } = await db
    .from("drive_shares")
    .select("item_id, role")
    .eq("user_id", userId)
    .in("item_id", chain.map((c) => c.id));

  let role: DriveRole | null = null;
  let topDepth = 0;
  for (const s of (shares as { item_id: string; role: DriveRole }[]) || []) {
    if (!role || ROLE_RANK[s.role] > ROLE_RANK[role]) role = s.role;
    const depth = chain.find((c) => c.id === s.item_id)?.depth ?? 0;
    if (depth > topDepth) topDepth = depth;
  }
  return { role, chain, topDepth };
}

/** Public link access: the token must be enabled on the item or one of its parents. */
export function linkRootDepth(chain: AncestorRow[], token: string): number {
  const hit = chain.find((c) => c.link_enabled && c.link_token === token);
  return hit ? hit.depth : -1;
}

export function crumbsFromChain(chain: AncestorRow[], topDepth: number): Crumb[] {
  return chain
    .filter((c) => c.depth <= topDepth && c.type === "folder")
    .sort((a, b) => b.depth - a.depth)
    .map((c) => ({ id: c.id, name: c.name }));
}

export async function getItem(db: SupabaseClient, id: string): Promise<(DriveItem & { storage_key: string | null }) | null> {
  const { data } = await db
    .from("drive_items")
    .select(`${ITEM_COLUMNS}, storage_key`)
    .eq("id", id)
    .maybeSingle();
  return (data as (DriveItem & { storage_key: string | null }) | null) ?? null;
}

/** Attach owner usernames to a list of items. */
export async function withOwnerNames(db: SupabaseClient, items: DriveItem[]): Promise<DriveItem[]> {
  const ids = Array.from(new Set(items.map((i) => i.owner_id)));
  if (ids.length === 0) return items;
  const { data } = await db.from("profiles").select("id, username").in("id", ids);
  const map = new Map(((data as { id: string; username: string }[]) || []).map((p) => [p.id, p.username]));
  return items.map((i) => ({ ...i, owner_name: map.get(i.owner_id) || "Unknown" }));
}

export function cleanName(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const n = name.replace(/[\u0000-\u001f/\\]/g, "").trim();
  if (!n || n.length > 255 || n === "." || n === "..") return null;
  return n;
}

export function newLinkToken(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 24);
}

/** Strip storage_key before sending to the client. */
export function publicItem<T extends { storage_key?: string | null }>(item: T): Omit<T, "storage_key"> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { storage_key, ...rest } = item;
  return rest;
}

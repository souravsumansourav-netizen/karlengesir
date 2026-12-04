import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth/server";
import {
  cleanName,
  crumbsFromChain,
  driveDb,
  resolveAccess,
  roleAtLeast,
  withOwnerNames,
} from "@/lib/drive/server";
import { ITEM_COLUMNS, type Crumb, type DriveItem, type DriveRole } from "@/lib/drive/types";

export const dynamic = "force-dynamic";

/**
 * GET /api/drive/items?view=my|shared|recent|starred|trash|search&parent=<id>&q=<text>&foldersOnly=1
 */
export async function GET(request: NextRequest) {
  const session = await requireUser();
  if (session instanceof NextResponse) return session;
  const userId = session.user.id;
  const db = driveDb();

  const sp = request.nextUrl.searchParams;
  const view = sp.get("view") || "my";
  const parent = sp.get("parent");
  const q = (sp.get("q") || "").trim();
  const foldersOnly = sp.get("foldersOnly") === "1";

  try {
    let items: DriveItem[] = [];
    let crumbs: Crumb[] = [];
    let role: DriveRole = "owner";
    let folder: DriveItem | null = null;

    if (parent) {
      // Inside a folder (mine or shared with me)
      const access = await resolveAccess(db, parent, userId);
      if (!access.role) return NextResponse.json({ error: "Folder not found" }, { status: 404 });
      const self = access.chain[0];
      if (self.type !== "folder") return NextResponse.json({ error: "Not a folder" }, { status: 400 });
      role = access.role;
      crumbs = crumbsFromChain(access.chain, access.topDepth);

      const { data: f } = await db.from("drive_items").select(ITEM_COLUMNS).eq("id", parent).single();
      folder = f as DriveItem;

      let query = db.from("drive_items").select(ITEM_COLUMNS).eq("parent_id", parent).is("trashed_at", null);
      if (foldersOnly) query = query.eq("type", "folder");
      const { data, error } = await query.order("type", { ascending: false }).order("name");
      if (error) throw error;
      items = (data as DriveItem[]) || [];
    } else if (view === "my") {
      let query = db
        .from("drive_items")
        .select(ITEM_COLUMNS)
        .eq("owner_id", userId)
        .is("parent_id", null)
        .is("trashed_at", null);
      if (foldersOnly) query = query.eq("type", "folder");
      const { data, error } = await query.order("type", { ascending: false }).order("name");
      if (error) throw error;
      items = (data as DriveItem[]) || [];
    } else if (view === "shared") {
      const { data: shares } = await db.from("drive_shares").select("item_id, role").eq("user_id", userId);
      const shareRows = (shares as { item_id: string; role: DriveRole }[]) || [];
      if (shareRows.length) {
        const { data } = await db
          .from("drive_items")
          .select(ITEM_COLUMNS)
          .in("id", shareRows.map((s) => s.item_id))
          .is("trashed_at", null)
          .order("updated_at", { ascending: false });
        const roleMap = new Map(shareRows.map((s) => [s.item_id, s.role]));
        items = ((data as DriveItem[]) || []).map((i) => ({ ...i, role: roleMap.get(i.id) }));
      }
      role = "viewer";
    } else if (view === "recent") {
      const { data } = await db
        .from("drive_items")
        .select(ITEM_COLUMNS)
        .eq("owner_id", userId)
        .eq("type", "file")
        .is("trashed_at", null)
        .order("updated_at", { ascending: false })
        .limit(60);
      items = (data as DriveItem[]) || [];
    } else if (view === "starred") {
      const { data } = await db
        .from("drive_items")
        .select(ITEM_COLUMNS)
        .eq("owner_id", userId)
        .eq("starred", true)
        .is("trashed_at", null)
        .order("type", { ascending: false })
        .order("name");
      items = (data as DriveItem[]) || [];
    } else if (view === "trash") {
      const { data } = await db
        .from("drive_items")
        .select(ITEM_COLUMNS)
        .eq("owner_id", userId)
        .eq("trashed_root", true)
        .order("trashed_at", { ascending: false });
      items = (data as DriveItem[]) || [];
    } else if (view === "search") {
      if (q.length === 0) {
        items = [];
      } else {
        const pattern = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
        const { data: mine } = await db
          .from("drive_items")
          .select(ITEM_COLUMNS)
          .eq("owner_id", userId)
          .is("trashed_at", null)
          .ilike("name", pattern)
          .order("updated_at", { ascending: false })
          .limit(100);
        const { data: shares } = await db.from("drive_shares").select("item_id, role").eq("user_id", userId);
        const shareRows = (shares as { item_id: string; role: DriveRole }[]) || [];
        let shared: DriveItem[] = [];
        if (shareRows.length) {
          const { data } = await db
            .from("drive_items")
            .select(ITEM_COLUMNS)
            .in("id", shareRows.map((s) => s.item_id))
            .is("trashed_at", null)
            .ilike("name", pattern);
          const roleMap = new Map(shareRows.map((s) => [s.item_id, s.role]));
          shared = ((data as DriveItem[]) || []).map((i) => ({ ...i, role: roleMap.get(i.id) }));
        }
        items = [...((mine as DriveItem[]) || []), ...shared];
      }
    } else {
      return NextResponse.json({ error: "Unknown view" }, { status: 400 });
    }

    // Items in a folder inherit the folder's role; own items are "owner".
    items = items.map((i) => ({
      ...i,
      role: i.role ?? (i.owner_id === userId ? "owner" : role),
    }));
    items = await withOwnerNames(db, items);

    return NextResponse.json({ items, crumbs, role, folder });
  } catch (err) {
    console.error("GET /api/drive/items:", err);
    const message = err instanceof Error ? err.message : "Could not load Drive";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/** POST /api/drive/items  { name, parentId }  → create a folder */
export async function POST(request: NextRequest) {
  const session = await requireUser();
  if (session instanceof NextResponse) return session;
  const userId = session.user.id;
  const db = driveDb();

  try {
    const body = await request.json();
    const name = cleanName(body.name);
    if (!name) return NextResponse.json({ error: "Please enter a valid folder name." }, { status: 400 });
    const parentId: string | null = body.parentId || null;

    let ownerId = userId;
    if (parentId) {
      const access = await resolveAccess(db, parentId, userId);
      if (!roleAtLeast(access.role, "editor") || access.chain[0]?.type !== "folder") {
        return NextResponse.json({ error: "You can't add items to this folder." }, { status: 403 });
      }
      ownerId = access.chain[0].owner_id;
    }

    const { data, error } = await db
      .from("drive_items")
      .insert({ owner_id: ownerId, created_by: userId, parent_id: parentId, type: "folder", name })
      .select(ITEM_COLUMNS)
      .single();
    if (error) throw error;

    if (parentId) await db.from("drive_items").update({ updated_at: new Date().toISOString() }).eq("id", parentId);
    return NextResponse.json({ item: data });
  } catch (err) {
    console.error("POST /api/drive/items:", err);
    const message = err instanceof Error ? err.message : "Could not create folder";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

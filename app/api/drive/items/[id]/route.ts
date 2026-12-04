import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth/server";
import {
  cleanName,
  crumbsFromChain,
  driveDb,
  getAncestors,
  getItem,
  publicItem,
  resolveAccess,
  roleAtLeast,
} from "@/lib/drive/server";
import { getStorageProvider } from "@/lib/storage";
import { ITEM_COLUMNS } from "@/lib/drive/types";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/drive/items/:id → item, role and breadcrumbs */
export async function GET(_req: NextRequest, ctx: Ctx) {
  const session = await requireUser();
  if (session instanceof NextResponse) return session;
  const { id } = await ctx.params;
  const db = driveDb();

  const access = await resolveAccess(db, id, session.user.id);
  if (!access.role) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const item = await getItem(db, id);
  if (!item) return NextResponse.json({ error: "Not found" }, { status: 404 });

  return NextResponse.json({
    item: { ...publicItem(item), role: access.role },
    role: access.role,
    crumbs: crumbsFromChain(access.chain, access.topDepth),
  });
}

/**
 * PATCH /api/drive/items/:id
 *   { name }            rename (editor+)
 *   { parentId }        move (owner; null = My Drive)
 *   { starred }         star / unstar (owner)
 *   { trashed: bool }   move to / restore from trash (owner)
 */
export async function PATCH(request: NextRequest, ctx: Ctx) {
  const session = await requireUser();
  if (session instanceof NextResponse) return session;
  const userId = session.user.id;
  const { id } = await ctx.params;
  const db = driveDb();

  try {
    const body = await request.json();
    const access = await resolveAccess(db, id, userId);
    if (!access.role) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const now = new Date().toISOString();

    if ("name" in body) {
      if (!roleAtLeast(access.role, "editor")) {
        return NextResponse.json({ error: "You don't have permission to rename this." }, { status: 403 });
      }
      const name = cleanName(body.name);
      if (!name) return NextResponse.json({ error: "Please enter a valid name." }, { status: 400 });
      await db.from("drive_items").update({ name, updated_at: now }).eq("id", id);
    }

    if ("starred" in body) {
      if (access.role !== "owner") {
        return NextResponse.json({ error: "Only the owner can star this item." }, { status: 403 });
      }
      await db.from("drive_items").update({ starred: !!body.starred }).eq("id", id);
    }

    if ("parentId" in body) {
      if (access.role !== "owner") {
        return NextResponse.json({ error: "Only the owner can move this item." }, { status: 403 });
      }
      const target: string | null = body.parentId || null;
      if (target) {
        if (target === id) return NextResponse.json({ error: "Can't move a folder into itself." }, { status: 400 });
        const targetChain = await getAncestors(db, target);
        const t = targetChain[0];
        if (!t || t.type !== "folder" || t.owner_id !== userId || t.trashed_at) {
          return NextResponse.json({ error: "Choose one of your own folders." }, { status: 400 });
        }
        if (targetChain.some((c) => c.id === id)) {
          return NextResponse.json({ error: "Can't move a folder into one of its own subfolders." }, { status: 400 });
        }
      }
      await db.from("drive_items").update({ parent_id: target, updated_at: now }).eq("id", id);
    }

    if ("trashed" in body) {
      if (access.role !== "owner") {
        return NextResponse.json({ error: "Only the owner can move this to trash." }, { status: 403 });
      }
      const { data: tree, error } = await db.rpc("drive_descendants", { p_item: id });
      if (error) throw error;
      const rows = (tree as { id: string; trashed_at: string | null; depth: number }[]) || [];

      if (body.trashed) {
        const ids = rows.filter((r) => !r.trashed_at).map((r) => r.id);
        if (ids.length) await db.from("drive_items").update({ trashed_at: now }).in("id", ids);
        await db.from("drive_items").update({ trashed_root: true, trashed_at: now }).eq("id", id);
      } else {
        const self = rows.find((r) => r.depth === 0);
        const stamp = self?.trashed_at;
        const ids = rows.filter((r) => r.trashed_at && r.trashed_at === stamp).map((r) => r.id);
        if (ids.length) await db.from("drive_items").update({ trashed_at: null }).in("id", ids);

        // If the original parent is gone or still in trash, restore to My Drive.
        const parent = access.chain.find((c) => c.depth === 1);
        const restoreToRoot = parent ? !!parent.trashed_at : false;
        await db
          .from("drive_items")
          .update({ trashed_root: false, trashed_at: null, ...(restoreToRoot ? { parent_id: null } : {}) })
          .eq("id", id);
      }
    }

    const { data: updated } = await db.from("drive_items").select(ITEM_COLUMNS).eq("id", id).single();
    return NextResponse.json({ item: updated });
  } catch (err) {
    console.error("PATCH /api/drive/items/[id]:", err);
    const message = err instanceof Error ? err.message : "Update failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/** DELETE /api/drive/items/:id → delete forever (owner only), including stored files. */
export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const session = await requireUser();
  if (session instanceof NextResponse) return session;
  const { id } = await ctx.params;
  const db = driveDb();

  try {
    const access = await resolveAccess(db, id, session.user.id);
    if (access.role !== "owner") {
      return NextResponse.json({ error: "Only the owner can delete this forever." }, { status: 403 });
    }

    const { data: tree, error } = await db.rpc("drive_descendants", { p_item: id });
    if (error) throw error;
    const files = ((tree as { type: string; storage_key: string | null }[]) || []).filter(
      (r) => r.type === "file" && r.storage_key
    );

    const provider = getStorageProvider();
    await Promise.allSettled(files.map((f) => provider.deleteObject(f.storage_key as string)));

    const { error: delErr } = await db.from("drive_items").delete().eq("id", id);
    if (delErr) throw delErr;
    return NextResponse.json({ deleted: true });
  } catch (err) {
    console.error("DELETE /api/drive/items/[id]:", err);
    const message = err instanceof Error ? err.message : "Delete failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

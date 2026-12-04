import { NextRequest, NextResponse } from "next/server";
import { crumbsFromChain, driveDb, getAncestors, linkRootDepth, withOwnerNames } from "@/lib/drive/server";
import type { DriveItem } from "@/lib/drive/types";

export const dynamic = "force-dynamic";

const PUBLIC_COLUMNS = "id, owner_id, parent_id, type, name, mime_type, size_bytes, created_at, updated_at";

/**
 * GET /api/drive/public/:token[?folder=<id inside the shared folder>]
 * Anyone with the link can view. No sign-in needed.
 */
export async function GET(request: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const db = driveDb();

  try {
    const { data: root } = await db
      .from("drive_items")
      .select(PUBLIC_COLUMNS)
      .eq("link_token", token)
      .eq("link_enabled", true)
      .is("trashed_at", null)
      .maybeSingle();
    if (!root) return NextResponse.json({ error: "This link doesn't exist or sharing was turned off." }, { status: 404 });

    const folderId = request.nextUrl.searchParams.get("folder") || root.id;
    const chain = await getAncestors(db, folderId);
    const depth = linkRootDepth(chain, token);
    if (depth < 0 || chain.some((c) => c.trashed_at)) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const [current] = await withOwnerNames(db, [
      (await db.from("drive_items").select(PUBLIC_COLUMNS).eq("id", folderId).single()).data as DriveItem,
    ]);

    let items: DriveItem[] = [];
    if (current.type === "folder") {
      const { data } = await db
        .from("drive_items")
        .select(PUBLIC_COLUMNS)
        .eq("parent_id", folderId)
        .is("trashed_at", null)
        .order("type", { ascending: false })
        .order("name");
      items = await withOwnerNames(db, (data as DriveItem[]) || []);
    }

    return NextResponse.json({
      root: { id: root.id, name: root.name, type: root.type },
      current,
      items,
      crumbs: crumbsFromChain(chain, depth),
    });
  } catch (err) {
    console.error("GET /api/drive/public/[token]:", err);
    return NextResponse.json({ error: "Could not open link" }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from "next/server";
import { getSessionUser, hasFullAccess } from "@/lib/auth/server";
import { driveDb } from "@/lib/drive/server";
import { getStorageProvider } from "@/lib/storage";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Delete every file uploaded in a date range, from the Files section, Drive, or both,
 * except the ones the admin chose to keep.
 *
 * GET  ?from=YYYY-MM-DD&to=YYYY-MM-DD&source=files|drive|both  → what would be deleted
 * POST { from, to, source, keepIds: string[], expectedCount }   → delete it
 *
 * Dates are whole days in IST. Drive folders are left in place; only files go.
 * POST recomputes the list on the server and refuses if it no longer matches what the
 * admin reviewed (a file was added or removed in between).
 */

type Source = "files" | "drive" | "both";
const MAX_ITEMS = 2000;

export interface BulkItem {
  id: string;
  source: "files" | "drive";
  name: string;
  size: number;
  createdAt: string;
  where: string;
  mime: string | null;
}

interface Found extends BulkItem {
  storageKey: string | null;
}

async function requireAdmin(): Promise<NextResponse | null> {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  if (!(await hasFullAccess(user.id))) {
    return NextResponse.json({ error: "Admins only." }, { status: 403 });
  }
  return null;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function parseRange(from: unknown, to: unknown): { start: string; end: string } | string {
  if (typeof from !== "string" || typeof to !== "string" || !DAY.test(from) || !DAY.test(to)) {
    return "Pick a start and end date.";
  }
  if (from > to) return "The start date is after the end date.";
  const start = new Date(`${from}T00:00:00+05:30`);
  const end = new Date(`${to}T23:59:59.999+05:30`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return "Those dates aren't valid.";
  return { start: start.toISOString(), end: end.toISOString() };
}

function parseSource(v: unknown): Source | null {
  return v === "files" || v === "drive" || v === "both" ? v : null;
}

async function findItems(start: string, end: string, source: Source): Promise<Found[]> {
  const db = driveDb();
  const out: Found[] = [];

  if (source !== "drive") {
    const { data, error } = await db
      .from("files")
      .select("id, file_name, size_bytes, created_at, mime_type, uploader_name, storage_key, storage_path, subjects(name)")
      .gte("created_at", start)
      .lte("created_at", end)
      .order("created_at", { ascending: false })
      .limit(MAX_ITEMS + 1);
    if (error) throw new Error(error.message);
    for (const f of data ?? []) {
      const subject = (f.subjects as { name?: string } | { name?: string }[] | null);
      const subjectName = Array.isArray(subject) ? subject[0]?.name : subject?.name;
      out.push({
        id: f.id as string,
        source: "files",
        name: f.file_name as string,
        size: Number(f.size_bytes) || 0,
        createdAt: f.created_at as string,
        where: `Files · ${subjectName || "General"}${f.uploader_name ? ` · by ${f.uploader_name}` : ""}`,
        mime: (f.mime_type as string | null) ?? null,
        storageKey: ((f.storage_key || f.storage_path) as string | null) || null,
      });
    }
  }

  if (source !== "files") {
    const { data, error } = await db
      .from("drive_items")
      .select("id, name, size_bytes, created_at, mime_type, owner_id, parent_id, trashed_at, storage_key")
      .eq("type", "file")
      .gte("created_at", start)
      .lte("created_at", end)
      .order("created_at", { ascending: false })
      .limit(MAX_ITEMS + 1);
    if (error) throw new Error(error.message);
    const rows = data ?? [];

    const ownerIds = [...new Set(rows.map((r) => r.owner_id as string))];
    const parentIds = [...new Set(rows.map((r) => r.parent_id as string | null).filter(Boolean))] as string[];
    const [owners, parents] = await Promise.all([
      ownerIds.length ? db.from("profiles").select("id, username, full_name").in("id", ownerIds) : { data: [] },
      parentIds.length ? db.from("drive_items").select("id, name").in("id", parentIds) : { data: [] },
    ]);
    const ownerName = new Map((owners.data ?? []).map((o) => [o.id as string, (o.full_name || o.username) as string]));
    const folderName = new Map((parents.data ?? []).map((p) => [p.id as string, p.name as string]));

    for (const r of rows) {
      const folder = r.parent_id ? folderName.get(r.parent_id as string) || "folder" : "My Drive";
      out.push({
        id: r.id as string,
        source: "drive",
        name: r.name as string,
        size: Number(r.size_bytes) || 0,
        createdAt: r.created_at as string,
        where: `Drive · ${ownerName.get(r.owner_id as string) || "user"} · ${folder}${r.trashed_at ? " (in Trash)" : ""}`,
        mime: (r.mime_type as string | null) ?? null,
        storageKey: (r.storage_key as string | null) || null,
      });
    }
  }

  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

const publicItem = (f: Found): BulkItem => ({
  id: f.id,
  source: f.source,
  name: f.name,
  size: f.size,
  createdAt: f.createdAt,
  where: f.where,
  mime: f.mime,
});

export async function GET(request: NextRequest) {
  const denied = await requireAdmin();
  if (denied) return denied;

  const q = request.nextUrl.searchParams;
  const range = parseRange(q.get("from"), q.get("to"));
  if (typeof range === "string") return NextResponse.json({ error: range }, { status: 400 });
  const source = parseSource(q.get("source"));
  if (!source) return NextResponse.json({ error: "Choose Files, Drive or both." }, { status: 400 });

  try {
    const items = await findItems(range.start, range.end, source);
    if (items.length > MAX_ITEMS) {
      return NextResponse.json(
        { error: `More than ${MAX_ITEMS} files in this range. Pick a shorter range.` },
        { status: 400 }
      );
    }
    return NextResponse.json({ items: items.map(publicItem) });
  } catch (err) {
    console.error("GET /api/admin/bulk-delete:", err);
    return NextResponse.json({ error: "Couldn't search files." }, { status: 500 });
  }
}

/** Run `fn` over `items` with at most `n` running at once. */
async function pool<T>(items: T[], n: number, fn: (item: T) => Promise<void>) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]);
    })
  );
}

export async function POST(request: NextRequest) {
  const denied = await requireAdmin();
  if (denied) return denied;

  try {
    const body = (await request.json().catch(() => ({}))) as {
      from?: unknown;
      to?: unknown;
      source?: unknown;
      keepIds?: unknown;
      expectedCount?: unknown;
    };
    const range = parseRange(body.from, body.to);
    if (typeof range === "string") return NextResponse.json({ error: range }, { status: 400 });
    const source = parseSource(body.source);
    if (!source) return NextResponse.json({ error: "Choose Files, Drive or both." }, { status: 400 });
    const keep = new Set(Array.isArray(body.keepIds) ? body.keepIds.filter((x): x is string => typeof x === "string") : []);

    const found = await findItems(range.start, range.end, source);
    if (found.length > MAX_ITEMS) {
      return NextResponse.json({ error: `More than ${MAX_ITEMS} files in this range. Pick a shorter range.` }, { status: 400 });
    }
    const targets = found.filter((f) => !keep.has(f.id));
    if (typeof body.expectedCount !== "number" || body.expectedCount !== targets.length) {
      return NextResponse.json(
        { error: "Files in this range changed since you searched. Search again and review the list." },
        { status: 409 }
      );
    }
    if (!targets.length) return NextResponse.json({ deleted: 0, failed: 0, freedBytes: 0 });

    // 1. Remove from storage. Only rows whose file is really gone are deleted, so a storage
    //    hiccup never leaves a database row pointing at nothing.
    const storage = getStorageProvider();
    const gone: Found[] = [];
    let failed = 0;
    await pool(targets, 6, async (item) => {
      try {
        if (item.storageKey) await storage.deleteObject(item.storageKey);
        gone.push(item);
      } catch (err) {
        failed++;
        console.warn(`bulk delete: storage delete failed for ${item.source}/${item.id}:`, err);
      }
    });

    // 2. Remove the rows.
    const db = driveDb();
    for (const table of ["files", "drive_items"] as const) {
      const ids = gone.filter((g) => (table === "files" ? g.source === "files" : g.source === "drive")).map((g) => g.id);
      for (let i = 0; i < ids.length; i += 200) {
        const { error } = await db.from(table).delete().in("id", ids.slice(i, i + 200));
        if (error) throw new Error(error.message);
      }
    }

    return NextResponse.json({
      deleted: gone.length,
      failed,
      freedBytes: gone.reduce((a, g) => a + g.size, 0),
    });
  } catch (err) {
    console.error("POST /api/admin/bulk-delete:", err);
    return NextResponse.json({ error: "Delete failed partway. Search again to see what's left." }, { status: 500 });
  }
}

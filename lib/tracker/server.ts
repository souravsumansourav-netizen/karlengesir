import { NextResponse } from "next/server";
import { hasFullAccess, requireUser } from "@/lib/auth/server";
import { driveDb } from "@/lib/drive/server";
import { MAX_MILESTONES, type Milestone, type TaskSpace, type TrackerCategory, type TrackerTask } from "./types";

/** Columns sent to the browser (never the storage key itself). */
export const TASK_COLUMNS =
  "id, owner_id, space, title, description, type, timeline, status, due_date, due_moves, milestones, category_id, gradient, email_key, email_name, email_from, email_date, created_at, updated_at, completed_at";

type Row = Omit<TrackerTask, "has_email" | "owner_name" | "on_board" | "board_count"> & { email_key: string | null };
export type TaskRow = Row;

export function publicTask(row: Row, names?: Map<string, string>, board?: { on: boolean; count: number }): TrackerTask {
  const { email_key, ...rest } = row;
  return {
    ...rest,
    due_moves: rest.due_moves ?? 0,
    on_board: board?.on ?? true,
    board_count: board?.count ?? 0,
    milestones: Array.isArray(rest.milestones) ? rest.milestones : [],
    category_id: rest.category_id ?? null,
    gradient: rest.gradient ?? null,
    has_email: !!email_key,
    owner_name: names?.get(row.owner_id),
  };
}

/**
 * Tracker is for full-access accounts only. The middleware already blocks
 * everyone else; this re-checks so the routes are safe on their own.
 */
export async function requireTrackerUser(): Promise<{ userId: string; email: string | null } | NextResponse> {
  const session = await requireUser();
  if (session instanceof NextResponse) return session;
  if (!(await hasFullAccess(session.user.id))) {
    return NextResponse.json({ error: "Tracker is only available to full-access accounts." }, { status: 403 });
  }
  return { userId: session.user.id, email: session.user.email ?? null };
}

/** A task the user may see: any shared task, or their own. */
export async function getVisibleTask(id: string, userId: string): Promise<Row | null> {
  const { data, error } = await driveDb().from("tracker_tasks").select(TASK_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const row = data as Row;
  return row.space === "shared" || row.owner_id === userId ? row : null;
}

/** Has this person added someone else's shared task to their board? */
export async function onBoard(taskId: string, userId: string): Promise<boolean> {
  const { data } = await driveDb().from("tracker_board").select("task_id").eq("task_id", taskId).eq("user_id", userId).maybeSingle();
  return !!data;
}

/** A task the user may edit and complete: their own, or a shared one they added to their board. */
export async function getEditableTask(id: string, userId: string): Promise<Row | null> {
  const row = await getVisibleTask(id, userId);
  if (!row) return null;
  return row.owner_id === userId || (row.space === "shared" && (await onBoard(id, userId))) ? row : null;
}

/** Everyone who has this task on their board: the owner plus anyone who added it. */
export async function boardPeople(task: { id: string; owner_id: string; space: string }): Promise<string[]> {
  if (task.space !== "shared") return [task.owner_id];
  const { data } = await driveDb().from("tracker_board").select("user_id").eq("task_id", task.id);
  return [...new Set([task.owner_id, ...(data || []).map((r: { user_id: string }) => r.user_id)])];
}

/** Take a task off someone's board, with their Today entry and reminders for it. */
export async function leaveBoard(taskId: string, userIds: string[]) {
  if (!userIds.length) return;
  const db = driveDb();
  await db.from("tracker_board").delete().eq("task_id", taskId).in("user_id", userIds);
  await db.from("tracker_today").delete().eq("task_id", taskId).in("user_id", userIds);
  await db.from("tracker_task_reminders").delete().eq("task_id", taskId).in("user_id", userIds);
}

/** Note what someone did, for their AI profile. Never fails the request. */
export async function logEvent(userId: string, taskId: string | null, kind: "accepted" | "dismissed" | "done" | "due_moved" | "planned" | "unplanned") {
  await driveDb()
    .from("tracker_ai_events")
    .insert({ user_id: userId, task_id: taskId, kind })
    .then(
      () => {},
      () => {}
    );
}

export async function displayNames(ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map();
  const { data } = await driveDb().from("profiles").select("id, username, full_name, email").in("id", unique);
  return new Map(
    (data || []).map((p: { id: string; username: string; full_name: string | null; email: string | null }) => [
      p.id,
      p.full_name || p.username || p.email?.split("@")[0] || "Someone",
    ])
  );
}

export function cleanText(v: unknown, max: number): string {
  return typeof v === "string" ? v.replace(/\r\n/g, "\n").trim().slice(0, max) : "";
}

export function cleanDate(v: unknown): string | null | undefined {
  if (v === null || v === "") return null;
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined;
  return Number.isNaN(Date.parse(v)) ? undefined : v;
}

/** Milestones from the browser: drops blank ones, caps the count and lengths. undefined = invalid. */
export function cleanMilestones(v: unknown): Milestone[] | undefined {
  if (v === null) return [];
  if (!Array.isArray(v)) return undefined;
  const out: Milestone[] = [];
  for (const m of v) {
    if (!m || typeof m !== "object") return undefined;
    const title = cleanText((m as Milestone).title, 200).replace(/\n+/g, " ");
    if (!title) continue;
    const rawId = (m as Milestone).id;
    const id = typeof rawId === "string" && /^[\w-]{1,40}$/.test(rawId) ? rawId : crypto.randomUUID();
    const done = (m as Milestone).done === true;
    const on = (m as Milestone).done_on;
    // Keep the day it was ticked; stamp today (IST) when newly ticked.
    const done_on = !done ? null : typeof on === "string" && /^\d{4}-\d{2}-\d{2}$/.test(on) ? on : todayIST();
    out.push({ id, title, done, done_on });
  }
  return out.length > MAX_MILESTONES ? undefined : out;
}

export const todayIST = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/* ── Categories ── */

export const CATEGORY_COLUMNS = "id, space, owner_id, name, color, position";
type CategoryRow = { id: string; space: "both" | TaskSpace; owner_id: string | null; name: string; color: string; position: number };

export function publicCategory(row: CategoryRow, userId: string): TrackerCategory {
  return {
    id: row.id,
    space: row.space,
    name: row.name,
    color: row.color,
    position: row.position,
    // Built-ins can't be changed; shared ones by anyone with full access; private ones by their creator.
    editable: row.space === "shared" || (row.space === "private" && row.owner_id === userId),
  };
}

/** Categories the caller can see: built-ins, shared ones and their own private ones. */
export async function visibleCategories(userId: string): Promise<CategoryRow[]> {
  const { data, error } = await driveDb()
    .from("tracker_categories")
    .select(CATEGORY_COLUMNS)
    .or(`space.in.(both,shared),owner_id.eq.${userId}`)
    .order("position")
    .order("created_at");
  if (error) throw new Error(error.message);
  return (data || []) as CategoryRow[];
}

export async function getCategory(id: string): Promise<CategoryRow | null> {
  const { data, error } = await driveDb().from("tracker_categories").select(CATEGORY_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as CategoryRow) || null;
}

/**
 * May this person put a task in this category? Built-in and shared categories always;
 * a personal one only if it's theirs (others then see the task as uncategorised).
 */
export function categoryFits(cat: CategoryRow, _space: TaskSpace, userId: string): boolean {
  if (cat.space === "both" || cat.space === "shared") return true;
  return cat.owner_id === userId;
}

export const cleanColour = (v: unknown) => (typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : null);

/** Checks a category id from the browser. null = uncategorised; undefined = not allowed. */
export async function resolveCategory(v: unknown, space: TaskSpace, userId: string): Promise<string | null | undefined> {
  if (v === null || v === "" || v === undefined) return null;
  if (typeof v !== "string" || !/^[0-9a-f-]{36}$/i.test(v)) return undefined;
  const cat = await getCategory(v);
  return cat && categoryFits(cat, space, userId) ? cat.id : undefined;
}

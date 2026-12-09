import { NextResponse } from "next/server";
import { hasFullAccess, requireUser } from "@/lib/auth/server";
import { driveDb } from "@/lib/drive/server";
import { MAX_MILESTONES, type Milestone, type TrackerTask } from "./types";

/** Columns sent to the browser (never the storage key itself). */
export const TASK_COLUMNS =
  "id, owner_id, space, title, description, type, timeline, status, due_date, milestones, email_key, email_name, email_from, email_date, created_at, updated_at, completed_at";

type Row = Omit<TrackerTask, "has_email" | "owner_name"> & { email_key: string | null };

export function publicTask(row: Row, names?: Map<string, string>): TrackerTask {
  const { email_key, ...rest } = row;
  return {
    ...rest,
    milestones: Array.isArray(rest.milestones) ? rest.milestones : [],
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

/** A task the user may see and edit: any shared task, or their own private one. */
export async function getVisibleTask(id: string, userId: string): Promise<Row | null> {
  const { data, error } = await driveDb().from("tracker_tasks").select(TASK_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const row = data as Row;
  return row.space === "shared" || row.owner_id === userId ? row : null;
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
    out.push({ id, title, done: (m as Milestone).done === true });
  }
  return out.length > MAX_MILESTONES ? undefined : out;
}

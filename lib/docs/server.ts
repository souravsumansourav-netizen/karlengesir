import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { hasFullAccess, requireUser } from "@/lib/auth/server";
import { driveDb } from "@/lib/drive/server";
import { COVERS, DOC_MAX_BYTES, type DocFull, type SharedDoc } from "./types";

export const DOC_COLUMNS = "id, title, icon, cover, content, version, share_token, share_mode, created_at, updated_at";

export type DocRow = {
  id: string;
  title: string;
  icon: string | null;
  cover: string | null;
  content: unknown[];
  version: number;
  share_token: string | null;
  share_mode: "view" | "edit";
  created_at: string;
  updated_at: string;
};

export const db = () => driveDb().from("docs");

export function publicDoc(r: DocRow): DocFull {
  return {
    id: r.id,
    title: r.title,
    icon: r.icon,
    cover: r.cover,
    content: Array.isArray(r.content) ? r.content : [],
    version: r.version,
    created_at: r.created_at,
    updated_at: r.updated_at,
    share: r.share_token ? { token: r.share_token, mode: r.share_mode } : null,
  };
}

export function sharedDoc(r: DocRow): SharedDoc {
  return {
    title: r.title,
    icon: r.icon,
    cover: r.cover,
    content: Array.isArray(r.content) ? r.content : [],
    version: r.version,
    updated_at: r.updated_at,
    mode: r.share_mode,
  };
}

/** Docs are for full-access accounts (the middleware checks too). */
export async function requireDocsUser(): Promise<{ userId: string } | NextResponse> {
  const session = await requireUser();
  if (session instanceof NextResponse) return session;
  if (!(await hasFullAccess(session.user.id))) {
    return NextResponse.json({ error: "Docs are only available to full-access accounts." }, { status: 403 });
  }
  return { userId: session.user.id };
}

/** Unguessable link code: 24 random bytes, URL-safe. */
export const newShareToken = () => randomBytes(24).toString("base64url");
export const isShareToken = (t: unknown): t is string => typeof t === "string" && /^[A-Za-z0-9_-]{20,64}$/.test(t);

type Patch = Record<string, unknown>;

/**
 * Checks and collects the editable fields of a save request.
 * Returns the DB patch, or an error message.
 */
export function readDocPatch(body: Record<string, unknown>, opts: { allowLook: boolean }): Patch | string {
  const patch: Patch = {};
  if ("title" in body) {
    if (typeof body.title !== "string") return "Invalid title.";
    patch.title = body.title.replace(/[\r\n]+/g, " ").slice(0, 300);
  }
  if ("content" in body) {
    if (!Array.isArray(body.content)) return "Invalid content.";
    if (JSON.stringify(body.content).length > DOC_MAX_BYTES) return "This doc is too large to save (over 4 MB).";
    patch.content = body.content;
  }
  if ("excerpt" in body) patch.excerpt = typeof body.excerpt === "string" ? body.excerpt.slice(0, 400) : "";
  if (opts.allowLook) {
    if ("icon" in body) {
      if (body.icon !== null && (typeof body.icon !== "string" || body.icon.length > 16)) return "Invalid icon.";
      patch.icon = body.icon || null;
    }
    if ("cover" in body) {
      if (body.cover !== null && !COVERS.some((c) => c.key === body.cover)) return "Unknown cover.";
      patch.cover = body.cover;
    }
  }
  return patch;
}

/**
 * Saves a patch only if nobody else saved in between (optimistic locking on `version`).
 * Returns the saved row, "conflict", or "missing".
 */
export async function saveDoc(
  match: { id?: string; share_token?: string },
  baseVersion: unknown,
  patch: Patch
): Promise<DocRow | "conflict" | "missing"> {
  if (typeof baseVersion !== "number") return "conflict";
  let q = db()
    .update({ ...patch, version: baseVersion + 1, updated_at: new Date().toISOString() })
    .eq("version", baseVersion);
  if (match.id) q = q.eq("id", match.id);
  if (match.share_token) q = q.eq("share_token", match.share_token);
  const { data, error } = await q.select(DOC_COLUMNS).maybeSingle();
  if (error) throw new Error(error.message);
  if (data) return data as DocRow;
  // Nothing updated: either it's gone or someone saved first.
  let exists = db().select("id");
  if (match.id) exists = exists.eq("id", match.id);
  if (match.share_token) exists = exists.eq("share_token", match.share_token);
  const { data: row } = await exists.maybeSingle();
  return row ? "conflict" : "missing";
}

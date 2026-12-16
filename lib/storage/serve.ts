import { createHash } from "node:crypto";
import { driveDb } from "@/lib/drive/server";
import { getEnvVar } from "@/lib/env";
import { formatContentDisposition } from "@/lib/utils";
import { getStorageProvider } from "./index";

/**
 * Serve a stored file to the browser while reading Backblaze B2 as little as possible.
 *
 * B2's free tier has a daily download cap; once it is hit, B2 refuses every read until
 * 00:00 UTC and the whole app loses its files. Every route that streams a stored file goes
 * through here so the same protections apply everywhere:
 *
 *  1. Browser cache. Stored files never change under the same key, so responses carry an
 *     ETag (from the key) and long cache headers. A repeat view costs no B2 read at all:
 *     either the browser uses its copy or we answer 304 Not Modified.
 *  2. Server memory cache. Small files (images, CSVs, emails) are kept in memory, so one
 *     read serves everyone while the instance is warm.
 *  3. Daily budget. Each real B2 read is counted in Supabase (shared by all instances) and
 *     the app stops a little below B2's cap. Thumbnails/previews pause first, so downloads
 *     keep working longest. If B2 says the cap was hit anyway, we stop asking until tomorrow.
 *  4. Clear message. When reads are paused the user sees why and when it comes back,
 *     instead of a bare error that browsers show as "Site wasn't available".
 */

export type ServeKind = "preview" | "download";

export interface ServeOptions {
  key: string;
  filename: string;
  mime?: string | null;
  /** Size from the database, if known: lets the budget refuse a too-large file up front. */
  size?: number | null;
  disposition: "inline" | "attachment";
  /** "preview" reads (thumbnails, inline views) pause before "download" reads. */
  kind: ServeKind;
  /**
   * "immutable": the URL always maps to the same stored object (cache for a year).
   * "revalidate": the URL may point at a new object later (browser checks with us each time;
   * we answer 304 from the ETag without touching B2).
   */
  cache: "immutable" | "revalidate";
  /** Allow shared caches (only for content that is public anyway). */
  publicCache?: boolean;
  /** Runs only when the file is actually sent (e.g. bump a download counter). */
  onServed?: () => unknown;
}

// ---------------------------------------------------------------- budget settings

const MB = 1024 * 1024;
const num = (name: string, fallback: number) => {
  const v = Number(getEnvVar(name));
  return Number.isFinite(v) && v > 0 ? v : fallback;
};
/** Reads from B2 allowed per day; after this the app shows "limit reached". */
const maxReads = () => num("B2_DAILY_READS", 2592);
/** Bytes downloaded from B2 allowed per day (1 GB). */
const maxBytes = () => num("B2_DAILY_BYTES", 1024 * MB);
/** Thumbnails and previews may use this share of the budget; the rest is kept for downloads. */
const PREVIEW_SHARE = 0.4;

// ---------------------------------------------------------------- memory cache

const MEM_ITEM_MAX = 4 * MB;
const CHUNKED_ABOVE = 30 * MB;
const MEM_TOTAL_MAX = 48 * MB;
type MemEntry = { body: Uint8Array; type: string };
const mem = new Map<string, MemEntry>();
let memBytes = 0;

function memGet(key: string): MemEntry | undefined {
  const hit = mem.get(key);
  if (hit) {
    mem.delete(key); // move to the end: most recently used
    mem.set(key, hit);
  }
  return hit;
}

function memPut(key: string, entry: MemEntry) {
  if (entry.body.byteLength > MEM_ITEM_MAX || mem.has(key)) return;
  mem.set(key, entry);
  memBytes += entry.body.byteLength;
  for (const [k, v] of mem) {
    if (memBytes <= MEM_TOTAL_MAX) break;
    mem.delete(k);
    memBytes -= v.body.byteLength;
  }
}

// ---------------------------------------------------------------- daily cap state

/** Start of the next UTC day: when B2 resets its daily caps (5:30 AM IST). */
function nextReset(): Date {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1));
}
let cappedUntil = 0;

type Verdict = "ok" | "paused" | "limit";

async function take(kind: ServeKind, size: number): Promise<Verdict> {
  if (Date.now() < cappedUntil) return "limit";
  try {
    const { data, error } = await driveDb().rpc("storage_read_take", {
      p_kind: kind,
      p_size: Math.max(0, Math.round(size)),
      p_max_reads: Math.round(maxReads()),
      p_max_bytes: Math.round(maxBytes()),
      p_preview_share: PREVIEW_SHARE,
    });
    if (error) throw error;
    return data === "paused" || data === "limit" ? data : "ok";
  } catch (err) {
    // Budget table not set up or Supabase hiccup: don't block files over it.
    console.warn("storage budget check skipped:", err instanceof Error ? err.message : err);
    return "ok";
  }
}

async function markCapped() {
  cappedUntil = nextReset().getTime();
  await Promise.resolve(driveDb().rpc("storage_read_capped")).catch(() => {});
}

const isCapError = (err: unknown) => err instanceof Error && /cap exceeded|caps? & alerts/i.test(err.message);

// ---------------------------------------------------------------- responses

const etagFor = (key: string) => `"${createHash("sha1").update(key).digest("hex").slice(0, 27)}"`;

function cacheHeader(opts: ServeOptions) {
  if (opts.cache === "revalidate") return "private, no-cache";
  return `${opts.publicCache ? "public" : "private"}, max-age=31536000, immutable`;
}

function etagMatches(header: string | null, etag: string) {
  if (!header) return false;
  return header.split(",").some((t) => t.trim().replace(/^W\//, "") === etag || t.trim() === "*");
}

const LIMIT_TEXT = {
  limit: "Today's free file limit is used up",
  paused: "Previews are paused for today to save the free file limit",
};

function blocked(request: Request, opts: ServeOptions, why: "paused" | "limit"): Response {
  const reset = nextReset();
  const retry = Math.max(60, Math.round((reset.getTime() - Date.now()) / 1000));
  const when = "5:30 AM IST";
  const detail =
    why === "paused"
      ? `Downloads still work. Previews come back at ${when}.`
      : `Files can be opened again after ${when}. Nothing is lost.`;
  const base = { "Cache-Control": "no-store", "Retry-After": String(retry) };
  const dest = request.headers.get("sec-fetch-dest") || "";
  const accept = request.headers.get("accept") || "";

  // <img>: a small picture says it instead of a broken-image icon.
  if (dest === "image" || (!dest && accept.startsWith("image/"))) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200"><rect width="320" height="200" fill="#8e8e93" fill-opacity=".14"/><g fill="none" stroke="#8e8e93" stroke-width="6" stroke-linecap="round"><circle cx="160" cy="88" r="26"/><path d="M160 74v15l9 7"/></g><text x="160" y="146" font-family="-apple-system,system-ui,sans-serif" font-size="15" fill="#8e8e93" text-anchor="middle">Preview paused until ${when}</text></svg>`;
    return new Response(svg, { status: 200, headers: { ...base, "Content-Type": "image/svg+xml" } });
  }

  // A link the user clicked (download, open in tab, preview frame): a readable page.
  if (dest === "document" || dest === "iframe" || dest === "frame" || (!dest && accept.includes("text/html"))) {
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${LIMIT_TEXT[why]}</title><style>:root{color-scheme:light dark;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif}body{margin:0;min-height:100vh;display:grid;place-items:center;background:Canvas;color:CanvasText}main{max-width:380px;padding:32px;text-align:center}h1{font-size:22px;letter-spacing:-.01em;margin:16px 0 8px}p{margin:0 0 24px;opacity:.7;line-height:1.5}button{font:inherit;font-weight:600;border:0;border-radius:999px;padding:10px 22px;background:#0a84ff;color:#fff;cursor:pointer}</style></head><body><main><svg width="48" height="48" viewBox="0 0 48 48" fill="none" stroke="#ff9f0a" stroke-width="3.5" stroke-linecap="round"><circle cx="24" cy="24" r="19"/><path d="M24 13v12l8 5"/></svg><h1>${LIMIT_TEXT[why]}</h1><p>${detail}</p>${dest === "iframe" ? "" : `<button onclick="history.length>1?history.back():location.assign('/')">Go back</button>`}</main></body></html>`;
    return new Response(html, { status: 503, headers: { ...base, "Content-Type": "text/html; charset=utf-8" } });
  }

  return Response.json(
    { error: `${LIMIT_TEXT[why]}. ${detail}`, code: "storage_limit", resetsAt: reset.toISOString() },
    { status: 503, headers: base }
  );
}

// ---------------------------------------------------------------- main

export async function serveStoredFile(request: Request, opts: ServeOptions): Promise<Response> {
  const etag = etagFor(opts.key);
  const common: Record<string, string> = {
    ETag: etag,
    "Cache-Control": cacheHeader(opts),
    "X-Content-Type-Options": "nosniff",
  };

  // 1. The browser already has it.
  if (etagMatches(request.headers.get("if-none-match"), etag)) {
    return new Response(null, { status: 304, headers: common });
  }

  const send = (body: BodyInit, type: string, length?: number) => {
    void Promise.resolve()
      .then(() => opts.onServed?.())
      .catch(() => {});
    return new Response(body, {
      headers: {
        ...common,
        "Content-Type": opts.mime || type || "application/octet-stream",
        "Content-Disposition": formatContentDisposition(opts.disposition, opts.filename),
        // Cloud Run rejects HTTP/1 responses over 32 MiB that declare their length;
        // without Content-Length big files are sent in chunks, which has no size limit.
        ...(length != null && length <= CHUNKED_ABOVE ? { "Content-Length": String(length) } : {}),
      },
    });
  };

  // 2. Another request on this instance already read it.
  const hit = memGet(opts.key);
  if (hit) return send(hit.body.slice(), hit.type, hit.body.byteLength);

  // 3. Within today's budget?
  const verdict = await take(opts.kind, opts.size ?? 0);
  if (verdict !== "ok") return blocked(request, opts, verdict);

  const provider = getStorageProvider();
  if (!provider.getObjectStream) throw new Error("Storage provider can't stream files");

  let obj: Awaited<ReturnType<NonNullable<typeof provider.getObjectStream>>>;
  try {
    obj = await provider.getObjectStream({ key: opts.key });
  } catch (err) {
    if (isCapError(err)) {
      await markCapped();
      return blocked(request, opts, "limit");
    }
    throw err;
  }
  if (!obj.stream) throw new Error("File not found in storage");

  // Keep the byte count honest when the database size was missing or wrong.
  const real = obj.contentLength ?? 0;
  const delta = real - Math.max(0, Math.round(opts.size ?? 0));
  if (real && delta) void Promise.resolve(driveDb().rpc("storage_read_bytes", { p_delta: delta })).catch(() => {});

  const type = obj.contentType || "application/octet-stream";
  if (obj.contentLength != null && obj.contentLength <= MEM_ITEM_MAX) {
    const body = new Uint8Array(await new Response(obj.stream).arrayBuffer());
    memPut(opts.key, { body, type });
    return send(body.slice(), type, body.byteLength);
  }
  return send(obj.stream, type, obj.contentLength);
}

/** For error paths in routes: a JSON 500 that doesn't leak storage details. */
export function serveError(where: string, err: unknown, message = "Could not open the file") {
  console.error(`${where}:`, err);
  return Response.json({ error: message }, { status: 500 });
}

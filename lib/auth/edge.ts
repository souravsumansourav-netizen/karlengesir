/**
 * Lightweight Supabase session handling without the Supabase SDK.
 *
 * The SDK is heavy to load and set up on every request, which matters on
 * Cloudflare's free plan (10 ms CPU per request). Everything here is plain cookie
 * parsing plus `fetch` — network waits don't count toward CPU time.
 *
 * Reads and writes the same cookie format as @supabase/ssr
 * (`sb-<ref>-auth-token`, `base64-` prefix, chunked at 3180 chars as `.0`, `.1`, …),
 * so the browser client and server code stay compatible.
 */

export interface EdgeSession {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  [k: string]: unknown;
}

export interface CookieLike {
  name: string;
  value: string;
}

export interface CookieToSet {
  name: string;
  value: string;
  options: { path: string; sameSite: "lax"; httpOnly: boolean; maxAge: number };
}

const BASE64_PREFIX = "base64-";
const CHUNK_SIZE = 3180;
const COOKIE_MAX_AGE = 400 * 24 * 60 * 60;

export function supabaseUrl(): string {
  return process.env.NEXT_PUBLIC_SUPABASE_URL || "";
}

export function supabaseAnonKey(): string {
  return process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
}

export function authCookieName(url = supabaseUrl()): string {
  try {
    return `sb-${new URL(url).hostname.split(".")[0]}-auth-token`;
  } catch {
    return "sb-auth-token";
  }
}

function base64UrlDecode(s: string): string {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function base64UrlEncode(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const isChunkOf = (cookieName: string, key: string) =>
  cookieName === key || new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.(0|[1-9][0-9]*)$`).test(cookieName);

/** Session stored in the auth cookie(s), or null. Does not verify it. */
export function readSession(cookies: CookieLike[], key = authCookieName()): EdgeSession | null {
  const get = (name: string) => cookies.find((c) => c.name === name)?.value;
  let raw = get(key);
  if (!raw) {
    const parts: string[] = [];
    for (let i = 0; ; i++) {
      const v = get(`${key}.${i}`);
      if (!v) break;
      parts.push(v);
    }
    raw = parts.join("");
  }
  if (!raw) return null;
  try {
    const json = raw.startsWith(BASE64_PREFIX) ? base64UrlDecode(raw.slice(BASE64_PREFIX.length)) : raw;
    const s = JSON.parse(json);
    return s && typeof s.access_token === "string" && typeof s.refresh_token === "string" ? s : null;
  } catch {
    return null;
  }
}

/** Unverified JWT claims (for routing decisions only). */
export function jwtClaims(token: string): { sub?: string; exp?: number } | null {
  try {
    return JSON.parse(base64UrlDecode(token.split(".")[1] || ""));
  } catch {
    return null;
  }
}

export function isExpired(session: EdgeSession, skewSeconds = 30): boolean {
  const exp = session.expires_at ?? jwtClaims(session.access_token)?.exp;
  return !exp || exp - skewSeconds < Date.now() / 1000;
}

/** Exchange the refresh token for a new session. */
export async function refreshSession(refreshToken: string): Promise<EdgeSession | null> {
  try {
    const res = await fetch(`${supabaseUrl()}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: { apikey: supabaseAnonKey(), "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
    if (!res.ok) return null;
    const s = await res.json();
    if (!s?.access_token || !s?.refresh_token) return null;
    if (!s.expires_at && s.expires_in) s.expires_at = Math.round(Date.now() / 1000) + Number(s.expires_in);
    return s as EdgeSession;
  } catch {
    return null;
  }
}

/** Cookies to write (and stale chunks to clear) so the browser holds `session`. */
export function sessionCookies(session: EdgeSession, existing: CookieLike[], key = authCookieName()): CookieToSet[] {
  const encoded = BASE64_PREFIX + base64UrlEncode(JSON.stringify(session));
  const chunks =
    encoded.length <= CHUNK_SIZE
      ? [{ name: key, value: encoded }]
      : Array.from({ length: Math.ceil(encoded.length / CHUNK_SIZE) }, (_, i) => ({
          name: `${key}.${i}`,
          value: encoded.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE),
        }));
  const keep = new Set(chunks.map((c) => c.name));
  const base = { path: "/", sameSite: "lax" as const, httpOnly: false };
  return [
    ...existing
      .filter((c) => isChunkOf(c.name, key) && !keep.has(c.name))
      .map((c) => ({ name: c.name, value: "", options: { ...base, maxAge: 0 } })),
    ...chunks.map((c) => ({ ...c, options: { ...base, maxAge: COOKIE_MAX_AGE } })),
  ];
}

/** Verify the access token with Supabase Auth and return the user, or null. */
export async function fetchUser<T = { id: string; email?: string | null }>(accessToken: string): Promise<T | null> {
  try {
    const res = await fetch(`${supabaseUrl()}/auth/v1/user`, {
      headers: { apikey: supabaseAnonKey(), Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;
    const u = await res.json();
    return u?.id ? (u as T) : null;
  } catch {
    return null;
  }
}

/**
 * Is this user a full-access account? Queries `admins` with the user's own token,
 * so PostgREST also verifies the token. Returns null if the token is rejected.
 */
export async function checkAdmin(accessToken: string, userId: string): Promise<boolean | null> {
  try {
    const res = await fetch(
      `${supabaseUrl()}/rest/v1/admins?select=user_id&user_id=eq.${encodeURIComponent(userId)}&limit=1`,
      { headers: { apikey: supabaseAnonKey(), Authorization: `Bearer ${accessToken}` } }
    );
    if (res.status === 401) return null;
    if (!res.ok) return false;
    const rows = await res.json();
    return Array.isArray(rows) && rows.length > 0;
  } catch {
    return false;
  }
}

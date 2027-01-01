import { NextResponse, type NextRequest } from "next/server";
import {
  authCookieName,
  checkAdmin,
  fetchUser,
  isExpired,
  jwtClaims,
  readSession,
  refreshSession,
  sessionCookies,
  type CookieToSet,
} from "@/lib/auth/edge";

/**
 * Access rules
 * - Signed out: only the login/signup pages and public share links (/s/...) are reachable.
 * - Signed in, regular account: Drive only (/drive, its APIs and share links).
 * - Signed in, full-access account (row in `admins`): everything — home, Notes Board, Drive, Admin.
 *
 * Kept deliberately light (no Supabase SDK): Cloudflare's free plan allows 10 ms CPU
 * per request. Network calls (token refresh, admin check) don't count toward that.
 * Drive APIs check the session themselves, so they pass straight through here.
 */

const PUBLIC_PREFIXES = [
  "/login",
  "/signup",
  "/auth/",
  "/s/",
  "/p/", // shared docs (link code checked by the API)
  "/api/docs/share/",
  "/api/auth/",
  "/api/drive/public/",
  "/api/drive/download/", // checks link token or session itself
  // Installable app files
  "/manifest.webmanifest",
  "/sw.js",
  "/offline.html",
  "/api/cron/", // checks CRON_SECRET itself (called by Google Cloud Scheduler)
  "/api/widget/", // read-only phone widget; checks WIDGET_TOKEN itself (404 otherwise)
];

const DRIVE_PREFIXES = [
  "/drive",
  "/api/drive/",
  "/api/upload/proxy-part", // chunk fallback used by Drive uploads
  "/api/upload/abort",
];

const startsWithAny = (path: string, prefixes: string[]) =>
  prefixes.some((p) => path === p || path.startsWith(p.endsWith("/") ? p : `${p}/`));

export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const isApi = pathname.startsWith("/api/");
  const cookieKey = authCookieName();
  const existing = request.cookies.getAll();

  // Session from the cookie; refresh it if the access token has expired.
  let session = readSession(existing, cookieKey);
  let refreshed: CookieToSet[] = [];
  if (session && isExpired(session) && !pathname.startsWith("/auth/")) {
    const next = await refreshSession(session.refresh_token);
    if (next) {
      refreshed = sessionCookies(next, existing, cookieKey);
      session = next;
    } else {
      session = null;
    }
  }
  // Downstream route handlers should see the refreshed cookies too.
  for (const c of refreshed) {
    if (c.options.maxAge === 0) request.cookies.delete(c.name);
    else request.cookies.set(c.name, c.value);
  }

  const withCookies = <T extends NextResponse>(res: T): T => {
    for (const c of refreshed) res.cookies.set(c.name, c.value, c.options);
    return res;
  };
  const pass = () => withCookies(NextResponse.next({ request }));
  const redirect = (to: string) => {
    const url = request.nextUrl.clone();
    const [path, query] = to.split("?");
    url.pathname = path;
    url.search = query ? `?${query}` : "";
    return withCookies(NextResponse.redirect(url));
  };
  const deny = (status: 401 | 403, error: string) => withCookies(NextResponse.json({ error }, { status }));

  const userId = session ? jwtClaims(session.access_token)?.sub ?? null : null;

  // Old admin login now lives at /login
  if (pathname === "/admin/login") return redirect(userId ? "/" : "/login?next=/admin");

  if (startsWithAny(pathname, PUBLIC_PREFIXES)) {
    if (userId && (pathname === "/login" || pathname === "/signup")) {
      const next = request.nextUrl.searchParams.get("next");
      return redirect(next && next.startsWith("/") && !next.startsWith("//") ? next : "/drive");
    }
    return pass();
  }

  if (!session || !userId) {
    if (isApi) return deny(401, "Please sign in.");
    return redirect(`/login?next=${encodeURIComponent(pathname + search)}`);
  }

  if (startsWithAny(pathname, DRIVE_PREFIXES)) {
    // Drive pages only render a shell (data comes from APIs that verify the session);
    // /api/drive/* verify inside the route. The two shared upload helpers don't, so verify here.
    if (pathname.startsWith("/api/upload/") && !(await fetchUser(session.access_token))) {
      return deny(401, "Please sign in.");
    }
    return pass();
  }

  // Everything else needs a full-access account. This query also verifies the token.
  const admin = await checkAdmin(session.access_token, userId);
  if (admin === null) {
    if (isApi) return deny(401, "Please sign in.");
    return redirect(`/login?next=${encodeURIComponent(pathname + search)}`);
  }
  if (!admin) {
    if (isApi) return deny(403, "Your account only has access to Drive.");
    return redirect("/drive");
  }

  return pass();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml)$).*)",
  ],
};

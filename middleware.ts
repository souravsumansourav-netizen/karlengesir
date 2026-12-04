import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Access rules
 * - Signed out: only the login/signup pages and public share links (/s/...) are reachable.
 * - Signed in, regular account: Drive only (/drive, its APIs and share links).
 * - Signed in, full-access account (row in `admins`): everything — home, Notes Board, Drive, Admin.
 */

const PUBLIC_PREFIXES = [
  "/login",
  "/signup",
  "/auth/",
  "/s/",
  "/api/auth/",
  "/api/drive/public/",
  "/api/drive/download/", // checks link token or session itself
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
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname, search } = request.nextUrl;
  const isApi = pathname.startsWith("/api/");

  const redirect = (to: string) => {
    const url = request.nextUrl.clone();
    const [path, query] = to.split("?");
    url.pathname = path;
    url.search = query ? `?${query}` : "";
    const res = NextResponse.redirect(url);
    response.cookies.getAll().forEach((c) => res.cookies.set(c));
    return res;
  };

  // Old admin login now lives at /login
  if (pathname === "/admin/login") return redirect(user ? "/" : "/login?next=/admin");

  if (startsWithAny(pathname, PUBLIC_PREFIXES)) {
    if (user && (pathname === "/login" || pathname === "/signup")) {
      const next = request.nextUrl.searchParams.get("next");
      return redirect(next && next.startsWith("/") && !next.startsWith("//") ? next : "/drive");
    }
    return response;
  }

  if (!user) {
    if (isApi) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
    return redirect(`/login?next=${encodeURIComponent(pathname + search)}`);
  }

  if (startsWithAny(pathname, DRIVE_PREFIXES)) return response;

  // Everything else needs a full-access account.
  const { data: adminRow } = await supabase.from("admins").select("user_id").eq("user_id", user.id).maybeSingle();
  if (!adminRow) {
    if (isApi) return NextResponse.json({ error: "Your account only has access to Drive." }, { status: 403 });
    return redirect("/drive");
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml)$).*)",
  ],
};

"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { useTheme } from "./ThemeProvider";
import { useAdmin } from "@/hooks/useAdmin";
import { createClient } from "@/lib/supabase/client";

/** Pages that render their own chrome (auth screen, Drive, public share links). */
const OWN_CHROME = ["/login", "/signup", "/drive", "/tracker", "/s/", "/p/", "/docs/"];

export function Navbar() {
  const pathname = usePathname() || "/";
  const { theme, toggle } = useTheme();
  const { isAdmin, user } = useAdmin();
  const router = useRouter();
  const [quotaText, setQuotaText] = useState<string | null>(null);

  const hidden = OWN_CHROME.some((p) => pathname === p || pathname.startsWith(p.endsWith("/") ? p : `${p}/`));

  useEffect(() => {
    if (hidden || !isAdmin) return;
    fetch("/api/quota")
      .then((r) => r.json())
      .then((d) => {
        if (!d.error) setQuotaText(`${d.formattedUsed} / ${d.formattedQuota}`);
      })
      .catch(() => {});
  }, [hidden, isAdmin]);

  if (hidden) return null;

  const handleLogout = async () => {
    await createClient().auth.signOut();
    toast.success("Signed out");
    router.replace("/login");
    router.refresh();
  };

  const link = (href: string, label: string) => (
    <Link href={href} className={`nav-link ${pathname === href ? "nav-link--active" : ""}`}>
      {label}
    </Link>
  );

  return (
    <header className="navbar">
      <div className="navbar__inner">
        <Link href="/" className="navbar__brand">
          <span className="navbar__logo">⚡</span>
          <span className="navbar__name">FileShare</span>
        </Link>

        <nav className="navbar__nav">
          {isAdmin && link("/", "Files")}
          {isAdmin && link("/board", "Notes Board")}
          {isAdmin && link("/docs", "Docs")}
          {isAdmin && link("/tracker", "Tracker")}
          {isAdmin && link("/learning", "Learning")}
          {link("/drive", "Drive")}
          {isAdmin && link("/admin", "Admin")}

          {quotaText && (
            <span className="quota-pill" title="Storage quota (Backblaze B2 Free Tier)">
              {quotaText}
            </span>
          )}

          {user && (
            <button type="button" className="btn btn--ghost btn--sm" onClick={handleLogout}>
              Sign out
            </button>
          )}

          <button type="button" className="theme-toggle" onClick={toggle} aria-label="Toggle theme">
            {theme === "dark" ? "☀️" : "🌙"}
          </button>
        </nav>
      </div>
    </header>
  );
}

"use client";

/**
 * FileShare as an installed app (PWA).
 * - Registers the service worker (production only).
 * - When opened from the home screen, shows a floating tab bar: Tracker · Notes · Learning · Files.
 * - In a phone browser, offers to install (Android: real Install button; iPhone: how-to hint).
 * The website itself looks exactly as before.
 */

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { useCurrentTabAction } from "@/lib/app/tabAction";
import "./app-shell.css";

type Tab = { href: string; label: string; match: (p: string) => boolean; icon: (on: boolean) => React.ReactNode };

const TABS: Tab[] = [
  { href: "/tracker", label: "Tracker", match: (p) => p === "/tracker" || p.startsWith("/tracker/"), icon: (on) => <IconTracker on={on} /> },
  { href: "/board", label: "Notes", match: (p) => p === "/board" || p.startsWith("/board/"), icon: (on) => <IconNotes on={on} /> },
  { href: "/learning", label: "Learning", match: (p) => p === "/learning" || p.startsWith("/learning/"), icon: (on) => <IconLearning on={on} /> },
  { href: "/", label: "Files", match: (p) => p === "/", icon: (on) => <IconFiles on={on} /> },
];

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

const DISMISS_KEY = "fs-install-dismissed";
const DISMISS_DAYS = 30;

function useStandalone() {
  const params = useSearchParams();
  const [standalone, setStandalone] = useState(false);
  useEffect(() => {
    // ?app=1 previews the installed look in a normal browser tab (handy for testing).
    if (params.get("app") === "1") sessionStorage.setItem("fs-app-preview", "1");
    if (params.get("app") === "0") sessionStorage.removeItem("fs-app-preview");
    const mq = window.matchMedia("(display-mode: standalone)");
    const read = () =>
      setStandalone(
        mq.matches ||
          (navigator as Navigator & { standalone?: boolean }).standalone === true ||
          sessionStorage.getItem("fs-app-preview") === "1"
      );
    read();
    mq.addEventListener?.("change", read);
    return () => mq.removeEventListener?.("change", read);
  }, [params]);
  return standalone;
}

function Shell() {
  const pathname = usePathname() || "/";
  const params = useSearchParams();
  const standalone = useStandalone();
  const active = TABS.findIndex((t) => t.match(pathname));
  const showBar = standalone && active >= 0;

  /* service worker (production builds only, so local dev never caches) */
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);

  /* reserve room at the bottom for the bar; floating buttons read --tab-offset */
  useEffect(() => {
    const el = document.documentElement;
    el.classList.toggle("has-tabbar", showBar);
    el.classList.toggle("is-app", standalone);
    return () => el.classList.remove("has-tabbar");
  }, [showBar, standalone]);

  /* The bar steps aside while a sheet or full-screen editor is open. */
  const [covered, setCovered] = useState(false);
  useEffect(() => {
    if (!showBar) return;
    let raf = 0;
    // Some sheets stay mounted while closed (moved off-screen or faded out): only count ones you can see.
    const onScreen = (el: Element) => {
      if (el.closest('[aria-hidden="true"], [inert]')) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || r.right <= 1 || r.left >= window.innerWidth - 1 || r.bottom <= 1 || r.top >= window.innerHeight - 1) return false;
      const cs = getComputedStyle(el);
      return cs.visibility !== "hidden" && cs.display !== "none" && Number(cs.opacity) > 0.05;
    };
    const check = () => {
      raf = 0;
      setCovered(Array.from(document.querySelectorAll('[aria-modal="true"], [data-hide-tabbar]')).some(onScreen));
    };
    const later = () => {
      if (!raf) raf = requestAnimationFrame(check);
    };
    const mo = new MutationObserver(later);
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-modal", "data-hide-tabbar", "class", "hidden", "inert", "aria-hidden"] });
    document.addEventListener("transitionend", later, true);
    document.addEventListener("animationend", later, true);
    check();
    return () => {
      mo.disconnect();
      document.removeEventListener("transitionend", later, true);
      document.removeEventListener("animationend", later, true);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [showBar]);

  /* Scrolling down shrinks the bar to icons; scrolling up (or a tap) brings the labels back. */
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    if (!showBar) return;
    const last = new WeakMap<EventTarget, number>();
    const onScroll = (e: Event) => {
      const t = e.target === document ? document.scrollingElement : (e.target as HTMLElement);
      if (!t || !(t instanceof HTMLElement)) return;
      const y = t.scrollTop;
      const prev = last.get(t) ?? y;
      last.set(t, y);
      if (y < 40) setCompact(false);
      else if (y - prev > 6) setCompact(true);
      else if (prev - y > 6) setCompact(false);
    };
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => document.removeEventListener("scroll", onScroll, { capture: true });
  }, [showBar]);
  useEffect(() => setCompact(false), [pathname]);

  useEffect(() => {
    document.documentElement.classList.toggle("tabbar-hidden", showBar && covered);
  }, [showBar, covered]);

  const action = useCurrentTabAction();

  /* install offer */
  const [deferred, setDeferred] = useState<InstallEvent | null>(null);
  const [offer, setOffer] = useState<null | "android" | "ios">(null);
  useEffect(() => {
    if (standalone) return;
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferred(e as InstallEvent);
    };
    const onInstalled = () => {
      setOffer(null);
      setDeferred(null);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, [standalone]);

  useEffect(() => {
    if (standalone || active < 0) {
      setOffer(null);
      return;
    }
    const force = params.get("install");
    let dismissed = false;
    try {
      const at = Number(localStorage.getItem(DISMISS_KEY) || 0);
      dismissed = !!at && Date.now() - at < DISMISS_DAYS * 86400000;
    } catch {
      /* ignore */
    }
    if (dismissed && !force) return;
    const phone = window.matchMedia("(pointer: coarse)").matches;
    const ua = navigator.userAgent;
    const ios = /iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
    const kind = force === "ios" || force === "android" ? force : !phone ? null : deferred ? "android" : ios ? "ios" : null;
    if (!kind) return;
    const id = window.setTimeout(() => setOffer(kind), force ? 300 : 2500);
    return () => window.clearTimeout(id);
  }, [standalone, active, deferred, params]);

  const dismiss = () => {
    setOffer(null);
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      /* ignore */
    }
  };
  const install = async () => {
    if (!deferred) return dismiss();
    await deferred.prompt().catch(() => {});
    const choice = await deferred.userChoice.catch(() => null);
    setDeferred(null);
    if (choice?.outcome === "accepted") setOffer(null);
    else dismiss();
  };

  return (
    <>
      {showBar && <div className={`fs-tabfade ${covered ? "is-off" : ""}`} aria-hidden="true" />}
      {showBar && (
        <div className={`fs-dock ${covered ? "is-hidden" : ""} ${compact ? "is-compact" : ""} ${action ? "has-action" : ""}`} aria-hidden={covered || undefined} onClickCapture={() => compact && setCompact(false)}>
        <nav className="fs-tabbar" aria-label="App" style={{ ["--i" as string]: active }}>
          <span className="fs-tabbar__pill" aria-hidden="true" />
          {TABS.map((t, i) => {
            const on = i === active;
            return (
              <Link
                key={t.href}
                href={t.href}
                className={`fs-tab ${on ? "is-on" : ""}`}
                aria-current={on ? "page" : undefined}
                onClick={(e) => {
                  if (on) {
                    e.preventDefault();
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }
                }}
              >
                {t.icon(on)}
                <span>{t.label}</span>
              </Link>
            );
          })}
        </nav>
        {action && (
          <button type="button" className="fs-tabnew" onClick={action.run} aria-label={action.label} title={action.label}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        )}
        </div>
      )}

      {offer && (
        <aside className="fs-install" role="dialog" aria-label="Install FileShare">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icons/icon-192.png" alt="" width={48} height={48} />
          <div className="fs-install__text">
            <b>Get the FileShare app</b>
            {offer === "android" ? (
              <span>Tracker, Notes and Files on your home screen — full screen, no browser bar.</span>
            ) : (
              <span>
                Tap <IconShare /> <b>Share</b>, then <b>Add to Home Screen</b>.
              </span>
            )}
          </div>
          {offer === "android" ? (
            <button type="button" className="fs-install__go" onClick={install}>
              Install
            </button>
          ) : (
            <button type="button" className="fs-install__go" onClick={dismiss}>
              Got it
            </button>
          )}
          <button type="button" className="fs-install__x" aria-label="Not now" onClick={dismiss}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </aside>
      )}
    </>
  );
}

export function AppShell() {
  // useSearchParams needs a Suspense boundary for static pages.
  return (
    <Suspense fallback={null}>
      <Shell />
    </Suspense>
  );
}

/* ── tab icons: outline when idle, filled when active ── */
function IconTracker({ on }: { on: boolean }) {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3.5" y="3.5" width="17" height="17" rx="5" fill={on ? "currentColor" : "none"} />
      <path d="m7.5 9.2 1.6 1.6 2.9-3" stroke={on ? "var(--fs-tab-cut)" : "currentColor"} />
      <path d="M13.8 9.6h3" stroke={on ? "var(--fs-tab-cut)" : "currentColor"} />
      <path d="m7.5 15.2 1.6 1.6 2.9-3" stroke={on ? "var(--fs-tab-cut)" : "currentColor"} />
      <path d="M13.8 15.6h3" stroke={on ? "var(--fs-tab-cut)" : "currentColor"} />
    </svg>
  );
}
function IconNotes({ on }: { on: boolean }) {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 3.5h14a1.5 1.5 0 0 1 1.5 1.5v9.6L14.6 20.5H5A1.5 1.5 0 0 1 3.5 19V5A1.5 1.5 0 0 1 5 3.5z" fill={on ? "currentColor" : "none"} />
      <path d="M20.5 14.6h-4.4a1.5 1.5 0 0 0-1.5 1.5v4.4" stroke={on ? "var(--fs-tab-cut)" : "currentColor"} />
      <path d="M7.5 8.5h9M7.5 12h6" stroke={on ? "var(--fs-tab-cut)" : "currentColor"} />
    </svg>
  );
}
function IconLearning({ on }: { on: boolean }) {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3.5a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.1v.6h5v-.6c0-.8.4-1.6 1.1-2.1A6 6 0 0 0 12 3.5z" fill={on ? "currentColor" : "none"} />
      <path d="M9.8 20.5h4.4" />
      <path d="M12 7.5v3.2M10.4 9.1h3.2" stroke={on ? "var(--fs-tab-cut)" : "currentColor"} />
    </svg>
  );
}
function IconFiles({ on }: { on: boolean }) {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3.5 7A1.5 1.5 0 0 1 5 5.5h4.2l2 2.2H19A1.5 1.5 0 0 1 20.5 9.2V17A1.5 1.5 0 0 1 19 18.5H5A1.5 1.5 0 0 1 3.5 17z" fill={on ? "currentColor" : "none"} />
      <path d="M3.5 10.2h17" stroke={on ? "var(--fs-tab-cut)" : "currentColor"} />
    </svg>
  );
}
function IconShare() {
  return (
    <svg className="fs-install__share" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3v12M8 7l4-4 4 4" />
      <path d="M7 10H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2h-1" />
    </svg>
  );
}

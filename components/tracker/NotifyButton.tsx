"use client";

import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { IconBell } from "./icons";

type State = "loading" | "unsupported" | "ios-install" | "off" | "on" | "blocked";

function supported() {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

function keyBytes(base64: string): Uint8Array {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function api(method: string, url: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

/** Bell in the Tracker sidebar: turn daily 9:30 AM reminders on/off for this device. */
export function NotifyButton() {
  const [state, setState] = useState<State>("loading");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const key = useRef<string | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      if (!supported()) return setState(isIOS() && !isStandalone() ? "ios-install" : "unsupported");
      // Fetch the server key now, so the click can subscribe straight after the permission prompt.
      api("GET", "/api/tracker/push").then((d) => (key.current = d.publicKey)).catch(() => {});
      if (Notification.permission === "denied") return alive && setState("blocked");
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = await reg?.pushManager.getSubscription();
      if (!alive) return;
      if (sub && Notification.permission === "granted") {
        setState("on");
        // Keep the server copy fresh (and linked to whoever is signed in on this device).
        api("POST", "/api/tracker/push", sub.toJSON()).catch(() => {});
      } else setState("off");
    })().catch(() => alive && setState("off"));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [open]);

  async function enable() {
    setBusy(true);
    try {
      // Ask first, while we're still inside the click (Safari requires this).
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "blocked" : "off");
        toast.error(permission === "denied" ? "Notifications are blocked for this site." : "Notifications weren't allowed.");
        return;
      }
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      const publicKey = key.current ?? (await api("GET", "/api/tracker/push")).publicKey;
      key.current = publicKey;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) as BufferSource }));
      await api("POST", "/api/tracker/push", sub.toJSON());
      setState("on");
      toast.success("Reminders on for this device.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't turn on notifications.");
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await api("DELETE", "/api/tracker/push", { endpoint: sub.endpoint }).catch(() => {});
        await sub.unsubscribe();
      }
      setState("off");
      toast("Reminders off for this device.", { icon: "🔕" });
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    setBusy(true);
    try {
      await api("POST", "/api/tracker/push/test");
      toast.success("Test sent — it should appear in a few seconds.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't send a test.");
    } finally {
      setBusy(false);
    }
  }

  if (state === "loading" || state === "unsupported") return null;

  const status = {
    on: "On for this device",
    off: "Off for this device",
    blocked: "Blocked in browser settings",
    "ios-install": "Needs the Home Screen app",
  }[state];

  return (
    <div className="tk-pop">
      <button
        type="button"
        className={`tk-iconbtn tk-bell${state === "on" ? " is-on" : ""}`}
        aria-label={`Reminders: ${status}`}
        aria-expanded={open}
        title="Deadline reminders"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        <IconBell />
      </button>
      {open && (
        <div className="tk-menu tk-notify" role="dialog" aria-label="Deadline reminders" onClick={(e) => e.stopPropagation()}>
          <div className="tk-notify__head">
            <strong>Deadline reminders</strong>
            <span className={`tk-notify__status is-${state}`}>{status}</span>
          </div>
          <p className="tk-notify__text">
            Every day at <b>9:30 AM</b>, one summary of your tasks that are overdue, due today or due tomorrow.
          </p>

          {state === "off" && (
            <button type="button" className="tk-btn tk-btn--primary tk-notify__btn" disabled={busy} onClick={enable}>
              {busy ? "Turning on…" : "Turn on for this device"}
            </button>
          )}
          {state === "on" && (
            <div className="tk-notify__row">
              <button type="button" className="tk-btn tk-btn--secondary" disabled={busy} onClick={test}>
                Send a test
              </button>
              <button type="button" className="tk-btn tk-btn--plain" disabled={busy} onClick={disable}>
                Turn off
              </button>
            </div>
          )}
          {state === "blocked" && (
            <p className="tk-notify__hint">
              Allow notifications for this site (click the icon next to the address bar → Notifications → Allow), then reload.
            </p>
          )}
          {state === "ios-install" && (
            <p className="tk-notify__hint">
              On iPhone, tap <b>Share → Add to Home Screen</b>, open FileShare from your Home Screen, then turn reminders on here.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

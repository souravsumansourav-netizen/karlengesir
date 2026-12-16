"use client";

import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import {
  getGoogleClientId,
  hasFreshToken,
  isSpreadsheet,
  loadGoogleScript,
  openInGoogleSheets,
} from "@/lib/google/sheets";

type Google = Awaited<ReturnType<typeof loadGoogleScript>>;

/**
 * "Open in Google Sheets" for CSV / Excel files. Renders nothing for other files, or until
 * GOOGLE_CLIENT_ID is set on the server, so it is safe to ship before Google is set up.
 */
export function OpenInSheetsButton({
  url,
  name,
  mime,
  size,
  className = "btn btn--ghost btn--sm",
}: {
  url: string;
  name: string;
  mime?: string | null;
  size?: number | null;
  className?: string;
}) {
  const sheet = isSpreadsheet(name, mime);
  const [ready, setReady] = useState<{ clientId: string; google: Google } | null>(null);
  const [busy, setBusy] = useState(false);

  // Load Google's script ahead of time: the sign-in popup must open directly from the click.
  useEffect(() => {
    if (!sheet) return;
    let alive = true;
    getGoogleClientId().then(async (clientId) => {
      if (!clientId) return;
      const google = await loadGoogleScript().catch(() => null);
      if (alive && google) setReady({ clientId, google });
    });
    return () => {
      alive = false;
    };
  }, [sheet]);

  if (!sheet || !ready) return null;

  const onClick = async () => {
    if (busy) return;
    setBusy(true);
    // With a token already in hand there's no Google popup, so the click can open the tab now.
    const tab = hasFreshToken() ? window.open("", "_blank") : null;
    if (tab) tab.document.title = "Opening in Google Sheets…";
    const id = toast.loading("Opening in Google Sheets…");
    try {
      const link = await openInGoogleSheets({ url, name, mime, size }, ready.google, ready.clientId, tab);
      if (tab) {
        toast.success("Opened in Google Sheets", { id });
      } else {
        // (No "noopener" feature here: with it, window.open always returns null.)
        const opened = window.open(link, "_blank");
        if (opened) {
          opened.opener = null;
          toast.success("Opened in Google Sheets", { id });
        }
        else
          toast.success(
            (t) => (
              <span>
                Your sheet is ready.{" "}
                <a href={link} target="_blank" rel="noopener noreferrer" onClick={() => toast.dismiss(t.id)} style={{ fontWeight: 600, textDecoration: "underline" }}>
                  Open it
                </a>
              </span>
            ),
            { id, duration: 15000 }
          );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't open in Google Sheets", { id });
    } finally {
      setBusy(false);
    }
  };

  return (
    <button type="button" className={className} onClick={onClick} disabled={busy} title={`Open ${name} in Google Sheets (a copy is saved to your Google Drive)`}>
      <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" style={{ marginRight: 6, verticalAlign: "-2px" }}>
        <path fill="#0f9d58" d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6z" />
        <path fill="#87ceac" d="M14 2v6h6z" />
        <path fill="#fff" d="M7 11h10v7H7zm1.5 1.5v1.25h3V12.5zm4.5 0v1.25h3V12.5zm-4.5 2.75v1.25h3v-1.25zm4.5 0v1.25h3v-1.25z" />
      </svg>
      {busy ? "Opening…" : "Google Sheets"}
    </button>
  );
}

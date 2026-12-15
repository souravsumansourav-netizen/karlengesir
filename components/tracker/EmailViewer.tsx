"use client";

import { useEffect, useMemo, useState } from "react";
import { readFullEmail, type FullEmail } from "@/lib/tracker/eml";
import { formatBytes } from "@/lib/utils";
import { IconClose, IconDownload, IconMail } from "./icons";

export type EmailRef =
  | { kind: "file"; file: File }
  | { kind: "task"; taskId: string; name: string };

/** Shows the original email (as received) on top of everything, with a download for Outlook. */
export function EmailViewer({ source, onClose }: { source: EmailRef; onClose: () => void }) {
  const [mail, setMail] = useState<FullEmail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);

  const downloadHref = useMemo(
    () => (source.kind === "task" ? `/api/tracker/tasks/${source.taskId}/email` : URL.createObjectURL(source.file)),
    [source]
  );
  useEffect(() => () => {
    if (source.kind === "file") URL.revokeObjectURL(downloadHref);
  }, [source, downloadHref]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        let blob: Blob;
        if (source.kind === "file") blob = source.file;
        else {
          const res = await fetch(`/api/tracker/tasks/${source.taskId}/email`);
          if (!res.ok) {
            const msg = res.status === 503 ? ((await res.json().catch(() => null)) as { error?: string } | null)?.error : null;
            throw new Error(msg || (res.status === 404 ? "This email is no longer attached." : "Couldn't load the email."));
          }
          blob = await res.blob();
        }
        const m = await readFullEmail(blob);
        if (alive) setMail(m);
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : "Couldn't open the email.");
      }
    })();
    return () => {
      alive = false;
    };
  }, [source]);

  const close = () => {
    if (closing) return;
    setClosing(true);
    window.setTimeout(onClose, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 160);
  };

  useEffect(() => {
    // Capture phase so Esc closes only the viewer, not the task sheet underneath.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        close();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The email's own HTML runs in a sandbox with no scripts and no access to this page.
  const srcDoc = useMemo(() => {
    if (!mail) return "";
    const base =
      '<base target="_blank"><meta name="color-scheme" content="light">' +
      "<style>html,body{margin:0;background:#fff;color:#1d1d1f;font:14px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif}" +
      "body{padding:18px 20px;word-wrap:break-word}img{max-width:100%;height:auto}table{max-width:100%}pre{white-space:pre-wrap;font:inherit;margin:0}</style>";
    if (mail.html) return base + mail.html;
    const esc = mail.text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
    return `${base}<pre>${esc}</pre>`;
  }, [mail]);

  const name = source.kind === "file" ? source.file.name : source.name;
  const when = mail?.date
    ? new Date(mail.date).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
    : null;

  return (
    <div
      className={`tk-scrim tk-scrim--mail${closing ? " is-closing" : ""}`}
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <div className="tk-mail" role="dialog" aria-modal="true" aria-label={mail?.subject || name}>
        <header className="tk-mail__head">
          <span className="tk-email__icon"><IconMail size={16} /></span>
          <div className="tk-mail__title">
            <h2>{mail?.subject || name.replace(/\.eml$/i, "")}</h2>
            {mail && (
              <dl>
                <dt>From</dt><dd>{mail.from || "—"}</dd>
                {mail.to && (<><dt>To</dt><dd>{mail.to}</dd></>)}
                {mail.cc && (<><dt>Cc</dt><dd>{mail.cc}</dd></>)}
                {when && (<><dt>Date</dt><dd>{when}</dd></>)}
              </dl>
            )}
          </div>
          <button type="button" className="tk-iconbtn" onClick={close} aria-label="Close email">
            <IconClose size={16} />
          </button>
        </header>

        {mail && mail.attachments.length > 0 && (
          <div className="tk-mail__atts" aria-label="Attachments in this email">
            {mail.attachments.map((a, i) => (
              <span key={i} className="tk-mail__att" title="Open the email in Outlook to save this attachment">
                📎 {a.name} <small>{formatBytes(a.size, 0)}</small>
              </span>
            ))}
          </div>
        )}

        <div className="tk-mail__body">
          {error ? (
            <p className="tk-mail__msg">{error}</p>
          ) : !mail ? (
            <p className="tk-mail__msg">Opening email…</p>
          ) : (
            <iframe
              title="Email content"
              sandbox="allow-popups allow-popups-to-escape-sandbox"
              srcDoc={srcDoc}
            />
          )}
        </div>

        <footer className="tk-mail__foot">
          <small>{name}</small>
          <a className="tk-btn" href={downloadHref} download={name}>
            <IconDownload /> Open in Outlook
          </a>
        </footer>
      </div>
    </div>
  );
}

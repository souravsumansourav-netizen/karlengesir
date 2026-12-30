"use client";

import { useEffect, useRef, useState } from "react";
import { Clay } from "./Clay";
import { IconClose, IconInbox, IconMail } from "./icons";

export interface InboxItem {
  id: string;
  from_name: string | null;
  from_email: string | null;
  subject: string;
  snippet: string;
  received_at: string | null;
  size: number;
  created_at: string;
}

export interface InboxState {
  configured: boolean;
  address: string | null;
  items: InboxItem[];
}

interface Props {
  state: InboxState | null;
  checking: boolean;
  busyId: string | null;
  onCheck: () => void;
  onAdd: (item: InboxItem) => void;
  /** Let AI read the email and draft the task (title, steps, date) for review. */
  onAddAi?: (item: InboxItem) => void;
  /** Ask AI questions about this email. */
  onAsk?: (item: InboxItem) => void;
  onView: (item: InboxItem) => void;
  onDismiss: (item: InboxItem) => void;
  onImportFile: () => void;
  onClose: () => void;
}

function ago(iso: string | null): string {
  if (!iso) return "";
  const min = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (min < 1) return "Just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

/** Forwarded emails waiting to become tasks. Slides in from the right (a bottom sheet on phones). */
export function InboxPanel({ state, checking, busyId, onCheck, onAdd, onAddAi, onAsk, onView, onDismiss, onImportFile, onClose }: Props) {
  const [closing, setClosing] = useState(false);
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLElement | null>(null);

  const close = () => {
    setClosing(true);
    window.setTimeout(onClose, 260);
  };

  useEffect(() => {
    back.current = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", key);
      back.current?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const copy = async () => {
    if (!state?.address) return;
    try {
      await navigator.clipboard.writeText(state.address);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* ignore */
    }
  };

  const items = state?.items ?? [];
  return (
    <div className={`ib ${closing ? "is-closing" : ""}`} role="dialog" aria-modal="true" aria-label="Inbox">
      <div className="ib-scrim" onClick={close} />
      <div className="ib-box" ref={box} tabIndex={-1}>
        <header className="ib-head">
          <span className="ib-head__icon" aria-hidden="true">
            <IconInbox size={18} />
          </span>
          <h2>
            Inbox {items.length > 0 && <span className="ib-count">{items.length}</span>}
          </h2>
          <button type="button" className="ib-x" onClick={close} aria-label="Close inbox">
            <IconClose size={16} />
          </button>
        </header>

        {state && !state.configured ? (
          <div className="ib-setup">
            <p>
              <b>The email inbox isn&apos;t set up yet.</b> An admin adds the inbox Gmail address and its app password in Cloud Run
              (TRACKER_MAIL_USER and TRACKER_MAIL_APP_PASSWORD).
            </p>
          </div>
        ) : (
          <div className="ib-addr">
            <p className="ib-addr__label">Forward emails to</p>
            <div className="ib-addr__row">
              <code>{state?.address ?? "…"}</code>
              <button type="button" className="ib-pill" onClick={copy} disabled={!state?.address}>
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            <div className="ib-addr__foot">
              <span>Only mail you forward from your own address shows up here. Press Check now after forwarding.</span>
              <button type="button" className={`ib-pill ib-pill--blue ${checking ? "is-busy" : ""}`} onClick={onCheck} disabled={checking || !state}>
                {checking ? <span className="ib-spin" aria-hidden="true" /> : null}
                {checking ? "Checking…" : "Check now"}
              </button>
            </div>
          </div>
        )}

        <div className="ib-list">
          {!state ? (
            <p className="ib-loading">Loading…</p>
          ) : items.length === 0 ? (
            <div className="ib-empty">
              <Clay kind="puff" colour="#c9b8f2" className="ib-empty__mate" />
              <h3>Nothing waiting</h3>
              <p>Forward an email and it lands here, ready to become a task.</p>
            </div>
          ) : (
            items.map((it, i) => (
              <article key={it.id} className={`ib-item ${busyId === it.id ? "is-busy" : ""}`} style={{ ["--i" as string]: Math.min(i, 8) }}>
                <button type="button" className="ib-item__main" onClick={() => onView(it)} title="Read the email">
                  <span className="ib-item__meta">
                    <span className="ib-item__from">{it.from_name || it.from_email || "Forwarded email"}</span>
                    <time>{ago(it.received_at || it.created_at)}</time>
                  </span>
                  <span className="ib-item__subject">{it.subject}</span>
                  {it.snippet && <span className="ib-item__snippet">{it.snippet}</span>}
                </button>
                <div className="ib-item__actions">
                  <button type="button" className="ib-pill ib-pill--blue" onClick={() => onAdd(it)} disabled={busyId === it.id}>
                    Add as task
                  </button>
                  {onAddAi && (
                    <button type="button" className="ib-pill ib-pill--ai" onClick={() => onAddAi(it)} disabled={busyId === it.id} title="AI reads the email and drafts the task for you to check">
                      <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5c.6 4.6 2.9 6.9 7.5 7.5-4.6.6-6.9 2.9-7.5 7.5-.6-4.6-2.9-6.9-7.5-7.5 4.6-.6 6.9-2.9 7.5-7.5Z" fill="currentColor" /></svg>
                      {busyId === it.id ? "Reading…" : "Add with AI"}
                    </button>
                  )}
                  <button type="button" className="ib-pill" onClick={() => onView(it)} disabled={busyId === it.id}>
                    Read
                  </button>
                  {onAsk && (
                    <button type="button" className="ib-pill" onClick={() => onAsk(it)} disabled={busyId === it.id} title="Ask AI about this email">
                      ✦ Ask
                    </button>
                  )}
                  <span className="tk-grow" />
                  <button type="button" className="ib-pill ib-pill--quiet" onClick={() => onDismiss(it)} disabled={busyId === it.id}>
                    Dismiss
                  </button>
                </div>
              </article>
            ))
          )}
        </div>

        <footer className="ib-foot">
          <button type="button" className="ib-link" onClick={onImportFile}>
            <IconMail size={14} /> Import a saved .eml file instead
          </button>
        </footer>
      </div>
    </div>
  );
}

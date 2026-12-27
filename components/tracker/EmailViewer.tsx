"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { readFullEmail, type EmailAttachment, type FullEmail } from "@/lib/tracker/eml";
import { formatBytes } from "@/lib/utils";
import { IconClose, IconDownload } from "./icons";

export type EmailRef =
  | { kind: "file"; file: File; inboxId?: string }
  | { kind: "task"; taskId: string; name: string };

interface ReplyInfo {
  available: boolean;
  to?: { name: string; email: string } | null;
  subject?: string;
  from?: string | null;
  replyTo?: string | null;
}

/* ── little helpers ── */
const nameOf = (from: string) => from.replace(/<[^>]*>/g, "").replace(/["']/g, "").trim() || from.replace(/[<>]/g, "");
const addrOf = (from: string) => /<([^>]+)>/.exec(from)?.[1] || (/\S+@\S+/.exec(from)?.[0] ?? "");
const initials = (s: string) =>
  s
    .replace(/@.*/, "")
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";
const HUES = [212, 262, 330, 22, 150, 190, 290, 38];
const hueOf = (s: string) => HUES[[...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % HUES.length];

function fileKind(a: EmailAttachment): { label: string; tone: string } {
  const ext = (/\.([a-z0-9]{1,5})$/i.exec(a.name)?.[1] || "").toLowerCase();
  if (a.type.startsWith("image/")) return { label: "IMG", tone: "img" };
  if (ext === "pdf") return { label: "PDF", tone: "pdf" };
  if (["xls", "xlsx", "csv"].includes(ext)) return { label: ext === "csv" ? "CSV" : "XLS", tone: "xls" };
  if (["doc", "docx"].includes(ext)) return { label: "DOC", tone: "doc" };
  if (["ppt", "pptx"].includes(ext)) return { label: "PPT", tone: "ppt" };
  if (["zip", "rar", "7z"].includes(ext)) return { label: "ZIP", tone: "zip" };
  return { label: (ext || "FILE").slice(0, 4).toUpperCase(), tone: "file" };
}

function Attachment({ a }: { a: EmailAttachment }) {
  const k = fileKind(a);
  const [thumb, setThumb] = useState<string | null>(null);
  useEffect(() => {
    if (k.tone !== "img" || a.size > 8 * 1024 * 1024) return;
    const url = URL.createObjectURL(a.blob());
    setThumb(url);
    return () => URL.revokeObjectURL(url);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a]);
  const save = () => {
    const url = URL.createObjectURL(a.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = a.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  };
  return (
    <button type="button" className="mv-att" onClick={save} title={`Download ${a.name}`}>
      <span className={`mv-att__icon mv-att__icon--${k.tone}`} aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element -- a local blob preview, nothing to optimise */}
        {thumb ? <img src={thumb} alt="" /> : k.label}
      </span>
      <span className="mv-att__text">
        <span className="mv-att__name">{a.name}</span>
        <span className="mv-att__size">{formatBytes(a.size, 0)}</span>
      </span>
      <span className="mv-att__dl" aria-hidden="true">
        <IconDownload size={14} />
      </span>
    </button>
  );
}

function IconReply({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </svg>
  );
}
function IconSend({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M3.4 20.4 21 12 3.4 3.6 3.4 10l12.6 2-12.6 2z" />
    </svg>
  );
}

/** The original email, laid out like a mail app: sender, subject, attachments, message, and a reply. */
export function EmailViewer({ source, onClose }: { source: EmailRef; onClose: () => void }) {
  const [mail, setMail] = useState<FullEmail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const [reply, setReply] = useState<ReplyInfo | null>(null);
  const [composing, setComposing] = useState(false);
  const [draft, setDraft] = useState("");
  const [copy, setCopy] = useState(true);
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  const name = source.kind === "file" ? source.file.name : source.name;
  const replyQuery = source.kind === "task" ? `task=${source.taskId}` : source.inboxId ? `inbox=${source.inboxId}` : null;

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
    if (replyQuery) {
      fetch(`/api/tracker/mail/reply?${replyQuery}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d: ReplyInfo | null) => alive && d && setReply(d))
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, [source, replyQuery]);

  const close = () => {
    if (closing) return;
    if (composing && draft.trim() && !window.confirm("Discard this reply?")) return;
    setClosing(true);
    window.setTimeout(onClose, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 220);
  };

  useEffect(() => {
    // Capture phase so Esc closes only the viewer, not the task sheet underneath.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (composing && !draft.trim()) setComposing(false);
        else close();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [composing, draft, closing]);

  useEffect(() => {
    if (composing) window.setTimeout(() => textRef.current?.focus(), 240);
  }, [composing]);

  const send = async () => {
    if (!replyQuery || !draft.trim() || sending) return;
    setSending(true);
    try {
      const body = source.kind === "task" ? { task: source.taskId } : { inbox: (source as { inboxId?: string }).inboxId };
      const res = await fetch("/api/tracker/mail/reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, body: draft, copy }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string; to?: { name: string; email: string } };
      if (!res.ok) throw new Error(d.error || "Couldn't send the reply.");
      const who = d.to?.name || d.to?.email || "them";
      setSentTo(who);
      setDraft("");
      window.setTimeout(() => {
        setComposing(false);
        setSentTo(null);
      }, 1500);
      toast.success(`Reply sent to ${who}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't send the reply.");
    } finally {
      setSending(false);
    }
  };

  // The email's own HTML runs in a sandbox with no scripts and no access to this page.
  const srcDoc = useMemo(() => {
    if (!mail) return "";
    const base =
      '<base target="_blank"><meta name="color-scheme" content="light">' +
      "<style>html,body{margin:0;background:#fff;color:#1d1d1f;font:15px/1.55 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;-webkit-font-smoothing:antialiased}" +
      "body{padding:22px 26px 30px;word-wrap:break-word}img{max-width:100%;height:auto}table{max-width:100%}pre{white-space:pre-wrap;font:inherit;margin:0}a{color:#0066cc}blockquote{margin:8px 0;padding-left:12px;border-left:3px solid #d2d2d7;color:#424245}</style>";
    if (mail.html) return base + mail.html;
    const esc = mail.text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
    return `${base}<pre>${esc}</pre>`;
  }, [mail]);

  const sender = mail ? nameOf(mail.from) || "Unknown sender" : "";
  const senderAddr = mail ? addrOf(mail.from) : "";
  const when = mail?.date
    ? new Date(mail.date).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })
    : null;
  const canReply = !!reply?.available && !!reply.to;

  return (
    <div className={`mv ${closing ? "is-closing" : ""}`} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="mv-box" role="dialog" aria-modal="true" aria-label={mail?.subject || name}>
        <div className="mv-bar">
          <button type="button" className="mv-tool" onClick={close} aria-label="Close email">
            <IconClose size={15} />
          </button>
          <span className="tk-grow" />
          <a className="mv-tool" href={downloadHref} download={name} title="Download the original (.eml) to open in Outlook or Mail" aria-label="Download original email">
            <IconDownload size={15} />
          </a>
          {canReply && (
            <button type="button" className={`mv-tool mv-tool--reply ${composing ? "is-on" : ""}`} onClick={() => setComposing((v) => !v)} aria-expanded={composing}>
              <IconReply size={15} /> <span>Reply</span>
            </button>
          )}
        </div>

        <div className="mv-scroll">
          {error ? (
            <p className="mv-msg">{error}</p>
          ) : !mail ? (
            <div className="mv-skel" aria-label="Opening email">
              <i />
              <i />
              <i />
            </div>
          ) : (
            <>
              <header className="mv-head">
                <span className="mv-avatar" style={{ ["--h" as string]: hueOf(sender) }} aria-hidden="true">
                  {initials(sender)}
                </span>
                <div className="mv-who">
                  <div className="mv-who__top">
                    <span className="mv-who__name">{sender}</span>
                    {when && <time>{when}</time>}
                  </div>
                  {senderAddr && senderAddr !== sender && <div className="mv-who__addr">{senderAddr}</div>}
                  {mail.to && (
                    <div className="mv-who__line">
                      <span>To:</span> {mail.to}
                    </div>
                  )}
                  {mail.cc && (
                    <div className="mv-who__line">
                      <span>Cc:</span> {mail.cc}
                    </div>
                  )}
                </div>
              </header>
              <h2 className="mv-subject">{mail.subject || name.replace(/\.eml$/i, "")}</h2>

              {mail.attachments.length > 0 && (
                <section className="mv-atts" aria-label={`${mail.attachments.length} attachments`}>
                  <p className="mv-atts__label">
                    {mail.attachments.length} {mail.attachments.length === 1 ? "attachment" : "attachments"}
                  </p>
                  <div className="mv-atts__row">
                    {mail.attachments.map((a, i) => (
                      <Attachment key={`${a.name}-${i}`} a={a} />
                    ))}
                  </div>
                </section>
              )}

              <div className="mv-body">
                <iframe title="Email content" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={srcDoc} />
              </div>
            </>
          )}
        </div>

        {composing && canReply && (
          <section className={`mv-compose ${sentTo ? "is-sent" : ""}`} aria-label="Reply">
            {sentTo ? (
              <div className="mv-sent">
                <span className="mv-sent__tick" aria-hidden="true">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d="m5 12.5 4.5 4.5L19 7.5" />
                  </svg>
                </span>
                Sent to {sentTo}
              </div>
            ) : (
              <>
                <div className="mv-compose__row">
                  <span className="mv-compose__k">To</span>
                  <span className="mv-chip" title="Replies go only to the person who sent this email">
                    {reply!.to!.name || reply!.to!.email}
                    {reply!.to!.name && <small>{reply!.to!.email}</small>}
                  </span>
                </div>
                <div className="mv-compose__row">
                  <span className="mv-compose__k">Subject</span>
                  <span className="mv-compose__subj">{reply!.subject}</span>
                </div>
                <textarea
                  ref={textRef}
                  className="mv-compose__text"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="Write your reply…"
                  maxLength={10000}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                      e.preventDefault();
                      send();
                    }
                  }}
                />
                <div className="mv-compose__foot">
                  <label className="mv-copy">
                    <input type="checkbox" checked={copy} onChange={(e) => setCopy(e.target.checked)} />
                    <span>Send me a copy</span>
                  </label>
                  <span className="tk-grow" />
                  <button type="button" className="mv-btn" onClick={() => setComposing(false)} disabled={sending}>
                    Cancel
                  </button>
                  <button type="button" className="mv-btn mv-btn--send" onClick={send} disabled={!draft.trim() || sending}>
                    {sending ? <span className="ib-spin" aria-hidden="true" /> : <IconSend size={14} />}
                    {sending ? "Sending…" : "Send"}
                  </button>
                </div>
                <p className="mv-compose__note">
                  Sent from {reply!.from}. Answers come back to {reply!.replyTo || "you"}.
                </p>
              </>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import {
  ExtractError,
  askKind,
  extractFile,
  profileSheet,
  relevantText,
  runQuery,
  type Extracted,
  type ResultTable,
  type SheetQuery,
} from "@/lib/ai/extract";
import "./ask.css";

/** What a chat is about. */
export type AskSource =
  | { kind: "file"; id: string; name: string; mime?: string | null; size?: number | null }
  | { kind: "email"; name: string; text: string }
  | { kind: "upload"; name: string };

interface TaskIdea {
  title: string;
  steps: string[];
  due: string | null;
  timeline: "immediate" | "short" | "long";
  on?: boolean;
}

interface Msg {
  id: string;
  role: "user" | "ai";
  text: string;
  table?: ResultTable;
  by?: string;
  error?: boolean;
  tasks?: { state: "loading" | "ready" | "added" | "error"; items: TaskIdea[]; note?: string };
}

interface SavedChat {
  id: string;
  title: string;
  source: { kind: string; id?: string; name?: string; mime?: string } | null;
  messages: Msg[];
  updated_at: string;
}

interface Usage {
  left: number;
  limit: number;
  tokens: number;
  providers: { id: string; label: string; configured: boolean; limit: number; used: number; left: number; exhausted: boolean; tokens: number }[];
}

const kfmt = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

/** Today's free AI allowance, shared by everyone, across Gemini, OpenRouter and Groq. */
function UsageMeter({ usage }: { usage: Usage | null }) {
  const [open, setOpen] = useState(false);
  if (!usage) return null;
  const on = usage.providers.filter((p) => p.configured);
  const low = usage.limit > 0 && usage.left / usage.limit < 0.15;
  return (
    <div className={`ask-usage ${low ? "is-low" : ""} ${usage.left === 0 ? "is-out" : ""}`}>
      <button type="button" className="ask-usage__row" onClick={() => setOpen((v) => !v)} aria-expanded={open} title="AI allowance left today">
        <span className="ask-usage__bar" aria-hidden="true">
          {on.map((p) => (
            <span key={p.id} className={`ask-usage__seg ask-usage__seg--${p.id}`} style={{ flexGrow: p.limit || 1 }}>
              <i style={{ width: `${p.limit ? (p.left / p.limit) * 100 : 0}%` }} />
            </span>
          ))}
        </span>
        <span className="ask-usage__text">
          {usage.left === 0 ? "No AI left today" : <><b>{usage.left.toLocaleString("en-IN")}</b> of {usage.limit.toLocaleString("en-IN")} AI answers left today</>}
        </span>
        <svg className="ask-usage__chev" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && (
        <div className="ask-usage__detail">
          {usage.providers.map((p) => (
            <div key={p.id} className="ask-usage__prov">
              <span className={`ask-usage__dot ask-usage__seg--${p.id}`} />
              <b>{p.label}</b>
              <span>
                {!p.configured ? "No key added" : p.exhausted ? "Limit reached for today" : `${p.left} of ${p.limit} left`}
                {p.tokens ? ` · ${kfmt(p.tokens)} tokens used` : ""}
              </span>
            </div>
          ))}
          <p className="ask__muted">
            Shared by everyone and used in order: Gemini, then OpenRouter, then Groq. Each question or task list uses one answer; {kfmt(usage.tokens)} tokens used today in total. Resets at midnight.
          </p>
        </div>
      )}
    </div>
  );
}

interface Props {
  open: boolean;
  /** Attach this when the panel opens (from a file card or an email). */
  attach?: AskSource | null;
  onClose: () => void;
  /** Called after tasks were added, so the Tracker can refresh. */
  onTasksAdded?: () => void;
}

const uid = () => Math.random().toString(36).slice(2, 10);
const fmt = (v: unknown) =>
  v === null || v === undefined ? "—" : typeof v === "number" ? v.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : String(v);

/** Usage numbers ride along with every AI reply, success or not. */
let onUsage: ((u: Usage) => void) | null = null;

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (json?.usage && onUsage) onUsage(json.usage as Usage);
  if (!res.ok) throw new Error(json.error || "Something went wrong.");
  return json as T;
}

/* ── tiny, safe markdown: paragraphs, bullet/number lists, **bold**, `code` ── */
function inline(s: string, key: string) {
  const parts = s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((p, i) =>
    p.startsWith("**") && p.endsWith("**") ? <strong key={`${key}-${i}`}>{p.slice(2, -2)}</strong> : p.startsWith("`") && p.endsWith("`") ? <code key={`${key}-${i}`}>{p.slice(1, -1)}</code> : <Fragment key={`${key}-${i}`}>{p}</Fragment>
  );
}
function Markdown({ text }: { text: string }) {
  const blocks: React.ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const L = list.ordered ? "ol" : "ul";
    blocks.push(<L key={`l${blocks.length}`}>{list.items.map((it, i) => <li key={i}>{inline(it, `li${blocks.length}-${i}`)}</li>)}</L>);
    list = null;
  };
  text.split("\n").forEach((raw, i) => {
    const line = raw.trimEnd();
    const b = line.match(/^\s*[-*•]\s+(.*)$/);
    const n = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (b || n) {
      const ordered = !!n;
      if (!list || list.ordered !== ordered) { flush(); list = { ordered, items: [] }; }
      list.items.push((b || n)![1]);
      return;
    }
    flush();
    if (!line.trim()) return;
    const h = line.match(/^#{1,4}\s+(.*)$/);
    blocks.push(h ? <p key={i} className="ask-h">{inline(h[1], `h${i}`)}</p> : <p key={i}>{inline(line, `p${i}`)}</p>);
  });
  flush();
  return <div className="ask-md">{blocks}</div>;
}

const Spark = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 2.5c.6 4.6 2.9 6.9 7.5 7.5-4.6.6-6.9 2.9-7.5 7.5-.6-4.6-2.9-6.9-7.5-7.5 4.6-.6 6.9-2.9 7.5-7.5Z" fill="currentColor" />
  </svg>
);

const SUGGEST: Record<string, string[]> = {
  sheet: ["What's in this sheet?", "Show totals by the main category", "Top 10 rows by the biggest number column", "Any blanks or odd values I should check?"],
  text: ["Summarise this in 5 points", "List the action items", "What are the key dates and numbers?"],
  email: ["Summarise this email", "What do they need from me, and by when?", "Draft a short reply"],
  none: ["How do I write a clear status update?", "Help me plan my week"],
};

export function AskPanel({ open, attach, onClose, onTasksAdded }: Props) {
  const [closing, setClosing] = useState(false);
  const [source, setSource] = useState<AskSource | null>(null);
  const [data, setData] = useState<Extracted | null>(null);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [chatId, setChatId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<SavedChat[] | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [usage, setUsage] = useState<Usage | null>(null);
  useEffect(() => {
    onUsage = setUsage;
    return () => {
      onUsage = null;
    };
  }, []);
  useEffect(() => {
    if (!open) return;
    fetch("/api/ai/chat")
      .then((r) => (r.ok ? r.json() : null))
      .then((u) => u && typeof u.left === "number" && setUsage(u))
      .catch(() => {});
  }, [open]);
  const scroller = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  const profiles = useMemo(() => (data?.kind === "sheet" ? data.sheets.map(profileSheet) : null), [data]);

  /* Open with a new attachment: start a fresh chat about it. */
  useEffect(() => {
    if (!open) return;
    setClosing(false);
    if (attach) {
      newChat();
      void attachSource(attach);
    }
    window.setTimeout(() => box.current?.focus(), 350);
  }, [open, attach]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [messages, busy]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const close = () => {
    setClosing(true);
    window.setTimeout(() => {
      setClosing(false);
      onClose();
    }, 260);
  };

  function newChat() {
    setMessages([]);
    setChatId(null);
    setSource(null);
    setData(null);
    setReadError(null);
    setShowHistory(false);
  }

  async function attachSource(src: AskSource, file?: File) {
    setSource(src);
    setData(null);
    setReadError(null);
    if (src.kind === "email") {
      setData({ kind: "text", name: src.name, text: src.text });
      return;
    }
    setReading(true);
    try {
      let blob: Blob;
      let mime = "";
      if (src.kind === "upload") {
        if (!file) throw new ExtractError("Attach the file again to keep asking about it.");
        blob = file;
        mime = file.type;
      } else {
        if (src.size && src.size > 25 * 1024 * 1024) throw new ExtractError("That file is over 25 MB — too big to read here.");
        const res = await fetch(`/api/preview/${src.id}`);
        if (!res.ok) throw new ExtractError("Couldn't open that file.");
        blob = await res.blob();
        mime = src.mime || blob.type;
      }
      setData(await extractFile(blob, src.name, mime));
    } catch (err) {
      setReadError(err instanceof Error ? err.message : "Couldn't read that file.");
    } finally {
      setReading(false);
    }
  }

  async function loadHistory() {
    setShowHistory((v) => !v);
    try {
      const r = await fetch("/api/ai/chats").then((x) => x.json());
      setHistory(r.chats || []);
    } catch {
      setHistory([]);
    }
  }

  function openSaved(c: SavedChat) {
    setShowHistory(false);
    setMessages(c.messages || []);
    setChatId(c.id);
    setData(null);
    setReadError(null);
    const s = c.source;
    if (s?.kind === "file" && s.id && s.name) void attachSource({ kind: "file", id: s.id, name: s.name, mime: s.mime });
    else if (s?.name) {
      setSource(s.kind === "email" ? { kind: "email", name: s.name, text: "" } : { kind: "upload", name: s.name });
      setReadError(s.kind === "email" ? "Open the email from the inbox to keep asking about it." : "Attach the file again to keep asking about it.");
    } else setSource(null);
  }

  async function removeSaved(id: string) {
    setHistory((h) => (h || []).filter((c) => c.id !== id));
    if (chatId === id) setChatId(null);
    await fetch(`/api/ai/chats?id=${id}`, { method: "DELETE" }).catch(() => {});
  }

  async function save(all: Msg[]) {
    const first = all.find((m) => m.role === "user")?.text || "Chat";
    const src = source
      ? source.kind === "file"
        ? { kind: "file", id: source.id, name: source.name, mime: source.mime || undefined }
        : { kind: source.kind, name: source.name }
      : null;
    const slim = all.map((m) => ({ ...m, table: m.table ? { ...m.table, rows: m.table.rows.slice(0, 50) } : undefined, tasks: undefined }));
    try {
      const r = await post<{ id: string }>("/api/ai/chats", { id: chatId, title: (src?.name ? `${src.name}: ` : "") + first.slice(0, 80), source: src, messages: slim });
      setChatId(r.id);
    } catch {
      /* history is a nice-to-have */
    }
  }

  async function ask(text = input) {
    const question = text.trim();
    if (!question || busy) return;
    if (reading) {
      toast("Still reading the file — one moment.");
      return;
    }
    setInput("");
    const mine: Msg = { id: uid(), role: "user", text: question };
    const before = [...messages, mine];
    setMessages(before);
    setBusy(true);
    const context =
      data?.kind === "sheet"
        ? { kind: "sheet", name: data.name, profiles }
        : data?.kind === "text" && data.text
          ? { kind: "text", name: data.name, text: relevantText(data.text, question), source: source?.kind === "email" ? "email" : "file" }
          : null;
    let reply: Msg;
    try {
      const r = await post<{ answer: string; query: SheetQuery | null; by: string }>("/api/ai/chat", {
        question,
        history: messages.filter((m) => !m.error).map((m) => ({ role: m.role, text: m.text + (m.table ? `\n[table: ${m.table.columns.join(", ")}; ${m.table.total} rows]` : "") })),
        context,
      });
      reply = { id: uid(), role: "ai", text: r.answer, by: r.by };
      if (r.query && data?.kind === "sheet") {
        try {
          reply.table = runQuery(data.sheets, r.query);
          if (!reply.table.rows.length) reply.text += "\n\nNo rows matched.";
        } catch (err) {
          reply.text += `\n\nI couldn't run that calculation: ${err instanceof Error ? err.message : "unknown error"} Try rephrasing with the exact column name.`;
        }
      }
    } catch (err) {
      reply = { id: uid(), role: "ai", text: err instanceof Error ? err.message : "Couldn't get an answer.", error: true };
    }
    const all = [...before, reply];
    setMessages(all);
    setBusy(false);
    if (!reply.error) void save(all);
  }

  const setTasks = (id: string, t: Msg["tasks"]) => setMessages((ms) => ms.map((m) => (m.id === id ? { ...m, tasks: t } : m)));

  async function makeTasks(m: Msg) {
    const i = messages.findIndex((x) => x.id === m.id);
    const q = [...messages.slice(0, i)].reverse().find((x) => x.role === "user")?.text || "";
    const table = m.table ? `\n\nTable (${m.table.columns.join(" | ")}):\n${m.table.rows.slice(0, 30).map((r) => r.map(fmt).join(" | ")).join("\n")}` : "";
    setTasks(m.id, { state: "loading", items: [] });
    try {
      const r = await post<{ tasks: TaskIdea[] }>("/api/ai/chat", { mode: "tasks", question: q, answer: m.text + table });
      setTasks(m.id, r.tasks.length ? { state: "ready", items: r.tasks.map((t) => ({ ...t, on: true })) } : { state: "error", items: [], note: "No clear to-dos in this answer." });
    } catch (err) {
      setTasks(m.id, { state: "error", items: [], note: err instanceof Error ? err.message : "Couldn't make tasks." });
    }
  }

  async function addTasks(m: Msg) {
    const items = (m.tasks?.items || []).filter((t) => t.on && t.title.trim());
    if (!items.length) return;
    setTasks(m.id, { ...m.tasks!, state: "loading" });
    let ok = 0;
    for (const t of items) {
      try {
        await post("/api/tracker/tasks", {
          title: t.title.trim(),
          description: source ? `From Ask AI about ${source.name}` : "From Ask AI",
          type: "operational",
          timeline: t.timeline,
          status: "todo",
          space: "private",
          dueDate: t.due,
          milestones: t.steps.map((title) => ({ id: crypto.randomUUID(), title, done: false, done_on: null })),
          categoryId: null,
        });
        ok++;
      } catch {
        /* count below */
      }
    }
    if (ok) {
      toast.success(`Added ${ok} ${ok === 1 ? "task" : "tasks"} to Tracker`);
      onTasksAdded?.();
      setTasks(m.id, { state: "added", items, note: `Added ${ok} to Tracker` });
    } else {
      setTasks(m.id, { ...m.tasks!, state: "ready", note: "Couldn't add the tasks. Try again." });
    }
  }

  if (!open) return null;
  const kind = source?.kind === "email" ? "email" : data?.kind || (source ? (askKind(source.name, source.kind === "file" ? source.mime || "" : "") ?? "text") : "none");
  const sheetInfo = data?.kind === "sheet" ? `${data.sheets.length > 1 ? `${data.sheets.length} sheets · ` : ""}${data.sheets.reduce((a, s) => a + s.rows.length, 0).toLocaleString("en-IN")} rows` : null;

  return (
    <div className={`ask-layer ${closing ? "is-closing" : ""}`}>
      <button type="button" className="ask-scrim" aria-label="Close Ask AI" onClick={close} />
      <aside className="ask" role="dialog" aria-modal="true" aria-label="Ask AI">
        <header className="ask__head">
          <span className="ask__badge"><Spark size={15} /></span>
          <div className="ask__titles">
            <h2>Ask AI</h2>
            <span>About a file, sheet or email</span>
          </div>
          <button type="button" className="ask__icon" onClick={loadHistory} title="Recent chats" aria-expanded={showHistory}>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5M12 7v5l3 2" /></svg>
          </button>
          <button type="button" className="ask__icon" onClick={newChat} title="New chat">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          </button>
          <button type="button" className="ask__icon" onClick={close} title="Close" aria-label="Close">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </header>

        <UsageMeter usage={usage} />

        {showHistory && (
          <div className="ask__history">
            <p className="ask__history-title">Recent chats · your last 5 are kept</p>
            {history === null ? (
              <p className="ask__muted">Loading…</p>
            ) : history.length === 0 ? (
              <p className="ask__muted">No saved chats yet.</p>
            ) : (
              history.map((c) => (
                <div key={c.id} className={`ask__saved ${c.id === chatId ? "is-on" : ""}`}>
                  <button type="button" onClick={() => openSaved(c)}>
                    <b>{c.title}</b>
                    <span>{new Date(c.updated_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</span>
                  </button>
                  <button type="button" className="ask__del" onClick={() => removeSaved(c.id)} aria-label="Delete chat" title="Delete">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                  </button>
                </div>
              ))
            )}
          </div>
        )}

        <div className="ask__attach">
          {source ? (
            <div className={`ask__chip ${readError ? "is-error" : ""}`}>
              <span className="ask__chip-ico">{kind === "sheet" ? "▦" : kind === "email" ? "✉" : "▤"}</span>
              <span className="ask__chip-text">
                <b>{source.name}</b>
                <span>{reading ? "Reading…" : readError ? readError : sheetInfo || (data?.kind === "text" ? `${Math.round(data.text.length / 1000)}k characters` : "")}</span>
              </span>
              <button type="button" className="ask__chip-x" aria-label="Remove attachment" onClick={() => { setSource(null); setData(null); setReadError(null); }}>×</button>
            </div>
          ) : (
            <button type="button" className="ask__attach-btn" onClick={() => fileInput.current?.click()}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m21 11-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L15 7" /></svg>
              Attach a sheet, PDF, Word or text file
            </button>
          )}
          <input
            ref={fileInput}
            type="file"
            hidden
            accept=".xlsx,.xlsm,.csv,.tsv,.pdf,.docx,.txt,.md,.json"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) {
                if (messages.length) newChat();
                void attachSource({ kind: "upload", name: f.name }, f);
              }
            }}
          />
        </div>

        <div className="ask__body" ref={scroller}>
          {messages.length === 0 && (
            <div className="ask__empty">
              <span className="ask__orb"><Spark size={22} /></span>
              <p className="ask__empty-title">{source ? `Ask anything about ${source.kind === "email" ? "this email" : "this file"}.` : "Ask a question, or attach a file to ask about it."}</p>
              {kind === "sheet" && <p className="ask__muted">Numbers are worked out on every row of your sheet, not guessed.</p>}
              <div className="ask__suggest">
                {(SUGGEST[kind] || SUGGEST.none).map((s) => (
                  <button key={s} type="button" onClick={() => ask(s)} disabled={reading || busy}>{s}</button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m) =>
            m.role === "user" ? (
              <div key={m.id} className="ask-msg ask-msg--me"><p>{m.text}</p></div>
            ) : (
              <div key={m.id} className={`ask-msg ask-msg--ai ${m.error ? "is-error" : ""}`}>
                <Markdown text={m.text} />
                {m.table && (
                  <div className="ask-table">
                    <div className="ask-table__scroll">
                      <table>
                        <thead><tr>{m.table.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
                        <tbody>
                          {m.table.rows.map((r, i) => (
                            <tr key={i}>{r.map((c, j) => <td key={j} className={typeof c === "number" ? "is-num" : ""}>{fmt(c)}</td>)}</tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {m.table.total > m.table.rows.length && <p className="ask__muted">Showing {m.table.rows.length} of {m.table.total.toLocaleString("en-IN")}</p>}
                  </div>
                )}
                {!m.error && (
                  <div className="ask-msg__foot">
                    {m.by && <span className="ask__muted">{m.table ? "Calculated from your sheet · " : ""}{m.by}</span>}
                    {!m.tasks && (
                      <button type="button" className="ask-pill" onClick={() => makeTasks(m)}>
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 11l3 3 8-8M20 12v7a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h11" /></svg>
                        Turn into tasks
                      </button>
                    )}
                  </div>
                )}
                {m.tasks && (
                  <div className="ask-tasks">
                    {m.tasks.state === "loading" && !m.tasks.items.length && <p className="ask__muted"><span className="ask-dots"><i /><i /><i /></span> Finding the to-dos…</p>}
                    {m.tasks.items.length > 0 && (
                      <>
                        <p className="ask-tasks__title">Review, then add to Tracker</p>
                        {m.tasks.items.map((t, i) => (
                          <label key={i} className={`ask-task ${t.on ? "" : "is-off"}`}>
                            <input
                              type="checkbox"
                              checked={!!t.on}
                              disabled={m.tasks!.state !== "ready"}
                              onChange={(e) => setTasks(m.id, { ...m.tasks!, items: m.tasks!.items.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)) })}
                            />
                            <span className="ask-task__main">
                              <input
                                className="ask-task__title"
                                value={t.title}
                                disabled={m.tasks!.state !== "ready"}
                                onChange={(e) => setTasks(m.id, { ...m.tasks!, items: m.tasks!.items.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) })}
                                aria-label="Task title"
                              />
                              <span className="ask__muted">
                                {[t.due ? `Due ${new Date(t.due).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}` : null, t.steps.length ? `${t.steps.length} steps` : null, t.timeline === "immediate" ? "Now" : t.timeline === "long" ? "Later" : "Soon"].filter(Boolean).join(" · ")}
                              </span>
                            </span>
                          </label>
                        ))}
                        {m.tasks.state === "added" ? (
                          <p className="ask-tasks__done">✓ {m.tasks.note}</p>
                        ) : (
                          <div className="ask-tasks__actions">
                            {m.tasks.note && <span className="ask__muted">{m.tasks.note}</span>}
                            <span className="ask-grow" />
                            <button type="button" className="ask-pill" onClick={() => setTasks(m.id, undefined)}>Cancel</button>
                            <button type="button" className="ask-pill ask-pill--primary" disabled={m.tasks.state !== "ready" || !m.tasks.items.some((t) => t.on)} onClick={() => addTasks(m)}>
                              {m.tasks.state === "loading" ? "Adding…" : `Add ${m.tasks.items.filter((t) => t.on).length} to Tracker`}
                            </button>
                          </div>
                        )}
                      </>
                    )}
                    {m.tasks.state === "error" && (
                      <p className="ask__muted">{m.tasks.note} <button type="button" className="ask-link" onClick={() => makeTasks(m)}>Try again</button></p>
                    )}
                  </div>
                )}
              </div>
            )
          )}
          {busy && (
            <div className="ask-msg ask-msg--ai ask-msg--wait">
              <span className="ask-dots"><i /><i /><i /></span>
              <span className="ask__muted">{data?.kind === "sheet" ? "Working it out…" : "Thinking…"}</span>
            </div>
          )}
        </div>

        <form
          className="ask__compose"
          onSubmit={(e) => {
            e.preventDefault();
            void ask();
          }}
        >
          <textarea
            ref={box}
            rows={1}
            value={input}
            placeholder={source ? `Ask about ${source.name}…` : "Ask anything…"}
            onChange={(e) => {
              setInput(e.target.value);
              e.target.style.height = "auto";
              e.target.style.height = `${Math.min(140, e.target.scrollHeight)}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void ask();
              }
            }}
          />
          <button type="submit" className="ask__send" disabled={!input.trim() || busy} aria-label="Send">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" /></svg>
          </button>
        </form>
        <p className="ask__fine">AI can be wrong — check important answers. Email addresses are hidden before sending.</p>
      </aside>
    </div>
  );
}

"use client";
/* eslint-disable @next/next/no-img-element -- thumbnails come from many sites; next/image would need each domain listed */

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import toast from "react-hot-toast";
import { useTabAction } from "@/lib/app/tabAction";
import { firstUrl } from "@/lib/learning/link";
import type { LearningItem, LearningPlatform } from "@/lib/learning/types";
import "./learning.css";

/**
 * Learning: paste (or share) a YouTube Short, Reel, TikTok, X post or any page. FileShare reads it and
 * writes a short summary plus the tools it talks about. "Tools" gathers every tool across all your links.
 */

interface Credits {
  configured: boolean;
  used: number;
  limit: number;
}

const PLATFORM: Record<LearningPlatform, string> = { youtube: "YouTube", instagram: "Instagram", tiktok: "TikTok", x: "X", web: "Web" };
const SOURCE: Record<string, string> = {
  youtube: "From the captions",
  proxy: "From the captions",
  supadata: "Transcript by Supadata",
  "gemini-video": "Gemini watched the video",
  note: "From your notes",
  none: "From the title",
};
const STEPS = ["Reading the link…", "Getting the transcript…", "Finding the tools…", "Writing the summary…"];

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { "content-type": "application/json", ...(init?.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "Something went wrong.");
  return j as T;
}

const day = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" });
};
const cleanTitle = (t: string) => t.replace(/(\s#[\p{L}\p{N}_]+)+\s*$/u, "").trim() || t;
const hostOf = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return u;
  }
};

export function LearningApp() {
  const params = useSearchParams();
  const router = useRouter();
  const [items, setItems] = useState<LearningItem[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [credits, setCredits] = useState<Credits | null>(null);
  const [view, setView] = useState<"saved" | "tools">("saved");
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");
  const [showNote, setShowNote] = useState(false);
  const [busy, setBusy] = useState<{ url: string; step: number } | null>(null);
  const [query, setQuery] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const shared = useRef(false);

  const load = () =>
    api<{ items: LearningItem[]; supadata: Credits }>("/api/learning")
      .then((j) => {
        setItems(j.items);
        setCredits(j.supadata);
      })
      .catch((e) => {
        setLoadError(e instanceof Error ? e.message : "Couldn't load Learning.");
        setItems([]);
      });

  useEffect(() => {
    load();
  }, []);

  /* The step labels move along while the server works. */
  useEffect(() => {
    if (!busy) return;
    const id = window.setInterval(() => setBusy((b) => (b && b.step < STEPS.length - 1 ? { ...b, step: b.step + 1 } : b)), 2200);
    return () => window.clearInterval(id);
  }, [busy?.url]); // eslint-disable-line react-hooks/exhaustive-deps

  const add = async (raw: string, opts: { note?: string; retry?: boolean } = {}) => {
    const link = firstUrl(raw) || raw.trim();
    if (!link || busy) return;
    setBusy({ url: link, step: 0 });
    setView("saved");
    try {
      const { item } = await api<{ item: LearningItem }>("/api/learning", { method: "POST", body: JSON.stringify({ url: link, note: opts.note || "", retry: !!opts.retry }) });
      setItems((list) => [item, ...(list || []).filter((x) => x.id !== item.id)]);
      setFresh(item.id);
      window.setTimeout(() => setFresh((f) => (f === item.id ? null : f)), 1600);
      setUrl("");
      setNote("");
      setShowNote(false);
      if (item.status === "failed") toast.error(item.error || "Couldn't summarise that one.");
      else toast.success(item.tools.length ? `${item.tools.length} ${item.tools.length === 1 ? "tool" : "tools"} found` : "Saved");
      api<{ supadata: Credits }>("/api/learning").then((j) => setCredits(j.supadata)).catch(() => {});
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save that link.");
    } finally {
      setBusy(null);
    }
  };

  /* Shared to FileShare (Android share sheet, iPhone Shortcut): /learning?url=… or ?text=… */
  useEffect(() => {
    if (shared.current || items === null) return;
    const raw = [params.get("url"), params.get("text"), params.get("title")].filter(Boolean).join(" ");
    const link = raw ? firstUrl(raw) : null;
    if (!link) return;
    shared.current = true;
    router.replace("/learning");
    add(link);
  }, [items, params]); // eslint-disable-line react-hooks/exhaustive-deps

  /** One tap: read the copied link and summarise it (iPhone shows its own small "Paste" bubble to confirm). */
  const pasteLink = async () => {
    if (busy) return;
    try {
      const text = await navigator.clipboard.readText();
      const link = firstUrl(text);
      if (link) {
        setUrl(link);
        add(link, { note });
        return;
      }
      toast("No link copied — in YouTube or Instagram tap Share → Copy link first.", { icon: "🔗", id: "ln-paste" });
    } catch {
      // Clipboard reading blocked: fall back to the box.
      toast("Long-press the box and tap Paste.", { icon: "🔗", id: "ln-paste" });
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
    window.setTimeout(() => inputRef.current?.focus(), 250);
  };

  // The installed app's + pastes straight away.
  useTabAction("Paste a link", () => void pasteLink());

  const remove = (it: LearningItem) => {
    const before = items;
    setItems((l) => (l || []).filter((x) => x.id !== it.id));
    api(`/api/learning/${it.id}`, { method: "DELETE" }).catch(() => {
      setItems(before);
      toast.error("Couldn't delete it.");
    });
  };

  const q = query.trim().toLowerCase();
  const shown = useMemo(
    () =>
      (items || []).filter(
        (it) =>
          !q ||
          [it.title, it.author, it.topic, it.note, ...it.summary, ...it.tools.flatMap((t) => [t.name, t.what])].some((s) => s.toLowerCase().includes(q))
      ),
    [items, q]
  );
  /** Every tool across all links, once each, most-mentioned first. */
  const library = useMemo(() => {
    const map = new Map<string, { name: string; what: string; link: string | null; from: LearningItem[] }>();
    for (const it of items || []) {
      for (const t of it.tools) {
        const k = t.name.toLowerCase();
        const e = map.get(k);
        if (e) {
          if (!e.from.includes(it)) e.from.push(it);
          e.link = e.link || t.link;
          if (t.what.length > e.what.length) e.what = t.what;
        } else map.set(k, { name: t.name, what: t.what, link: t.link, from: [it] });
      }
    }
    return [...map.values()]
      .filter((t) => !q || t.name.toLowerCase().includes(q) || t.what.toLowerCase().includes(q))
      .sort((a, b) => b.from.length - a.from.length || a.name.localeCompare(b.name));
  }, [items, q]);
  const toolCount = useMemo(() => new Set((items || []).flatMap((i) => i.tools.map((t) => t.name.toLowerCase()))).size, [items]);

  return (
    <div className="ln">
      <header className="ln-head">
        <div>
          <h1>Learning</h1>
          <p>Paste a Short, Reel or post — get the tools it talks about and a quick summary.</p>
        </div>
      </header>

      <form
        className={`ln-add ${busy ? "is-busy" : ""}`}
        onSubmit={(e) => {
          e.preventDefault();
          add(url, { note });
        }}
      >
        <div className="ln-add__row">
          <svg className="ln-add__ico" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" /><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" /></svg>
          <input
            ref={inputRef}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onPaste={(e) => {
              const t = e.clipboardData.getData("text");
              const link = firstUrl(t);
              if (link && !url.trim() && !showNote) {
                e.preventDefault();
                setUrl(link);
                add(link);
              }
            }}
            placeholder="Copy a link, then tap Paste link"
            aria-label="Link to save"
            inputMode="url"
            disabled={!!busy}
          />
          <button type="button" className={`ln-add__note ${showNote ? "is-on" : ""}`} onClick={() => setShowNote((v) => !v)} aria-pressed={showNote} title="Add the post's caption or your notes">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h10" /></svg>
          </button>
          {url.trim() || busy ? (
            <button type="submit" className="ln-add__go" disabled={!url.trim() || !!busy}>
              {busy ? <span className="ln-spin" aria-hidden="true" /> : "Add"}
            </button>
          ) : (
            <button type="button" className="ln-add__go ln-add__paste" onClick={() => void pasteLink()}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="8" y="3" width="8" height="4" rx="1.5" /><path d="M16 5h1.5A1.5 1.5 0 0 1 19 6.5v13a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19.5v-13A1.5 1.5 0 0 1 6.5 5H8" /></svg>
              Paste link
            </button>
          )}
        </div>
        {showNote && (
          <textarea className="ln-add__text" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional: paste the post's caption or your own notes — useful for Instagram and X posts" rows={3} />
        )}
      </form>

      <div className="ln-bar">
        <div className="ln-seg" role="tablist" aria-label="View">
          <button role="tab" aria-selected={view === "saved"} className={view === "saved" ? "is-on" : ""} onClick={() => setView("saved")}>
            Saved <span>{items?.length ?? 0}</span>
          </button>
          <button role="tab" aria-selected={view === "tools"} className={view === "tools" ? "is-on" : ""} onClick={() => setView("tools")}>
            Tools <span>{toolCount}</span>
          </button>
        </div>
        <label className="ln-search">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={view === "tools" ? "Search tools" : "Search saved"} aria-label="Search" />
        </label>
      </div>

      {busy && (
        <article className="ln-card ln-card--busy" aria-live="polite">
          <div className="ln-thumb ln-thumb--skel" />
          <div className="ln-card__body">
            <p className="ln-busy__url">{hostOf(busy.url)}</p>
            <p className="ln-busy__step" key={busy.step}>{STEPS[busy.step]}</p>
            <div className="ln-skel"><i /><i /><i /></div>
          </div>
        </article>
      )}

      {items === null ? (
        <div className="ln-skel ln-skel--page"><i /><i /><i /></div>
      ) : loadError ? (
        <p className="ln-empty">{loadError}</p>
      ) : view === "saved" ? (
        shown.length ? (
          <div className="ln-list">
            {shown.map((it) => (
              <Card key={it.id} it={it} fresh={fresh === it.id} busy={!!busy} onRemove={() => remove(it)} onRetry={(n) => add(it.url, { retry: true, note: n })} />
            ))}
          </div>
        ) : (
          !busy && (
            <div className="ln-empty">
              <p>{q ? "Nothing matches." : "Nothing saved yet."}</p>
              {!q && <span>Paste a link above, or share one to FileShare from YouTube or Instagram.</span>}
            </div>
          )
        )
      ) : library.length ? (
        <div className="ln-table-wrap">
          <table className="ln-table ln-table--lib">
            <thead>
              <tr>
                <th>Tool</th>
                <th>What it does</th>
                <th>Seen in</th>
              </tr>
            </thead>
            <tbody>
              {library.map((t) => (
                <tr key={t.name}>
                  <td>{t.link ? <a href={t.link} target="_blank" rel="noopener noreferrer">{t.name}</a> : <b>{t.name}</b>}</td>
                  <td>{t.what}</td>
                  <td>
                    <span className="ln-seen">
                      {t.from.slice(0, 3).map((f) => (
                        <a key={f.id} href={f.url} target="_blank" rel="noopener noreferrer" title={cleanTitle(f.title) || f.url}>
                          {f.thumbnail ? <img src={f.thumbnail} alt="" loading="lazy" /> : <i>{PLATFORM[f.platform][0]}</i>}
                        </a>
                      ))}
                      {t.from.length > 3 && <em>+{t.from.length - 3}</em>}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="ln-empty">{q ? "No tools match." : "Tools from your saved links show up here."}</p>
      )}

      {credits && (
        <p className="ln-credits">
          {credits.configured ? (
            <>
              Supadata: <b>{Math.max(0, credits.limit - credits.used)}</b> of {credits.limit} free credits left this month — only used when YouTube&apos;s own captions can&apos;t be read, and for Instagram, TikTok and X.
            </>
          ) : (
            <>Supadata isn&apos;t connected, so Instagram, TikTok and X posts need their caption pasted in the notes box.</>
          )}
        </p>
      )}
    </div>
  );
}

function Card({ it, fresh, busy, onRemove, onRetry }: { it: LearningItem; fresh: boolean; busy: boolean; onRemove: () => void; onRetry: (note: string) => void }) {
  const [note, setNote] = useState("");
  // Shorts, Reels and TikToks are portrait; plain pages get a wide picture.
  const tall = it.platform !== "web";
  return (
    <article className={`ln-card ln-p--${it.platform} ${fresh ? "is-fresh" : ""} ${it.status === "failed" ? "is-failed" : ""}`}>
      <a className={`ln-thumb ${tall ? "ln-thumb--tall" : ""}`} href={it.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${cleanTitle(it.title) || "link"}`}>
        {it.thumbnail ? <img src={it.thumbnail} alt="" loading="lazy" /> : <span>{PLATFORM[it.platform]}</span>}
        <i className="ln-thumb__play" aria-hidden="true">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
        </i>
      </a>
      <div className="ln-card__body">
        <div className="ln-meta">
          <span className="ln-chip ln-chip--plat">{PLATFORM[it.platform]}</span>
          {it.author && <span className="ln-author">{it.author}</span>}
          <span className="ln-grow" />
          <time>{day(it.created_at)}</time>
        </div>
        <h2 className="ln-title">{it.topic || cleanTitle(it.title) || hostOf(it.url)}</h2>
        {it.topic && it.title && <p className="ln-src-title">{cleanTitle(it.title)}</p>}

        {it.summary.length > 0 && (
          <ul className="ln-points">
            {it.summary.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        )}

        {it.tools.length > 0 && (
          <div className="ln-table-wrap">
            <table className="ln-table">
              <thead>
                <tr>
                  <th>Tool</th>
                  <th>What it does</th>
                </tr>
              </thead>
              <tbody>
                {it.tools.map((t) => (
                  <tr key={t.name}>
                    <td>{t.link ? <a href={t.link} target="_blank" rel="noopener noreferrer">{t.name}</a> : <b>{t.name}</b>}</td>
                    <td>{t.what}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {it.status === "failed" && (
          <div className="ln-fail">
            <p>{it.error}</p>
            {it.platform !== "youtube" && (
              <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Paste the caption or the text here" rows={3} />
            )}
            <button type="button" className="ln-btn" disabled={busy} onClick={() => onRetry(note)}>
              Try again
            </button>
          </div>
        )}

        <footer className="ln-foot">
          {it.status === "ready" && it.transcript_source && <span className="ln-how">{SOURCE[it.transcript_source] || ""}{it.provider ? ` · ${it.provider}` : ""}</span>}
          <span className="ln-grow" />
          <button type="button" className="ln-icon" onClick={onRemove} aria-label="Delete" title="Delete">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" /></svg>
          </button>
        </footer>
      </div>
    </article>
  );
}

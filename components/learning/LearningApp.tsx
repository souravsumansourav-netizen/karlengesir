"use client";
/* eslint-disable @next/next/no-img-element -- thumbnails come from many sites; next/image would need each domain listed */

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import toast from "react-hot-toast";
import { useTabAction } from "@/lib/app/tabAction";
import { firstUrl, isPicturePost } from "@/lib/learning/link";
import type { LearningItem, LearningPlatform, LearningTool } from "@/lib/learning/types";
import "./learning.css";

/**
 * Learning: paste (or share) a YouTube Short, Reel, TikTok, X post or any page. FileShare reads it and
 * writes a short summary plus the tools it talks about, and files it under a category.
 * Picture posts and carousels are saved as screenshots — no AI.
 */

interface Credits {
  configured: boolean;
  used: number;
  limit: number;
}
interface Tray {
  files: File[];
  previews: string[];
  url: string;
  note: string;
  forId: string | null;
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
const MAX_SHOTS = 12;

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const isForm = typeof FormData !== "undefined" && init?.body instanceof FormData;
  const r = await fetch(url, { ...init, headers: isForm ? init?.headers : { "content-type": "application/json", ...(init?.headers || {}) } });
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
const isShots = (it: LearningItem) => it.transcript_source === "screenshot";

/** Shrink a screenshot before upload (long side 1800px) — keeps storage small and uploads quick. */
async function shrink(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.type === "image/gif") return file;
  try {
    const src = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((ok, bad) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = bad;
      i.src = src;
    });
    URL.revokeObjectURL(src);
    const scale = Math.min(1, 1800 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * scale);
    c.height = Math.round(img.naturalHeight * scale);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/webp", 0.82));
    const out = blob && blob.type === "image/webp" ? blob : await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", 0.85));
    if (!out || out.size >= file.size) return file;
    return new File([out], file.name.replace(/\.\w+$/, "") + (out.type === "image/webp" ? ".webp" : ".jpg"), { type: out.type });
  } catch {
    return file; // e.g. HEIC on a desktop browser — send as it is
  }
}

export function LearningApp() {
  const params = useSearchParams();
  const router = useRouter();
  const [items, setItems] = useState<LearningItem[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [credits, setCredits] = useState<Credits | null>(null);
  const [view, setView] = useState<"saved" | "tools">("saved");
  const [cat, setCat] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");
  const [showNote, setShowNote] = useState(false);
  const [busy, setBusy] = useState<{ url: string; step: number } | null>(null);
  const [query, setQuery] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  const [tray, setTray] = useState<Tray | null>(null);
  const [uploading, setUploading] = useState(false);
  const [viewer, setViewer] = useState<{ images: string[]; index: number } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const pickFor = useRef<string | null>(null);
  const shared = useRef(false);
  const categorised = useRef(false);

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

  /* Cards saved before categories existed get one (one small AI call, once). */
  useEffect(() => {
    if (categorised.current || !items) return;
    if (!items.some((i) => i.status === "ready" && !i.category && !isShots(i))) return;
    categorised.current = true;
    api<{ updated: { id: string; category: string }[] }>("/api/learning/categorise", { method: "POST" })
      .then(({ updated }) => {
        if (!updated.length) return;
        const m = new Map(updated.map((u) => [u.id, u.category]));
        setItems((l) => (l || []).map((i) => (m.has(i.id) ? { ...i, category: m.get(i.id)! } : i)));
      })
      .catch(() => {});
  }, [items]);

  /* The step labels move along while the server works. */
  useEffect(() => {
    if (!busy) return;
    const id = window.setInterval(() => setBusy((b) => (b && b.step < STEPS.length - 1 ? { ...b, step: b.step + 1 } : b)), 2200);
    return () => window.clearInterval(id);
  }, [busy?.url]); // eslint-disable-line react-hooks/exhaustive-deps

  const upsert = (item: LearningItem) => {
    setItems((list) => [item, ...(list || []).filter((x) => x.id !== item.id)]);
    setFresh(item.id);
    window.setTimeout(() => setFresh((f) => (f === item.id ? null : f)), 1600);
  };

  /* Screenshots: open the tray to add a link / note, then save. */
  const openTray = (files: File[], opts: { url?: string; forId?: string | null } = {}) => {
    const imgs = files.filter((f) => f.type.startsWith("image/") || /\.(heic|heif)$/i.test(f.name));
    if (!imgs.length) return;
    setTray((t) => {
      t?.previews.forEach((p) => URL.revokeObjectURL(p));
      const all = [...(t && t.forId === (opts.forId ?? null) ? t.files : []), ...imgs].slice(0, MAX_SHOTS);
      return { files: all, previews: all.map((f) => URL.createObjectURL(f)), url: opts.url ?? t?.url ?? url, note: t?.note ?? note, forId: opts.forId ?? null };
    });
  };
  const closeTray = () =>
    setTray((t) => {
      t?.previews.forEach((p) => URL.revokeObjectURL(p));
      return null;
    });
  const pickShots = (forId: string | null = null) => {
    pickFor.current = forId;
    fileRef.current?.click();
  };
  const saveShots = async () => {
    if (!tray || uploading) return;
    setUploading(true);
    try {
      const fd = new FormData();
      for (const f of await Promise.all(tray.files.map(shrink))) fd.append("files", f);
      if (tray.url.trim()) fd.append("url", firstUrl(tray.url) || tray.url.trim());
      if (tray.note.trim()) fd.append("note", tray.note.trim());
      if (tray.forId) fd.append("id", tray.forId);
      const { item } = await api<{ item: LearningItem }>("/api/learning/shots", { method: "POST", body: fd });
      upsert(item);
      setView("saved");
      closeTray();
      setUrl("");
      setNote("");
      setShowNote(false);
      toast.success(`${tray.files.length} ${tray.files.length === 1 ? "screenshot" : "screenshots"} saved`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save the screenshots.");
    } finally {
      setUploading(false);
    }
  };

  const add = async (raw: string, opts: { note?: string; retry?: boolean } = {}) => {
    const link = firstUrl(raw) || raw.trim();
    if (!link || busy) return;
    if (isPicturePost(link)) {
      setUrl(link);
      toast("Picture post — add its screenshots.", { icon: "🖼️", id: "ln-pic" });
      pickShots(null);
      return;
    }
    setBusy({ url: link, step: 0 });
    setView("saved");
    try {
      const { item } = await api<{ item: LearningItem }>("/api/learning", { method: "POST", body: JSON.stringify({ url: link, note: opts.note || "", retry: !!opts.retry }) });
      upsert(item);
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

  /* Pasting a picture anywhere on the page (desktop) opens the screenshot tray. */
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
      if (!files.length) return;
      e.preventDefault();
      openTray(files);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }); // re-bound each render so it sees the latest tray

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
      toast("Long-press the box and tap Paste.", { icon: "🔗", id: "ln-paste" });
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
    window.setTimeout(() => inputRef.current?.focus(), 250);
  };

  // The installed app's + pastes straight away.
  useTabAction(tray || viewer ? null : "Paste a link", () => void pasteLink());

  const remove = (it: LearningItem) => {
    const before = items;
    setItems((l) => (l || []).filter((x) => x.id !== it.id));
    api(`/api/learning/${it.id}`, { method: "DELETE" }).catch(() => {
      setItems(before);
      toast.error("Couldn't delete it.");
    });
  };
  const save = async (it: LearningItem, patch: { topic: string; category: string; tools: LearningTool[] }) => {
    const { item } = await api<{ item: LearningItem }>(`/api/learning/${it.id}`, { method: "PATCH", body: JSON.stringify(patch) });
    setItems((l) => (l || []).map((x) => (x.id === item.id ? item : x)));
  };

  /** Categories, most used first. */
  const categories = useMemo(() => {
    const n = new Map<string, number>();
    for (const it of items || []) if (it.category) n.set(it.category, (n.get(it.category) || 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [items]);
  useEffect(() => {
    if (cat && !categories.some(([c]) => c === cat)) setCat(null);
  }, [categories, cat]);

  const q = query.trim().toLowerCase();
  const inCat = useMemo(() => (items || []).filter((it) => !cat || it.category === cat), [items, cat]);
  const shown = useMemo(
    () =>
      inCat.filter(
        (it) =>
          !q ||
          [it.title, it.author, it.topic, it.note, it.category || "", ...it.summary, ...it.tools.flatMap((t) => [t.name, t.what])].some((s) => s.toLowerCase().includes(q))
      ),
    [inCat, q]
  );
  /** Every tool across the links in view, once each, most-mentioned first. */
  const library = useMemo(() => {
    const map = new Map<string, { name: string; what: string; link: string | null; from: LearningItem[] }>();
    for (const it of inCat) {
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
  }, [inCat, q]);
  const toolCount = useMemo(() => new Set(inCat.flatMap((i) => i.tools.map((t) => t.name.toLowerCase()))).size, [inCat]);

  return (
    <div className="ln">
      <header className="ln-head">
        <div>
          <h1>Learning</h1>
          <p>Paste a Short, Reel or post — get the tools it talks about and a quick summary.</p>
        </div>
      </header>

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files || [])];
          e.target.value = "";
          if (files.length) openTray(files, { forId: pickFor.current, url: pickFor.current ? "" : url });
        }}
      />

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
              if ([...e.clipboardData.files].some((f) => f.type.startsWith("image/"))) return; // the page-wide handler takes pictures
              const t = e.clipboardData.getData("text");
              const link = firstUrl(t);
              if (link && !url.trim() && !showNote) {
                e.preventDefault();
                setUrl(link);
                add(link);
              }
            }}
            placeholder="Paste a link"
            aria-label="Link to save"
            inputMode="url"
            disabled={!!busy}
          />
          <button type="button" className="ln-add__note" onClick={() => pickShots(null)} title="Add screenshots of a picture post or carousel" aria-label="Add screenshots">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="9" cy="10" r="1.8" /><path d="m21 16-5-5-9 9" /></svg>
          </button>
          <button type="button" className={`ln-add__note ${showNote ? "is-on" : ""}`} onClick={() => setShowNote((v) => !v)} aria-pressed={showNote} title="Add the post's caption or your notes" aria-label="Add notes">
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

      {categories.length > 0 && (
        <div className="ln-pills" role="tablist" aria-label="Categories">
          <button role="tab" aria-selected={!cat} className={!cat ? "is-on" : ""} onClick={() => setCat(null)}>
            All
          </button>
          {categories.map(([c, n]) => (
            <button key={c} role="tab" aria-selected={cat === c} className={cat === c ? "is-on" : ""} onClick={() => setCat(cat === c ? null : c)}>
              {c} <span>{n}</span>
            </button>
          ))}
        </div>
      )}

      <div className="ln-bar">
        <div className="ln-seg" role="tablist" aria-label="View">
          <button role="tab" aria-selected={view === "saved"} className={view === "saved" ? "is-on" : ""} onClick={() => setView("saved")}>
            Saved <span>{inCat.length}</span>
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
              <Card
                key={it.id}
                it={it}
                fresh={fresh === it.id}
                busy={!!busy}
                categories={categories.map(([c]) => c)}
                onRemove={() => remove(it)}
                onRetry={(n) => add(it.url, { retry: true, note: n })}
                onSave={(p) => save(it, p)}
                onAddShots={() => pickShots(it.id)}
                onOpenImage={(index) => setViewer({ images: it.images, index })}
                onCategory={(c) => setCat(c)}
              />
            ))}
          </div>
        ) : (
          !busy && (
            <div className="ln-empty">
              <p>{q || cat ? "Nothing matches." : "Nothing saved yet."}</p>
              {!q && !cat && <span>Paste a link above, or add screenshots of a picture post.</span>}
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
                        <a key={f.id} href={f.url || undefined} target="_blank" rel="noopener noreferrer" title={cleanTitle(f.topic || f.title) || f.url}>
                          {f.thumbnail || f.images[0] ? <img src={f.thumbnail || f.images[0]} alt="" loading="lazy" /> : <i>{PLATFORM[f.platform][0]}</i>}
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

      {tray && (
        <div className="ln-sheet-wrap" onClick={(e) => e.target === e.currentTarget && !uploading && closeTray()}>
          <div className="ln-sheet" role="dialog" aria-modal="true" aria-label="Save screenshots">
            <header>
              <h2>{tray.forId ? "Add screenshots" : "Save screenshots"}</h2>
              <button type="button" className="ln-icon" onClick={closeTray} disabled={uploading} aria-label="Close">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
              </button>
            </header>
            <div className="ln-strip">
              {tray.previews.map((p, i) => (
                <figure key={p}>
                  <img src={p} alt={`Screenshot ${i + 1}`} />
                  <button
                    type="button"
                    aria-label={`Remove screenshot ${i + 1}`}
                    onClick={() =>
                      setTray((t) => {
                        if (!t) return t;
                        URL.revokeObjectURL(t.previews[i]);
                        const files = t.files.filter((_, j) => j !== i);
                        return files.length ? { ...t, files, previews: t.previews.filter((_, j) => j !== i) } : null;
                      })
                    }
                  >
                    ×
                  </button>
                </figure>
              ))}
              {tray.files.length < MAX_SHOTS && (
                <button type="button" className="ln-strip__add" onClick={() => pickShots(tray.forId)} aria-label="Add more screenshots">
                  +
                </button>
              )}
            </div>
            {!tray.forId && (
              <>
                <input className="ln-field" value={tray.url} onChange={(e) => setTray((t) => t && { ...t, url: e.target.value })} placeholder="Link to the post (optional)" inputMode="url" />
                <textarea className="ln-field" value={tray.note} onChange={(e) => setTray((t) => t && { ...t, note: e.target.value })} placeholder="A title or note (optional)" rows={2} />
              </>
            )}
            <button type="button" className="ln-sheet__go" onClick={() => void saveShots()} disabled={uploading}>
              {uploading ? <span className="ln-spin" aria-hidden="true" /> : `Save ${tray.files.length} ${tray.files.length === 1 ? "screenshot" : "screenshots"}`}
            </button>
          </div>
        </div>
      )}

      {viewer && <Viewer images={viewer.images} index={viewer.index} onClose={() => setViewer(null)} />}
    </div>
  );
}

function Card({
  it,
  fresh,
  busy,
  categories,
  onRemove,
  onRetry,
  onSave,
  onAddShots,
  onOpenImage,
  onCategory,
}: {
  it: LearningItem;
  fresh: boolean;
  busy: boolean;
  categories: string[];
  onRemove: () => void;
  onRetry: (note: string) => void;
  onSave: (p: { topic: string; category: string; tools: LearningTool[] }) => Promise<void>;
  onAddShots: () => void;
  onOpenImage: (index: number) => void;
  onCategory: (c: string) => void;
}) {
  const [note, setNote] = useState("");
  const [edit, setEdit] = useState<{ topic: string; category: string; tools: LearningTool[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const shots = isShots(it);
  // Shorts, Reels and TikToks are portrait; plain pages get a wide picture.
  const tall = it.platform !== "web";
  const heading = it.topic || cleanTitle(it.title) || (shots ? (it.note.split("\n")[0] || (it.url ? hostOf(it.url) : "Screenshots")) : hostOf(it.url));

  const startEdit = () => setEdit({ topic: it.topic || heading, category: it.category || "", tools: it.tools.length ? it.tools.map((t) => ({ ...t })) : [{ name: "", what: "", link: null }] });
  const setTool = (i: number, p: Partial<LearningTool>) => setEdit((e) => e && { ...e, tools: e.tools.map((t, j) => (j === i ? { ...t, ...p } : t)) });
  const commit = async () => {
    if (!edit) return;
    setSaving(true);
    try {
      await onSave({ topic: edit.topic, category: edit.category, tools: edit.tools.filter((t) => t.name.trim()) });
      setEdit(null);
      toast.success("Saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save.");
    } finally {
      setSaving(false);
    }
  };

  const thumb = it.thumbnail || null;
  return (
    <article className={`ln-card ln-p--${it.platform} ${shots || !thumb ? "ln-card--wide" : ""} ${fresh ? "is-fresh" : ""} ${it.status === "failed" ? "is-failed" : ""} ${edit ? "is-editing" : ""}`}>
      {!shots && thumb && (
        <a className={`ln-thumb ${tall ? "ln-thumb--tall" : ""}`} href={it.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${heading}`}>
          <img src={thumb} alt="" loading="lazy" />
          <i className="ln-thumb__play" aria-hidden="true">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
          </i>
        </a>
      )}
      <div className="ln-card__body">
        <div className="ln-meta">
          {it.url ? <span className="ln-chip ln-chip--plat">{PLATFORM[it.platform]}</span> : <span className="ln-chip ln-chip--plat">Screenshots</span>}
          {it.category && !edit && (
            <button type="button" className="ln-cat" onClick={() => onCategory(it.category!)} title={`Show only ${it.category}`}>
              {it.category}
            </button>
          )}
          {it.author && <span className="ln-author">{it.author}</span>}
          <span className="ln-grow" />
          <time>{day(it.created_at)}</time>
        </div>

        {edit ? (
          <div className="ln-edit">
            <label>
              <span>Title</span>
              <input className="ln-field" value={edit.topic} onChange={(e) => setEdit({ ...edit, topic: e.target.value })} />
            </label>
            <label>
              <span>Category</span>
              <input className="ln-field" list={`ln-cats-${it.id}`} value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })} placeholder="e.g. Video editing" />
              <datalist id={`ln-cats-${it.id}`}>
                {categories.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </label>
            <div className="ln-edit__tools">
              <span>Tools</span>
              {edit.tools.map((t, i) => (
                <div className="ln-edit__row" key={i}>
                  <input className="ln-field" value={t.name} onChange={(e) => setTool(i, { name: e.target.value })} placeholder="Tool" aria-label="Tool name" />
                  <input className="ln-field" value={t.what} onChange={(e) => setTool(i, { what: e.target.value })} placeholder="What it does" aria-label="What it does" />
                  <input className="ln-field" value={t.link || ""} onChange={(e) => setTool(i, { link: e.target.value || null })} placeholder="Link (optional)" aria-label="Link" inputMode="url" />
                  <button type="button" className="ln-icon" onClick={() => setEdit({ ...edit, tools: edit.tools.filter((_, j) => j !== i) })} aria-label="Remove tool">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
                  </button>
                </div>
              ))}
              <button type="button" className="ln-link-btn" onClick={() => setEdit({ ...edit, tools: [...edit.tools, { name: "", what: "", link: null }] })}>
                + Add a tool
              </button>
            </div>
            <div className="ln-edit__actions">
              <button type="button" className="ln-btn ln-btn--ghost" onClick={() => setEdit(null)} disabled={saving}>
                Cancel
              </button>
              <button type="button" className="ln-btn" onClick={() => void commit()} disabled={saving}>
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        ) : (
          <>
            <h2 className="ln-title">{heading}</h2>
            {it.topic && it.title && <p className="ln-src-title">{cleanTitle(it.title)}</p>}
            {shots && it.note && it.note.split("\n")[0] !== heading && <p className="ln-note">{it.note}</p>}

            {it.images.length > 0 && (
              <div className="ln-gallery">
                {it.images.map((src, i) => (
                  <button type="button" key={src} onClick={() => onOpenImage(i)} aria-label={`Open screenshot ${i + 1} of ${it.images.length}`}>
                    <img src={src} alt="" loading="lazy" />
                  </button>
                ))}
              </div>
            )}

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
                {it.platform !== "youtube" && <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Paste the caption or the text here" rows={3} />}
                <div className="ln-fail__actions">
                  <button type="button" className="ln-btn" disabled={busy} onClick={() => onRetry(note)}>
                    Try again
                  </button>
                  <button type="button" className="ln-btn ln-btn--ghost" onClick={onAddShots}>
                    Save screenshots instead
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {!edit && (
          <footer className="ln-foot">
            {it.status === "ready" && it.transcript_source && !shots && <span className="ln-how">{SOURCE[it.transcript_source] || ""}{it.provider ? ` · ${it.provider}` : ""}</span>}
            {shots && it.url && (
              <a className="ln-how ln-how--link" href={it.url} target="_blank" rel="noopener noreferrer">
                Open the post ↗
              </a>
            )}
            <span className="ln-grow" />
            {shots && (
              <button type="button" className="ln-icon" onClick={onAddShots} aria-label="Add more screenshots" title="Add more screenshots">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M12 9v6M9 12h6" /></svg>
              </button>
            )}
            <button type="button" className="ln-icon ln-icon--edit" onClick={startEdit} aria-label="Edit" title="Edit title, category and tools">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z" /><path d="m13.5 6.5 4 4" /></svg>
            </button>
            <button type="button" className="ln-icon" onClick={onRemove} aria-label="Delete" title="Delete">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" /></svg>
            </button>
          </footer>
        )}
      </div>
    </article>
  );
}

/** Full-screen screenshots: swipe (or arrow keys) between them; tap outside or Esc to close. */
function Viewer({ images, index, onClose }: { images: string[]; index: number; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(index);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollLeft = index * el.clientWidth;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && ref.current) {
        ref.current.scrollBy({ left: (e.key === "ArrowRight" ? 1 : -1) * ref.current.clientWidth, behavior: "smooth" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="ln-viewer" role="dialog" aria-modal="true" aria-label="Screenshots">
      <div className="ln-viewer__track" ref={ref} onScroll={(e) => setAt(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}>
        {images.map((src, i) => (
          <div key={src} className="ln-viewer__slide" onClick={(e) => e.target === e.currentTarget && onClose()}>
            <img src={src} alt={`Screenshot ${i + 1}`} />
          </div>
        ))}
      </div>
      <button type="button" className="ln-viewer__close" onClick={onClose} aria-label="Close">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
      </button>
      {images.length > 1 && (
        <div className="ln-viewer__dots" aria-hidden="true">
          {images.map((_, i) => (
            <i key={i} className={i === at ? "is-on" : ""} />
          ))}
        </div>
      )}
    </div>
  );
}

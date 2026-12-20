"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { useTheme } from "@/components/ThemeProvider";
import { uploadNoteImage } from "@/lib/notes/formatters";
import { excerptOf } from "@/lib/docs/text";
import { COVERS, coverOf, type DocFull, type ShareMode, type SharedDoc } from "@/lib/docs/types";

const DocEditor = dynamic(() => import("./DocEditor"), {
  ssr: false,
  loading: () => <div className="dk-editor-skeleton" aria-hidden="true"><span /><span /><span /></div>,
});

export type DocSource = { kind: "owner"; id: string } | { kind: "link"; token: string };

type Status = "saved" | "dirty" | "saving" | "error" | "conflict" | "readonly";
type Pending = { title?: string; content?: unknown[]; icon?: string | null; cover?: string | null };

const EMOJIS = [
  "📄", "📝", "📌", "📎", "📚", "🗂️", "🧭", "🎯", "🚀", "💡", "✅", "🗓️",
  "📊", "📈", "💰", "🪙", "🛡️", "🔒", "⚖️", "🧪", "🛠️", "⚙️", "💻", "📱",
  "🎨", "✨", "🔥", "🌱", "🌍", "🏦", "🤝", "👥", "💬", "📣", "🎉", "⭐",
  "❤️", "🧠", "📦", "🧾",
];

const api = (source: DocSource) => (source.kind === "owner" ? `/api/docs/${source.id}` : `/api/docs/share/${source.token}`);

/** Minimum gap between saves: link editors are rate limited (20 / minute). */
const SAVE_GAP = { owner: 900, link: 3200 };

export function DocPage({ source }: { source: DocSource }) {
  const router = useRouter();
  const { theme } = useTheme();
  const isOwner = source.kind === "owner";

  const [doc, setDoc] = useState<(DocFull | (SharedDoc & { share?: undefined })) | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [icon, setIcon] = useState<string | null>(null);
  const [cover, setCover] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>("saved");
  const [share, setShare] = useState<{ token: string; mode: ShareMode } | null>(null);
  const [linkMode, setLinkMode] = useState<ShareMode>("view");
  const [panel, setPanel] = useState<null | "share" | "emoji" | "cover" | "menu">(null);

  const version = useRef(0);
  const pending = useRef<Pending>({});
  const inFlight = useRef(false);
  const lastSave = useRef(0);
  const timer = useRef<number>(0);
  const applyingRemote = useRef(false);
  const editorApi = useRef<{ replace: (b: unknown[]) => void; focusStart: () => void } | null>(null);
  const contentRef = useRef<unknown[]>([]);
  const titleRef = useRef<HTMLTextAreaElement>(null);

  const editable = isOwner || linkMode === "edit";

  /* ── Load ── */
  const load = useCallback(async () => {
    try {
      const res = await fetch(api(source), { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not open this doc");
      const d = data.doc as DocFull | SharedDoc;
      version.current = d.version;
      contentRef.current = d.content;
      setDoc(d);
      setTitle(d.title);
      setIcon(d.icon);
      setCover(d.cover);
      if ("share" in d) setShare(d.share);
      if ("mode" in d) setLinkMode(d.mode);
      setStatus("saved");
      return d;
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Could not open this doc");
      return null;
    }
  }, [source]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (doc) document.title = `${doc && title ? title : "Untitled"} – Docs`;
  }, [doc, title]);

  /* ── Save (debounced, one request at a time, never overwrites someone else's newer save) ── */
  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (inFlight.current) return;
    const patch = pending.current;
    if (!Object.keys(patch).length) return;
    const gap = SAVE_GAP[source.kind] - (Date.now() - lastSave.current);
    if (gap > 0) {
      timer.current = window.setTimeout(flush, gap);
      return;
    }
    pending.current = {};
    inFlight.current = true;
    lastSave.current = Date.now();
    setStatus("saving");
    const body: Record<string, unknown> = { ...patch, baseVersion: version.current };
    if (patch.content) body.excerpt = excerptOf(patch.content);
    try {
      const res = await fetch(api(source), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409) {
        pending.current = { ...patch, ...pending.current };
        setStatus("conflict");
        return;
      }
      if (res.status === 403 && data.code === "view_only") {
        setLinkMode("view");
        setStatus("readonly");
        toast("The owner made this link view only.");
        return;
      }
      if (!res.ok) throw new Error(data.error || "Could not save");
      version.current = data.version;
      if (Object.keys(pending.current).length) {
        setStatus("dirty");
        timer.current = window.setTimeout(flush, SAVE_GAP[source.kind]);
      } else setStatus("saved");
    } catch (err) {
      pending.current = { ...patch, ...pending.current };
      setStatus("error");
      timer.current = window.setTimeout(flush, 5000); // retry quietly
      if (!navigator.onLine) return;
      console.warn("Doc save failed:", err);
    } finally {
      inFlight.current = false;
    }
  }, [source]);

  const queue = useCallback(
    (p: Pending) => {
      pending.current = { ...pending.current, ...p };
      setStatus((s) => (s === "conflict" ? s : "dirty"));
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, 700);
    },
    [flush]
  );

  // Warn before leaving with unsaved edits; save when the tab is hidden.
  useEffect(() => {
    const before = (e: BeforeUnloadEvent) => {
      if (Object.keys(pending.current).length || inFlight.current) e.preventDefault();
    };
    const hide = () => document.visibilityState === "hidden" && flush();
    window.addEventListener("beforeunload", before);
    document.addEventListener("visibilitychange", hide);
    return () => {
      window.removeEventListener("beforeunload", before);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [flush]);

  /* ── Pick up other people's edits (every 15 s while visible and nothing unsaved here) ── */
  const applyLatest = useCallback(async () => {
    const res = await fetch(api(source), { cache: "no-store" });
    if (!res.ok) return;
    const d = (await res.json()).doc as DocFull | SharedDoc;
    version.current = d.version;
    contentRef.current = d.content;
    setTitle(d.title);
    setIcon(d.icon);
    setCover(d.cover);
    if ("mode" in d) setLinkMode(d.mode);
    applyingRemote.current = true;
    editorApi.current?.replace(d.content);
    window.setTimeout(() => (applyingRemote.current = false), 0);
  }, [source]);

  useEffect(() => {
    if (!doc) return;
    const id = window.setInterval(async () => {
      if (document.visibilityState !== "visible" || inFlight.current || Object.keys(pending.current).length) return;
      try {
        const res = await fetch(`${api(source)}?meta=1`, { cache: "no-store" });
        if (!res.ok) return;
        const m = await res.json();
        if (typeof m.share_mode === "string" && m.share_mode !== linkMode && !isOwner) {
          setLinkMode(m.share_mode);
          setStatus(m.share_mode === "edit" ? "saved" : "readonly");
        }
        if (m.version > version.current) {
          await applyLatest();
          toast("Updated with the latest changes", { icon: "↻", id: "doc-sync" });
        }
      } catch {
        /* offline — try again next time */
      }
    }, 15000);
    return () => window.clearInterval(id);
  }, [doc, source, applyLatest, linkMode, isOwner]);

  /* ── Conflict choices ── */
  const reloadLatest = async () => {
    pending.current = {};
    await applyLatest();
    setStatus("saved");
  };
  const keepMine = async () => {
    const res = await fetch(`${api(source)}?meta=1`, { cache: "no-store" });
    if (!res.ok) return;
    const m = await res.json();
    version.current = m.version;
    pending.current = { title, icon, cover, content: contentRef.current, ...pending.current };
    if (!isOwner) {
      delete pending.current.icon;
      delete pending.current.cover;
    }
    setStatus("dirty");
    flush();
  };

  /* ── Title: grows with its text; Enter jumps into the body ── */
  useLayoutEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [title, doc]);

  /* ── Share ── */
  const setSharing = async (mode: ShareMode | null) => {
    if (source.kind !== "owner") return;
    try {
      const res = await fetch(`/api/docs/${source.id}/share`, {
        method: mode ? "POST" : "DELETE",
        headers: { "Content-Type": "application/json" },
        body: mode ? JSON.stringify({ mode }) : undefined,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not change sharing");
      setShare(data.share);
      if (!mode) toast.success("Link turned off. It no longer works.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not change sharing");
    }
  };
  const shareUrl = share ? `${typeof window !== "undefined" ? location.origin : ""}/p/${share.token}` : "";
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast.success("Link copied");
    } catch {
      toast.error("Couldn't copy. Select the link and copy it.");
    }
  };

  const remove = async () => {
    if (source.kind !== "owner") return;
    const res = await fetch(`/api/docs/${source.id}`, { method: "DELETE" });
    if (!res.ok) return toast.error("Could not delete the doc");
    pending.current = {};
    toast.success("Doc deleted");
    router.replace("/docs");
  };

  // Close popovers on outside click / Escape.
  useEffect(() => {
    if (!panel) return;
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest(".dk-pop, [data-pop-trigger]")) setPanel(null);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setPanel(null);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [panel]);

  /* ── Images: stored once, shown through the share link for link visitors ── */
  const uploadFile = useCallback(
    (file: File) => uploadNoteImage(file, source.kind === "owner" ? undefined : `/api/docs/share/${source.token}/upload-image`),
    [source]
  );
  const resolveFileUrl = useCallback(
    async (url: string) =>
      source.kind === "link" && url.startsWith("/api/notes/image/")
        ? `/api/docs/share/${source.token}/image/${url.slice("/api/notes/image/".length)}`
        : url,
    [source]
  );

  /* ── Download as Word ── */
  const [exporting, setExporting] = useState(false);
  const downloadDoc = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setPanel(null);
    try {
      const { downloadDocx } = await import("@/lib/docs/toDocx");
      const name = await downloadDocx({ title, icon, blocks: contentRef.current, resolveUrl: resolveFileUrl });
      toast.success(`Downloaded ${name}`);
    } catch (e) {
      console.error(e);
      toast.error("Couldn’t create the Word file. Please try again.");
    } finally {
      setExporting(false);
    }
  }, [exporting, title, icon, resolveFileUrl]);

  if (loadError) {
    return (
      <div className="dk-shell">
        <div className="dk-gone">
          <div className="dk-gone__icon">📄</div>
          <h1>{source.kind === "link" ? "This link doesn't work" : "Couldn't open this doc"}</h1>
          <p>{loadError}</p>
          {isOwner && (
            <Link href="/docs" className="dk-btn dk-btn--primary">
              Back to Docs
            </Link>
          )}
        </div>
      </div>
    );
  }

  const cv = coverOf(cover);
  const statusText: Record<Status, string> = {
    saved: "Saved",
    dirty: "Edited",
    saving: "Saving…",
    error: "Offline — will retry",
    conflict: "Changed elsewhere",
    readonly: "View only",
  };

  return (
    <div className="dk-shell">
      {/* ── Top bar (frosted) ── */}
      <header className="dk-bar">
        {isOwner ? (
          <Link href="/docs" className="dk-back" aria-label="All docs">
            <svg width="11" height="18" viewBox="0 0 11 18" aria-hidden="true">
              <path d="M9.5 1.5 2 9l7.5 7.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Docs
          </Link>
        ) : (
          <span className="dk-crumb dk-crumb--brand">Shared doc</span>
        )}
        <span className="dk-crumb" title={title || "Untitled"}>
          {icon && <span aria-hidden="true">{icon}</span>}
          {title || "Untitled"}
        </span>
        <span className="dk-grow" />
        {doc && (
          <span className={`dk-status dk-status--${status}`} aria-live="polite">
            {status === "saving" ? <span className="dk-spinner" aria-hidden="true" /> : <span className="dk-status__dot" aria-hidden="true" />}
            {!isOwner && !editable ? "View only" : statusText[status]}
          </span>
        )}
        {!isOwner && doc && editable && <span className="dk-pill">Anyone with this link can edit</span>}
        {!isOwner && doc && (
          <button type="button" className="dk-btn" onClick={downloadDoc} disabled={exporting} aria-label="Download as Word document">
            <DownloadGlyph />
            {exporting ? "Preparing…" : "Download"}
          </button>
        )}
        {isOwner && doc && (
          <>
            <div className="dk-popwrap">
              <button
                type="button"
                data-pop-trigger
                className={`dk-btn ${share ? "dk-btn--shared" : "dk-btn--primary"}`}
                onClick={() => setPanel((p) => (p === "share" ? null : "share"))}
                aria-expanded={panel === "share"}
              >
                {share ? (
                  <>
                    <span className="dk-live" aria-hidden="true" /> Shared
                  </>
                ) : (
                  "Share"
                )}
              </button>
              {panel === "share" && (
                <div className="dk-pop dk-share" role="dialog" aria-label="Share this doc">
                  <div className="dk-share__row">
                    <div>
                      <b>Share to web</b>
                      <small>{share ? "Anyone with the link can open it. No sign-in needed." : "Create a link anyone can open."}</small>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={!!share}
                      aria-label="Share to web"
                      className={`dk-switch ${share ? "is-on" : ""}`}
                      onClick={() => setSharing(share ? null : "view")}
                    >
                      <span />
                    </button>
                  </div>
                  {share && (
                    <>
                      <div className="dk-seg" role="radiogroup" aria-label="People with the link">
                        {(["view", "edit"] as ShareMode[]).map((m) => (
                          <button
                            key={m}
                            type="button"
                            role="radio"
                            aria-checked={share.mode === m}
                            className={share.mode === m ? "is-on" : ""}
                            onClick={() => share.mode !== m && setSharing(m)}
                          >
                            {m === "view" ? "Can view" : "Can edit"}
                          </button>
                        ))}
                      </div>
                      {share.mode === "edit" && (
                        <p className="dk-share__warn">Anyone with this link can change the doc. Switch back to “Can view” or turn sharing off any time.</p>
                      )}
                      <div className="dk-link">
                        <input readOnly value={shareUrl} onFocus={(e) => e.currentTarget.select()} aria-label="Share link" />
                        <button type="button" className="dk-btn dk-btn--primary" onClick={copyLink}>
                          Copy link
                        </button>
                      </div>
                      <div className="dk-share__foot">
                        <a href={shareUrl} target="_blank" rel="noreferrer">
                          Open link ↗
                        </a>
                        <button type="button" className="dk-textbtn dk-textbtn--danger" onClick={() => setSharing(null)}>
                          Stop sharing
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
            <div className="dk-popwrap">
              <button
                type="button"
                data-pop-trigger
                className="dk-round"
                aria-label="More"
                onClick={() => setPanel((p) => (p === "menu" ? null : "menu"))}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <circle cx="5" cy="12" r="1.8" />
                  <circle cx="12" cy="12" r="1.8" />
                  <circle cx="19" cy="12" r="1.8" />
                </svg>
              </button>
              {panel === "menu" && <DeleteMenu onDelete={remove} onDownload={downloadDoc} exporting={exporting} />}
            </div>
          </>
        )}
      </header>

      {status === "conflict" && (
        <div className="dk-banner" role="alert">
          <span>Someone else changed this doc while you were editing.</span>
          <button type="button" className="dk-btn" onClick={reloadLatest}>
            Show their version
          </button>
          <button type="button" className="dk-btn dk-btn--primary" onClick={keepMine}>
            Keep mine
          </button>
        </div>
      )}

      {/* ── Cover ── */}
      {cv && (
        <div className="dk-cover" style={{ ["--c-from" as string]: cv.from, ["--c-to" as string]: cv.to }}>
          {isOwner && (
            <div className="dk-cover__tools">
              <div className="dk-popwrap">
                <button type="button" data-pop-trigger className="dk-glassbtn" onClick={() => setPanel((p) => (p === "cover" ? null : "cover"))}>
                  Change cover
                </button>
                {panel === "cover" && (
                  <CoverPicker
                    value={cover}
                    onPick={(c) => {
                      setCover(c);
                      queue({ cover: c });
                      setPanel(null);
                    }}
                  />
                )}
              </div>
            </div>
          )}
        </div>
      )}

      <main className={`dk-page ${cv ? "has-cover" : ""}`}>
        {!doc ? (
          <div className="dk-editor-skeleton dk-editor-skeleton--page" aria-hidden="true">
            <span className="is-title" />
            <span />
            <span />
            <span />
          </div>
        ) : (
          <>
            {icon && (
              <div className="dk-popwrap dk-iconwrap">
                <button
                  type="button"
                  data-pop-trigger
                  className="dk-icon"
                  disabled={!isOwner}
                  onClick={() => setPanel((p) => (p === "emoji" ? null : "emoji"))}
                  aria-label="Change icon"
                >
                  {icon}
                </button>
                {panel === "emoji" && (
                  <EmojiPicker
                    onPick={(e) => {
                      setIcon(e);
                      queue({ icon: e });
                      setPanel(null);
                    }}
                  />
                )}
              </div>
            )}

            {isOwner && (!icon || !cv) && (
              <div className="dk-addrow">
                {!icon && (
                  <div className="dk-popwrap">
                    <button type="button" data-pop-trigger className="dk-ghost" onClick={() => setPanel((p) => (p === "emoji" ? null : "emoji"))}>
                      ☺︎ Add icon
                    </button>
                    {panel === "emoji" && (
                      <EmojiPicker
                        onPick={(e) => {
                          setIcon(e);
                          queue({ icon: e });
                          setPanel(null);
                        }}
                      />
                    )}
                  </div>
                )}
                {!cv && (
                  <button
                    type="button"
                    className="dk-ghost"
                    onClick={() => {
                      const c = COVERS[Math.floor(Math.random() * COVERS.length)].key;
                      setCover(c);
                      queue({ cover: c });
                    }}
                  >
                    ▭ Add cover
                  </button>
                )}
              </div>
            )}

            <textarea
              ref={titleRef}
              className="dk-title"
              value={title}
              placeholder="Untitled"
              rows={1}
              readOnly={!editable}
              aria-label="Title"
              onChange={(e) => {
                const v = e.target.value.replace(/\n/g, "");
                setTitle(v);
                queue({ title: v });
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || (e.key === "ArrowDown" && e.currentTarget.selectionStart === title.length)) {
                  e.preventDefault();
                  editorApi.current?.focusStart();
                }
              }}
            />
            {doc && "updated_at" in doc && (
              <p className="dk-meta">
                Edited {new Date(doc.updated_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
              </p>
            )}

            <div className="dk-editor">
              <DocEditor
                initial={doc.content}
                editable={editable}
                theme={theme === "light" ? "light" : "dark"}
                uploadFile={editable ? uploadFile : undefined}
                resolveFileUrl={resolveFileUrl}
                onReady={(a) => (editorApi.current = a)}
                onChange={(blocks) => {
                  contentRef.current = blocks;
                  if (applyingRemote.current || !editable) return;
                  queue({ content: blocks });
                }}
              />
            </div>
          </>
        )}
      </main>

      {!isOwner && (
        <footer className="dk-foot">{editable ? "Changes save automatically." : "You’re viewing a shared doc."}</footer>
      )}
    </div>
  );
}

function EmojiPicker({ onPick }: { onPick: (e: string | null) => void }) {
  return (
    <div className="dk-pop dk-emoji" role="dialog" aria-label="Choose an icon">
      <div className="dk-emoji__grid">
        {EMOJIS.map((e) => (
          <button key={e} type="button" onClick={() => onPick(e)} aria-label={`Icon ${e}`}>
            {e}
          </button>
        ))}
      </div>
      <button type="button" className="dk-textbtn" onClick={() => onPick(null)}>
        Remove icon
      </button>
    </div>
  );
}

function CoverPicker({ value, onPick }: { value: string | null; onPick: (c: string | null) => void }) {
  return (
    <div className="dk-pop dk-coverpick" role="dialog" aria-label="Choose a cover">
      <div className="dk-coverpick__grid">
        {COVERS.map((c) => (
          <button
            key={c.key}
            type="button"
            aria-label={c.label}
            title={c.label}
            className={value === c.key ? "is-on" : ""}
            style={{ ["--c-from" as string]: c.from, ["--c-to" as string]: c.to }}
            onClick={() => onPick(c.key)}
          />
        ))}
      </div>
      <button type="button" className="dk-textbtn" onClick={() => onPick(null)}>
        Remove cover
      </button>
    </div>
  );
}

function DownloadGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 4v11M7 10.5 12 15.5l5-5M5 19.5h14" />
    </svg>
  );
}

function DeleteMenu({ onDelete, onDownload, exporting }: { onDelete: () => void; onDownload: () => void; exporting: boolean }) {
  const [sure, setSure] = useState(false);
  return (
    <div className="dk-pop dk-menu" role="menu">
      {sure ? (
        <>
          <p className="dk-menu__note">Delete this doc for everyone? Its share link stops working. This can&apos;t be undone.</p>
          <div className="dk-menu__row">
            <button type="button" className="dk-btn" onClick={() => setSure(false)}>
              Keep
            </button>
            <button type="button" className="dk-btn dk-btn--danger" onClick={onDelete}>
              Delete
            </button>
          </div>
        </>
      ) : (
        <>
          <button type="button" role="menuitem" className="dk-menu__item" onClick={onDownload} disabled={exporting}>
            <DownloadGlyph />
            {exporting ? "Preparing…" : "Download as Word (.docx)"}
          </button>
          <div className="dk-menu__sep" role="separator" />
          <button type="button" role="menuitem" className="dk-menu__item dk-menu__item--danger" onClick={() => setSure(true)}>
            Delete doc
          </button>
        </>
      )}
    </div>
  );
}

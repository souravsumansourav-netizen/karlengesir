"use client";

import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNotes } from "@/lib/notes/useNotes";
import type { Note } from "@/lib/notes/types";
import toast from "react-hot-toast";
import { NoteInput, readClipboard, type NoteSeed } from "@/components/notes/NoteInput";
import { NoteCard } from "@/components/notes/NoteCard";
import { NoteModal } from "@/components/notes/NoteModal";
import { NoteSkeleton } from "@/components/notes/NoteSkeleton";
import { EmptyNotes } from "@/components/notes/EmptyNotes";
import styles from "@/components/notes/notes.module.css";
import { useTabAction } from "@/lib/app/tabAction";

type Range = "all" | "today" | "week" | "month";
const TABS: { key: Range; label: string }[] = [
  { key: "all", label: "All" },
  { key: "today", label: "Today" },
  { key: "week", label: "This Week" },
  { key: "month", label: "This Month" },
];

const reduceMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
/** Monday of the current week */
const startOfWeek = (d: Date) => {
  const s = startOfDay(d);
  s.setDate(s.getDate() - ((s.getDay() + 6) % 7));
  return s;
};

const IconPencil = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z" />
    <path d="M13.5 6.5l4 4" />
  </svg>
);
const DocIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
    <path d="M14 3v5h5M9 13h6M9 17h4" />
  </svg>
);
const Chevron = ({ dir }: { dir: "left" | "right" }) => (
  <svg width="10" height="12" viewBox="0 0 10 12" aria-hidden="true">
    <path d={dir === "left" ? "M8.5 1L2 6l6.5 5z" : "M1.5 1L8 6l-6.5 5z"} fill="currentColor" />
  </svg>
);

export default function NotesBoardPage() {
  const { notes, loading, addNote, updateNote, deleteNote } = useNotes();
  const [activeNote, setActiveNote] = useState<Note | null>(null);
  const [composing, setComposing] = useState(false);
  const [seed, setSeed] = useState<NoteSeed | null>(null);
  const [closing, setClosing] = useState(false);
  const quickRef = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const [makingDoc, setMakingDoc] = useState(false);
  /** Turn a note (or the draft being written) into a doc and open it. */
  const makeDoc = async (content: string, noteId?: string) => {
    if (!content.trim()) return toast.error("Write something first.");
    setMakingDoc(true);
    try {
      const { makeDocFromNote } = await import("@/lib/docs/fromNote");
      const id = await makeDocFromNote(content, noteId);
      router.push(`/docs/${id}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not make the doc");
      setMakingDoc(false);
    }
  };
  /** Open the new-note sheet, optionally starting with typed / pasted content. */
  const startNote = (from: NoteSeed | null = null) => {
    setSeed(from);
    setClosing(false);
    setComposing(true);
  };
  useTabAction("New note", () => startNote());
  const [range, setRange] = useState<Range>("all");
  const [month, setMonth] = useState(() => {
    const n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), 1);
  });

  const handleUpdate = async (id: string, content: string): Promise<boolean> => {
    const success = await updateNote(id, content);
    if (success) {
      // Update active note in modal if open
      setActiveNote((prev) => (prev && prev.id === id ? { ...prev, content, updated_at: new Date().toISOString() } : prev));
    }
    return success;
  };

  const handleDelete = (id: string) => {
    deleteNote(id);
    if (activeNote && activeNote.id === id) setActiveNote(null);
  };

  // ── Time filter ─────────────────────────────────────────────
  const counts = useMemo(() => {
    const now = new Date();
    const today = startOfDay(now).getTime();
    const week = startOfWeek(now).getTime();
    const mStart = month.getTime();
    const mEnd = new Date(month.getFullYear(), month.getMonth() + 1, 1).getTime();
    const inRange: Record<Range, Note[]> = { all: notes, today: [], week: [], month: [] };
    for (const n of notes) {
      const t = new Date(n.updated_at).getTime();
      if (t >= today) inRange.today.push(n);
      if (t >= week) inRange.week.push(n);
      if (t >= mStart && t < mEnd) inRange.month.push(n);
    }
    const c = { all: notes.length, today: inRange.today.length, week: inRange.week.length, month: inRange.month.length };
    return { c, inRange };
  }, [notes, month]);
  const shown = counts.inRange[range];

  const monthLabel = month.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const thisMonth = (() => {
    const n = new Date();
    return month.getFullYear() === n.getFullYear() && month.getMonth() === n.getMonth();
  })();
  const shiftMonth = (by: number) => {
    setMonth((m) => new Date(m.getFullYear(), m.getMonth() + by, 1));
    setRange("month");
  };

  // ── Sliding underline under the active tab ─────────────────
  const tabsRef = useRef<HTMLDivElement>(null);
  const [bar, setBar] = useState<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const el = tabsRef.current?.querySelector<HTMLElement>(`[data-key="${range}"]`);
      if (el) setBar({ x: el.offsetLeft, w: el.offsetWidth });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [range, counts.c]);

  // ── Composer sheet (slides in from the right) ─────────────────
  const composerRef = useRef<HTMLDivElement>(null);
  const closeComposer = () => {
    if (reduceMotion()) return finishClose();
    setClosing(true); // slide out the way it came in, then unmount
    window.setTimeout(finishClose, 300);
  };
  const finishClose = () => {
    setComposing(false);
    setClosing(false);
    setSeed(null);
  };
  useEffect(() => {
    if (!composing) return;
    // A seeded note focuses itself (so fast typing isn't lost); otherwise focus here.
    const t = seed ? 0 : window.setTimeout(() => composerRef.current?.querySelector("textarea")?.focus(), 60);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeComposer();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [composing]);

  // ⌘K (Ctrl+K) or "/" jumps to the quick note bar.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      const typing = tag === "INPUT" || tag === "TEXTAREA" || (e.target as HTMLElement)?.isContentEditable;
      if (((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") || (e.key === "/" && !typing)) {
        if (composing || activeNote) return;
        e.preventDefault();
        quickRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [composing, activeNote]);

  const saveNew = async (content: string) => {
    const ok = await addNote(content);
    if (ok) closeComposer();
    return ok;
  };

  const emptyText: Record<Range, string> = {
    all: "",
    today: "Nothing written today yet.",
    week: "No notes this week yet.",
    month: `No notes in ${monthLabel}.`,
  };

  return (
    <div className={styles.boardContainer}>
      {/* Header */}
      <section className={styles.boardHeader}>
        <div>
          <h1 className={styles.boardTitle}>My Notes</h1>
          <p className={styles.boardSubtitle}>Type or paste anything to share instantly.</p>
        </div>
      </section>

      {/* Tabs + month */}
      <div className={styles.boardToolbar}>
        <div className={styles.tabs} role="tablist" aria-label="Show notes from" ref={tabsRef}>
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              data-key={t.key}
              aria-selected={range === t.key}
              className={`${styles.tab} ${range === t.key ? styles.tabOn : ""}`}
              onClick={() => setRange(t.key)}
            >
              {t.key === "month" && !thisMonth ? month.toLocaleDateString("en-US", { month: "short" }) : t.label}
              {!loading && <span className={styles.tabCount}>{counts.c[t.key]}</span>}
            </button>
          ))}
          {bar && <span className={styles.tabBar} style={{ transform: `translateX(${bar.x}px)`, width: bar.w }} aria-hidden="true" />}
        </div>

        <div className={styles.monthNav}>
          <button type="button" className={styles.monthArrow} onClick={() => shiftMonth(-1)} aria-label="Previous month">
            <Chevron dir="left" />
          </button>
          <button type="button" className={styles.monthLabel} onClick={() => setRange("month")} aria-label={`Show ${monthLabel}`}>
            {monthLabel}
          </button>
          <button type="button" className={styles.monthArrow} onClick={() => shiftMonth(1)} disabled={thisMonth} aria-label="Next month">
            <Chevron dir="right" />
          </button>
        </div>
      </div>

      {/* Board */}
      <section id="notes-board-list" aria-label="Notes board">
        {loading ? (
          <NoteSkeleton />
        ) : notes.length === 0 ? (
          <EmptyNotes onNew={() => startNote()} />
        ) : (
          <div className={styles.masonryGrid}>
            {shown.map((note) => (
              <NoteCard key={note.id} note={note} onClick={setActiveNote} onDelete={handleDelete} />
            ))}
            {shown.length === 0 && <p className={styles.rangeEmpty}>{emptyText[range]}</p>}
            <button type="button" className={styles.newTile} onClick={() => startNote()}>
              <span className={styles.newTileIcon}>
                <IconPencil size={16} />
              </span>
              New Note
            </button>
          </div>
        )}
      </section>

      {/* Floating quick bar: type or paste to start a note, or tap + */}
      <div className={`${styles.dock} ${composing || activeNote ? styles.dockHidden : ""}`}>
        <label className={styles.dockField}>
          <svg className={styles.dockIcon} width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z" />
            <path d="M13.5 6.5l4 4" />
          </svg>
          <input
            ref={quickRef}
            className={styles.dockInput}
            placeholder="Type or paste a new note…"
            aria-label="Start a new note"
            value=""
            onChange={(e) => e.target.value && startNote({ text: e.target.value })}
            onPaste={(e) => {
              e.preventDefault();
              const clip = readClipboard(e.clipboardData);
              if (clip.files?.length || clip.text || clip.html) startNote(clip);
            }}
            tabIndex={composing || activeNote ? -1 : 0}
          />
          <kbd className={styles.dockKbd} aria-hidden="true">⌘K</kbd>
        </label>
        <button
          type="button"
          className={styles.dockNew}
          onClick={() => startNote()}
          aria-label="New note"
          title="New note"
          tabIndex={composing || activeNote ? -1 : 0}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
      </div>

      {/* New note: half-screen sheet from the right (same composer: text, tables, images) */}
      {composing && (
        <div
          className={`${styles.sideOverlay} ${closing ? styles.sideClosing : ""}`}
          role="dialog"
          aria-modal="true"
          aria-label="New note"
          onMouseDown={(e) => {
            if (e.target !== e.currentTarget) return;
            const text = composerRef.current?.querySelector("textarea")?.value.trim();
            if (!text) closeComposer(); // never lose typed text to a stray click
          }}
        >
          <aside className={styles.sidePanel} ref={composerRef}>
            <header className={styles.sideHead}>
              <div>
                <span className={styles.cardDate}>
                  {new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}
                </span>
                <h2 className={styles.composerTitle}>New Note</h2>
              </div>
              <button type="button" className={styles.roundBtn} onClick={closeComposer} aria-label="Close">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </header>
            <div className={styles.sideBody}>
              <NoteInput
                onSave={saveNew}
                seed={seed}
                footerStart={(getContent) => (
                  <button
                    type="button"
                    className={styles.docBtn}
                    disabled={makingDoc}
                    onClick={() => makeDoc(getContent())}
                    title="Turn this note into a doc page you can format and share"
                  >
                    <DocIcon />
                    {makingDoc ? "Making doc…" : "Make as doc"}
                  </button>
                )}
              />
            </div>
          </aside>
        </div>
      )}

      {/* Full View / Edit Modal */}
      <NoteModal
        note={activeNote}
        onClose={() => setActiveNote(null)}
        onUpdate={handleUpdate}
        onDelete={handleDelete}
        onMakeDoc={(n) => makeDoc(n.content, n.id)}
        makingDoc={makingDoc}
      />
    </div>
  );
}

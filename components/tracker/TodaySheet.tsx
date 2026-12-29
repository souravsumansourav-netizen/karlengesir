"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { friendlyDate, daysFromToday } from "@/lib/tracker/dates";
import { gradientOf, type TodayItem, type TrackerCategory, type TrackerTask } from "@/lib/tracker/types";
import { IconCalendar, IconCheck, IconClose, IconPeople, IconSearch, IconSun } from "./icons";

export interface TodayEntry {
  item: TodayItem;
  task: TrackerTask;
}

interface Props {
  open: boolean;
  /** YYYY-MM-DD (IST) from the server. */
  today: string;
  entries: TodayEntry[];
  /** Open tasks not on the list yet, for "Add from your tasks". */
  candidates: TrackerTask[];
  categories: TrackerCategory[];
  onClose: () => void;
  onToggleDone: (t: TrackerTask) => void;
  onRemove: (t: TrackerTask) => void;
  onAdd: (t: TrackerTask) => void;
  onOpenTask: (t: TrackerTask) => void;
  onReorder: (orderedIds: string[]) => void;
  /** Due / overdue tasks not on the plan (never folded). */
  due?: React.ReactNode;
  /** AI suggestions to fill the day. */
  suggestions?: React.ReactNode;
}

const LONG_DATE = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" });

function dayGap(from: string, to: string): number {
  const a = Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10));
  const b = Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10));
  return Math.round((b - a) / 86_400_000);
}

const carriedLabel = (days: number) => (days === 1 ? "from yesterday" : `${days} days`);

/** The person's plan for the day: a frosted sheet from the right. */
export function TodaySheet({ open, today, entries, candidates, categories, onClose, onToggleDone, onRemove, onAdd, onOpenTask, onReorder, due, suggestions }: Props) {
  const [query, setQuery] = useState("");
  const panelRef = useRef<HTMLElement>(null);

  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const carried = entries.filter((e) => e.task.status !== "done" && e.item.planned_on < today);
  const planned = entries.filter((e) => e.task.status !== "done" && e.item.planned_on >= today);
  const done = entries.filter((e) => e.task.status === "done");
  const total = entries.length;
  const progress = total ? done.length / total : 0;

  // Esc closes; focus the panel when it opens so keyboard users land inside.
  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector(".tk-scrim:not(.tk-scrim--today)")) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  const q = query.trim().toLowerCase();
  const matches = q
    ? candidates.filter((t) => t.title.toLowerCase().includes(q)).slice(0, 6)
    : candidates.filter((t) => t.timeline === "immediate").slice(0, 4);

  /** Reorder within one section; the full order is carried → planned → done. */
  const reorderSection = (section: "carried" | "planned", ids: string[]) => {
    const c = section === "carried" ? ids : carried.map((e) => e.task.id);
    const p = section === "planned" ? ids : planned.map((e) => e.task.id);
    onReorder([...c, ...p, ...done.map((e) => e.task.id)]);
  };

  const row = (e: TodayEntry, kind: "carried" | "planned" | "done") => {
    const t = e.task;
    const cat = t.category_id ? catById.get(t.category_id) : undefined;
    const colour = cat?.color || gradientOf(t).to;
    const overdue = t.status !== "done" && t.due_date && daysFromToday(t.due_date) < 0;
    const gap = dayGap(e.item.planned_on, today);
    return (
      <div className={`td-row td-row--${kind}`} style={{ "--td-c": colour } as CSSProperties}>
        <button
          type="button"
          className={`td-check ${t.status === "done" ? "is-on" : ""}`}
          aria-label={t.status === "done" ? `Mark "${t.title}" not done` : `Mark "${t.title}" done`}
          onClick={() => onToggleDone(t)}
        >
          <IconCheck size={13} />
        </button>
        <button type="button" className="td-row__main" onClick={() => onOpenTask(t)} title="Open task">
          <span className="td-row__title">{t.title}</span>
          <span className="td-row__meta">
            <span className="td-row__cat">
              <i aria-hidden="true" />
              {cat?.name || "No category"}
            </span>
            {t.space === "shared" && (
              <span className="td-row__chip" title="Shared to the board">
                <IconPeople size={11} />
              </span>
            )}
            {t.due_date && t.status !== "done" && (
              <span className={`td-row__chip ${overdue ? "is-overdue" : ""}`}>
                <IconCalendar size={11} />
                {friendlyDate(t.due_date)}
              </span>
            )}
            {kind === "carried" && <span className="td-row__chip td-row__chip--carried">↻ {carriedLabel(gap)}</span>}
          </span>
        </button>
        <button type="button" className="td-remove" onClick={() => onRemove(t)} title="Remove from Today" aria-label={`Remove "${t.title}" from Today`}>
          <IconClose size={14} />
        </button>
      </div>
    );
  };

  return (
    <div className={`td-layer ${open ? "is-open" : ""}`} aria-hidden={!open}>
      <div className="tk-scrim--today" onClick={onClose} />
      <aside
        ref={panelRef}
        className="td-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Today"
        tabIndex={-1}
        // Closed panels shouldn't be reachable by keyboard.
        inert={!open}
      >
        <header className="td-head">
          <div className="td-head__text">
            <span className="td-date">{today ? LONG_DATE.format(new Date(`${today}T12:00:00`)) : ""}</span>
            <h2 className="td-title">
              <span className="td-title__sun" aria-hidden="true">
                <IconSun size={20} />
              </span>
              Today
            </h2>
          </div>
          <div className="td-ring" role="img" aria-label={`${done.length} of ${total} done`} style={{ "--p": progress } as CSSProperties}>
            <svg viewBox="0 0 44 44" aria-hidden="true">
              <circle cx="22" cy="22" r="18" className="td-ring__track" />
              <circle cx="22" cy="22" r="18" className="td-ring__fill" pathLength={1} />
            </svg>
            <span>
              <b>{done.length}</b>/{total}
            </span>
          </div>
          <button type="button" className="td-close" onClick={onClose} aria-label="Close Today">
            <IconClose size={16} />
          </button>
        </header>

        <div className="td-body">
          {total === 0 && !due && !suggestions && (
            <div className="td-empty">
              <span className="td-empty__sun" aria-hidden="true">
                <IconSun size={30} />
              </span>
              <b>Nothing planned yet</b>
              <p>Tap the ☀︎ on any card, or add from your tasks below.</p>
            </div>
          )}

          {/* Your own plan comes first, then what's due, then what carried over, then suggestions. */}
          {planned.length > 0 && (
            <Section title="Today" count={planned.length} tone="planned" entries={planned} render={(e) => row(e, "planned")} onReorder={(ids) => reorderSection("planned", ids)} />
          )}
          {due}
          {carried.length > 0 && (
            <Section title="Carried over" count={carried.length} tone="carried" entries={carried} render={(e) => row(e, "carried")} onReorder={(ids) => reorderSection("carried", ids)} />
          )}
          {suggestions}
          {done.length > 0 && <Section title="Done" count={done.length} tone="done" entries={done} render={(e) => row(e, "done")} />}

          <div className="td-add">
            <label className="td-search">
              <IconSearch size={15} />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Add from your tasks…" aria-label="Find a task to add to Today" />
            </label>
            {matches.length > 0 && (
              <div className="td-suggest">
                {!q && <span className="td-suggest__label">Immediate</span>}
                {matches.map((t) => (
                  <button key={t.id} type="button" className="td-suggest__item" onClick={() => onAdd(t)} style={{ "--td-c": gradientOf(t).to } as CSSProperties}>
                    <i aria-hidden="true" />
                    <span>{t.title}</span>
                    <b aria-hidden="true">+</b>
                  </button>
                ))}
              </div>
            )}
            {q && matches.length === 0 && <p className="td-suggest__none">No open task matches “{query.trim()}”.</p>}
          </div>
        </div>
      </aside>
    </div>
  );
}

/** A titled group of rows; open groups can be reordered by dragging a row's grip area. */
function Section({
  title,
  count,
  tone,
  entries,
  render,
  onReorder,
}: {
  title: string;
  count: number;
  tone: "carried" | "planned" | "done";
  entries: TodayEntry[];
  render: (e: TodayEntry) => React.ReactNode;
  onReorder?: (ids: string[]) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; startY: number; from: number; to: number; rects: DOMRect[]; pointer: number } | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const justDragged = useRef(false);

  const onPointerDown = (e: React.PointerEvent, id: string, index: number) => {
    if (!onReorder || e.button !== 0) return;
    const items = [...(listRef.current?.children || [])] as HTMLElement[];
    drag.current = { id, startY: e.clientY, from: index, to: index, rects: items.map((el) => el.getBoundingClientRect()), pointer: e.pointerId };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dy = e.clientY - d.startY;
    if (!dragging && Math.abs(dy) < 6) return; // small hysteresis before it counts as a drag
    if (!dragging) {
      // Capture only once it's really a drag, so plain taps still reach the row's buttons.
      (e.currentTarget as HTMLElement).setPointerCapture(d.pointer);
      setDragging(d.id);
    }
    const items = [...(listRef.current?.children || [])] as HTMLElement[];
    const me = d.rects[d.from];
    const centre = me.top + me.height / 2 + dy;
    let to = d.from;
    d.rects.forEach((r, i) => {
      if (i < d.from && centre < r.top + r.height / 2) to = Math.min(to, i);
      if (i > d.from && centre > r.top + r.height / 2) to = Math.max(to, i);
    });
    d.to = to;
    const gap = me.height + 8;
    items.forEach((el, i) => {
      if (i === d.from) {
        el.style.transform = `translateY(${dy}px)`;
        return;
      }
      const shift = d.from < to && i > d.from && i <= to ? -gap : d.from > to && i >= to && i < d.from ? gap : 0;
      el.style.transform = shift ? `translateY(${shift}px)` : "";
    });
  };

  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    const items = [...(listRef.current?.children || [])] as HTMLElement[];
    items.forEach((el) => (el.style.transform = ""));
    if (!d) return;
    if (dragging) {
      justDragged.current = true;
      window.setTimeout(() => (justDragged.current = false), 0);
    }
    setDragging(null);
    if (d.to !== d.from && onReorder) {
      const ids = entries.map((x) => x.task.id);
      const [moved] = ids.splice(d.from, 1);
      ids.splice(d.to, 0, moved);
      onReorder(ids);
    }
  };

  return (
    <section className={`td-section td-section--${tone}`}>
      <h3 className="td-section__title">
        {title} <span>{count}</span>
      </h3>
      <div className="td-list" ref={listRef}>
        {entries.map((e, i) => (
          <div
            key={e.task.id}
            className={`td-item ${dragging === e.task.id ? "is-dragging" : ""} ${dragging ? "is-sorting" : ""}`}
            onPointerDown={(ev) => {
              // Drag starts from the row body, not from its buttons' own taps.
              if ((ev.target as HTMLElement).closest(".td-check, .td-remove")) return;
              onPointerDown(ev, e.task.id, i);
            }}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onClickCapture={(ev) => {
              // A finished drag shouldn't also open the task.
              if (justDragged.current) ev.stopPropagation();
            }}
          >
            {render(e)}
          </div>
        ))}
      </div>
    </section>
  );
}

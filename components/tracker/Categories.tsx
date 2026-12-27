"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  CATEGORY_COLOURS,
  STATUSES,
  STATUS_COLOUR,
  type TaskStatus,
  type TrackerCategory,
  type TrackerTask,
} from "@/lib/tracker/types";
import { JourneyTree, treeSize } from "./JourneyTree";

/* ───────────── Status tabs: one view at a time, with a sliding pill ───────────── */

export function StatusTabs({
  value,
  counts,
  onChange,
  keys,
}: {
  value: TaskStatus;
  counts: Record<TaskStatus, number>;
  onChange: (s: TaskStatus) => void;
  /** Limit which statuses are offered (default: all three). */
  keys?: TaskStatus[];
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ x: number; w: number } | null>(null);

  useLayoutEffect(() => {
    const measure = () => {
      const el = wrap.current?.querySelector<HTMLButtonElement>(`[data-key="${value}"]`);
      if (el) setPill({ x: el.offsetLeft, w: el.offsetWidth });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [value, counts]);

  return (
    <div className="tv-seg" ref={wrap} role="tablist" aria-label="Status">
      {pill && <span className="tv-seg__pill" style={{ transform: `translateX(${pill.x}px)`, width: pill.w }} aria-hidden="true" />}
      {STATUSES.filter((s) => !keys || keys.includes(s.key)).map((s) => (
        <button
          key={s.key}
          data-key={s.key}
          type="button"
          role="tab"
          aria-selected={value === s.key}
          className={value === s.key ? "is-active" : ""}
          onClick={() => onChange(s.key)}
        >
          <span className="tv-seg__ring" style={{ ["--st" as string]: STATUS_COLOUR[s.key] }} />
          {s.label}
          <span className="tv-seg__n">{counts[s.key]}</span>
        </button>
      ))}
    </div>
  );
}

/* ───────────── Add / edit a category (popover) ───────────── */

export function CategoryEditor({
  category,
  align = "left",
  onSave,
  onDelete,
  onClose,
}: {
  category?: TrackerCategory | null;
  align?: "left" | "right";
  onSave: (v: { name: string; color: string }) => Promise<void>;
  onDelete?: () => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(category?.name ?? "");
  const [color, setColor] = useState(category?.color ?? CATEGORY_COLOURS[0]);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [shift, setShift] = useState(0);

  // Keep the popover on screen when its button sits near an edge.
  useLayoutEffect(() => {
    const r = box.current?.getBoundingClientRect();
    if (!r || window.innerWidth <= 640) return;
    if (r.right > window.innerWidth - 12) setShift(window.innerWidth - 12 - r.right);
    else if (r.left < 12) setShift(12 - r.left);
  }, []);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopImmediatePropagation();
        onClose();
      }
    };
    // Next tick, so the click that opened it doesn't close it.
    const t = window.setTimeout(() => window.addEventListener("click", close), 0);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch {
      setBusy(false);
    }
  };
  const submit = () => {
    const n = name.trim();
    if (n && !busy) run(() => onSave({ name: n.slice(0, 40), color }));
  };

  return (
    <div
      ref={box}
      className={`tk-menu tv-newcat ${align === "right" ? "tv-newcat--right" : ""}`}
      role="dialog"
      aria-label={category ? `Edit ${category.name}` : "New category"}
      style={shift ? { translate: `${shift}px 0` } : undefined}
      onClick={(e) => e.stopPropagation()}
    >
      <label className="tv-newcat__label" htmlFor="tv-catname">
        {category ? "Category" : "New category"}
      </label>
      <input
        id="tv-catname"
        autoFocus
        value={name}
        maxLength={40}
        placeholder="e.g. Partnerships"
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && submit()}
      />
      <div className="tv-swatches" role="radiogroup" aria-label="Colour">
        {CATEGORY_COLOURS.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={color === c}
            aria-label={`Colour ${c}`}
            className={color === c ? "is-on" : ""}
            style={{ background: c }}
            onClick={() => setColor(c)}
          />
        ))}
      </div>
      {confirm ? (
        <div className="tv-newcat__confirm">
          <span>Remove “{category?.name}”? Its tasks move to Uncategorised.</span>
          <div>
            <button type="button" className="tk-btn tk-btn--plain" onClick={() => setConfirm(false)}>Keep</button>
            <button type="button" className="tk-btn tk-btn--danger" disabled={busy} onClick={() => onDelete && run(onDelete)}>Remove</button>
          </div>
        </div>
      ) : (
        <div className="tv-newcat__actions">
          {onDelete && (
            <button type="button" className="tk-btn tk-btn--plain tv-newcat__del" onClick={() => setConfirm(true)}>
              Remove
            </button>
          )}
          <button type="button" className="tk-btn tk-btn--primary" disabled={!name.trim() || busy} onClick={submit}>
            {category ? "Save" : "Add category"}
          </button>
        </div>
      )}
    </div>
  );
}

/* ───────────── Mini journey on a sticky note ───────────── */

export function MiniJourney({ task, onTickNext }: { task: TrackerTask; onTickNext?: () => void }) {
  const ms = task.milestones ?? [];
  if (!ms.length) return null;
  const done = ms.filter((m) => m.done).length;
  const next = ms.find((m) => !m.done);
  return (
    <div className="tv-mini" aria-label={`${done} of ${ms.length} milestones done`}>
      <div className="tv-mini__line" aria-hidden="true">
        {ms.map((m) => (
          <span key={m.id} className={`tv-mini__dot ${m.done ? "is-done" : m === next ? "is-next" : ""}`} />
        ))}
      </div>
      <span className="tv-mini__text">
        {next ? (
          <>
            Next: <b title={next.title}>{next.title}</b>
          </>
        ) : (
          "All milestones done"
        )}
      </span>
      <span className="tv-mini__end">
        {next && onTickNext && task.status !== "done" && (
          <button
            type="button"
            className="tk-ms__check tv-mini__tick"
            aria-label={`Mark “${next.title}” done`}
            title={`Mark “${next.title}” done`}
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onTickNext();
            }}
          >
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m5 12.5 4.5 4.5L19 7.5" />
            </svg>
          </button>
        )}
        <span className="tv-mini__n">
          {done}/{ms.length}
        </span>
      </span>
    </div>
  );
}

export const IconMap = ({ size = 15 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="5" cy="12" r="2.2" />
    <circle cx="19" cy="5.5" r="2.2" />
    <circle cx="19" cy="12" r="2.2" />
    <circle cx="19" cy="18.5" r="2.2" />
    <path d="M7.2 12h9.6M7 11c4-5 6-5.5 9.8-5.5M7 13c4 5 6 5.5 9.8 5.5" />
  </svg>
);

/* ───────────── Category map: every task of a category, all statuses ───────────── */

export function CategoryMap({
  name,
  color,
  tasks,
  escapeEnabled,
  onClose,
  onOpenTask,
  onToggle,
}: {
  name: string;
  color: string;
  tasks: TrackerTask[];
  /** Off while a task sheet is open on top, so Esc closes the sheet first. */
  escapeEnabled: boolean;
  onClose: () => void;
  onOpenTask: (t: TrackerTask) => void;
  onToggle: (t: TrackerTask, milestoneId: string) => void;
}) {
  // Order rows once when the map opens (in progress, to do, done), then keep them still:
  // ticking a milestone must never make a row jump away from under the pointer.
  const [rowOrder] = useState(() => {
    const rank: Record<TaskStatus, number> = { doing: 0, todo: 1, done: 2 };
    return [...tasks].sort((a, b) => rank[a.status] - rank[b.status]).map((t) => t.id);
  });
  const ordered = [
    ...rowOrder.map((id) => tasks.find((t) => t.id === id)).filter((t): t is TrackerTask => !!t),
    ...tasks.filter((t) => !rowOrder.includes(t.id)),
  ];
  // Phones: the header already names the category, so the map starts at the tasks.
  const [phone] = useState(() => window.matchMedia("(max-width: 640px)").matches);
  const size = treeSize(ordered.length, Math.max(1, ...ordered.map((t) => t.milestones.length)), !phone);
  const view = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);

  const fit = useCallback(() => {
    const el = view.current;
    if (!el) return;
    const byHeight = (el.clientHeight - 24) / size.height;
    // Phones: stay readable and let the user swipe sideways rather than shrinking everything.
    const z = phone ? Math.max(0.8, Math.min(1, byHeight)) : Math.min(1.2, (el.clientWidth - 24) / size.width, byHeight);
    setZoom(Math.max(0.45, Math.round(z * 100) / 100));
  }, [size.width, size.height, phone]);
  // Fit once on open; later changes keep the user's zoom.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(fit, []);

  useEffect(() => {
    if (!escapeEnabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [escapeEnabled, onClose]);

  const c: Record<TaskStatus, number> = { todo: 0, doing: 0, done: 0 };
  for (const t of tasks) c[t.status]++;

  return (
    <div className="tv-map" role="dialog" aria-modal="true" aria-label={`${name} map`} style={{ ["--cat" as string]: color }}>
      <header className="tv-map__head">
        <button type="button" className="tk-btn tk-btn--secondary tv-map__back" onClick={onClose}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" />
          </svg>
          Tracker
        </button>
        <div className="tv-map__title">
          <h2>
            <span className="tv-section__mark" /> {name}
          </h2>
          <p>
            {tasks.length} {tasks.length === 1 ? "task" : "tasks"} · {c.doing} in progress · {c.todo} to do · {c.done} done
          </p>
        </div>
        <div className="tv-map__tools">
          <div className="tv-legend" aria-hidden="true">
            {STATUSES.map((s) => (
              <span key={s.key}>
                <i style={{ background: STATUS_COLOUR[s.key] }} />
                {s.label}
              </span>
            ))}
          </div>
          <div className="tv-zoom">
            <button type="button" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(0.45, +(z - 0.15).toFixed(2)))}>
              −
            </button>
            <button type="button" className="tv-zoom__fit" onClick={fit} title="Fit to screen">
              {Math.round(zoom * 100)}%
            </button>
            <button type="button" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(2, +(z + 0.15).toFixed(2)))}>
              +
            </button>
          </div>
        </div>
      </header>
      <div className="tv-map__view" ref={view}>
        {tasks.length ? (
          <div className="tv-map__canvas" style={{ width: size.width * zoom, height: size.height * zoom }}>
            <div style={{ transform: `scale(${zoom})`, transformOrigin: "0 0", width: size.width, height: size.height }}>
              <JourneyTree
                category={phone ? null : { name, color }}
                tasks={ordered}
                onOpenTask={(id) => {
                  const t = tasks.find((x) => x.id === id);
                  if (t) onOpenTask(t);
                }}
                onToggleStep={(taskId, msId) => {
                  const t = tasks.find((x) => x.id === taskId);
                  if (t) onToggle(t, msId);
                }}
                playKey={name}
              />
            </div>
          </div>
        ) : (
          <div className="tv-empty">
            <h2>No tasks in {name} yet</h2>
            <p>Add a task to this category and its journey shows up here.</p>
          </div>
        )}
      </div>
    </div>
  );
}

"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { addDays, daysFromToday, friendlyDate, fromISODate, nextMonday, thisFriday, today as todayISO } from "@/lib/tracker/dates";
import { gradientOf, type TrackerCategory, type TrackerTask } from "@/lib/tracker/types";
import { IconCalendar, IconCheck, IconClose, IconPlus, IconSun } from "./icons";

/* ── My day: the parts that sit around your own plan ── */

const dueLabel = (t: TrackerTask) => {
  if (!t.due_date) return "";
  const d = daysFromToday(t.due_date);
  return d < 0 ? (d === -1 ? "Overdue since yesterday" : `Overdue ${-d} days`) : d === 0 ? "Due today" : `Due ${friendlyDate(t.due_date)}`;
};

/** Due today or overdue, and not on your plan yet. Never folded away. Tap one to change its deadline. */
export function DueList({
  tasks,
  categories,
  onTap,
  onDone,
  onPlan,
}: {
  tasks: TrackerTask[];
  categories: TrackerCategory[];
  onTap: (t: TrackerTask) => void;
  onDone: (t: TrackerTask) => void;
  onPlan: (t: TrackerTask) => void;
}) {
  if (!tasks.length) return null;
  const catById = new Map(categories.map((c) => [c.id, c]));
  return (
    <section className="md-section md-section--due" aria-label="Due or overdue">
      <h3 className="md-title">
        Due or overdue <span>{tasks.length}</span>
      </h3>
      <div className="md-list">
        {tasks.map((t) => {
          const overdue = !!t.due_date && daysFromToday(t.due_date) < 0;
          return (
            <div key={t.id} className={`md-row ${overdue ? "is-overdue" : ""}`} style={{ "--md-c": catById.get(t.category_id || "")?.color || gradientOf(t).to } as CSSProperties}>
              <button type="button" className="md-check" aria-label={`Mark "${t.title}" done`} onClick={() => onDone(t)}>
                <IconCheck size={13} />
              </button>
              <button type="button" className="md-row__main" onClick={() => onTap(t)} title="Change the deadline">
                <span className="md-row__title">{t.title}</span>
                <span className="md-row__meta">
                  <span className="md-due">
                    <IconCalendar size={11} /> {dueLabel(t)}
                  </span>
                  {t.due_moves > 0 && <span className="md-moved">moved {t.due_moves}×</span>}
                </span>
              </button>
              <button type="button" className="md-icon" onClick={() => onPlan(t)} title="Add to today" aria-label={`Add "${t.title}" to today`}>
                <IconSun size={15} />
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export interface Suggestion {
  task: TrackerTask;
  reason: string;
}

/** The AI's (or the rules') picks to fill the day, each with its reason. Suggests; never adds for you. */
export function SuggestList({
  items,
  provider,
  busy,
  onAccept,
  onDismiss,
  onOpen,
  onRefresh,
}: {
  items: Suggestion[];
  provider: string;
  busy: boolean;
  onAccept: (t: TrackerTask) => void;
  onDismiss: (t: TrackerTask) => void;
  onOpen: (t: TrackerTask) => void;
  onRefresh: () => void;
}) {
  if (!items.length && !busy) return null;
  const by = provider === "gemini" ? "Gemini" : provider === "groq" ? "Groq" : provider === "openrouter" ? "OpenRouter" : null;
  return (
    <section className="md-section md-section--suggest" aria-label="Suggested for today">
      <h3 className="md-title">
        Suggested <span>{items.length}</span>
        <em>{by ? `by AI · ${by}` : "by deadline and urgency"}</em>
        <button type="button" className="md-refresh" onClick={onRefresh} disabled={busy} title="Ask again">
          {busy ? "Sorting…" : "Re-sort"}
        </button>
      </h3>
      <div className="md-list">
        {items.map(({ task: t, reason }) => (
          <div key={t.id} className="md-row md-row--suggest" style={{ "--md-c": gradientOf(t).to } as CSSProperties}>
            <span className="md-spark" aria-hidden="true">✦</span>
            <button type="button" className="md-row__main" onClick={() => onOpen(t)}>
              <span className="md-row__title">{t.title}</span>
              <span className="md-row__meta">
                <span className="md-reason">{reason}</span>
              </span>
            </button>
            <button type="button" className="md-accept" onClick={() => onAccept(t)} aria-label={`Add "${t.title}" to today`}>
              <IconPlus size={14} /> Today
            </button>
            <button type="button" className="md-icon" onClick={() => onDismiss(t)} title="Not today" aria-label={`Remove suggestion "${t.title}"`}>
              <IconClose size={14} />
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Tap a due or overdue task: finish it, or give it a new deadline. */
export function DueSheet({
  task,
  onClose,
  onDone,
  onSetDue,
}: {
  task: TrackerTask | null;
  onClose: () => void;
  onDone: (t: TrackerTask) => void;
  onSetDue: (t: TrackerTask, due: string | null) => void;
}) {
  const [pick, setPick] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!task) return;
    setPick(task.due_date || todayISO());
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [task, onClose]);
  if (!task) return null;
  const now = todayISO();
  const options: { label: string; due: string }[] = [
    { label: "Tomorrow", due: addDays(now, 1) },
    { label: thisFriday() === now ? "Next Friday" : "This Friday", due: thisFriday() === now ? addDays(now, 7) : thisFriday() },
    { label: "Next week", due: nextMonday() },
  ];
  return (
    <div className="ds-layer" role="presentation" onClick={onClose}>
      <div className="ds-sheet" role="dialog" aria-modal="true" aria-label="Change the deadline" tabIndex={-1} ref={ref} onClick={(e) => e.stopPropagation()}>
        <p className="ds-eyebrow">{dueLabel(task)}{task.due_moves > 0 ? ` · moved ${task.due_moves}×` : ""}</p>
        <h3 className="ds-title">{task.title}</h3>
        <button type="button" className="ds-done" onClick={() => onDone(task)}>
          <IconCheck size={15} /> Mark done
        </button>
        <p className="ds-label">New deadline</p>
        <div className="ds-options">
          {options.map((o) => (
            <button key={o.label} type="button" onClick={() => onSetDue(task, o.due)}>
              <b>{o.label}</b>
              <span>{fromISODate(o.due).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}</span>
            </button>
          ))}
        </div>
        <div className="ds-pick">
          <input type="date" value={pick} min={now} onChange={(e) => setPick(e.target.value)} aria-label="Pick a date" />
          <button type="button" disabled={!pick || pick === task.due_date} onClick={() => onSetDue(task, pick)}>
            Set
          </button>
        </div>
        <div className="ds-foot">
          <button type="button" className="ds-plain" onClick={() => onSetDue(task, null)}>
            Remove deadline
          </button>
          <button type="button" className="ds-plain" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

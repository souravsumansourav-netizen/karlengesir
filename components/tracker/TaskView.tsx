"use client";

import { useEffect, useRef, useState } from "react";
import { friendlyDate } from "@/lib/tracker/dates";
import { STATUSES, type TrackerTask } from "@/lib/tracker/types";
import { IconCalendar, IconCheck, IconClose, IconMail, IconPencil, IconSun } from "./icons";

interface Props {
  task: TrackerTask;
  /** Centre of the card that was tapped — the view grows from there. */
  origin: { x: number; y: number };
  colours: { from: string; to: string; ink: "dark" | "light" };
  category: { name: string; color: string } | null;
  typeName: string;
  timeline?: { label: string; hint: string };
  due: string | null;
  late: boolean;
  owner?: string | null;
  today: { on: boolean; toggle: (el: HTMLElement) => void } | null;
  onMail?: () => void;
  onTick: (milestoneId: string) => void;
  onDone: (el: HTMLElement) => void;
  onEdit: () => void;
  onClose: () => void;
  /** Your reminders for this task. */
  reminders?: React.ReactNode;
}

/** Read-only look at a task: what it is, its category, when it's due, and its steps. Edit opens the full sheet. */
export function TaskView(p: Props) {
  const { task: t } = p;
  const [leaving, setLeaving] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const back = useRef<Element | null>(null);
  const ms = t.milestones ?? [];
  const doneMs = ms.filter((m) => m.done).length;
  const next = ms.find((m) => !m.done);
  const isDone = t.status === "done";

  const close = () => {
    if (leaving) return;
    setLeaving(true);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.setTimeout(p.onClose, reduce ? 0 : 200);
  };

  useEffect(() => {
    back.current = document.activeElement;
    box.current?.focus({ preventScroll: true });
    return () => {
      if (back.current instanceof HTMLElement && document.contains(back.current)) back.current.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Where the tapped card sits, relative to the centred view, so it grows out of it.
  const [origin, setOrigin] = useState("50% 50%");
  useEffect(() => {
    const r = box.current?.getBoundingClientRect();
    if (r) setOrigin(`${p.origin.x - r.left}px ${p.origin.y - r.top}px`);
    // Only on open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className={`tq ${leaving ? "is-leaving" : ""}`}>
      <div className="tq-scrim" onClick={close} aria-hidden="true" />
      <div
        ref={box}
        className="tq-box"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tq-title"
        tabIndex={-1}
        style={{ ["--g-from" as string]: p.colours.from, ["--g-to" as string]: p.colours.to, transformOrigin: origin }}
      >
        <span className="tq-grip" aria-hidden="true" />
        <header className={`tq-head tc-ink--${p.colours.ink}`}>
          <div className="tq-head__row">
            <span className="tq-eyebrow">
              {p.category && <span>{p.category.name}</span>}
              {p.category?.name.trim().toLowerCase() !== p.typeName.trim().toLowerCase() && <span>{p.typeName}</span>}
            </span>
            <button type="button" className="tq-close" onClick={close} aria-label="Close">
              <IconClose size={15} />
            </button>
          </div>
          <h2 id="tq-title" className={isDone ? "is-done" : ""}>
            {t.title}
          </h2>
          {ms.length > 0 && (
            <div className="tq-progress" aria-hidden="true">
              <i style={{ width: `${(doneMs / ms.length) * 100}%` }} />
            </div>
          )}
        </header>

        <div className="tq-body">
          <dl className="tq-facts">
            <div className={p.late ? "is-late" : ""}>
              <dt>
                <IconCalendar size={13} /> Due
              </dt>
              <dd>{p.due ?? "No due date"}</dd>
            </div>
            <div>
              <dt>Category</dt>
              <dd>
                <span className="tq-dot" style={{ background: p.category?.color ?? "#8e8e93" }} />
                {p.category?.name ?? "Uncategorised"}
              </dd>
            </div>
            <div>
              <dt>Timeline</dt>
              <dd>
                {p.timeline?.label}
                <small> · {p.timeline?.hint}</small>
              </dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>{STATUSES.find((s) => s.key === t.status)?.label}</dd>
            </div>
            {p.owner && (
              <div>
                <dt>Added by</dt>
                <dd>{p.owner}</dd>
              </div>
            )}
          </dl>

          {t.description && <p className="tq-desc">{t.description}</p>}

          {ms.length > 0 && (
            <section className="tq-ms" aria-label="Milestones">
              <h3>
                Milestones <span>{doneMs} of {ms.length}</span>
              </h3>
              <ol>
                {ms.map((m, i) => (
                  <li key={m.id} className={`${m.done ? "is-done" : ""} ${m === next ? "is-next" : ""}`} style={{ ["--mi" as string]: i }}>
                    <button type="button" role="checkbox" aria-checked={m.done} className="tq-ms__check" onClick={() => p.onTick(m.id)}>
                      <IconCheck size={11} />
                    </button>
                    <span className="tq-ms__title">{m.title}</span>
                    {m.done && m.done_on ? (
                      <span className="tq-ms__when">{friendlyDate(m.done_on)}</span>
                    ) : m === next ? (
                      <span className="tq-ms__when tq-ms__when--next">Next</span>
                    ) : null}
                  </li>
                ))}
              </ol>
            </section>
          )}
          {p.reminders && (
            <section className="tq-rem" aria-label="Reminders">
              <h3>Reminders</h3>
              {p.reminders}
            </section>
          )}
        </div>

        <footer className="tq-foot">
          {p.today && (
            <button
              type="button"
              className={`tq-btn tq-btn--ghost tq-today ${p.today.on ? "is-on" : ""}`}
              aria-pressed={p.today.on}
              aria-label={p.today.on ? "On Today — tap to remove" : "Add to Today"}
              onClick={(e) => p.today?.toggle(e.currentTarget)}
            >
              <IconSun size={15} /> <span className="tq-label">{p.today.on ? "On Today" : "Add to Today"}</span>
            </button>
          )}
          {p.onMail && (
            <button type="button" className="tq-btn tq-btn--ghost tq-btn--icon" onClick={p.onMail} aria-label="Open the original email" title="Open the original email">
              <IconMail size={15} />
            </button>
          )}
          <span className="tk-grow" />
          <button type="button" className="tq-btn tq-btn--secondary" onClick={p.onEdit}>
            <IconPencil size={14} /> Edit
          </button>
          <button type="button" className={`tq-btn tq-btn--primary ${isDone ? "is-done" : ""}`} onClick={(e) => p.onDone(e.currentTarget)}>
            <IconCheck size={14} /> {isDone ? "Not done" : "Mark done"}
          </button>
        </footer>
      </div>
    </div>
  );
}

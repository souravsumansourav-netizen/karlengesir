"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  GRADIENTS,
  MAX_MILESTONES,
  TIMELINE_GRADIENT,
  STATUSES,
  TIMELINES,
  TYPES,
  type Milestone,
  type TaskSpace,
  type TaskGradient,
  type TaskStatus,
  type TaskTimeline,
  type TaskType,
  type TrackerCategory,
  type TrackerTask,
  statusFromMilestones,
} from "@/lib/tracker/types";
import { JourneyTree } from "./JourneyTree";
import { addDays, friendlyDate, nextMonday, thisFriday, today } from "@/lib/tracker/dates";
import { EmailViewer } from "./EmailViewer";
import { IconCalendar, IconCheck, IconClose, IconLock, IconMail, IconPencil, IconPeople, IconTrash } from "./icons";

export interface TaskDraft {
  title: string;
  description: string;
  type: TaskType;
  timeline: TaskTimeline;
  status: TaskStatus;
  space: TaskSpace;
  dueDate: string | null;
  milestones: Milestone[];
  categoryId: string | null;
  /** null = follow the timeline */
  gradient: TaskGradient | null;
}

export interface EmailSource {
  file: File;
  from: string;
  date: string | null;
}

interface Props {
  /** Existing task (edit) or null (create). */
  task: TrackerTask | null;
  initial: TaskDraft;
  email?: EmailSource | null;
  canChangeSpace: boolean;
  categories: TrackerCategory[];
  onSave: (draft: TaskDraft) => Promise<void>;
  onDelete?: () => Promise<void>;
  /** "remove" = not your task: take it off your board instead of deleting it. */
  deleteKind?: "delete" | "remove";
  onClose: () => void;
  /** Your reminders for this task (edit mode). */
  reminders?: React.ReactNode;
  /** Filled in by AI from an email: say so, so it gets a proper look before adding. */
  aiDrafted?: string | null;
}

export function TaskSheet({ task, initial, email, canChangeSpace, categories, onSave, onDelete, deleteKind = "delete", onClose, reminders, aiDrafted }: Props) {
  const [d, setD] = useState<TaskDraft>(initial);
  const [statusTouched, setStatusTouched] = useState(false);
  const spaceCats = categories;
  // Moving to the other space drops a category that only exists in the first one.
  useEffect(() => {
    if (d.categoryId && categories.length && !spaceCats.some((c) => c.id === d.categoryId)) setD((p) => ({ ...p, categoryId: null }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.space]);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [closing, setClosing] = useState(false);
  const [viewing, setViewing] = useState(false);
  // Milestones: rows are kept while the switch is off, and only dropped on save.
  const [msOn, setMsOn] = useState(initial.milestones.length > 0);
  const [rows, setRows] = useState<Milestone[]>(initial.milestones);
  const msRefs = useRef<(HTMLInputElement | null)[]>([]);
  const [focusRow, setFocusRow] = useState<number | null>(null);
  useEffect(() => {
    if (focusRow !== null) {
      msRefs.current[focusRow]?.focus();
      setFocusRow(null);
    }
  }, [focusRow, rows.length]);
  const newRow = (): Milestone => ({ id: crypto.randomUUID(), title: "", done: false });
  const addRow = () => {
    if (rows.length >= MAX_MILESTONES) return;
    setRows((r) => [...r, newRow()]);
    setFocusRow(rows.length);
  };
  const setRow = (i: number, patch: Partial<Milestone>) =>
    setRows((r) => r.map((m, j) => (j === i ? { ...m, ...patch } : m)));
  const removeRow = (i: number) => {
    setRows((r) => r.filter((_, j) => j !== i));
    setFocusRow(Math.max(0, i - 1));
  };
  const toggleMilestones = () => {
    const on = !msOn;
    setMsOn(on);
    if (on && rows.length === 0) {
      setRows([newRow()]);
      setFocusRow(0);
    }
  };
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const descRef = useRef<HTMLTextAreaElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const set = <K extends keyof TaskDraft>(k: K, v: TaskDraft[K]) => setD((p) => ({ ...p, [k]: v }));

  const close = () => {
    if (closing) return;
    setClosing(true);
    window.setTimeout(onClose, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 180);
  };

  const submit = async () => {
    if (!d.title.trim() || saving) return;
    setSaving(true);
    try {
      const milestones = msOn
        ? rows.map((m) => ({ ...m, title: m.title.trim() })).filter((m) => m.title)
        : [];
      // Ticking milestones here moves the task along too, unless the status was set by hand.
      const ticksChanged =
        milestones.filter((m) => m.done).length !== initial.milestones.filter((m) => m.done).length ||
        milestones.length !== initial.milestones.length;
      const status = task && ticksChanged && !statusTouched ? statusFromMilestones(milestones, d.status) : d.status;
      await onSave({ ...d, status, title: d.title.trim(), description: d.description.trim(), milestones });
      close();
    } catch {
      setSaving(false);
    }
  };

  // Autosize text areas
  const fit = (el: HTMLTextAreaElement | null, min = 0) => {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(min, el.scrollHeight)}px`;
  };
  useLayoutEffect(() => fit(titleRef.current), [d.title]);
  useLayoutEffect(() => fit(descRef.current, 96), [d.description]);

  useEffect(() => {
    const el = titleRef.current;
    if (el && !task) {
      el.focus();
      // From an email the subject is a suggestion: select it so typing replaces it.
      if (email) el.select();
      else el.setSelectionRange(el.value.length, el.value.length);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        submit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const quickDates: { label: string; value: string | null }[] = [
    { label: "No date", value: null },
    { label: "Today", value: today() },
    { label: "Tomorrow", value: addDays(today(), 1) },
    { label: "Friday", value: thisFriday() },
    { label: "Next week", value: nextMonday() },
  ];
  const customDate = d.dueDate && !quickDates.some((q) => q.value === d.dueDate) ? d.dueDate : null;

  const emailName = email?.file.name || task?.email_name;
  const emailFrom = email?.from || task?.email_from;

  return (
    <div
      className={`tk-scrim ${closing ? "is-closing" : ""}`}
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <div
        className={`tk-sheet tk-tl--${d.timeline}`}
        role="dialog"
        aria-modal="true"
        aria-label={task ? "Edit task" : "New task"}
      >
        <div className="tk-sheet__grab" aria-hidden="true" />
        <div className="tk-sheet__top">
          <span className="tk-sheet__kicker">
            <span className="tk-dot" />
            {task ? "Task" : email ? "New task from email" : "New task"}
          </span>
          <button type="button" className="tk-iconbtn" onClick={close} aria-label="Close">
            <IconClose size={16} />
          </button>
        </div>

        <label className="tk-title-field">
        <textarea
          ref={titleRef}
          className="tk-title-input"
          placeholder="What needs doing?"
          value={d.title}
          rows={1}
          maxLength={300}
          onChange={(e) => set("title", e.target.value.replace(/\n/g, " "))}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
              e.preventDefault();
              descRef.current?.focus();
            }
          }}
          aria-label="Title"
        />
          <IconPencil className="tk-title-pen" />
        </label>
        {email && !task && !aiDrafted && (
          <p className="tk-title-hint">Title taken from the email subject — edit it to anything you like.</p>
        )}
        {aiDrafted && !task && (
          <p className="tk-title-hint tk-ai-hint">
            ✦ Drafted by {aiDrafted} from the email — check the title, steps and date, then tap Add task.
          </p>
        )}

        {/* 0 · Category */}
        <div className="tk-field">
          <span className="tk-label">Category</span>
          <div className="tk-chips" role="radiogroup" aria-label="Category">
            {spaceCats.map((c) => (
              <button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={d.categoryId === c.id}
                className={`tk-chip tv-chipcat ${d.categoryId === c.id ? "is-active" : ""}`}
                style={{ ["--cat" as string]: c.color }}
                onClick={() => set("categoryId", c.id)}
              >
                <span className="tv-cat__dot" />
                {c.name}
              </button>
            ))}
            <button
              type="button"
              role="radio"
              aria-checked={!d.categoryId}
              className={`tk-chip ${!d.categoryId ? "is-active" : ""}`}
              onClick={() => set("categoryId", null)}
            >
              None
            </button>
          </div>
        </div>

        {/* 1 · Timeline (sets the colour) */}
        <div className="tk-field">
          <span className="tk-label">Timeline</span>
          <div className="tk-timelines" role="radiogroup" aria-label="Timeline">
            {TIMELINES.map((t) => (
              <button
                key={t.key}
                type="button"
                role="radio"
                aria-checked={d.timeline === t.key}
                className={`tk-timeline tk-tl--${t.key} ${d.timeline === t.key ? "is-active" : ""}`}
                onClick={() => set("timeline", t.key)}
              >
                <span className="tk-dot" />
                <span className="tk-timeline__text">
                  <b>{t.label}</b>
                  <small>{t.hint}</small>
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Card colour: Auto follows the timeline, or pick one */}
        <div className="tk-field">
          <span className="tk-label">
            Card colour <small className="tk-label__hint">{d.gradient ? GRADIENTS.find((g) => g.key === d.gradient)?.label : "Auto · follows timeline"}</small>
          </span>
          <div className="tf-swatches" role="radiogroup" aria-label="Card colour">
            {(() => {
              const auto = GRADIENTS.find((g) => g.key === TIMELINE_GRADIENT[d.timeline])!;
              return (
                <button
                  type="button"
                  role="radio"
                  aria-checked={d.gradient === null}
                  aria-label="Auto, follows the timeline"
                  title="Auto (follows the timeline)"
                  className={`tf-swatch tf-swatch--auto ${d.gradient === null ? "is-active" : ""}`}
                  style={{ ["--g-from" as string]: auto.from, ["--g-to" as string]: auto.to }}
                  onClick={() => set("gradient", null)}
                >
                  <span>A</span>
                </button>
              );
            })()}
            {GRADIENTS.map((g) => (
              <button
                key={g.key}
                type="button"
                role="radio"
                aria-checked={d.gradient === g.key}
                aria-label={g.label}
                title={g.label}
                className={`tf-swatch ${d.gradient === g.key ? "is-active" : ""}`}
                style={{ ["--g-from" as string]: g.from, ["--g-to" as string]: g.to }}
                onClick={() => set("gradient", g.key)}
              />
            ))}
          </div>
        </div>

        {/* 2 · Type */}
        <div className="tk-field">
          <span className="tk-label">Type</span>
          <div className="tk-seg" role="radiogroup" aria-label="Type">
            {TYPES.map((t) => (
              <button
                key={t.key}
                type="button"
                role="radio"
                aria-checked={d.type === t.key}
                title={t.hint}
                className={d.type === t.key ? "is-active" : ""}
                onClick={() => set("type", t.key)}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* 3 · Due */}
        <div className="tk-field">
          <span className="tk-label">Due</span>
          <div className="tk-chips">
            {quickDates.map((q) => (
              <button
                key={q.label}
                type="button"
                className={`tk-chip ${d.dueDate === q.value ? "is-active" : ""}`}
                onClick={() => set("dueDate", q.value)}
              >
                {q.label}
              </button>
            ))}
            <label className={`tk-chip tk-chip--date ${customDate ? "is-active" : ""}`}>
              <IconCalendar size={14} />
              <span>{customDate ? friendlyDate(customDate) : "Pick date"}</span>
              <input
                ref={dateRef}
                type="date"
                value={d.dueDate || ""}
                onChange={(e) => set("dueDate", e.target.value || null)}
                onClick={(e) => (e.currentTarget as HTMLInputElement & { showPicker?: () => void }).showPicker?.()}
                aria-label="Pick a due date"
              />
            </label>
          </div>
        </div>

        {/* 4 · Description */}
        <div className="tk-field">
          <span className="tk-label">Details</span>
          <textarea
            ref={descRef}
            className="tk-desc"
            placeholder="Add notes, steps or context… (optional)"
            value={d.description}
            maxLength={20000}
            onChange={(e) => set("description", e.target.value)}
            aria-label="Description"
          />
          {emailName && (email || task?.has_email) && (
            <button type="button" className="tk-email" onClick={() => setViewing(true)} title="Open the original email">
              <span className="tk-email__icon"><IconMail size={16} /></span>
              <span className="tk-email__text">
                <b>{emailName}</b>
                <small>
                  {emailFrom ? `From ${emailFrom}` : "Original email"}
                  {email ? " · attached when you save" : ""}
                </small>
              </span>
              <span className="tk-email__open">Open</span>
            </button>
          )}
        </div>

        {/* 5 · Milestones (optional) */}
        <div className="tk-field">
          <div className="tk-label-row">
            <span className="tk-label" id="tk-ms-label">
              Milestones
              {msOn && rows.some((m) => m.title.trim()) && (
                <span className="tk-label__count">
                  {rows.filter((m) => m.done && m.title.trim()).length}/{rows.filter((m) => m.title.trim()).length}
                </span>
              )}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={msOn}
              aria-labelledby="tk-ms-label"
              className={`tk-switch ${msOn ? "is-on" : ""}`}
              onClick={toggleMilestones}
            >
              <span className="tk-switch__knob" />
            </button>
          </div>
          {msOn && rows.some((m) => m.title.trim()) && (
            <div className="tv-journey__map tk-sheet__journey">
              <JourneyTree
                tasks={[
                  {
                    id: task?.id ?? "new",
                    title: d.title.trim() || "This task",
                    timeline: d.timeline,
                    status: d.status,
                    milestones: rows.filter((m) => m.title.trim()),
                  },
                ]}
                onToggleStep={(_, id) => {
                  const i = rows.findIndex((m) => m.id === id);
                  if (i >= 0) setRow(i, { done: !rows[i].done, done_on: !rows[i].done ? new Date().toISOString().slice(0, 10) : null });
                }}
                onAddStep={rows.length < MAX_MILESTONES ? addRow : undefined}
                playKey={task?.id ?? "new"}
                compact
              />
            </div>
          )}
          {msOn && (
            <div className="tk-ms">
              {rows.map((m, i) => (
                <div key={m.id} className={`tk-ms__row ${m.done ? "is-done" : ""}`}>
                  <button
                    type="button"
                    className={`tk-ms__check ${m.done ? "is-on" : ""}`}
                    aria-label={m.done ? `Mark milestone ${i + 1} not achieved` : `Mark milestone ${i + 1} achieved`}
                    aria-pressed={m.done}
                    onClick={() => setRow(i, { done: !m.done, done_on: !m.done ? new Date().toISOString().slice(0, 10) : null })}
                  >
                    <IconCheck size={10} />
                  </button>
                  <input
                    ref={(el) => {
                      msRefs.current[i] = el;
                    }}
                    className="tk-ms__input"
                    value={m.title}
                    maxLength={200}
                    placeholder={`Milestone ${i + 1}`}
                    aria-label={`Milestone ${i + 1}`}
                    onChange={(e) => setRow(i, { title: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
                        e.preventDefault();
                        if (i === rows.length - 1) addRow();
                        else setFocusRow(i + 1);
                      } else if (e.key === "Backspace" && !m.title && rows.length > 1) {
                        e.preventDefault();
                        removeRow(i);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="tk-ms__remove"
                    aria-label={`Remove milestone ${i + 1}`}
                    onClick={() => (rows.length > 1 ? removeRow(i) : setRows([newRow()]))}
                  >
                    <IconClose size={12} />
                  </button>
                </div>
              ))}
              {rows.length < MAX_MILESTONES ? (
                <button type="button" className="tk-ms__add" onClick={addRow}>
                  + Add milestone
                </button>
              ) : (
                <p className="tk-ms__max">Up to {MAX_MILESTONES} milestones.</p>
              )}
            </div>
          )}
        </div>

        <div className="tk-sheet__meta">
          <button
            type="button"
            role="switch"
            aria-checked={d.space === "shared"}
            disabled={!canChangeSpace}
            className={`tk-share ${d.space === "shared" ? "is-on" : ""}`}
            onClick={() => set("space", d.space === "shared" ? "private" : "shared")}
            title={!canChangeSpace ? "Only the person who created this task can share or unshare it" : "Anyone in the Tracker can see it on the shared board and add it to theirs"}
          >
            {d.space === "shared" ? <IconPeople /> : <IconLock />}
            {d.space === "shared" ? "Shared to board" : "Share to board"}
            <i aria-hidden="true" />
          </button>
          {task && (
            <div className="tk-seg tk-seg--sm" role="radiogroup" aria-label="Status">
              {STATUSES.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  role="radio"
                  aria-checked={d.status === s.key}
                  className={d.status === s.key ? "is-active" : ""}
                  onClick={() => {
                    set("status", s.key);
                    setStatusTouched(true);
                  }}
                >
                  {s.key === "done" && <IconCheck size={13} />}
                  {s.label}
                </button>
              ))}
            </div>
          )}
          {reminders && (
            <div className="tk-field">
              <span className="tk-label">Reminders</span>
              {reminders}
            </div>
          )}
        </div>

        <div className="tk-sheet__foot">
          {onDelete &&
            (confirmDelete ? (
              <div className="tk-confirm">
                <span>{deleteKind === "remove" ? "Remove from your board?" : "Delete this task for everyone?"}</span>
                <button type="button" className="tk-btn tk-btn--plain" onClick={() => setConfirmDelete(false)}>
                  Keep
                </button>
                <button
                  type="button"
                  className="tk-btn tk-btn--danger"
                  onClick={async () => {
                    setSaving(true);
                    try {
                      await onDelete();
                      close();
                    } catch {
                      setSaving(false);
                    }
                  }}
                  disabled={saving}
                >
                  {deleteKind === "remove" ? "Remove" : "Delete"}
                </button>
              </div>
            ) : (
              <button type="button" className="tk-iconbtn tk-iconbtn--danger" onClick={() => setConfirmDelete(true)} aria-label={deleteKind === "remove" ? "Remove from my board" : "Delete task"} title={deleteKind === "remove" ? "Remove from my board" : "Delete task"}>
                <IconTrash />
              </button>
            ))}
          <span className="tk-grow" />
          {!confirmDelete && (
            <>
              <span className="tk-hint">⌘↩</span>
              <button type="button" className="tk-btn tk-btn--plain" onClick={close}>
                Cancel
              </button>
              <button type="button" className="tk-btn tk-btn--primary" onClick={submit} disabled={!d.title.trim() || saving}>
                {saving ? "Saving…" : task ? "Save" : "Add task"}
              </button>
            </>
          )}
        </div>
      </div>
      {viewing && (
        <EmailViewer
          source={email ? { kind: "file", file: email.file } : { kind: "task", taskId: task!.id, name: emailName || "email.eml" }}
          onClose={() => setViewing(false)}
        />
      )}
    </div>
  );
}

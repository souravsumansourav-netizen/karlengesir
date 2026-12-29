"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import toast from "react-hot-toast";
import { addDays, daysFromToday, friendlyDate, fromISODate, toISODate } from "@/lib/tracker/dates";
import { gradientOf, type TodayItem, type TrackerCategory, type TrackerTask } from "@/lib/tracker/types";
import { IconCalendar, IconCheck, IconChevron, IconClose, IconPlus, IconSearch } from "./icons";
import { SuggestList, type Suggestion } from "./MyDay";
import { Landscape, SCENES, useDayPart } from "./Landscape";

/**
 * My day (from the Tracker.html study): one main focus, what's due, a short "Up next",
 * and everything else folded away. Plan any day with the arrows; past days are read-only.
 */

export interface DayActions {
  toggleDone: (t: TrackerTask) => void;
  /** Plan for a day; focus = put it first; quiet = no toast. */
  plan: (t: TrackerTask, day: string, opts?: { focus?: boolean; quiet?: boolean }) => void;
  /** Off the plan, back to the backlog. */
  unplan: (t: TrackerTask) => void;
  open: (t: TrackerTask) => void;
  edit: (t: TrackerTask) => void;
  remove: (t: TrackerTask) => void;
  changeDeadline: (t: TrackerTask) => void;
  newTask: (day: string) => void;
  /** Ask the AI for small first steps (throws with a readable message). */
  breakDown: (t: TrackerTask) => Promise<string[]>;
  /** Add steps to the task as milestones. */
  addSteps: (t: TrackerTask, steps: string[]) => Promise<void>;
}

interface Props {
  today: string;
  day: string;
  setDay: (d: string) => void;
  meId: string | null;
  /** Tasks on your board. */
  tasks: TrackerTask[];
  items: TodayItem[];
  categories: TrackerCategory[];
  actions: DayActions;
  suggestions: Suggestion[];
  aiProvider: string;
  aiBusy: boolean;
  /** One short line on why a task matters now (AI's, else the rules'). */
  reasonOf: (t: TrackerTask) => string | null;
  onAccept: (t: TrackerTask) => void;
  onDismiss: (t: TrackerTask) => void;
  onRefresh: () => void;
}

const UP_NEXT = 3;
const LONG = (s: string) => fromISODate(s).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
const SHORT = (s: string) => fromISODate(s).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const TIMELINE: Record<string, { label: string; cls: string }> = {
  immediate: { label: "Now", cls: "is-now" },
  short: { label: "Soon", cls: "" },
  long: { label: "Later", cls: "" },
};

const Spark = ({ size = 13 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 2.5c.6 4.6 2.9 6.9 7.5 7.5-4.6.6-6.9 2.9-7.5 7.5-.6-4.6-2.9-6.9-7.5-7.5 4.6-.6 6.9-2.9 7.5-7.5Z" fill="currentColor" />
    <path d="M19 15.5c.25 1.9 1.1 2.75 3 3-1.9.25-2.75 1.1-3 3-.25-1.9-1.1-2.75-3-3 1.9-.25 2.75-1.1 3-3Z" fill="currentColor" opacity="0.7" />
  </svg>
);

export function MyDayView({ today, day, setDay, meId, tasks, items, categories, actions, suggestions, aiProvider, aiBusy, reasonOf, onAccept, onDismiss, onRefresh }: Props) {
  const [folds, setFolds] = useState({ more: false, carry: false, done: false });
  const [menu, setMenu] = useState<TrackerTask | null>(null);
  const [picker, setPicker] = useState<null | "plan" | "unstuck">(null);
  const [timer, setTimer] = useState<TrackerTask | null>(null);
  const [unstuck, setUnstuck] = useState<TrackerTask | null>(null);
  const [hidInsight, setHidInsight] = useState<string[]>([]);
  useEffect(() => setFolds({ more: false, carry: false, done: false }), [day]);

  // Which way the day moved, so the new day slides in from that side.
  const prevDay = useRef(day);
  const dir = day === prevDay.current ? 0 : day > prevDay.current ? 1 : -1;
  useEffect(() => {
    prevDay.current = day;
  }, [day]);

  // Swipe the hero sideways to move between days (tracks the finger 1:1, springs back if short).
  const swipe = useRef<{ x: number; y: number; t: number; id: number; on: boolean } | null>(null);
  const swiped = useRef(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("input")) return;
    swipe.current = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId, on: false };
    swiped.current = false;
  };
  const onMove = (e: React.PointerEvent) => {
    const s0 = swipe.current;
    const el = stageRef.current;
    if (!s0 || !el || e.pointerId !== s0.id) return;
    const dx = e.clientX - s0.x;
    const dy = e.clientY - s0.y;
    if (!s0.on) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
        swipe.current = null;
        return;
      }
      if (Math.abs(dx) < 10) return;
      s0.on = true;
      el.setPointerCapture(e.pointerId);
      el.style.transition = "none";
    }
    el.style.transform = `translate3d(${dx}px,0,0) rotate(${dx * 0.012}deg)`;
    el.style.opacity = String(Math.max(0.35, 1 - Math.abs(dx) / 700));
  };
  const onUp = (e: React.PointerEvent) => {
    const s0 = swipe.current;
    const el = stageRef.current;
    swipe.current = null;
    if (!s0 || !el || !s0.on) return;
    swiped.current = true;
    const dx = e.clientX - s0.x;
    const v = dx / Math.max(1, performance.now() - s0.t);
    el.style.transition = "transform 420ms cubic-bezier(0.32, 0.72, 0, 1), opacity 300ms ease";
    if (Math.abs(dx) > 90 || Math.abs(v) > 0.55) {
      el.style.transform = "";
      el.style.opacity = "";
      el.style.transition = "none";
      setDay(addDays(day, dx < 0 ? 1 : -1));
    } else {
      el.style.transform = "";
      el.style.opacity = "";
    }
  };

  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const planOf = useMemo(() => new Map(items.map((i) => [i.task_id, i])), [items]);
  const past = day < today;
  const isToday = day === today;
  const dayName = isToday ? "Today" : day === addDays(today, 1) ? "Tomorrow" : day === addDays(today, -1) ? "Yesterday" : fromISODate(day).toLocaleDateString("en-GB", { weekday: "long" });

  // ── what goes where (mirrors the study's daily view) ──
  const open = tasks.filter((t) => t.status !== "done");
  const dueBy = (t: TrackerTask) => !!t.due_date && t.due_date <= day;
  const byPos = (a: TrackerTask, b: TrackerTask) => (planOf.get(a.id)?.position ?? 0) - (planOf.get(b.id)?.position ?? 0);
  const list = open.filter((t) => planOf.get(t.id)?.planned_on === day).sort(byPos);
  const done = tasks.filter((t) => t.status === "done" && t.completed_at && toISODate(new Date(t.completed_at)) === day);
  const urgent = past ? [] : open.filter((t) => dueBy(t) && planOf.get(t.id)?.planned_on !== day).sort((a, b) => (a.due_date || "").localeCompare(b.due_date || ""));
  const carried = open.filter((t) => {
    const p = planOf.get(t.id)?.planned_on;
    return !!p && p < day && !dueBy(t);
  });
  // Nothing planned but something's due: the most urgent becomes the focus.
  if (!list.length && urgent.length && !past) list.push(urgent.shift()!);
  const total = list.length + done.length + urgent.length;
  const focus = list[0];
  const next = list[1];
  const others = list.slice(2);
  const visible = others.filter((t, i) => i < UP_NEXT - 1 || dueBy(t));
  const extra = others.filter((t) => !visible.includes(t));

  // ── one gentle nudge at a time ──
  const insight = (() => {
    if (!isToday) return null;
    const stuck = open.filter((t) => t.due_moves >= 2 && !(t.milestones || []).length).sort((a, b) => b.due_moves - a.due_moves)[0];
    if (stuck) return { key: `stuck-${stuck.id}`, text: `“${stuck.title}” has moved ${stuck.due_moves}×. Break it into small steps?`, cta: "Break it down", run: () => setUnstuck(stuck) };
    const late = open.filter((t) => t.due_date && t.due_date < today).sort((a, b) => (a.due_date || "").localeCompare(b.due_date || ""));
    if (late.length >= 2 && late[0].id !== focus?.id)
      return { key: `late-${late.length}`, text: `${late.length} tasks are overdue. Start with the oldest?`, cta: "Make it the focus", run: () => actions.plan(late[0], today, { focus: true }) };
    if (carried.length >= 3) return { key: `carry-${carried.length}`, text: `${carried.length} tasks carried over from earlier days.`, cta: "Review", run: () => setFolds((f) => ({ ...f, carry: true })) };
    return null;
  })();

  // ── pieces ──
  const cat = (t: TrackerTask) => catById.get(t.category_id || "");
  const colour = (t: TrackerTask) => (t.gradient ? gradientOf(t).to : cat(t)?.color || gradientOf(t).to);
  const pills = (t: TrackerTask, extraPill?: ReactNode) => {
    const d = t.due_date && t.status !== "done" ? daysFromToday(t.due_date) : null;
    const tl = TIMELINE[t.timeline];
    return (
      <span className="dv-pills">
        <span className="dv-pill dv-pill--cat">
          <i style={{ background: colour(t) }} />
          {cat(t)?.name || "No category"}
        </span>
        {d !== null && (
          <span className={`dv-pill ${d < 0 ? "is-late" : d <= 1 ? "is-soon" : ""}`}>
            <IconCalendar size={11} />
            {d < 0 ? `Overdue · ${SHORT(t.due_date!)}` : d === 0 ? "Due today" : d === 1 ? "Tomorrow" : friendlyDate(t.due_date!)}
          </span>
        )}
        {t.status !== "done" && tl && t.timeline === "immediate" && (
          <span className={`dv-pill ${tl.cls}`}>
            <svg width="10" height="11" viewBox="0 0 10 12" aria-hidden="true"><path d="M6 0 0 7h4l-1 5 6-7H5l1-5Z" fill="currentColor" /></svg>
            {tl.label}
          </span>
        )}
        {t.due_moves > 1 && t.status !== "done" && <span className="dv-pill is-moved">Moved {t.due_moves}×</span>}
        {extraPill}
        {t.owner_id !== meId && t.owner_name && <span className="dv-pill">From {t.owner_name}</span>}
      </span>
    );
  };
  const segments = (t: TrackerTask, max = 8) => {
    const ms = t.milestones || [];
    if (!ms.length) return null;
    return (
      <span className="dv-seg" aria-label={`${ms.filter((m) => m.done).length} of ${ms.length} steps done`}>
        {ms.slice(0, max).map((m) => (
          <i key={m.id} className={m.done ? "is-on" : ""} />
        ))}
      </span>
    );
  };
  const more = (t: TrackerTask, cls = "dv-more") => (
    <button type="button" className={cls} onClick={() => setMenu(t)} aria-label={`Options for ${t.title}`}>
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><g fill="currentColor"><circle cx="5" cy="12" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="19" cy="12" r="1.7" /></g></svg>
    </button>
  );
  const check = (t: TrackerTask) => (
    <button type="button" className={`dv-check ${t.status === "done" ? "is-on" : ""}`} onClick={() => actions.toggleDone(t)} aria-label={`${t.status === "done" ? "Reopen" : "Complete"} ${t.title}`}>
      <IconCheck size={13} />
    </button>
  );
  const row = (t: TrackerTask, opts: { onTitle?: () => void; extraPill?: ReactNode; action?: ReactNode } = {}) => (
    <div key={t.id} className={`dv-row ${t.status === "done" ? "is-done" : ""}`} style={{ "--dv-tint": colour(t) } as CSSProperties}>
      {check(t)}
      <button type="button" className="dv-row__main" onClick={opts.onTitle || (() => actions.open(t))}>
        <span className="dv-title">{t.title}</span>
        {pills(t, opts.extraPill)}
        {segments(t, 12)}
      </button>
      {opts.action}
      {more(t)}
    </div>
  );
  const section = (name: string, rows: ReactNode[], n: number, tone = "") =>
    rows.length ? (
      <section className={`dv-section ${tone}`}>
        <h2 className="dv-h2">
          {name} <span className="dv-n">{n}</span>
        </h2>
        <div className="dv-rows">{rows}</div>
      </section>
    ) : null;
  const fold = (key: keyof typeof folds, label: string, n: number, body: ReactNode, hint?: string) =>
    n ? (
      <>
        <button type="button" className="dv-fold" aria-expanded={folds[key]} onClick={() => setFolds((f) => ({ ...f, [key]: !f[key] }))}>
          <span>
            {label} <span className="dv-n">{n}</span>
          </span>
          <span className="dv-fold__end">
            {key === "carry" && !folds[key] ? "Review" : ""}
            <IconChevron size={15} />
          </span>
        </button>
        {folds[key] && (
          <div className="dv-foldbody">
            {hint && <p className="dv-hint">{hint}</p>}
            {body}
          </div>
        )}
      </>
    ) : null;

  const pct = total ? done.length / total : 0;
  const part = useDayPart();
  // Monday-first week holding the selected day.
  const week = (() => {
    const wd = (fromISODate(day).getDay() + 6) % 7;
    return Array.from({ length: 7 }, (_, i) => addDays(day, i - wd));
  })();

  const hero = (t: TrackerTask) => {
    const ms = t.milestones || [];
    const msDone = ms.filter((m) => m.done).length;
    const why = reasonOf(t);
    const d = t.due_date ? daysFromToday(t.due_date) : null;
    const sub = ms.length
      ? `${msDone} of ${ms.length} steps done`
      : d !== null
        ? d < 0 ? `Overdue since ${SHORT(t.due_date!)}` : d === 0 ? "Due today" : `Due ${friendlyDate(t.due_date!)}`
        : cat(t)?.name || "Your main focus";
    return (
      <div className={`dv-hero ${next ? "has-next" : ""}`} style={{ "--dv-tint": colour(t), "--pct": pct } as CSSProperties}>
        <span className="dv-hero__glow" aria-hidden="true" />
        <svg className="dv-arc" viewBox="0 0 400 120" preserveAspectRatio="none" aria-hidden="true">
          <path className="dv-arc__track" d="M10 118 A 200 110 0 0 1 390 118" pathLength={100} />
          <path className="dv-arc__fill" d="M10 118 A 200 110 0 0 1 390 118" pathLength={100} style={{ strokeDasharray: `${Math.max(pct * 100, 0.01)} 100` }} />
        </svg>
        <span className="dv-chip">
          <Spark size={12} />
          {why || "Main focus"}
        </span>
        <button type="button" className="dv-hero__title" onClick={() => actions.open(t)}>
          {t.title}
        </button>
        <p className="dv-hero__sub">{sub}</p>
        <div className="dv-hero__actions">
          {!past && (
            <button type="button" className="dv-glassbtn" onClick={() => setTimer(t)}>
              <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4l12 8-12 8Z" fill="currentColor" /></svg>
              Start focus
            </button>
          )}
          <button type="button" className="dv-glassround" onClick={() => actions.toggleDone(t)} aria-label="Mark complete" title="Mark complete">
            <IconCheck size={17} />
          </button>
          {more(t, "dv-glassround")}
        </div>
      </div>
    );
  };

  const nextCard = (t: TrackerTask) => (
    <div className="dv-next" style={{ "--dv-tint": colour(t) } as CSSProperties}>
      <div className="dv-next__top">
        <span className="dv-eyebrow">Up next</span>
        <span className="tk-grow" />
        {check(t)}
        {more(t)}
      </div>
      {pills(t)}
      <button type="button" className="dv-next__title" onClick={() => actions.open(t)}>
        {t.title}
      </button>
      {t.description && <p className="dv-next__notes">{t.description.split("\n")[0].slice(0, 140)}</p>}
      {segments(t, 12)}
    </div>
  );

  const planMyDay = () => {
    const picks = suggestions.slice(0, 3).map((s) => s.task);
    if (!isToday || !picks.length) {
      setPicker("plan");
      return;
    }
    picks.forEach((t) => actions.plan(t, day, { quiet: true }));
    toast.success(`Planned ${picks.length} ${picks.length === 1 ? "task" : "tasks"} for today`);
  };

  return (
    <div className="dv">
      {/* ── week strip: the selected day's week, Monday first ── */}
      <div className="dv-weekbar">
        <button type="button" className="dv-weeknav" onClick={() => setDay(addDays(day, -7))} aria-label="Previous week">
          <IconChevron size={16} />
        </button>
        <div className="dv-week" role="tablist" aria-label="Week" style={{ "--i": week.indexOf(day) } as CSSProperties}>
          <span className="dv-week__pill" aria-hidden="true" />
          {week.map((iso) => {
            const dt = fromISODate(iso);
            const on = iso === day;
            const has = items.some((i) => i.planned_on === iso && open.some((t) => t.id === i.task_id)) || open.some((t) => t.due_date === iso);
            return (
              <button
                key={iso}
                type="button"
                role="tab"
                aria-selected={on}
                aria-label={LONG(iso)}
                className={`dv-wday ${on ? "is-on" : ""} ${iso === today ? "is-today" : ""} ${iso < today ? "is-past" : ""}`}
                onClick={() => setDay(iso)}
              >
                <span>{dt.toLocaleDateString("en-GB", { weekday: "short" })}</span>
                <b>{dt.getDate()}</b>
                <i className={has ? "is-dot" : ""} />
              </button>
            );
          })}
        </div>
        <button type="button" className="dv-weeknav dv-weeknav--next" onClick={() => setDay(addDays(day, 7))} aria-label="Next week">
          <IconChevron size={16} />
        </button>
      </div>

      {/* ── the day's cover: a landscape for the time of day, the day's name cut by its edge ── */}
      <div key={`cover-${day}`} className={`cv dv-cover ${isToday && part === "night" ? "is-night" : ""}`} data-dir={dir} style={{ "--len": Math.max(dayName.length, 4) } as CSSProperties}>
        <div className="cv-clip">
          <div className="cv-art">
            <Landscape scene={SCENES[fromISODate(day).getDay() % SCENES.length]} part={isToday ? part : "day"} />
          </div>
          <div className="cv-shade" aria-hidden="true" />
          <h2 className="cv-title">{dayName}</h2>
        </div>
        <div className="cv-top">
          <span className="cv-pill">{past ? `${done.length} done` : total ? `${done.length} of ${total} done` : "Nothing planned yet"}</span>
          <div className="dv-cover__tools">
            {!isToday && (
              <button type="button" className="cv-pill dv-cover__btn" onClick={() => setDay(today)}>
                Back to today
              </button>
            )}
            <label className="cv-pill cv-pill--icon dv-cover__date" title="Choose a date">
              <IconCalendar size={14} />
              <input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} aria-label="Choose date" />
            </label>
            {!past && (
              <button type="button" className="cv-pill dv-cover__btn dv-cover__add" onClick={() => actions.newTask(day)}>
                <IconPlus size={14} /> Add task
              </button>
            )}
          </div>
        </div>
        {!past && total > 0 && (
          <span className="cv-bar" aria-hidden="true">
            <i style={{ width: `${Math.round(pct * 100)}%` }} />
          </span>
        )}
      </div>

      <div
        key={day}
        ref={stageRef}
        className="dv-day"
        data-dir={dir}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onClickCapture={(e) => {
          if (swiped.current) {
            e.stopPropagation();
            e.preventDefault();
            swiped.current = false;
          }
        }}
      >
      {past ? (
        <>
          {section("Still open", list.map((t) => row(t)), list.length)}
          {section("Completed", done.map((t) => row(t)), done.length)}
          {!list.length && !done.length && <div className="dv-empty">Nothing on this day.</div>}
        </>
      ) : (
        <>
          {focus ? (
            <div className="dv-stage">
              {hero(focus)}
              {next && nextCard(next)}
            </div>
          ) : (
            <div className="dv-start">
              <span className="dv-orb" aria-hidden="true">
                <Spark size={34} />
              </span>
              <p className="dv-eyebrow">{done.length ? "Plan complete" : isToday ? "Your day" : dayName}</p>
              <h2>{done.length ? "Nicely done." : "Make today feel doable."}</h2>
              <p className="dv-start__sub">{done.length ? "Pick one more, or call it a day." : "A little help getting started."}</p>
              <div className="dv-prompts">
                <button type="button" className="dv-prompt" onClick={planMyDay}>
                  <span className="dv-prompt__ico is-plan"><IconCalendar size={17} /></span>
                  <b>Plan my day</b>
                  <small>{isToday && suggestions.length ? "Pick what matters most" : "Choose tasks for this day"}</small>
                  <i aria-hidden="true">→</i>
                </button>
                <button type="button" className="dv-prompt" onClick={() => setPicker("unstuck")}>
                  <span className="dv-prompt__ico is-spark"><Spark size={17} /></span>
                  <b>Get unstuck</b>
                  <small>Break a task into small steps</small>
                  <i aria-hidden="true">→</i>
                </button>
              </div>
              <button type="button" className="dv-link" onClick={() => setPicker("plan")}>
                Or choose a task yourself
              </button>
            </div>
          )}

          {section(
            isToday ? "Due or overdue" : `Due by ${SHORT(day)}`,
            urgent.map((t) => row(t, { onTitle: () => actions.changeDeadline(t) })),
            urgent.length,
            "dv-section--due"
          )}
          {section("Other tasks", visible.map((t) => row(t)), visible.length)}

          {isToday && (
            <SuggestList items={suggestions} provider={aiProvider} busy={aiBusy} onAccept={onAccept} onDismiss={onDismiss} onOpen={actions.open} onRefresh={onRefresh} />
          )}

          <div className="dv-folds">
            {fold("more", "More planned", extra.length, <div className="dv-rows">{extra.map((t) => row(t))}</div>)}
            {fold(
              "carry",
              isToday ? "Carried over" : "If unfinished",
              carried.length,
              <div className="dv-rows">
                {carried.map((t) =>
                  row(t, {
                    extraPill: <span className="dv-pill">↻ From {SHORT(planOf.get(t.id)!.planned_on)}</span>,
                    action: (
                      <button type="button" className="dv-small" onClick={() => actions.plan(t, day)}>
                        <IconPlus size={14} /> {isToday ? "Do today" : `Plan for ${SHORT(day)}`}
                      </button>
                    ),
                  })
                )}
              </div>,
              isToday
                ? "Pick what fits today. Use the task menu to choose another day or move it back to your list."
                : "These carry over for review if they're still open on this day."
            )}
            {fold("done", "Completed", done.length, <div className="dv-rows">{done.map((t) => row(t))}</div>)}
          </div>

          {insight && !hidInsight.includes(insight.key) && (
            <div className="dv-insight-dock">
              <div className="dv-insight" role="status">
                <span className="dv-insight__tag">
                  <Spark size={12} /> AI Insight
                </span>
                <span className="dv-insight__text">{insight.text}</span>
                <button type="button" className="dv-insight__go" onClick={insight.run}>
                  {insight.cta}
                </button>
                <button type="button" className="dv-insight__x" onClick={() => setHidInsight((h) => [...h, insight.key])} aria-label="Dismiss insight">
                  <IconClose size={12} />
                </button>
              </div>
            </div>
          )}
        </>
      )}
      </div>

      {menu && (
        <TaskMenu
          task={menu}
          day={day}
          today={today}
          planned={planOf.get(menu.id)?.planned_on ?? null}
          mine={menu.owner_id === meId}
          onClose={() => setMenu(null)}
          actions={actions}
          onFocus={() => actions.plan(menu, past ? today : day, { focus: true })}
          onUnstuck={() => setUnstuck(menu)}
        />
      )}
      {picker && (
        <Picker
          title={picker === "unstuck" ? "Which task feels stuck?" : "Choose a task"}
          tasks={picker === "unstuck" ? open : open.filter((t) => planOf.get(t.id)?.planned_on !== day)}
          onPick={(t) => {
            const mode = picker;
            setPicker(null);
            if (mode === "unstuck") setUnstuck(t);
            else actions.plan(t, day);
          }}
          onClose={() => setPicker(null)}
        />
      )}
      {timer && (
        <FocusTimer
          task={timer}
          onDone={() => {
            actions.toggleDone(timer);
            setTimer(null);
          }}
          onClose={() => setTimer(null)}
        />
      )}
      {unstuck && <Unstuck task={unstuck} actions={actions} onClose={() => setUnstuck(null)} />}
    </div>
  );
}

/* ── Get unstuck: AI splits a task into small steps; you keep the ones you like ── */
function Unstuck({ task, actions, onClose }: { task: TrackerTask; actions: DayActions; onClose: () => void }) {
  const [steps, setSteps] = useState<string[] | null>(null);
  const [keep, setKeep] = useState<boolean[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    setSteps(null);
    setError("");
    actions
      .breakDown(task)
      .then((s) => {
        if (!live) return;
        setSteps(s);
        setKeep(s.map(() => true));
      })
      .catch((e) => live && setError(e instanceof Error ? e.message : "Couldn't break it down."));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.id, round]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  const chosen = (steps || []).filter((_, i) => keep[i]);
  return (
    <div className="dv-layer" onClick={onClose} role="presentation">
      <div className="dv-sheet dv-unstuck" role="dialog" aria-modal="true" aria-label="Get unstuck" onClick={(e) => e.stopPropagation()}>
        <div className="dv-sheet__head">
          <div>
            <p className="dv-eyebrow dv-eyebrow--ai">
              <Spark size={12} /> Get unstuck
            </p>
            <h3>{task.title}</h3>
          </div>
          <button type="button" className="sb-close" onClick={onClose} aria-label="Close">
            <IconClose size={15} />
          </button>
        </div>
        {error ? (
          <>
            <p className="dv-hint">{error}</p>
            <button type="button" className="dv-outline" onClick={() => setRound((r) => r + 1)}>
              Try again
            </button>
          </>
        ) : !steps ? (
          <div className="dv-thinking" aria-live="polite">
            <span /> <span /> <span />
            <p>Finding a small first step…</p>
          </div>
        ) : (
          <>
            <p className="dv-hint">Keep the steps you like. They&apos;re added as milestones, so you can tick them off one by one.</p>
            <ol className="dv-steps">
              {steps.map((s, i) => (
                <li key={i}>
                  <button type="button" className={`dv-check ${keep[i] ? "is-on" : ""}`} aria-pressed={keep[i]} onClick={() => setKeep((k) => k.map((v, j) => (j === i ? !v : v)))} aria-label={`Keep step: ${s}`}>
                    <IconCheck size={12} />
                  </button>
                  <span>{s}</span>
                </li>
              ))}
            </ol>
            <div className="dv-timer__actions">
              <button type="button" className="dv-outline" onClick={() => setRound((r) => r + 1)}>
                Try again
              </button>
              <button
                type="button"
                className="dv-primary"
                disabled={!chosen.length || saving}
                onClick={async () => {
                  setSaving(true);
                  try {
                    await actions.addSteps(task, chosen);
                    onClose();
                  } finally {
                    setSaving(false);
                  }
                }}
              >
                Add {chosen.length} {chosen.length === 1 ? "step" : "steps"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* ── The ··· menu ── */
function TaskMenu({
  task: t,
  day,
  today,
  planned,
  mine,
  onClose,
  actions,
  onFocus,
  onUnstuck,
}: {
  task: TrackerTask;
  day: string;
  today: string;
  planned: string | null;
  mine: boolean;
  onClose: () => void;
  actions: DayActions;
  onFocus: () => void;
  onUnstuck: () => void;
}) {
  const [pick, setPick] = useState(false);
  const [date, setDate] = useState(day > today ? day : addDays(today, 1));
  const tomorrow = addDays(today, 1);
  const go = (fn: () => void) => () => {
    onClose();
    fn();
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  const isOpen = t.status !== "done";
  type Item = { label: string; run: () => void; danger?: boolean; hidden?: boolean };
  const planItems: Item[] = [
    { label: day > today ? `Make focus for ${SHORT(day)}` : "Make today's focus", run: onFocus, hidden: !isOpen },
    { label: isOpen ? "Mark complete" : "Reopen task", run: () => actions.toggleDone(t) },
    { label: day > today ? `Plan for ${SHORT(day)}` : "Plan for today", run: () => actions.plan(t, day >= today ? day : today), hidden: !isOpen || planned === (day >= today ? day : today) },
    { label: "Plan for tomorrow", run: () => actions.plan(t, tomorrow), hidden: !isOpen || planned === tomorrow },
  ];
  const restItems: Item[] = [
    { label: "Break into steps with AI", run: onUnstuck, hidden: !isOpen },
    { label: "Change deadline", run: () => actions.changeDeadline(t), hidden: !isOpen },
    { label: "Move back to my list", run: () => actions.unplan(t), hidden: !planned },
    { label: "Edit details", run: () => actions.edit(t) },
    { label: mine ? "Delete task" : "Remove from my board", run: () => actions.remove(t), danger: true },
  ];
  const render = (list: Item[]) =>
    list
      .filter((i) => !i.hidden)
      .map((i) => (
        <button key={i.label} type="button" className={i.danger ? "is-danger" : ""} onClick={go(i.run)}>
          {i.label}
        </button>
      ));
  return (
    <div className="dv-layer" onClick={onClose} role="presentation">
      <div className="dv-sheet" role="dialog" aria-modal="true" aria-label={t.title} onClick={(e) => e.stopPropagation()}>
        <div className="dv-sheet__head">
          <h3>{t.title}</h3>
          <button type="button" className="sb-close" onClick={onClose} aria-label="Close">
            <IconClose size={15} />
          </button>
        </div>
        <div className="dv-menu">
          {render(planItems)}
          {isOpen &&
            (pick ? (
              <div className="dv-pickdate">
                <input type="date" value={date} min={today} onChange={(e) => setDate(e.target.value)} aria-label="Plan for date" autoFocus />
                <button type="button" className="dv-primary" disabled={!date} onClick={go(() => actions.plan(t, date))}>
                  Plan
                </button>
              </div>
            ) : (
              <button type="button" onClick={() => setPick(true)}>
                Plan for a date…
              </button>
            ))}
          {render(restItems)}
        </div>
      </div>
    </div>
  );
}

/* ── Choose a task ── */
function Picker({ title, tasks, onPick, onClose }: { title: string; tasks: TrackerTask[]; onPick: (t: TrackerTask) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  const s = q.trim().toLowerCase();
  const list = tasks.filter((t) => !s || `${t.title} ${t.description}`.toLowerCase().includes(s)).slice(0, 40);
  return (
    <div className="dv-layer" onClick={onClose} role="presentation">
      <div className="dv-sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="dv-sheet__head">
          <h3>{title}</h3>
          <button type="button" className="sb-close" onClick={onClose} aria-label="Close">
            <IconClose size={15} />
          </button>
        </div>
        <label className="sb-search dv-search">
          <IconSearch size={15} />
          <input ref={ref} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search titles and notes" aria-label="Search tasks" />
        </label>
        <div className="dv-menu">
          {list.map((t) => (
            <button key={t.id} type="button" onClick={() => onPick(t)}>
              <span>{t.title}</span>
              {t.due_date && <small>Due {friendlyDate(t.due_date)}</small>}
            </button>
          ))}
          {!list.length && <p className="dv-hint">No matching tasks.</p>}
        </div>
      </div>
    </div>
  );
}

/* ── Focus session: 25 minutes ── */
function FocusTimer({ task, onDone, onClose }: { task: TrackerTask; onDone: () => void; onClose: () => void }) {
  const [left, setLeft] = useState(1500);
  const [paused, setPaused] = useState(false);
  const ends = useRef(Date.now() + 1500_000);
  useEffect(() => {
    if (paused) return;
    ends.current = Date.now() + left * 1000;
    const id = window.setInterval(() => setLeft(Math.max(0, Math.ceil((ends.current - Date.now()) / 1000))), 300);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  const mm = String(Math.floor(left / 60)).padStart(2, "0");
  const ss = String(left % 60).padStart(2, "0");
  return (
    <div className="dv-layer" role="presentation">
      <div className="dv-sheet dv-timer" role="dialog" aria-modal="true" aria-label="Focus session">
        <div className="dv-sheet__head">
          <p className="dv-eyebrow">Focus session</p>
          <button type="button" className="sb-close" onClick={onClose} aria-label="End session">
            <IconClose size={15} />
          </button>
        </div>
        <h3>{task.title}</h3>
        {task.description && <p className="dv-hint">{task.description.slice(0, 200)}</p>}
        <div className="dv-clock" aria-live="polite">{left ? `${mm}:${ss}` : "Time's up"}</div>
        <div className="dv-timer__actions">
          <button
            type="button"
            className="dv-outline"
            onClick={() => {
              if (!left) {
                setLeft(1500);
                setPaused(false);
                ends.current = Date.now() + 1500_000;
              } else setPaused((p) => !p);
            }}
          >
            {!left ? "Restart" : paused ? "Resume" : "Pause"}
          </button>
          <button type="button" className="dv-primary" onClick={onDone}>
            <IconCheck size={15} /> Mark complete
          </button>
        </div>
      </div>
    </div>
  );
}

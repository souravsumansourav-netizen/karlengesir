"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { friendlyDate } from "@/lib/tracker/dates";
import { TYPES, gradientOf, type TrackerTask } from "@/lib/tracker/types";

/** How many cards go in a category's stack; the rest are listed beside it. */
export const STACK_MAX = 6;

const gradVars = (t: TrackerTask): React.CSSProperties => {
  const g = gradientOf(t);
  return { ["--g-from" as string]: g.from, ["--g-to" as string]: g.to };
};

/* ── Spring (Apple-style: damping ratio + response, no fixed duration) ── */
const RESPONSE = 0.42; // seconds
const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Sideways offset (in card widths) of a card `p` cards from the front: neighbours peek out ~60%, the rest tuck in behind. */
const offsetOf = (p: number) => {
  const a = Math.abs(p);
  return Math.sign(p) * (a <= 1 ? a * 0.6 : 0.6 + (a - 1) * 0.24);
};

/** Where a card sits for a given distance `p` (in cards) from the front one; `shift` re-centres the whole group. */
function place(el: HTMLElement, p: number, shift: number) {
  const a = Math.abs(p);
  const s = Math.sign(p);
  const x = offsetOf(p) + shift;
  const scale = 1 - Math.min(a, 3) * 0.085;
  const rot = -s * Math.min(a, 1) * 12;
  el.style.transform = `translate3d(${(x - 0.5) * 100}%, 0, 0) rotateY(${rot}deg) scale(${scale})`;
  el.style.zIndex = String(100 - Math.round(a * 10));
  el.style.opacity = String(a > 2.4 ? Math.max(0, (3.2 - a) / 0.8) : 1);
  el.style.visibility = a > 3.2 ? "hidden" : "";
  el.style.setProperty("--shade", (Math.min(a, 2) * 0.17).toFixed(3));
}

/** Soft resistance past the first / last card instead of a hard stop. */
function rubber(v: number, min: number, max: number) {
  if (v < min) return min - (min - v) * 0.55 / (1 + (min - v) * 0.55);
  if (v > max) return max + (v - max) * 0.55 / (1 + (v - max) * 0.55);
  return v;
}

interface StackProps {
  items: TrackerTask[];
  render: (t: TrackerTask, active: boolean) => React.ReactNode;
  /** Bring this task to the front (e.g. one just created). */
  focusId?: string | null;
  label: string;
}

/**
 * A category's cards, stacked so one sits in front and the others fan out behind it.
 * Move with the arrows, the dots, a drag or swipe, a sideways trackpad scroll or ← / →.
 * Nothing moves on its own.
 */
export function TaskStack({ items, render, focusId, label }: StackProps) {
  const n = items.length;
  const stageRef = useRef<HTMLDivElement>(null);
  const slots = useRef<(HTMLDivElement | null)[]>([]);
  const sp = useRef({ pos: 0, vel: 0, target: 0, zeta: 1, raf: 0, last: 0 });
  const [active, setActive] = useState(0);
  const activeRef = useRef(0);
  const drag = useRef<{ id: number; x0: number; pos0: number; step: number; moved: boolean; hist: { x: number; t: number }[] } | null>(null);
  const swallowClick = useRef(false);

  const layout = useCallback(() => {
    const pos = sp.current.pos;
    const count = slots.current.length;
    // Keep the visible group centred, e.g. when the first card is in front and the rest are all to its right.
    const left = offsetOf(Math.max(-2.4, -pos));
    const right = offsetOf(Math.min(2.4, count - 1 - pos));
    let shift = -(left + right) / 2;
    // …but never push the front card off a narrow screen.
    const w = slots.current[0]?.offsetWidth || 300;
    const room = Math.max(0, ((stageRef.current?.clientWidth || w) - w) / 2 - 8) / w;
    shift = Math.max(-room, Math.min(room, shift));
    slots.current.forEach((el, i) => el && place(el, i - pos, shift));
  }, []);

  const tick = useCallback(
    (now: number) => {
      const s = sp.current;
      const dt = Math.min(0.034, Math.max(0.001, (now - s.last) / 1000));
      s.last = now;
      const k = (2 * Math.PI / RESPONSE) ** 2;
      const c = (4 * Math.PI * s.zeta) / RESPONSE;
      s.vel += (-k * (s.pos - s.target) - c * s.vel) * dt;
      s.pos += s.vel * dt;
      if (Math.abs(s.vel) < 0.002 && Math.abs(s.pos - s.target) < 0.001) {
        s.pos = s.target;
        s.vel = 0;
        s.raf = 0;
        layout();
        return;
      }
      layout();
      s.raf = requestAnimationFrame(tick);
    },
    [layout]
  );

  const goTo = useCallback(
    (i: number, velocity?: number) => {
      const s = sp.current;
      const to = Math.max(0, Math.min(n - 1, i));
      s.target = to;
      activeRef.current = to;
      setActive(to);
      if (reducedMotion()) {
        cancelAnimationFrame(s.raf);
        s.raf = 0;
        s.pos = to;
        s.vel = 0;
        layout();
        return;
      }
      // A flick keeps its speed and settles with a touch of bounce; a tap glides in without one.
      if (velocity !== undefined) {
        s.vel = velocity;
        s.zeta = Math.abs(velocity) > 2 ? 0.82 : 1;
      } else s.zeta = 1;
      if (!s.raf) {
        s.last = performance.now();
        s.raf = requestAnimationFrame(tick);
      }
    },
    [n, layout, tick]
  );

  // Position every card before paint (also after the list changes).
  useLayoutEffect(() => {
    slots.current.length = n;
    if (sp.current.target > n - 1) goTo(n - 1);
    layout();
  });
  useEffect(() => {
    const spring = sp.current;
    window.addEventListener("resize", layout);
    return () => {
      window.removeEventListener("resize", layout);
      cancelAnimationFrame(spring.raf);
    };
  }, [layout]);

  useEffect(() => {
    if (!focusId) return;
    const i = items.findIndex((t) => t.id === focusId);
    if (i >= 0) goTo(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId]);

  // Sideways trackpad / wheel scroll steps one card at a time.
  useEffect(() => {
    const el = stageRef.current;
    if (!el || n < 2) return;
    let acc = 0;
    let lockUntil = 0;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      e.preventDefault();
      const now = performance.now();
      if (now < lockUntil) return;
      acc += e.deltaX;
      if (Math.abs(acc) > 40) {
        goTo(activeRef.current + Math.sign(acc));
        acc = 0;
        lockUntil = now + 380;
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [n, goTo]);

  /* ── Drag / swipe: the cards follow the finger 1:1, then a spring takes over at the same speed ── */
  const onPointerDown = (e: React.PointerEvent) => {
    if (n < 2 || (e.pointerType === "mouse" && e.button !== 0)) return;
    const s = sp.current;
    cancelAnimationFrame(s.raf); // catch it mid-motion, from where it is on screen
    s.raf = 0;
    s.vel = 0;
    const w = slots.current[activeRef.current]?.offsetWidth || 300;
    drag.current = { id: e.pointerId, x0: e.clientX, pos0: s.pos, step: w * 0.6, moved: false, hist: [{ x: e.clientX, t: e.timeStamp }] };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x0;
    if (!d.moved) {
      if (Math.abs(dx) < 8) return;
      d.moved = true;
      stageRef.current?.setPointerCapture(e.pointerId);
      stageRef.current?.classList.add("is-dragging");
    }
    d.hist.push({ x: e.clientX, t: e.timeStamp });
    if (d.hist.length > 6) d.hist.shift();
    sp.current.pos = rubber(d.pos0 - dx / d.step, 0, n - 1);
    layout();
  };
  const endDrag = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (!d.moved) {
      // A press that never became a drag: settle wherever we were heading.
      goTo(activeRef.current);
      return;
    }
    stageRef.current?.classList.remove("is-dragging");
    swallowClick.current = true;
    window.setTimeout(() => (swallowClick.current = false), 0);
    const a = d.hist[0];
    const b = d.hist[d.hist.length - 1];
    const vx = b.t > a.t ? ((b.x - a.x) / (b.t - a.t)) * 1000 : 0; // px/s
    const vel = -vx / d.step; // cards/s
    const pos = sp.current.pos;
    // Project where the flick would come to rest, then pick the nearest card.
    // One flick moves at most two cards, so a fast swipe never skips past what you wanted to see.
    const projected = Math.max(d.pos0 - 2, Math.min(d.pos0 + 2, pos + vel * 0.18));
    goTo(Math.round(projected), Math.max(-12, Math.min(12, vel)));
  };

  if (!n) return null;
  const front = items[active] ?? items[0];

  return (
    <div className="tf-stack" style={gradVars(front)}>
      <div
        ref={stageRef}
        className="tf-stage"
        role="group"
        aria-roledescription="carousel"
        aria-label={label}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={(e) => {
          const tag = (e.target as HTMLElement).tagName;
          if (tag === "INPUT" || tag === "TEXTAREA") return;
          if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
          e.preventDefault();
          goTo(activeRef.current + (e.key === "ArrowRight" ? 1 : -1));
        }}
      >
        {items.map((t, i) => (
          <div
            key={t.id}
            ref={(el) => {
              slots.current[i] = el;
            }}
            className={`tf-slot ${i === active ? "is-front" : ""}`}
            aria-roledescription="slide"
            aria-label={`${i + 1} of ${n}`}
            onClickCapture={(e) => {
              // After a drag, or on a card at the back: don't open anything, just bring it forward.
              if (swallowClick.current || i !== activeRef.current) {
                e.stopPropagation();
                e.preventDefault();
                if (!swallowClick.current) goTo(i);
              }
            }}
            onFocusCapture={() => i !== activeRef.current && goTo(i)}
          >
            {render(t, i === active)}
          </div>
        ))}
      </div>

      {n > 1 && (
        <div className="tf-controls">
          <button type="button" className="tf-arrow" aria-label="Previous task" disabled={active === 0} onClick={() => goTo(active - 1)}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m15 18-6-6 6-6" />
            </svg>
          </button>
          <div className="tf-dots" role="tablist" aria-label="Choose a task">
            {items.map((t, i) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={i === active}
                aria-label={t.title}
                title={t.title}
                className={`tf-dot ${i === active ? "is-on" : ""}`}
                onClick={() => goTo(i)}
              />
            ))}
          </div>
          <button type="button" className="tf-arrow" aria-label="Next task" disabled={active === n - 1} onClick={() => goTo(active + 1)}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m9 18 6-6-6-6" />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}

/** Tasks beyond the stack, as a scrolling list of frosted rows beside it. */
export function TaskRail({
  items,
  onOpen,
  focusId,
  today,
}: {
  items: TrackerTask[];
  onOpen: (t: TrackerTask) => void;
  focusId?: string | null;
  /** The person's Today list: shows a ☀︎ toggle on each row. */
  today?: { ids: Set<string>; add: (t: TrackerTask, from?: HTMLElement | null) => void; remove: (t: TrackerTask) => void };
}) {
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusId) return;
    listRef.current?.querySelector(`[data-id="${CSS.escape(focusId)}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [focusId]);
  if (!items.length) return null;
  return (
    <aside className="tf-rail" aria-label={`${items.length} more`}>
      <div className="tf-rail__head">
        More <span>{items.length}</span>
      </div>
      <div className="tf-rail__list" ref={listRef}>
        {items.map((t) => {
          const type = TYPES.find((x) => x.key === t.type)?.label ?? t.type;
          return (
            <div key={t.id} className="tf-rowwrap">
            <button
              type="button"
              data-id={t.id}
              className={`tf-row ${t.status === "done" ? "is-done" : ""} ${focusId === t.id ? "is-fresh" : ""}`}
              style={gradVars(t)}
              onClick={() => onOpen(t)}
            >
              <span className="tf-row__token" aria-hidden="true">
                {t.title.trim().slice(0, 1).toUpperCase()}
              </span>
              <span className="tf-row__text">
                <b>{t.title}</b>
                <small>
                  {type}
                  {t.due_date ? ` · ${friendlyDate(t.due_date)}` : ""}
                  {t.milestones?.length ? ` · ${t.milestones.filter((m) => m.done).length}/${t.milestones.length}` : ""}
                </small>
              </span>
              <span className="tf-row__go" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 12h14M13 6l6 6-6 6" />
                </svg>
              </span>
            </button>
            {today && (t.status !== "done" || today.ids.has(t.id)) && (
              <button
                type="button"
                className={`tf-today tf-today--row ${today.ids.has(t.id) ? "is-on" : ""}`}
                aria-pressed={today.ids.has(t.id)}
                aria-label={today.ids.has(t.id) ? `Remove "${t.title}" from Today` : `Add "${t.title}" to Today`}
                title={today.ids.has(t.id) ? "On your Today list — tap to remove" : "Add to Today"}
                onClick={(e) => (today.ids.has(t.id) ? today.remove(t) : today.add(t, e.currentTarget))}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="4" />
                  <path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" />
                </svg>
              </button>
            )}
            </div>
          );
        })}
      </div>
    </aside>
  );
}

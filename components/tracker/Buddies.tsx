"use client";

/**
 * Tracker buddies — five small original animal faces drawn in code.
 * One simple geometric style, soft natural colours, sat on a glass disc
 * tinted with the task's own gradient. They only move when something
 * happens (hover blink, milestone hop, rabbit clap on done).
 */

import type { TaskType } from "@/lib/tracker/types";

export type BuddyKind = "teddy" | "rabbit" | "panda" | "raccoon" | "redpanda";
export type BuddyMood = "awake" | "sleep" | "happy";

export const BUDDY_OF: Record<TaskType, BuddyKind> = {
  operational: "teddy",
  tactical: "rabbit",
  strategic: "panda",
  data: "raccoon",
};

export const BUDDY_NAME: Record<BuddyKind, string> = {
  teddy: "Teddy",
  rabbit: "Rabbit",
  panda: "Panda",
  raccoon: "Raccoon",
  redpanda: "Red panda",
};

type Eye = { x: number; y: number };
type Spec = {
  ears: React.ReactNode;
  face: React.ReactNode;
  eyes: [Eye, Eye];
  /** "light" = white eye with a dark pupil, for eyes on a dark patch. */
  eyeStyle: "dark" | "light";
  front?: React.ReactNode;
  cheeks?: { y: number; dx: number };
};

const INK = "#2a211c";
const EDGE = "rgba(0,0,0,0.08)";

const SPECS: Record<BuddyKind, Spec> = {
  teddy: {
    ears: (
      <>
        <g className="bd-ear bd-ear--l">
          <circle cx="10" cy="12" r="5.2" fill="#b98457" />
          <circle cx="10" cy="12" r="2.6" fill="#ebc49c" />
        </g>
        <g className="bd-ear bd-ear--r">
          <circle cx="30" cy="12" r="5.2" fill="#b98457" />
          <circle cx="30" cy="12" r="2.6" fill="#ebc49c" />
        </g>
      </>
    ),
    face: (
      <>
        <circle cx="20" cy="22" r="13" fill="#b98457" />
        <ellipse cx="20" cy="27" rx="6.6" ry="5" fill="#f1d5b4" />
      </>
    ),
    front: (
      <>
        <ellipse cx="20" cy="25.2" rx="2.3" ry="1.6" fill="#3b2a20" />
        <path d="M18 28.3q2 1.6 4 0" stroke="#3b2a20" strokeWidth="1.1" fill="none" strokeLinecap="round" />
      </>
    ),
    eyes: [{ x: 14.8, y: 20.4 }, { x: 25.2, y: 20.4 }],
    eyeStyle: "dark",
    cheeks: { y: 24.6, dx: 8.8 },
  },
  rabbit: {
    ears: (
      <>
        <g className="bd-ear bd-ear--l">
          <ellipse cx="14.6" cy="9.2" rx="3.9" ry="9" transform="rotate(-12 14.6 9.2)" fill="#f6f2ec" stroke={EDGE} strokeWidth="0.6" />
          <ellipse cx="14.6" cy="9.8" rx="1.7" ry="6.3" transform="rotate(-12 14.6 9.8)" fill="#f7b9c5" />
        </g>
        <g className="bd-ear bd-ear--r">
          <ellipse cx="25.4" cy="9.2" rx="3.9" ry="9" transform="rotate(12 25.4 9.2)" fill="#f6f2ec" stroke={EDGE} strokeWidth="0.6" />
          <ellipse cx="25.4" cy="9.8" rx="1.7" ry="6.3" transform="rotate(12 25.4 9.8)" fill="#f7b9c5" />
        </g>
      </>
    ),
    face: <circle cx="20" cy="25" r="11.6" fill="#f6f2ec" stroke={EDGE} strokeWidth="0.6" />,
    front: (
      <>
        <path d="M18.9 27h2.2q.4 0 .1.4l-1 .9q-.2.2-.4 0l-1-.9q-.3-.4.1-.4z" fill="#f08aa0" />
        <path d="M20 28.3v.6M18.4 29.2q.8.8 1.6 0q.8.8 1.6 0" stroke={INK} strokeWidth="0.95" fill="none" strokeLinecap="round" />
      </>
    ),
    eyes: [{ x: 15.6, y: 24 }, { x: 24.4, y: 24 }],
    eyeStyle: "dark",
    cheeks: { y: 28, dx: 7.4 },
  },
  panda: {
    ears: (
      <>
        <circle className="bd-ear bd-ear--l" cx="10.4" cy="11.6" r="5" fill="#2c2c2e" />
        <circle className="bd-ear bd-ear--r" cx="29.6" cy="11.6" r="5" fill="#2c2c2e" />
      </>
    ),
    face: (
      <>
        <circle cx="20" cy="22" r="13" fill="#fbfaf7" stroke={EDGE} strokeWidth="0.6" />
        <ellipse cx="14.6" cy="21.4" rx="3.6" ry="4.7" transform="rotate(-28 14.6 21.4)" fill="#2c2c2e" />
        <ellipse cx="25.4" cy="21.4" rx="3.6" ry="4.7" transform="rotate(28 25.4 21.4)" fill="#2c2c2e" />
      </>
    ),
    front: (
      <>
        <ellipse cx="20" cy="26.6" rx="2.1" ry="1.45" fill="#2c2c2e" />
        <path d="M18.3 28.8q1.7 1.3 3.4 0" stroke="#2c2c2e" strokeWidth="1" fill="none" strokeLinecap="round" />
      </>
    ),
    eyes: [{ x: 15.1, y: 20.9 }, { x: 24.9, y: 20.9 }],
    eyeStyle: "light",
    cheeks: { y: 27, dx: 8.6 },
  },
  raccoon: {
    ears: (
      <>
        <g className="bd-ear bd-ear--l">
          <path d="M7.6 15 9.6 5.2q.6-1.4 1.8-.4L17 10.4z" fill="#9c9ca4" />
          <path d="M10.2 11.6 11 7.2l3.4 3.4z" fill="#3a3a40" />
        </g>
        <g className="bd-ear bd-ear--r">
          <path d="M32.4 15 30.4 5.2q-.6-1.4-1.8-.4L23 10.4z" fill="#9c9ca4" />
          <path d="M29.8 11.6 29 7.2l-3.4 3.4z" fill="#3a3a40" />
        </g>
      </>
    ),
    face: (
      <>
        <circle cx="20" cy="22" r="13" fill="#a7a7ae" />
        <path d="M20 9.4q-1.5 3.6 0 6.6q1.5-3 0-6.6z" fill="#6e6e76" />
        <path
          d="M7.4 21.2Q9.6 16.6 15 18q3 .9 5 2.4q2-1.5 5-2.4q5.4-1.4 7.6 3.2q-1.6 4.4-6.6 3.9q-3.5-.4-6-2q-2.5 1.6-6 2q-5 .5-6.6-3.9z"
          fill="#34343a"
        />
        <ellipse cx="14.2" cy="16.2" rx="3" ry="1" transform="rotate(-8 14.2 16.2)" fill="#f3f3f1" />
        <ellipse cx="25.8" cy="16.2" rx="3" ry="1" transform="rotate(8 25.8 16.2)" fill="#f3f3f1" />
        <ellipse cx="20" cy="28.2" rx="6.2" ry="4.6" fill="#f3f1ec" />
      </>
    ),
    front: (
      <>
        <ellipse cx="20" cy="26.4" rx="2.1" ry="1.5" fill="#1f1f22" />
        <path d="M18.3 28.8q1.7 1.3 3.4 0" stroke="#1f1f22" strokeWidth="1" fill="none" strokeLinecap="round" />
      </>
    ),
    eyes: [{ x: 14.9, y: 20.8 }, { x: 25.1, y: 20.8 }],
    eyeStyle: "light",
  },
  redpanda: {
    ears: (
      <>
        <g className="bd-ear bd-ear--l">
          <path d="M7.4 15.4 9.4 5.4q.6-1.4 1.8-.4L17 10.6z" fill="#c4582b" />
          <path d="M10 12 10.8 7.4l3.6 3.4z" fill="#fbf2e8" />
        </g>
        <g className="bd-ear bd-ear--r">
          <path d="M32.6 15.4 30.6 5.4q-.6-1.4-1.8-.4L23 10.6z" fill="#c4582b" />
          <path d="M30 12 29.2 7.4l-3.6 3.4z" fill="#fbf2e8" />
        </g>
      </>
    ),
    face: (
      <>
        <circle cx="20" cy="22" r="13" fill="#d06833" />
        <ellipse cx="14.4" cy="16.6" rx="2.5" ry="1.5" fill="#fbf2e8" />
        <ellipse cx="25.6" cy="16.6" rx="2.5" ry="1.5" fill="#fbf2e8" />
        <ellipse cx="10.6" cy="25" rx="3.4" ry="3.2" fill="#fbf2e8" />
        <ellipse cx="29.4" cy="25" rx="3.4" ry="3.2" fill="#fbf2e8" />
        <ellipse cx="20" cy="28.2" rx="6.4" ry="4.8" fill="#fbf2e8" />
        <path d="M14.6 23q-.4 2.6 1.4 4.6M25.4 23q.4 2.6-1.4 4.6" stroke="#8f3b18" strokeWidth="1.4" fill="none" strokeLinecap="round" opacity="0.55" />
      </>
    ),
    front: (
      <>
        <ellipse cx="20" cy="26.4" rx="2.1" ry="1.5" fill="#2b1a14" />
        <path d="M18.3 28.8q1.7 1.3 3.4 0" stroke="#2b1a14" strokeWidth="1" fill="none" strokeLinecap="round" />
      </>
    ),
    eyes: [{ x: 14.8, y: 20.6 }, { x: 25.2, y: 20.6 }],
    eyeStyle: "dark",
  },
};

function Eyes({ spec, mood }: { spec: Spec; mood: BuddyMood }) {
  const light = spec.eyeStyle === "light";
  if (mood !== "awake") {
    // sleep = gentle downward arcs, happy = upturned arcs (^ ^)
    const d = (e: Eye) =>
      mood === "sleep" ? `M${e.x - 1.7} ${e.y - 0.3}q1.7 1.5 3.4 0` : `M${e.x - 1.7} ${e.y + 0.6}q1.7-1.9 3.4 0`;
    return (
      <g className="bd-eyes">
        {spec.eyes.map((e, i) => (
          <path key={i} d={d(e)} stroke={light ? "#fff" : INK} strokeWidth="1.25" fill="none" strokeLinecap="round" />
        ))}
      </g>
    );
  }
  return (
    <g className="bd-eyes">
      {spec.eyes.map((e, i) =>
        light ? (
          <g key={i}>
            <circle cx={e.x} cy={e.y} r="1.75" fill="#fff" />
            <circle cx={e.x + 0.2} cy={e.y + 0.15} r="1.05" fill="#151517" />
          </g>
        ) : (
          <g key={i}>
            <circle cx={e.x} cy={e.y} r="1.7" fill={INK} />
            <circle cx={e.x - 0.55} cy={e.y - 0.6} r="0.55" fill="#fff" />
          </g>
        )
      )}
    </g>
  );
}

/** A buddy's face, drawn in a 40×40 box. */
export function BuddyFace({ kind, mood = "awake", size = 28 }: { kind: BuddyKind; mood?: BuddyMood; size?: number }) {
  const s = SPECS[kind];
  return (
    <svg className={`bd bd--${kind} bd--${mood}`} width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      {s.ears}
      {s.face}
      {s.cheeks && (
        <g fill="#f39a8c" opacity="0.42">
          <ellipse cx={20 - s.cheeks.dx} cy={s.cheeks.y} rx="2.2" ry="1.3" />
          <ellipse cx={20 + s.cheeks.dx} cy={s.cheeks.y} rx="2.2" ry="1.3" />
        </g>
      )}
      <Eyes spec={s} mood={mood} />
      {s.front}
      {mood === "sleep" && (
        <text className="bd-z" x="31" y="9" fontSize="7" fontWeight="700" fill="currentColor">
          z
        </text>
      )}
    </svg>
  );
}

/**
 * The rabbit that pops out of a finished row and claps three times.
 * Positioned (fixed) over the row's buddy; removes itself via onDone.
 */
export function ClapRabbit({ x, y, onDone }: { x: number; y: number; onDone: () => void }) {
  return (
    <div className="bd-clap" style={{ left: x, top: y }} onAnimationEnd={(e) => e.target === e.currentTarget && onDone()} aria-hidden="true">
      <div className="bd-clap__body">
        <BuddyFace kind="rabbit" mood="happy" size={52} />
        <span className="bd-clap__paw bd-clap__paw--l" />
        <span className="bd-clap__paw bd-clap__paw--r" />
      </div>
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <svg key={i} className="bd-spark" style={{ ["--a" as string]: `${i * 60 - 90}deg`, ["--d" as string]: `${i % 2 ? 34 : 42}px` }} width="10" height="10" viewBox="0 0 10 10">
          <path d="M5 0q.6 4.4 5 5q-4.4.6-5 5q-.6-4.4-5-5q4.4-.6 5-5z" />
        </svg>
      ))}
    </div>
  );
}

export const IconPaw = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <ellipse cx="12" cy="16" rx="5" ry="4.2" />
    <ellipse cx="5.6" cy="10.6" rx="2.1" ry="2.6" />
    <ellipse cx="18.4" cy="10.6" rx="2.1" ry="2.6" />
    <ellipse cx="9" cy="6.2" rx="2" ry="2.6" />
    <ellipse cx="15" cy="6.2" rx="2" ry="2.6" />
  </svg>
);

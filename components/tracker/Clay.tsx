"use client";

import { useId, type ReactNode } from "react";

/**
 * Soft clay characters, drawn in code. Original shapes: a tufted blob, a bunny,
 * a tall pill, a pebble, a puff and a drop. Each one stands on the bottom edge (y = 100).
 */
export type ClayKind = "blob" | "bunny" | "pill" | "pebble" | "puff" | "drop";

/* ── colour helpers ── */
const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
export const mix = (a: string, b: string, t: number) => {
  const [r1, g1, b1] = hex(a);
  const [r2, g2, b2] = hex(b);
  const m = (x: number, y: number) => Math.round(x + (y - x) * t).toString(16).padStart(2, "0");
  return `#${m(r1, r2)}${m(g1, g2)}${m(b1, b2)}`;
};

interface Shape {
  body: string;
  extra?: string[];
  /** A darker part (the pebble's stem). */
  under?: string;
  eyes: [number, number][];
}

const SHAPES: Record<ClayKind, Shape> = {
  blob: {
    body: "M17,100 C12,66 23,36 50,34 C77,36 88,66 83,100 Z",
    extra: ["M41,39 C34,22 50,9 62,18 C67,22 64,29 59,31 C56,27 51,29 49,36 Z"],
    eyes: [[39, 60], [61, 60]],
  },
  bunny: {
    body: "M22,100 C20,74 31,57 50,57 C69,57 80,74 78,100 Z",
    extra: ["M37,62 C24,46 26,27 36,24 C45,22 47,42 45,60 Z", "M55,60 C55,42 61,25 70,27 C80,31 72,49 63,62 Z"],
    eyes: [[42, 77], [58, 77]],
  },
  pill: {
    body: "M31,100 L31,32 C31,13 69,13 69,32 L69,100 Z",
    extra: ["M67,60 C80,60 83,49 83,42 C83,35 74,35 74,42 L74,51 L67,51 Z"],
    eyes: [[43, 40], [57, 40]],
  },
  pebble: {
    body: "M12,70 C8,46 29,34 50,34 C71,34 92,46 88,70 C86,79 71,81 50,81 C29,81 14,79 12,70 Z",
    under: "M33,76 C33,86 32,94 31,100 L69,100 C68,94 67,86 67,76 Z",
    eyes: [[39, 57], [61, 57]],
  },
  puff: {
    body: "M19,100 C13,78 19,53 35,48 C37,35 63,35 65,48 C81,53 87,78 81,100 Z",
    eyes: [[42, 70], [58, 70]],
  },
  drop: {
    body: "M50,28 C63,47 81,63 81,80 C81,94 68,100 50,100 C32,100 19,94 19,80 C19,63 37,47 50,28 Z",
    eyes: [[42, 75], [58, 75]],
  },
};

interface Props {
  kind: ClayKind;
  colour: string;
  className?: string;
  /** Felt texture: only for the big ones (it costs a filter per character). */
  fuzzy?: boolean;
  style?: React.CSSProperties;
}

export function Clay({ kind, colour, className, fuzzy, style }: Props) {
  const uid = useId().replace(/:/g, "");
  const s = SHAPES[kind];
  const light = mix(colour, "#ffffff", 0.42);
  const deep = mix(colour, "#000000", 0.26);
  const fill = `url(#cf${uid})`;
  return (
    <svg className={className} style={style} viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={`cf${uid}`} cx="0.36" cy="0.3" r="0.82">
          <stop offset="0" stopColor={light} />
          <stop offset="0.5" stopColor={colour} />
          <stop offset="1" stopColor={deep} />
        </radialGradient>
        <radialGradient id={`ch${uid}`} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#fff" stopOpacity="0.55" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        {fuzzy && (
          <filter id={`cz${uid}`} x="-5%" y="-5%" width="110%" height="110%">
            <feTurbulence type="fractalNoise" baseFrequency="1.6" numOctaves="2" seed="3" result="n" />
            <feColorMatrix in="n" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.22 0" result="w" />
            <feComposite in="w" in2="SourceGraphic" operator="in" result="t" />
            <feMerge>
              <feMergeNode in="SourceGraphic" />
              <feMergeNode in="t" />
            </feMerge>
          </filter>
        )}
      </defs>
      <g filter={fuzzy ? `url(#cz${uid})` : undefined}>
        {s.under && <path d={s.under} fill={deep} />}
        {s.extra?.map((d) => <path key={d} d={d} fill={fill} />)}
        <path d={s.body} fill={fill} />
      </g>
      {/* soft light on the crown */}
      <ellipse cx={s.eyes[0][0] - 2} cy={s.eyes[0][1] - 16} rx="13" ry="8" fill={`url(#ch${uid})`} />
      <g className="cl-eyes">
        {s.eyes.map(([x, y]) => (
          <g key={x}>
            <ellipse cx={x} cy={y} rx="3.3" ry="4" fill="#15151c" />
            <circle cx={x + 1.1} cy={y - 1.4} r="1.05" fill="#fff" opacity="0.9" />
          </g>
        ))}
      </g>
    </svg>
  );
}

/** Two little hands that rest on a ledge, drawn in front of it. */
export function ClayHands({ colour, className, style }: { colour: string; className?: string; style?: React.CSSProperties }) {
  const uid = useId().replace(/:/g, "");
  const light = mix(colour, "#ffffff", 0.35);
  const deep = mix(colour, "#000000", 0.22);
  return (
    <svg className={className} style={style} viewBox="0 0 100 20" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={`hh${uid}`} cx="0.4" cy="0.3" r="0.8">
          <stop offset="0" stopColor={light} />
          <stop offset="1" stopColor={deep} />
        </radialGradient>
      </defs>
      <ellipse cx="20" cy="11" rx="10" ry="7.5" fill={`url(#hh${uid})`} />
      <ellipse cx="80" cy="11" rx="10" ry="7.5" fill={`url(#hh${uid})`} />
    </svg>
  );
}

/* ── The wall: characters peeking over a frosted ledge ── */
const CREW: { kind: ClayKind; colour: string; x: number; h: number; hero?: boolean }[] = [
  { kind: "pebble", colour: "#e48a5e", x: 2, h: 0.82 },
  { kind: "puff", colour: "#efece6", x: 16, h: 0.78 },
  { kind: "blob", colour: "#2f55e0", x: 31, h: 1, hero: true },
  { kind: "bunny", colour: "#f3b04e", x: 52, h: 0.86 },
  { kind: "drop", colour: "#c9b8f2", x: 66, h: 0.74 },
  { kind: "pill", colour: "#a9c79a", x: 80, h: 1.02 },
];

/** A row of characters standing behind a frosted ledge; the ledge holds whatever you pass in. */
export function ClayWall({ children }: { children?: ReactNode }) {
  return (
    <div className="cw">
      <div className="cw-crew" aria-hidden="true">
        {CREW.map((c, i) => (
          <span key={c.kind + i} className={`cw-mate ${c.hero ? "is-hero" : ""}`} style={{ left: `${c.x}%`, ["--h" as string]: c.h, ["--i" as string]: i }}>
            <Clay kind={c.kind} colour={c.colour} fuzzy />
          </span>
        ))}
      </div>
      <div className="cw-ledge">{children}</div>
      {CREW.filter((c) => c.hero).map((c) => (
        <span key="hands" className="cw-hands" style={{ left: `${c.x}%`, ["--h" as string]: c.h }} aria-hidden="true">
          <ClayHands colour={c.colour} />
        </span>
      ))}
    </div>
  );
}

/** Which character stands for each card colour. */
export const CLAY_FOR: Record<string, ClayKind> = {
  ocean: "blob",
  sunrise: "bunny",
  meadow: "pill",
  peach: "pebble",
  violet: "puff",
  rose: "drop",
  aqua: "drop",
  graphite: "pebble",
};

"use client";

import { useEffect, useId, useState } from "react";

/**
 * Original layered landscapes, drawn in code (no photos to download or license).
 * Each scene follows the time of day: dawn, day, dusk or night.
 */
export const SCENES = ["mountains", "hills", "dunes", "sea", "forest", "canyon"] as const;
export type Scene = (typeof SCENES)[number];
export const SCENE_LABEL: Record<Scene, string> = {
  mountains: "Mountains",
  hills: "Hills",
  dunes: "Dunes",
  sea: "Sea",
  forest: "Forest",
  canyon: "Canyon",
};
export type DayPart = "dawn" | "day" | "dusk" | "night";

export function dayPart(d = new Date()): DayPart {
  const h = d.getHours() + d.getMinutes() / 60;
  if (h < 5.5 || h >= 19.5) return "night";
  if (h < 8.5) return "dawn";
  if (h < 17) return "day";
  return "dusk";
}

/** The time of day, refreshed every 10 minutes so a cover open at 5 PM turns to dusk. */
export function useDayPart(): DayPart {
  const [p, setP] = useState<DayPart>("day");
  useEffect(() => {
    setP(dayPart());
    const id = window.setInterval(() => setP(dayPart()), 600_000);
    return () => window.clearInterval(id);
  }, []);
  return p;
}

/** A stable scene for anything with an id (a category), so it never changes on reload. */
export function sceneFor(id: string): Scene {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return SCENES[h % SCENES.length];
}

/* ── colour helpers ── */
const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const mix = (a: string, b: string, t: number) => {
  const [r1, g1, b1] = hex(a);
  const [r2, g2, b2] = hex(b);
  const m = (x: number, y: number) => Math.round(x + (y - x) * t).toString(16).padStart(2, "0");
  return `#${m(r1, r2)}${m(g1, g2)}${m(b1, b2)}`;
};

interface Palette {
  skyTop: string;
  skyBottom: string;
  sun: string;
  sunPos: [number, number];
  sunR: number;
  /** Far → near. */
  layers: [string, string, string, string];
  haze: number;
}

const PALETTES: Record<DayPart, Palette> = {
  dawn: { skyTop: "#f3a1a6", skyBottom: "#ffe3bd", sun: "#fff1cf", sunPos: [96, 92], sunR: 20, layers: ["#dba3ad", "#ad7d93", "#735775", "#403353"], haze: 0.35 },
  day: { skyTop: "#4f9ff0", skyBottom: "#d4ebfc", sun: "#fffbe8", sunPos: [312, 56], sunR: 15, layers: ["#a7c1dd", "#7294bb", "#42628e", "#253f61"], haze: 0.3 },
  dusk: { skyTop: "#2e3a7c", skyBottom: "#f39462", sun: "#ffd28f", sunPos: [292, 96], sunR: 23, layers: ["#90607f", "#603f66", "#3a2a4d", "#1f1832"], haze: 0.22 },
  night: { skyTop: "#0a1330", skyBottom: "#2b3b70", sun: "#f3f0e4", sunPos: [318, 54], sunR: 11, layers: ["#2b3862", "#1e294a", "#151d37", "#0c1124"], haze: 0.12 },
};

/** Each scene tints the ridges towards its own colour (green hills, sand dunes…). */
const TINT: Record<Scene, { colour: string; amount: [number, number, number, number] } | null> = {
  mountains: null,
  hills: { colour: "#4f8a45", amount: [0.25, 0.45, 0.55, 0.6] },
  dunes: { colour: "#d9844a", amount: [0.35, 0.55, 0.65, 0.7] },
  sea: { colour: "#2a6fb3", amount: [0.2, 0.3, 0.55, 0.65] },
  forest: { colour: "#2c6a4c", amount: [0.25, 0.45, 0.6, 0.7] },
  canyon: { colour: "#b9553b", amount: [0.3, 0.5, 0.62, 0.7] },
};

/* ── shapes ── */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const W = 400;
const H = 135;

/** A ridge line across the scene, closed to the bottom edge. */
function ridge(seed: number, base: number, amp: number, step: number, kind: "sharp" | "smooth" | "mesa"): string {
  const r = rng(seed);
  const pts: [number, number][] = [];
  for (let x = -step; x <= W + step; x += step) {
    let y = base - amp * r();
    if (kind === "mesa") y = base - Math.round((amp * r()) / (amp / 3)) * (amp / 3);
    pts.push([x, y]);
  }
  let d = `M${pts[0][0]},${H} L${pts[0][0]},${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const [x, y] = pts[i];
    const [px, py] = pts[i - 1];
    if (kind === "smooth") {
      const cx = (px + x) / 2;
      d += ` C${cx},${py.toFixed(1)} ${cx},${y.toFixed(1)} ${x},${y.toFixed(1)}`;
    } else if (kind === "mesa") {
      const edge = step * 0.22;
      d += ` L${px + edge},${py.toFixed(1)} L${x - edge},${py.toFixed(1)} L${x},${y.toFixed(1)}`;
    } else {
      d += ` L${x},${y.toFixed(1)}`;
    }
  }
  return `${d} L${pts[pts.length - 1][0]},${H} Z`;
}

/** Pine trees along a line, for the forest's front layer. */
function pines(seed: number, base: number, scale: number): string {
  const r = rng(seed);
  let d = "";
  for (let x = -6; x < W + 10; x += (7 + r() * 6) * scale) {
    const h = (18 + r() * 16) * scale;
    const w = h * 0.34;
    const y = base + r() * 5;
    d += `M${x - w},${y} L${x},${y - h} L${x + w},${y} Z `;
  }
  return `${d}M-10,${base + 6} L${W + 10},${base + 6} L${W + 10},${H} L-10,${H} Z`;
}

interface Props {
  scene: Scene;
  part: DayPart;
  className?: string;
}

/** A full-bleed landscape: sky, sun or moon, then four ridges with haze between them. */
export function Landscape({ scene, part, className }: Props) {
  const uid = useId().replace(/:/g, "");
  const p = PALETTES[part];
  const tint = TINT[scene];
  const layer = (i: number) => (tint ? mix(p.layers[i], tint.colour, tint.amount[i] * (part === "night" ? 0.35 : 1)) : p.layers[i]);
  const seed = SCENES.indexOf(scene) * 97 + 13;

  let shapes: { d: string; fill: string }[] = [];
  if (scene === "mountains") {
    shapes = [
      { d: ridge(seed, 84, 44, 40, "sharp"), fill: layer(0) },
      { d: ridge(seed + 1, 100, 34, 36, "sharp"), fill: layer(1) },
      { d: ridge(seed + 2, 118, 26, 48, "sharp"), fill: layer(2) },
      { d: ridge(seed + 3, 136, 12, 70, "smooth"), fill: layer(3) },
    ];
  } else if (scene === "hills" || scene === "dunes") {
    const big = scene === "dunes" ? 1.25 : 1;
    shapes = [
      { d: ridge(seed, 92, 20 * big, 80, "smooth"), fill: layer(0) },
      { d: ridge(seed + 1, 106, 20 * big, 100, "smooth"), fill: layer(1) },
      { d: ridge(seed + 2, 121, 20 * big, 120, "smooth"), fill: layer(2) },
      { d: ridge(seed + 3, 137, 16 * big, 140, "smooth"), fill: layer(3) },
    ];
  } else if (scene === "canyon") {
    shapes = [
      { d: ridge(seed, 88, 36, 56, "mesa"), fill: layer(0) },
      { d: ridge(seed + 1, 106, 30, 70, "mesa"), fill: layer(1) },
      { d: ridge(seed + 2, 122, 24, 86, "mesa"), fill: layer(2) },
      { d: ridge(seed + 3, 137, 10, 120, "smooth"), fill: layer(3) },
    ];
  } else if (scene === "forest") {
    shapes = [
      { d: ridge(seed, 90, 22, 70, "smooth"), fill: layer(0) },
      { d: ridge(seed + 1, 104, 20, 80, "smooth"), fill: layer(1) },
      { d: pines(seed + 2, 116, 0.7), fill: layer(2) },
      { d: pines(seed + 3, 130, 1), fill: layer(3) },
    ];
  }

  const starRng = rng(4242);
  const stars = part === "night" ? Array.from({ length: 40 }, () => ({ x: starRng() * W, y: 30 + starRng() * 55, s: 0.4 + starRng() * 0.8, o: 0.3 + starRng() * 0.6 })) : [];

  const horizon = 94;
  return (
    <svg className={className} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`sky${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={p.skyTop} />
          <stop offset="1" stopColor={p.skyBottom} />
        </linearGradient>
        <radialGradient id={`glow${uid}`}>
          <stop offset="0" stopColor={p.sun} stopOpacity="0.75" />
          <stop offset="1" stopColor={p.sun} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`haze${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={p.skyBottom} stopOpacity="0" />
          <stop offset="1" stopColor={p.skyBottom} stopOpacity={p.haze} />
        </linearGradient>
        <linearGradient id={`water${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={mix(p.skyBottom, layer(2), 0.35)} />
          <stop offset="1" stopColor={layer(3)} />
        </linearGradient>
      </defs>
      <rect width={W} height={H} fill={`url(#sky${uid})`} />
      {stars.map((s, i) => (
        <circle key={i} cx={s.x} cy={s.y} r={s.s} fill="#fff" opacity={s.o} />
      ))}
      <circle cx={p.sunPos[0]} cy={p.sunPos[1]} r={p.sunR * 3.2} fill={`url(#glow${uid})`} />
      <circle cx={p.sunPos[0]} cy={p.sunPos[1]} r={p.sunR} fill={p.sun} />
      {scene === "sea" ? (
        <>
          <path d={ridge(seed, horizon + 1, 14, 70, "smooth")} fill={layer(0)} opacity="0.85" />
          <rect y={horizon} width={W} height={H - horizon} fill={`url(#water${uid})`} />
          <rect x={p.sunPos[0] - p.sunR * 0.9} y={horizon} width={p.sunR * 1.8} height={H - horizon} fill={p.sun} opacity="0.22" />
          {Array.from({ length: 9 }, (_, i) => {
            const y = horizon + 5 + i * i * 0.45 + i * 2.6;
            return <path key={i} d={`M0,${y} Q100,${y - 2} 200,${y} T400,${y}`} stroke="#fff" strokeOpacity={0.1 + i * 0.012} strokeWidth={0.6 + i * 0.12} fill="none" />;
          })}
        </>
      ) : (
        shapes.map((s, i) => (
          <g key={i}>
            <path d={s.d} fill={s.fill} />
            {i < shapes.length - 1 && <rect y={44 + i * 18} width={W} height={H} fill={`url(#haze${uid})`} />}
          </g>
        ))
      )}
    </svg>
  );
}

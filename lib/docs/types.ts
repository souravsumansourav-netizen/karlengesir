/** A doc as the editor sees it. `content` is BlockNote's block JSON. */
export interface DocFull {
  id: string;
  title: string;
  icon: string | null;
  cover: string | null;
  content: unknown[];
  version: number;
  updated_at: string;
  created_at: string;
  share: { token: string; mode: ShareMode } | null;
}

export interface DocSummary {
  id: string;
  title: string;
  icon: string | null;
  cover: string | null;
  excerpt: string;
  updated_at: string;
  created_by_name?: string;
  shared: ShareMode | null;
}

/** What a share-link visitor gets (never the doc id or who made it). */
export interface SharedDoc {
  title: string;
  icon: string | null;
  cover: string | null;
  content: unknown[];
  version: number;
  updated_at: string;
  mode: ShareMode;
}

export type ShareMode = "view" | "edit";

/** Cover gradients (same family as the Tracker card colours). */
export const COVERS: { key: string; label: string; from: string; to: string }[] = [
  { key: "sunrise", label: "Sunrise", from: "#ffe27a", to: "#ff9f0a" },
  { key: "ocean", label: "Ocean", from: "#7cc8ff", to: "#3a5bff" },
  { key: "meadow", label: "Meadow", from: "#c8f59a", to: "#34c759" },
  { key: "violet", label: "Violet", from: "#b9a7ff", to: "#5b4ff0" },
  { key: "rose", label: "Rose", from: "#ffa8c5", to: "#ff2d6f" },
  { key: "peach", label: "Peach", from: "#ffd3b0", to: "#ff8a5c" },
  { key: "aqua", label: "Aqua", from: "#a6f4ee", to: "#22c3cf" },
  { key: "graphite", label: "Graphite", from: "#b8bcc8", to: "#4a5063" },
];
export const coverOf = (key: string | null | undefined) => COVERS.find((c) => c.key === key) ?? null;

/** Docs larger than this (as JSON) are refused — a safety net, far above normal use. */
export const DOC_MAX_BYTES = 4 * 1024 * 1024;

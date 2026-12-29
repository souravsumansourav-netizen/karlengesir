import type { TrackerTask } from "./types";

/**
 * The rule score: how pressing a task is, with no AI. Used on its own when the AI is
 * unavailable, and to pick which tasks the AI is shown. Higher = do sooner.
 */

const DAY = 86_400_000;
const days = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY);

export interface Scored {
  id: string;
  score: number;
  /** Short reason, e.g. "Overdue 3 days · moved 2×". */
  reason: string;
}

export function ruleScore(t: Pick<TrackerTask, "id" | "due_date" | "due_moves" | "timeline" | "status" | "created_at" | "milestones">, today: string): Scored {
  let score = 0;
  const why: string[] = [];

  if (t.due_date) {
    const left = days(today, t.due_date);
    if (left < 0) {
      score += Math.min(160, 100 + 3 * -left);
      why.push(left === -1 ? "Overdue since yesterday" : `Overdue ${-left} days`);
    } else if (left === 0) {
      score += 90;
      why.push("Due today");
    } else if (left === 1) {
      score += 75;
      why.push("Due tomorrow");
    } else if (left <= 3) {
      score += 60;
      why.push(`Due in ${left} days`);
    } else if (left <= 7) {
      score += 45;
      why.push("Due this week");
    } else {
      score += Math.max(12, 30 - left / 3);
    }
  } else score += 10;

  if (t.timeline === "immediate") {
    score += 20;
    if (!t.due_date) why.push("Marked Now");
  } else if (t.timeline === "short") score += 8;

  if (t.status === "doing") {
    score += 10;
    why.push("In progress");
  }
  const moves = t.due_moves || 0;
  if (moves) {
    score += Math.min(24, moves * 6);
    why.push(`moved ${moves}×`);
  }
  const age = Math.max(0, days(t.created_at.slice(0, 10), today));
  score += Math.min(15, age / 3);
  if (!why.length && age >= 21) why.push(`Open ${age} days`);

  const ms = t.milestones || [];
  const ticked = ms.filter((m) => m.done).length;
  if (ticked && ticked < ms.length) score += 5;

  return { id: t.id, score: Math.round(score * 10) / 10, reason: why.join(" · ") || "No deadline" };
}

export const rank = (tasks: Parameters<typeof ruleScore>[0][], today: string) =>
  tasks.map((t) => ruleScore(t, today)).sort((a, b) => b.score - a.score);

/** Smart groups the AI (or the rules) can put a task in. */
export type SmartGroup = "slipping" | "waiting" | "quick" | "drop";
export const SMART_GROUPS: { key: SmartGroup; label: string; hint: string }[] = [
  { key: "slipping", label: "Slipping", hint: "Deadline keeps moving" },
  { key: "waiting", label: "Waiting on someone", hint: "Blocked by another person" },
  { key: "quick", label: "Quick wins", hint: "Small, can be done fast" },
  { key: "drop", label: "Can probably drop", hint: "Old, no deadline, untouched" },
];
export const isSmartGroup = (v: unknown): v is SmartGroup => SMART_GROUPS.some((g) => g.key === v);

/** What the AI endpoint returns for one task. */
export interface AiRank {
  id: string;
  reason: string;
  group: SmartGroup | null;
}

/** GET /api/tracker/ai */
export interface AiPlan {
  day: string;
  /** "gemini" | "groq" | "rules" */
  provider: string;
  ranking: (AiRank & { score: number })[];
  dismissed: string[];
  created_at: string;
  /** An AI key is set on the server. */
  ai: boolean;
}

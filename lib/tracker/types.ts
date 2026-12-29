/** "shared" = on the shared board (anyone can add it); "private" = only its creator sees it. */
export type TaskSpace = "shared" | "private";
export type TaskType = "operational" | "tactical" | "strategic" | "data";
export type TaskTimeline = "immediate" | "short" | "long";
export type TaskStatus = "todo" | "doing" | "done";
export type TaskGradient = "sunrise" | "ocean" | "meadow" | "violet" | "rose" | "peach" | "aqua" | "graphite";

export interface Milestone {
  id: string;
  title: string;
  done: boolean;
  /** Day it was ticked (YYYY-MM-DD); set by the server. */
  done_on?: string | null;
}

/** A task's milestones form its journey (shown as a map), each ticked off on its own. */
export const MAX_MILESTONES = 12;

/** A group of work: built-in ("both" spaces) or added by someone in Shared / Private. */
export interface TrackerCategory {
  id: string;
  space: "both" | TaskSpace;
  name: string;
  color: string;
  position: number;
  /** The caller may rename / delete it. */
  editable: boolean;
}

/** Colours offered for a new category (Apple system colours, readable in both themes). */
export const CATEGORY_COLOURS = ["#0a84ff", "#ff375f", "#ff9f0a", "#30b0c7", "#5e5ce6", "#34c759", "#bf5af2", "#8e8e93"];

export interface TrackerTask {
  id: string;
  owner_id: string;
  space: TaskSpace;
  title: string;
  description: string;
  type: TaskType;
  timeline: TaskTimeline;
  status: TaskStatus;
  due_date: string | null; // YYYY-MM-DD
  /** Times the deadline was pushed later. */
  due_moves: number;
  milestones: Milestone[];
  category_id: string | null;
  /** Card colour; null = follow the timeline. */
  gradient: TaskGradient | null;
  email_name: string | null;
  email_from: string | null;
  email_date: string | null;
  has_email: boolean;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  /** Filled in by the API */
  owner_name?: string;
  /** On the caller's board: their own task, or a shared one they added. */
  on_board: boolean;
  /** How many other people added this shared task to their board. */
  board_count: number;
}

export interface TrackerMe {
  id: string;
  name: string;
}

export const TYPES: { key: TaskType; label: string; hint: string }[] = [
  { key: "operational", label: "Operational", hint: "Day-to-day running" },
  { key: "tactical", label: "Tactical", hint: "Near-term moves" },
  { key: "strategic", label: "Strategic", hint: "Direction & bets" },
  { key: "data", label: "Data", hint: "Numbers & reports" },
];

/** Card colour comes from the timeline. */
export const TIMELINES: { key: TaskTimeline; label: string; hint: string }[] = [
  { key: "immediate", label: "Now", hint: "Needs attention" },
  { key: "short", label: "Soon", hint: "This week or month" },
  { key: "long", label: "Later", hint: "No rush" },
];

export const STATUSES: { key: TaskStatus; label: string }[] = [
  { key: "todo", label: "To do" },
  { key: "doing", label: "In progress" },
  { key: "done", label: "Done" },
];

export const STATUS_COLOUR: Record<TaskStatus, string> = { todo: "#8e8e93", doing: "#0a84ff", done: "#34c759" };

/** Status follows the milestones: first tick → In progress, last tick → Done. */
export function statusFromMilestones(ms: Milestone[], current: TaskStatus): TaskStatus {
  if (!ms.length) return current;
  const done = ms.filter((m) => m.done).length;
  if (done === ms.length) return "done";
  if (done > 0) return "doing";
  return current === "done" ? "doing" : current;
}

export const isType = (v: unknown): v is TaskType => TYPES.some((t) => t.key === v);
export const isTimeline = (v: unknown): v is TaskTimeline => TIMELINES.some((t) => t.key === v);
export const isStatus = (v: unknown): v is TaskStatus => STATUSES.some((t) => t.key === v);
export const isSpace = (v: unknown): v is TaskSpace => v === "shared" || v === "private";

/** Email attachments larger than this are rejected (Cloud Run caps request bodies at 32 MB). */
export const EMAIL_MAX_BYTES = 20 * 1024 * 1024;

/**
 * Card gradients. `ink` is the text colour that reads on the colour band:
 * dark ink on the pale ones (yellow, mint, peach, aqua), white on the deep ones.
 */
export const GRADIENTS: { key: TaskGradient; label: string; from: string; to: string; ink: "dark" | "light" }[] = [
  { key: "sunrise", label: "Sunrise", from: "#ffe27a", to: "#ff9f0a", ink: "dark" },
  { key: "ocean", label: "Ocean", from: "#7cc8ff", to: "#3a5bff", ink: "light" },
  { key: "meadow", label: "Meadow", from: "#c8f59a", to: "#34c759", ink: "dark" },
  { key: "violet", label: "Violet", from: "#b9a7ff", to: "#5b4ff0", ink: "light" },
  { key: "rose", label: "Rose", from: "#ffa8c5", to: "#ff2d6f", ink: "light" },
  { key: "peach", label: "Peach", from: "#ffd3b0", to: "#ff8a5c", ink: "dark" },
  { key: "aqua", label: "Aqua", from: "#a6f4ee", to: "#22c3cf", ink: "dark" },
  { key: "graphite", label: "Graphite", from: "#b8bcc8", to: "#4a5063", ink: "light" },
];

/** Default gradient for each timeline, so colour still tells you how urgent a task is. */
export const TIMELINE_GRADIENT: Record<TaskTimeline, TaskGradient> = { immediate: "sunrise", short: "ocean", long: "meadow" };

export const isGradient = (v: unknown): v is TaskGradient => GRADIENTS.some((g) => g.key === v);
export const gradientOf = (t: { gradient?: TaskGradient | null; timeline: TaskTimeline }) =>
  GRADIENTS.find((g) => g.key === (t.gradient || TIMELINE_GRADIENT[t.timeline]))!;

/** A task on the caller's own Today list. */
export interface TodayItem {
  task_id: string;
  /** Day it was first planned (YYYY-MM-DD, IST). Earlier than today = carried over. */
  planned_on: string;
  position: number;
}

/** A reminder the signed-in person set on a task (only they are notified). */
export interface TaskReminder {
  id: string;
  task_id: string;
  remind_at: string;
}

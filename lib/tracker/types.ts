export type TaskSpace = "shared" | "private";
export type TaskType = "operational" | "tactical" | "strategic" | "data";
export type TaskTimeline = "immediate" | "short" | "long";
export type TaskStatus = "todo" | "doing" | "done";

export interface Milestone {
  id: string;
  title: string;
  done: boolean;
}

/** A task can carry a few optional milestones, each ticked off on its own. */
export const MAX_MILESTONES = 5;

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
  milestones: Milestone[];
  email_name: string | null;
  email_from: string | null;
  email_date: string | null;
  has_email: boolean;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  /** Filled in by the API */
  owner_name?: string;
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
  { key: "immediate", label: "Immediate", hint: "Needs attention now" },
  { key: "short", label: "Short-term", hint: "This week or month" },
  { key: "long", label: "Long-term", hint: "Months to years" },
];

export const STATUSES: { key: TaskStatus; label: string }[] = [
  { key: "todo", label: "To do" },
  { key: "doing", label: "In progress" },
  { key: "done", label: "Done" },
];

export const isType = (v: unknown): v is TaskType => TYPES.some((t) => t.key === v);
export const isTimeline = (v: unknown): v is TaskTimeline => TIMELINES.some((t) => t.key === v);
export const isStatus = (v: unknown): v is TaskStatus => STATUSES.some((t) => t.key === v);
export const isSpace = (v: unknown): v is TaskSpace => v === "shared" || v === "private";

/** Email attachments larger than this are rejected (Cloud Run caps request bodies at 32 MB). */
export const EMAIL_MAX_BYTES = 20 * 1024 * 1024;

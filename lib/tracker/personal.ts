/** Tracker → Personal: private, notes-style tasks. */
export const PERSONAL_COLUMNS = "id, title, body, color, done_at, created_at, updated_at";
export const PERSONAL_COLORS = ["blue", "red", "yellow", "green"] as const;
export type PersonalColor = (typeof PERSONAL_COLORS)[number];
export interface PersonalTask {
  id: string;
  title: string;
  body: string;
  color: PersonalColor;
  done_at: string | null;
  created_at: string;
  updated_at: string;
}
export const isPersonalColor = (c: unknown): c is PersonalColor => PERSONAL_COLORS.includes(c as PersonalColor);

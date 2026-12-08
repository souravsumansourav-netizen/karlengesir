/** Local calendar dates as YYYY-MM-DD (no UTC shifting). */

export function toISODate(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

export function fromISODate(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export const today = () => toISODate(new Date());

export function addDays(base: string, n: number): string {
  const d = fromISODate(base);
  d.setDate(d.getDate() + n);
  return toISODate(d);
}

/** Next Friday (today if it's Friday). */
export function thisFriday(): string {
  const d = new Date();
  d.setDate(d.getDate() + ((5 - d.getDay() + 7) % 7));
  return toISODate(d);
}

/** Monday of next week. */
export function nextMonday(): string {
  const d = new Date();
  d.setDate(d.getDate() + (((8 - d.getDay()) % 7) || 7));
  return toISODate(d);
}

export function daysFromToday(s: string): number {
  return Math.round((fromISODate(s).getTime() - fromISODate(today()).getTime()) / 86_400_000);
}

/** "Today", "Tomorrow", "Yesterday", "Fri", "12 Dec", "12 Dec 2027". */
export function friendlyDate(s: string): string {
  const diff = daysFromToday(s);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  const d = fromISODate(s);
  if (diff > 1 && diff < 7) return d.toLocaleDateString(undefined, { weekday: "short" });
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
}

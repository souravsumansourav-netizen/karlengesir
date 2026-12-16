/**
 * How a note looks on the board: a colour glow (stable per note), a title and body.
 * Notes have no title field, so a short first line becomes the title; otherwise the
 * weekday it was written is shown, like a journal card.
 */

const GLOWS: [string, string][] = [
  ["#ffd60a", "#ff9f0a"], // yellow
  ["#ff6482", "#ff375f"], // pink
  ["#64d2ff", "#0a84ff"], // blue
  ["#30d158", "#b4e86b"], // green
  ["#bf5af2", "#5e5ce6"], // purple
  ["#ffb340", "#ff6482"], // peach
];

export function glowFor(id: string): { a: string; b: string } {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  const [a, b] = GLOWS[Math.abs(h) % GLOWS.length];
  return { a, b };
}

const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "long" });

export function splitNote(content: string, iso: string): { title: string; body: string; fromText: boolean } {
  const lines = content.split("\n");
  const first = lines.findIndex((l) => l.trim());
  const line = first >= 0 ? lines[first].trim() : "";
  const rest = first >= 0 ? lines.slice(first + 1).join("\n").trim() : "";
  const usable = line && line.length <= 60 && !line.startsWith("![") && !line.startsWith("|") && !line.includes("\t") && rest;
  if (usable) return { title: line.replace(/^#+\s*/, ""), body: rest, fromText: true };
  return { title: WEEKDAY.format(new Date(iso)), body: content, fromText: false };
}

export function cardDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

export function cardTime(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  if (sameDay) return `${time}, Today`;
  if (d.toDateString() === y.toDateString()) return `${time}, Yesterday`;
  return `${time}, ${WEEKDAY.format(d)}`;
}

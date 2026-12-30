import { askJson, PROVIDER_LABEL, type Provider } from "@/lib/tracker/ai";
import { todayIST } from "@/lib/tracker/server";

/** Ask AI (Files and the Tracker inbox): questions about a sheet, document or email, and turning answers into tasks. */

const CHAT_SYSTEM = `You are the assistant inside FileShare, a team's file and task app. Answer in plain, short English. Use markdown sparingly: short bullet lists and **bold** for key figures. Never invent facts.

If a SHEET is attached you only see its profile: sheet names, columns with types and stats, and a few sample rows — not every row. For any question that needs counting, totals, averages, min/max, filtering, ranking or listing matching rows, do not guess numbers: return a "query" that the app runs on all rows and shows as a table. Query shape:
{"sheet": "<sheet name>", "filters": [{"column": "<exact column>", "op": "= | != | > | >= | < | <= | contains | not_contains | starts_with | empty | not_empty", "value": "<text or number>"}], "groupBy": ["<column>"], "metrics": [{"fn": "count | sum | avg | min | max | distinct", "column": "<column, omit for a row count>", "label": "<short name>"}], "select": ["<columns to list, when listing rows>"], "sort": {"by": "<result column name or metric label>", "dir": "desc | asc"}, "limit": 20}
Use exact column names from the profile; dates are YYYY-MM-DD text, so compare them as text. With a query, "answer" is one short sentence saying what the table shows, with no numbers. If the profile alone answers the question (what the sheet is about, what columns mean, overall totals already in the stats), answer directly with query null.

If a DOCUMENT or EMAIL is attached, answer only from its text and say plainly when the answer isn't in it. Mention page numbers when the text has [Page N] markers.
With nothing attached, answer as a helpful general assistant.

Reply only with JSON: {"answer": "<markdown>", "query": null}`;

const TASKS_SYSTEM = `You turn an assistant's answer (and the question it answered) into concrete to-do tasks for the person reading it. Only include real actions someone should take; if there are none, return an empty list. At most 8 tasks. Each: "title" starts with a verb, under 70 characters; "steps": 0 to 5 short steps, each under 70 characters; "due": YYYY-MM-DD only if a date is stated (resolve words like Friday using today), else null; "timeline": "immediate" (a day or two), "short" (weeks) or "long".
Reply only with JSON: {"tasks": [{"title": "", "steps": [], "due": null, "timeline": "short"}]}`;

const redact = (s: string) => s.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[email]").replace(/\+\d[\d\s-]{8,}\d/g, "[phone]");
const clip = (s: unknown, n: number) => (typeof s === "string" ? s.slice(0, n) : "");

/** Sheet profiles, trimmed to about 40k characters (fewer sample rows first, then fewer sheets). */
function fitProfiles(profiles: unknown[]): unknown[] {
  const size = (x: unknown) => JSON.stringify(x).length;
  let list = profiles.slice(0, 6) as Record<string, unknown>[];
  if (size(list) > 40000) list = list.map((p) => ({ ...p, sample: Array.isArray(p.sample) ? p.sample.slice(0, 4) : [] }));
  while (list.length > 1 && size(list) > 40000) list = list.slice(0, -1);
  if (size(list) > 40000) list = list.map((p) => ({ ...p, sample: [], columns: Array.isArray(p.columns) ? p.columns.slice(0, 80) : [] }));
  return list;
}

export interface ChatInput {
  question: string;
  history: { role: "user" | "ai"; text: string }[];
  context:
    | { kind: "sheet"; name: string; profiles: unknown[] }
    | { kind: "text"; name: string; text: string; source?: "email" | "file" }
    | null;
}

export interface ChatReply {
  answer: string;
  query: Record<string, unknown> | null;
  provider: Provider;
  by: string;
}

export async function chat(input: ChatInput): Promise<ChatReply | null> {
  const ctx = input.context;
  const payload: Record<string, unknown> = { today: todayIST() };
  if (ctx?.kind === "sheet") payload.sheet = { file: clip(ctx.name, 200), sheets: fitProfiles(ctx.profiles) };
  else if (ctx?.kind === "text") payload[ctx.source === "email" ? "email" : "document"] = { name: clip(ctx.name, 200), text: redact(clip(ctx.text, 26000)) };
  payload.earlier_messages = input.history.slice(-6).map((m) => ({ role: m.role === "ai" ? "assistant" : "user", text: clip(m.text, 1500) }));
  payload.question = redact(clip(input.question, 2000));
  const out = await askJson(CHAT_SYSTEM, JSON.stringify(payload));
  if (!out) return null;
  const d = (out.data || {}) as { answer?: unknown; query?: unknown };
  const answer = clip(d.answer, 6000).trim();
  const query = d.query && typeof d.query === "object" && ctx?.kind === "sheet" ? (d.query as Record<string, unknown>) : null;
  if (!answer && !query) return null;
  return { answer: answer || "Here's what I found.", query, provider: out.provider, by: PROVIDER_LABEL[out.provider] };
}

export interface TaskIdea {
  title: string;
  steps: string[];
  due: string | null;
  timeline: "immediate" | "short" | "long";
}

export async function tasksFrom(question: string, answer: string): Promise<{ tasks: TaskIdea[]; by: string } | null> {
  const out = await askJson(TASKS_SYSTEM, JSON.stringify({ today: todayIST(), question: redact(clip(question, 1500)), answer: redact(clip(answer, 8000)) }));
  if (!out) return null;
  const raw = (out.data as { tasks?: unknown })?.tasks;
  const tasks = (Array.isArray(raw) ? raw : [])
    .map((t: Record<string, unknown>) => ({
      title: clip(t?.title, 200).trim(),
      steps: (Array.isArray(t?.steps) ? t.steps : []).map((x: unknown) => clip(x, 120).trim()).filter(Boolean).slice(0, 5),
      due: typeof t?.due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(t.due) ? t.due : null,
      timeline: (t?.timeline === "immediate" || t?.timeline === "long" ? t.timeline : "short") as TaskIdea["timeline"],
    }))
    .filter((t) => t.title)
    .slice(0, 8);
  return { tasks, by: PROVIDER_LABEL[out.provider] };
}

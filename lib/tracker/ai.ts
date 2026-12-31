import { driveDb } from "@/lib/drive/server";
import { getEnvVar } from "@/lib/env";
import { rank, isSmartGroup, type AiRank, type Scored } from "./score";
import { TASK_COLUMNS, publicTask, todayIST, visibleCategories, type TaskRow } from "./server";
import type { TrackerTask } from "./types";

/**
 * AI ordering for the Tracker.
 *  - Gemini first, then OpenRouter (free models), then Groq — each used when the one before is
 *    near or past its free daily limit, or fails.
 *  - If neither answers, the rule score orders everything — nothing breaks.
 *  - Each person's order is cached per day, so the AI is asked about once a day
 *    (plus when they press Re-sort).
 *  - The AI sees task text (title, a trimmed description, category, dates), and a short
 *    profile of how the person works. No names or email addresses are sent.
 */

export type Provider = "gemini" | "openrouter" | "groq";
const ORDER: Provider[] = ["gemini", "openrouter", "groq"];
const LIMITS: Record<Provider, number> = {
  gemini: Number(getEnvVar("GEMINI_DAILY_LIMIT")) || 200,
  openrouter: Number(getEnvVar("OPENROUTER_DAILY_LIMIT")) || 45,
  groq: Number(getEnvVar("GROQ_DAILY_LIMIT")) || 95,
};
const KEY_NAME: Record<Provider, string> = { gemini: "GEMINI_API_KEY", openrouter: "OPENROUTER_API_KEY", groq: "GROQ_API_KEY" };
const keyOf = (p: Provider) => getEnvVar(KEY_NAME[p]);
export const aiConfigured = () => ORDER.some((p) => !!keyOf(p));
export const PROVIDER_LABEL: Record<Provider, string> = { gemini: "Gemini", openrouter: "OpenRouter", groq: "Groq" };

const MAX_TASKS_SENT = 60;
const PROFILE_MAX_AGE = 20 * 3_600_000;

/* ── Provider switch ── */

async function usable(p: Provider, day: string): Promise<boolean> {
  if (!keyOf(p)) return false;
  const { data } = await driveDb().from("tracker_ai_usage").select("calls, exhausted").eq("day", day).eq("provider", p).maybeSingle();
  return !data || (!data.exhausted && (data.calls as number) < LIMITS[p]);
}

/** Tokens used today per provider, kept in the same usage table under "tokens:<provider>". */
async function countTokens(p: Provider, day: string, tokens: number) {
  if (!tokens) return;
  const db = driveDb();
  const key = `tokens:${p}`;
  const { data } = await db.from("tracker_ai_usage").select("calls").eq("day", day).eq("provider", key).maybeSingle();
  await db.from("tracker_ai_usage").upsert({ day, provider: key, calls: ((data?.calls as number) || 0) + tokens }, { onConflict: "day,provider" });
}

export interface ProviderUsage {
  id: Provider;
  label: string;
  configured: boolean;
  limit: number;
  used: number;
  left: number;
  exhausted: boolean;
  tokens: number;
}

/** Today's AI allowance across all providers (shared by everyone; resets at midnight IST). */
export async function aiUsage(): Promise<{ day: string; left: number; limit: number; tokens: number; providers: ProviderUsage[] }> {
  const day = todayIST();
  const { data } = await driveDb().from("tracker_ai_usage").select("provider, calls, exhausted").eq("day", day);
  const rows = (data || []) as { provider: string; calls: number; exhausted: boolean }[];
  const providers = ORDER.map((p) => {
    const row = rows.find((r) => r.provider === p);
    const used = row?.calls || 0;
    const exhausted = !!row?.exhausted;
    const configured = !!keyOf(p);
    const left = configured && !exhausted ? Math.max(0, LIMITS[p] - used) : 0;
    return { id: p, label: PROVIDER_LABEL[p], configured, limit: configured ? LIMITS[p] : 0, used, left, exhausted, tokens: rows.find((r) => r.provider === `tokens:${p}`)?.calls || 0 };
  });
  return {
    day,
    left: providers.reduce((a, x) => a + x.left, 0),
    limit: providers.reduce((a, x) => a + x.limit, 0),
    tokens: providers.reduce((a, x) => a + x.tokens, 0),
    providers,
  };
}

async function count(p: Provider, day: string, exhausted = false) {
  const db = driveDb();
  const { data } = await db.from("tracker_ai_usage").select("calls").eq("day", day).eq("provider", p).maybeSingle();
  await db
    .from("tracker_ai_usage")
    .upsert({ day, provider: p, calls: ((data?.calls as number) || 0) + (exhausted ? 0 : 1), ...(exhausted ? { exhausted: true } : {}) }, { onConflict: "day,provider" });
}

class AiError extends Error {
  constructor(
    message: string,
    public status: number,
    public daily: boolean
  ) {
    super(message);
  }
}

/* ── Models: providers retire models often, so when ours is gone we find one that's available ── */

const DEFAULT_MODEL: Record<Provider, string> = { gemini: "gemini-4-hydrogen", openrouter: "", groq: "openai/gpt-oss-120b" };
const MODEL_ENV: Record<Provider, string> = { gemini: "GEMINI_MODEL", openrouter: "OPENROUTER_MODEL", groq: "GROQ_MODEL" };
const pickedModel: Partial<Record<Provider, string>> = {};
const modelOf = (p: Provider) => pickedModel[p] || getEnvVar(MODEL_ENV[p]) || DEFAULT_MODEL[p];

/** Ask the provider which models this key can use and choose the best fit. */
async function discoverModel(p: Provider): Promise<string | null> {
  try {
    if (p === "gemini") {
      const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", { headers: { "x-goog-api-key": keyOf("gemini")! }, signal: AbortSignal.timeout(10_000) });
      const json = await res.json().catch(() => ({}));
      const names: string[] = (json?.models || [])
        .filter((m: { supportedGenerationMethods?: string[] }) => m.supportedGenerationMethods?.includes("generateContent"))
        .map((m: { name: string }) => m.name.replace(/^models\//, ""))
        .filter((n: string) => /^gemini-/.test(n) && !/(preview|exp|image|tts|audio|live|embedding|thinking)/i.test(n));
      const ver = (n: string) => parseFloat(n.match(/gemini-(\d+(?:\.\d+)?)/)?.[1] || "0");
      names.sort((a, b) => ver(b) - ver(a));
      return names.find((n) => /hydrogen/.test(n)) || names.find((n) => /flash-lite/.test(n)) || names.find((n) => /flash/.test(n)) || names[0] || null;
    }
    if (p === "openrouter") {
      // Free models only (price 0), biggest context first; never a paid one.
      const res = await fetch("https://openrouter.ai/api/v1/models", { headers: { authorization: `Bearer ${keyOf("openrouter")}` }, signal: AbortSignal.timeout(10_000) });
      const json = await res.json().catch(() => ({}));
      type M = { id: string; context_length?: number; pricing?: { prompt?: string; completion?: string }; architecture?: { output_modalities?: string[] } };
      const free = ((json?.data || []) as M[])
        .filter((m) => /:free$/.test(m.id) && Number(m.pricing?.prompt || 1) === 0 && Number(m.pricing?.completion || 1) === 0)
        .filter((m) => !m.architecture?.output_modalities || m.architecture.output_modalities.includes("text"))
        .filter((m) => !/(vision|vl-|coder|embed|guard)/i.test(m.id));
      const pref = [/deepseek.*(v3|chat)/i, /gpt-oss-120b/i, /llama.*70b/i, /qwen.*(235|72)/i, /gemini/i, /mistral/i];
      const rank = (id: string) => {
        const k = pref.findIndex((r) => r.test(id));
        return k < 0 ? pref.length : k;
      };
      free.sort((a, b) => rank(a.id) - rank(b.id) || (b.context_length || 0) - (a.context_length || 0));
      openRouterFree = free.map((m) => m.id);
      openRouterListedAt = Date.now();
      return openRouterFree[0] || null;
    }
    const res = await fetch("https://api.groq.com/openai/v1/models", { headers: { authorization: `Bearer ${keyOf("groq")}` }, signal: AbortSignal.timeout(10_000) });
    const json = await res.json().catch(() => ({}));
    const ids: string[] = (json?.data || []).filter((m: { active?: boolean }) => m.active !== false).map((m: { id: string }) => m.id)
      .filter((id: string) => !/(whisper|tts|guard|embed|vision|orpheus|playai)/i.test(id));
    return ids.find((id) => /gpt-oss-120b/.test(id)) || ids.find((id) => /gpt-oss/.test(id)) || ids.find((id) => /70b|120b/.test(id)) || ids[0] || null;
  } catch {
    return null;
  }
}

/** Free OpenRouter models this key can use, best first (refreshed every few hours). */
let openRouterFree: string[] = [];
let openRouterListedAt = 0;

/** Tokens the last successful reply used (input + output), as the provider reported it. */
let lastTokens = 0;

/** Gemini models that hit their own daily cap today (in memory), so we stop asking them until tomorrow. */
const geminiOut = new Map<string, string>();

async function geminiOnce(model: string, system: string, user: string, signal: AbortSignal): Promise<{ text: string; tokens: number }> {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": keyOf("gemini")! },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: {
        responseMimeType: "application/json",
        temperature: 0.2,
        // Keep thinking short: these are quick, structured answers.
        ...(/^gemini-2\.5-flash/i.test(model)
          ? { thinkingConfig: { thinkingBudget: 0 } }
          : /^gemini-([3-9]|\d{2})/i.test(model)
            ? { thinkingConfig: { thinkingLevel: "low" } }
            : {}),
      },
    }),
    signal,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg: string = json?.error?.message || `Gemini error ${res.status}`;
    const daily = res.status === 429 && /per ?day|daily|PerDay/i.test(JSON.stringify(json));
    if (daily) geminiOut.set(model, todayIST());
    throw new AiError(`${model}: ${msg}`, res.status, daily);
  }
  const text = json?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text || "").join("") || "";
  if (!text) throw new AiError(`${model} returned nothing`, 502, false);
  return { text, tokens: Number(json?.usageMetadata?.totalTokenCount) || 0 };
}

/**
 * Gemini: ask the main model (Hydrogen) and the fast one (3.5 Flash-Lite) at the same time and use
 * whichever answers first; the other request is cancelled. GEMINI_FAST_MODEL=off asks only the main one.
 */
async function callGemini(system: string, user: string): Promise<string> {
  const fast = getEnvVar("GEMINI_FAST_MODEL") ?? "gemini-3.5-flash-lite";
  const today = todayIST();
  const models = [...new Set([modelOf("gemini"), ...(fast && fast !== "off" ? [fast] : [])])].filter((m) => geminiOut.get(m) !== today);
  if (!models.length) throw new AiError("Gemini's daily limit is reached", 429, true);
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(new Error("The operation was aborted due to timeout")), 55_000);
  try {
    const won = await Promise.any(models.map((m) => geminiOnce(m, system, user, stop.signal)));
    lastTokens = won.tokens;
    return won.text;
  } catch (e) {
    const errs = (e instanceof AggregateError ? e.errors : [e]) as AiError[];
    // Report a real error over a cancellation; "daily" only if every model is out for the day.
    const main = errs.find((x) => x?.status) || errs[0];
    const allDaily = errs.every((x) => x?.daily);
    throw new AiError(errs.map((x) => x?.message || String(x)).join(" | "), main?.status ?? 0, allDaily);
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
}

async function callGroq(system: string, user: string): Promise<string> {
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${keyOf("groq")}` },
    body: JSON.stringify({
      model: modelOf("groq"),
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      response_format: { type: "json_object" },
      temperature: 0.2,
      ...(/gpt-oss/i.test(modelOf("groq")) ? { reasoning_effort: "low" } : {}),
    }),
    signal: AbortSignal.timeout(25_000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg: string = json?.error?.message || `Groq error ${res.status}`;
    throw new AiError(msg, res.status, res.status === 429 && /per ?day|daily|TPD|RPD/i.test(msg));
  }
  const text = json?.choices?.[0]?.message?.content || "";
  lastTokens = Number(json?.usage?.total_tokens) || 0;
  if (!text) throw new AiError("Groq returned nothing", 502, false);
  return text;
}

async function callOpenRouter(system: string, user: string): Promise<string> {
  // Free models are often busy at their provider (429), so send backups: OpenRouter moves to the next one.
  if (!openRouterFree.length || Date.now() - openRouterListedAt > 6 * 3_600_000) await discoverModel("openrouter");
  const first = modelOf("openrouter") || openRouterFree[0];
  if (!first) throw new AiError("No free OpenRouter model available", 503, false);
  const models = [first, ...openRouterFree.filter((m) => m !== first)].slice(0, 3);
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${keyOf("openrouter")}`, "x-title": "FileShare" },
    body: JSON.stringify({
      models,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      temperature: 0.2,
    }),
    signal: AbortSignal.timeout(40_000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json?.error) {
    const status = res.ok ? Number(json?.error?.code) || 502 : res.status;
    const msg: string = json?.error?.message || `OpenRouter error ${status}`;
    // Free models: the daily cap shows as 429 "free-models-per-day".
    throw new AiError(msg, status, status === 429 && /per-?day|daily/i.test(msg));
  }
  const text = json?.choices?.[0]?.message?.content || "";
  lastTokens = Number(json?.usage?.total_tokens) || 0;
  if (!text) throw new AiError("OpenRouter returned nothing", 502, false);
  return text;
}

/** The first {...} object in a reply, even if the model wrapped it in prose or code fences. */
function parseJson(text: string): unknown {
  const clean = text.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  try {
    return JSON.parse(clean);
  } catch {
    const a = clean.indexOf("{");
    const b = clean.lastIndexOf("}");
    if (a >= 0 && b > a) return JSON.parse(clean.slice(a, b + 1));
    throw new AiError("The AI's reply wasn't valid JSON", 502, false);
  }
}

/** Ask the AI for JSON: Gemini, then OpenRouter, then Groq. Returns null if none could answer. */
export async function askJson(system: string, user: string): Promise<{ data: unknown; provider: Provider } | null> {
  const day = todayIST();
  for (const p of ORDER) {
    if (!(await usable(p, day))) continue;
    try {
      const call = () => (p === "gemini" ? callGemini(system, user) : p === "openrouter" ? callOpenRouter(system, user) : callGroq(system, user));
      let text: string;
      try {
        text = await call();
      } catch (e) {
        // Model retired or not offered to this key: find one that is, and try once more.
        const err = e as AiError;
        if (err.status !== 404 && !(err.status === 400 && /model/i.test(err.message))) throw e;
        const next = await discoverModel(p);
        if (!next || next === modelOf(p)) throw e;
        console.warn(`[ai] ${p}: ${modelOf(p)} unavailable, switching to ${next}`);
        pickedModel[p] = next;
        text = await call();
      }
      await count(p, day);
      await countTokens(p, day, lastTokens).catch(() => {});
      return { data: parseJson(text), provider: p };
    } catch (e) {
      const err = e as AiError;
      console.warn(`[ai] ${p} failed:`, err.status ?? "", err.message);
      if (err.daily) await count(p, day, true);
      else if (err.status) await count(p, day);
    }
  }
  return null;
}

/**
 * Gemini watches a public YouTube video itself (sound and picture) and answers in JSON. Only Gemini can
 * do this, and it costs far more tokens than reading a transcript, so callers use it as a last resort.
 * Low media resolution keeps it to roughly 100 tokens a second of video.
 */
export async function askGeminiVideo(system: string, user: string, videoUrl: string): Promise<{ data: unknown; provider: Provider } | null> {
  const day = todayIST();
  if (!(await usable("gemini", day))) return null;
  const fast = getEnvVar("GEMINI_FAST_MODEL") ?? "gemini-3.5-flash-lite";
  const models = [...new Set([modelOf("gemini"), fast])].filter((m) => m && m !== "off" && geminiOut.get(m) !== day);
  for (const model of models) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": keyOf("gemini")! },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ file_data: { file_uri: videoUrl, mime_type: "video/*" } }, { text: user }] }],
          generationConfig: { responseMimeType: "application/json", temperature: 0.2, mediaResolution: "MEDIA_RESOLUTION_LOW" },
        }),
        signal: AbortSignal.timeout(90_000),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const daily = res.status === 429 && /per ?day|daily|PerDay/i.test(JSON.stringify(json));
        if (daily) geminiOut.set(model, day);
        console.warn(`[ai] gemini video (${model}) failed:`, res.status, String(json?.error?.message || "").slice(0, 160));
        continue;
      }
      const text = json?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text || "").join("") || "";
      if (!text) continue;
      await count("gemini", day);
      await countTokens("gemini", day, Number(json?.usageMetadata?.totalTokenCount) || 0).catch(() => {});
      return { data: parseJson(text), provider: "gemini" };
    } catch (e) {
      console.warn(`[ai] gemini video (${model}) failed:`, e instanceof Error ? e.message : e);
    }
  }
  return null;
}

/* ── The person's board ── */

/** Open tasks on someone's board: their own, plus shared ones they added. */
export async function boardTasks(userId: string): Promise<TrackerTask[]> {
  const db = driveDb();
  const { data: own, error } = await db.from("tracker_tasks").select(TASK_COLUMNS).eq("owner_id", userId).neq("status", "done").limit(1000);
  if (error) throw new Error(error.message);
  const { data: added } = await db.from("tracker_board").select("task_id").eq("user_id", userId);
  const ids = (added || []).map((r: { task_id: string }) => r.task_id);
  let shared: TaskRow[] = [];
  if (ids.length) {
    const { data } = await db.from("tracker_tasks").select(TASK_COLUMNS).in("id", ids.slice(0, 500)).eq("space", "shared").neq("status", "done");
    shared = (data || []) as TaskRow[];
  }
  return [...((own || []) as TaskRow[]), ...shared].map((r) => publicTask(r));
}

/* ── Behaviour profile ── */

const fmtDays = (n: number) => (n < 1 ? "same day" : `${Math.round(n)} day${Math.round(n) === 1 ? "" : "s"}`);

/** Plain facts from the person's history, used to write (or stand in for) the profile. */
async function behaviourFacts(userId: string, open: TrackerTask[]): Promise<string> {
  const db = driveDb();
  const since = new Date(Date.now() - 90 * 86_400_000).toISOString();
  const [{ data: done }, { data: events }, cats] = await Promise.all([
    db.from("tracker_tasks").select("category_id, created_at, completed_at, due_moves, timeline").eq("owner_id", userId).eq("status", "done").gte("completed_at", since).limit(500),
    db.from("tracker_ai_events").select("kind, at").eq("user_id", userId).gte("at", since).limit(2000),
    visibleCategories(userId),
  ]);
  const catName = new Map(cats.map((c) => [c.id, c.name]));
  const lines: string[] = [];

  const finished = (done || []) as { category_id: string | null; created_at: string; completed_at: string; due_moves: number }[];
  lines.push(`Finished in the last 90 days: ${finished.length}. Open now: ${open.length}.`);
  const byCat = new Map<string, number[]>();
  for (const t of finished) {
    const k = catName.get(t.category_id || "") || "Uncategorised";
    byCat.set(k, [...(byCat.get(k) || []), (Date.parse(t.completed_at) - Date.parse(t.created_at)) / 86_400_000]);
  }
  const speeds = [...byCat].map(([k, v]) => ({ k, n: v.length, avg: v.reduce((a, b) => a + b, 0) / v.length })).sort((a, b) => a.avg - b.avg);
  if (speeds.length) lines.push(`Average time to finish, by category: ${speeds.map((s) => `${s.k} ${fmtDays(s.avg)} (${s.n})`).join(", ")}.`);

  const weekday = new Array(7).fill(0);
  for (const t of finished) weekday[new Date(t.completed_at).getDay()]++;
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  if (finished.length >= 5) {
    const top = weekday.map((n, i) => ({ n, d: names[i] })).sort((a, b) => b.n - a.n).slice(0, 2);
    lines.push(`Finishes most on: ${top.map((t) => `${t.d} (${t.n})`).join(", ")}.`);
  }

  const slipping = open.filter((t) => (t.due_moves || 0) >= 2).map((t) => `"${t.title.slice(0, 60)}" moved ${t.due_moves}×`);
  if (slipping.length) lines.push(`Deadlines pushed repeatedly: ${slipping.slice(0, 6).join("; ")}.`);
  const avgMoves = finished.length ? finished.reduce((a, t) => a + (t.due_moves || 0), 0) / finished.length : 0;
  if (finished.length >= 5) lines.push(`Average deadline moves per finished task: ${avgMoves.toFixed(1)}.`);

  const ev = (events || []) as { kind: string }[];
  const n = (k: string) => ev.filter((e) => e.kind === k).length;
  if (n("accepted") + n("dismissed")) lines.push(`Suggestions accepted: ${n("accepted")}, removed: ${n("dismissed")}.`);
  if (n("planned") + n("unplanned")) lines.push(`Tasks planned for a day by hand: ${n("planned")}; taken off a day: ${n("unplanned")}.`);

  const stale = open.filter((t) => !t.due_date && Date.now() - Date.parse(t.updated_at) > 45 * 86_400_000).length;
  if (stale) lines.push(`Open tasks with no deadline and untouched for 45+ days: ${stale}.`);
  return lines.join("\n");
}

const PROFILE_SYSTEM =
  "You write a short working-style profile of one person for a task assistant. Use only the facts given; never invent. " +
  'Return JSON: {"profile": "<markdown, at most 220 words, 4-8 bullet points, plain language, second person (\\"You ...\\")>"}.';

/** The person's profile: their own edited text, a fresh cached one, or rebuilt now. */
export async function getProfile(userId: string, open: TrackerTask[], rebuild = false): Promise<{ profile: string; edited: boolean; built_at: string }> {
  const db = driveDb();
  const { data } = await db.from("tracker_ai_profile").select("profile, edited, built_at").eq("user_id", userId).maybeSingle();
  if (data && (data.edited || (!rebuild && Date.now() - Date.parse(data.built_at as string) < PROFILE_MAX_AGE))) {
    return data as { profile: string; edited: boolean; built_at: string };
  }
  const facts = await behaviourFacts(userId, open);
  const out = await askJson(PROFILE_SYSTEM, `Facts:\n${facts}`);
  const text = out && typeof (out.data as { profile?: unknown })?.profile === "string" ? ((out.data as { profile: string }).profile).slice(0, 2500) : `- ${facts.split("\n").join("\n- ")}`;
  const row = { user_id: userId, profile: text, edited: false, built_at: new Date().toISOString() };
  await db.from("tracker_ai_profile").upsert(row, { onConflict: "user_id" });
  return row;
}

export async function saveProfile(userId: string, profile: string | null) {
  const db = driveDb();
  if (profile === null) {
    // Back to automatic: rebuilt next time.
    await db.from("tracker_ai_profile").upsert({ user_id: userId, profile: "", edited: false, built_at: new Date(0).toISOString() }, { onConflict: "user_id" });
    return;
  }
  await db.from("tracker_ai_profile").upsert({ user_id: userId, profile: profile.slice(0, 2500), edited: true, built_at: new Date().toISOString() }, { onConflict: "user_id" });
}

/* ── The day's order ── */

const RANK_SYSTEM =
  "You order one person's open work tasks from most to least important to do next, as a calm, practical assistant. " +
  "Weigh: deadlines and overdue days; urgency or risk in the wording (legal, launch, customer impact, approvals); " +
  "tasks blocked on someone else (move these lower); tasks whose deadline keeps moving; how long a task has been open; " +
  "and the person's working-style profile. The rule score is a hint, not the answer. " +
  'A task with vote "up" is one the person marked as a priority: place it clearly higher. Vote "down" means less important to them now: place it lower. ' +
  'Return JSON only: {"order":[{"id":"<task id>","reason":"<max 9 words, specific, no fluff>","group":"slipping"|"waiting"|"quick"|"drop"|null}]} ' +
  "including every task id exactly once. Groups: slipping = deadline moved 2+ times or long overdue; waiting = blocked on another person or team; " +
  "quick = clearly small, could be done in under 30 minutes; drop = old, no deadline, untouched, probably no longer needed. Most tasks have group null.";

export interface DayPlan {
  day: string;
  provider: string;
  ranking: (AiRank & { score: number })[];
  dismissed: string[];
  created_at: string;
}

/** Turn the AI's answer into a full, valid order (unknown ids dropped, missing ones appended by rule score). */
function merge(rules: Scored[], answer: unknown): (AiRank & { score: number })[] {
  const byId = new Map(rules.map((r) => [r.id, r]));
  const out: (AiRank & { score: number })[] = [];
  const seen = new Set<string>();
  const list = Array.isArray((answer as { order?: unknown })?.order) ? (answer as { order: unknown[] }).order : [];
  for (const item of list) {
    const o = item as { id?: unknown; reason?: unknown; group?: unknown };
    const id = typeof o.id === "string" ? o.id : "";
    const r = byId.get(id);
    if (!r || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      reason: typeof o.reason === "string" && o.reason.trim() ? o.reason.trim().slice(0, 80) : r.reason,
      group: isSmartGroup(o.group) ? o.group : null,
      score: r.score,
    });
  }
  for (const r of rules) if (!seen.has(r.id)) out.push({ id: r.id, reason: r.reason, group: null, score: r.score });
  return out;
}

/** Rules-only groups, for when the AI isn't available. */
function ruleGroups(tasks: TrackerTask[], rules: Scored[]): (AiRank & { score: number })[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  return rules.map((r) => {
    const t = byId.get(r.id)!;
    const stale = !t.due_date && Date.now() - Date.parse(t.updated_at) > 45 * 86_400_000;
    return { ...r, group: (t.due_moves || 0) >= 2 ? "slipping" : stale ? "drop" : null };
  });
}

export async function dayPlan(userId: string, opts: { refresh?: boolean } = {}): Promise<DayPlan> {
  const db = driveDb();
  const day = todayIST();
  const tasks = await boardTasks(userId);
  const rules = rank(tasks, day);
  const ids = new Set(tasks.map((t) => t.id));

  const { data: cached } = await db.from("tracker_ai_plan").select("day, provider, ranking, dismissed, created_at").eq("user_id", userId).eq("day", day).maybeSingle();
  if (cached && !opts.refresh) {
    const plan = cached as DayPlan;
    // Tasks added since: slot them in by rule score; finished ones drop out.
    const known = new Set(plan.ranking.map((r) => r.id));
    const fresh = rules.filter((r) => !known.has(r.id));
    const kept = plan.ranking.filter((r) => ids.has(r.id));
    const all = [...kept];
    for (const f of fresh) {
      const at = all.findIndex((r) => r.score < f.score);
      all.splice(at < 0 ? all.length : at, 0, { ...f, group: null });
    }
    return { ...plan, ranking: all };
  }

  let ranking = ruleGroups(tasks, rules);
  let provider = "rules";
  if (aiConfigured() && tasks.length) {
    const cats = new Map((await visibleCategories(userId)).map((c) => [c.id, c.name]));
    const { profile } = await getProfile(userId, tasks);
    const top = rules.slice(0, MAX_TASKS_SENT);
    const byId = new Map(tasks.map((t) => [t.id, t]));
    const { data: voteRows } = await db.from("tracker_votes").select("task_id, vote").eq("user_id", userId).limit(2000);
    const votes = new Map(((voteRows || []) as { task_id: string; vote: number }[]).map((v) => [v.task_id, v.vote]));
    const payload = top.map((r) => {
      const t = byId.get(r.id)!;
      const ms = t.milestones || [];
      return {
        id: t.id,
        title: t.title,
        notes: t.description.replace(/\s+/g, " ").slice(0, 300),
        category: cats.get(t.category_id || "") || null,
        due: t.due_date,
        moved: t.due_moves || 0,
        created: t.created_at.slice(0, 10),
        last_change: t.updated_at.slice(0, 10),
        status: t.status,
        milestones: ms.length ? `${ms.filter((m) => m.done).length}/${ms.length}` : null,
        rule_score: r.score,
        ...(votes.get(t.id) ? { vote: votes.get(t.id) === 1 ? "up" : "down" } : {}),
      };
    });
    const out = await askJson(RANK_SYSTEM, `Today is ${day}.\n\nWorking-style profile:\n${profile || "(none yet)"}\n\nTasks:\n${JSON.stringify(payload)}`);
    if (out) {
      const ordered = merge(top, out.data);
      const rest = ruleGroups(tasks, rules.slice(MAX_TASKS_SENT));
      ranking = [...ordered, ...rest];
      provider = out.provider;
    }
  }

  const dismissed = cached?.dismissed && Array.isArray(cached.dismissed) ? (cached.dismissed as string[]) : [];
  const row = { user_id: userId, day, ranking, dismissed, provider, created_at: new Date().toISOString() };
  await db.from("tracker_ai_plan").upsert(row, { onConflict: "user_id,day" });
  // Keep two weeks of plans.
  await db.from("tracker_ai_plan").delete().eq("user_id", userId).lt("day", new Date(Date.now() - 14 * 86_400_000).toISOString().slice(0, 10));
  return { day, provider, ranking, dismissed, created_at: row.created_at };
}

export async function dismissSuggestion(userId: string, taskId: string) {
  const db = driveDb();
  const day = todayIST();
  const { data } = await db.from("tracker_ai_plan").select("dismissed").eq("user_id", userId).eq("day", day).maybeSingle();
  if (!data) return;
  const list = Array.isArray(data.dismissed) ? (data.dismissed as string[]) : [];
  if (!list.includes(taskId)) await db.from("tracker_ai_plan").update({ dismissed: [...list, taskId] }).eq("user_id", userId).eq("day", day);
}

/* ── Get unstuck: split a task into small first steps ── */

const STEPS_SYSTEM =
  "You help someone start a task they keep putting off. Split it into 3 to 6 small, concrete steps, " +
  "each doable in under 30 minutes, the first one tiny (5 minutes). Use the task's own words. " +
  'Reply only with JSON: {"steps": ["...", "..."]}. Each step under 70 characters, no numbering.';

/** Small first steps for a task, or null when no AI is available. */
export async function breakDown(task: TrackerTask): Promise<{ steps: string[]; provider: Provider } | null> {
  const done = (task.milestones || []).filter((m) => m.done).map((m) => m.title);
  const user = JSON.stringify({
    title: task.title.slice(0, 200),
    notes: (task.description || "").slice(0, 600),
    due: task.due_date,
    steps_already_done: done.slice(0, 12),
  });
  const answer = await askJson(STEPS_SYSTEM, user);
  if (!answer) return null;
  const raw = (answer.data as { steps?: unknown })?.steps;
  const steps = Array.isArray(raw)
    ? raw.filter((s): s is string => typeof s === "string").map((s) => s.trim().slice(0, 120)).filter(Boolean).slice(0, 6)
    : [];
  return steps.length ? { steps, provider: answer.provider } : null;
}

/* ── Draft a task from an email ── */

const DRAFT_SYSTEM =
  "You turn a work email into one task for the person who received it. Write in plain, short English. " +
  "title: what they need to do, starting with a verb, under 70 characters (not the email subject). " +
  "milestones: 2 to 6 concrete steps in order, each under 70 characters; empty if the task is a single step. " +
  "summary: 1 to 3 short lines of the key facts (who wants what, by when, numbers, links mentioned). " +
  'timeline: "immediate" if it needs action within a day or two, "short" within weeks, "long" otherwise. ' +
  "due: a YYYY-MM-DD date only if the email states or clearly implies a deadline (use the given today and email date to resolve words like Friday), else null. " +
  "category: the best match from the given list of category names, or null. " +
  'Reply only with JSON: {"title": "", "summary": "", "milestones": [], "timeline": "short", "due": null, "category": null}.';

export interface EmailDraft {
  title: string;
  summary: string;
  milestones: string[];
  timeline: "immediate" | "short" | "long";
  due: string | null;
  categoryId: string | null;
  provider: Provider;
}

/** Hide addresses and phone numbers before the text leaves for the AI. */
function redact(s: string): string {
  return s
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[email]")
    .replace(/(\+?\d[\d\s-]{8,}\d)/g, "[number]");
}

export async function draftFromEmail(input: {
  subject: string;
  text: string;
  date: string | null;
  categories: { id: string; name: string }[];
}): Promise<EmailDraft | null> {
  const user = JSON.stringify({
    today: todayIST(),
    email_date: input.date ? input.date.slice(0, 10) : null,
    subject: redact(input.subject).slice(0, 300),
    body: redact(input.text).slice(0, 6000),
    categories: input.categories.map((c) => c.name).slice(0, 40),
  });
  const answer = await askJson(DRAFT_SYSTEM, user);
  if (!answer) return null;
  const d = (answer.data || {}) as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const title = str(d.title, 200);
  if (!title) return null;
  const milestones = Array.isArray(d.milestones)
    ? d.milestones.map((m) => str(m, 120)).filter(Boolean).slice(0, 6)
    : [];
  const timeline = d.timeline === "immediate" || d.timeline === "long" ? d.timeline : "short";
  const due = typeof d.due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.due) ? d.due : null;
  const catName = str(d.category, 80).toLowerCase();
  const cat = catName ? input.categories.find((c) => c.name.toLowerCase() === catName) : undefined;
  return { title, summary: str(d.summary, 600), milestones, timeline, due, categoryId: cat?.id ?? null, provider: answer.provider };
}

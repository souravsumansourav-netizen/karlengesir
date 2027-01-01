import { driveDb } from "@/lib/drive/server";
import { askGeminiVideo, askJson, PROVIDER_LABEL, type Provider } from "@/lib/tracker/ai";
import { isPicturePost, parseLink } from "./link";
import { pageMeta, supadataTranscript, youtubeMeta, youtubeTranscript } from "./transcript";
import { LEARNING_COLUMNS, type LearningItem, type LearningTool } from "./types";

const SYSTEM =
  "You turn a short social video or post into a quick reference card. Reply with JSON only: " +
  '{"topic":"<one line, max 12 words>","category":"<1-3 word group, Title case, e.g. Video editing, Local AI, Coding, Productivity>","summary":["<3 to 5 short bullets, each under 20 words, concrete>"],' +
  '"tools":[{"name":"<tool, app, library, site or AI model>","what":"<what it does, max 15 words>","link":"<official https URL only if you are sure, else null>"}]}. ' +
  "List only tools actually discussed or shown, each once, in the order they appear. No tools mentioned → \"tools\": []. " +
  "Never invent links or features. Write in plain English even if the source is in another language. " +
  "For category, reuse one of the person's existing categories when it fits; make a new one only if none does.";

/** The person's categories so far, most used first — so the AI keeps reusing them. */
export async function userCategories(userId: string): Promise<string[]> {
  const { data } = await driveDb().from("learning_items").select("category").eq("user_id", userId).not("category", "is", null).limit(1000);
  const n = new Map<string, number>();
  for (const r of (data || []) as { category: string | null }[]) if (r.category) n.set(r.category, (n.get(r.category) || 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c).slice(0, 30);
}
export function cleanCategory(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.replace(/\s+/g, " ").trim().slice(0, 32);
  return s ? s[0].toUpperCase() + s.slice(1) : null;
}
/** Normalise a tools list (AI reply or your edits). */
export function cleanTools(list: unknown): LearningTool[] {
  const str = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");
  const seen = new Set<string>();
  const tools: LearningTool[] = [];
  for (const t of Array.isArray(list) ? list : []) {
    const o = (t || {}) as { name?: unknown; what?: unknown; link?: unknown };
    const name = str(o.name, 80);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    let link = str(o.link, 300);
    if (link && !/^https?:\/\//i.test(link) && /^[\w-]+(\.[\w-]+)+/.test(link)) link = `https://${link}`;
    tools.push({ name, what: str(o.what, 160), link: /^https?:\/\/[^\s]+\.[^\s]+/i.test(link) ? link : null });
    if (tools.length >= 20) break;
  }
  return tools;
}

const MAX_TRANSCRIPT = 14_000;

type Row = LearningItem & { transcript: string; supadata_credits: number };

export class LearnError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

function clean(data: unknown): { topic: string; summary: string[]; tools: LearningTool[]; category: string | null } {
  const d = (data || {}) as { topic?: unknown; summary?: unknown; tools?: unknown; category?: unknown };
  const str = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");
  const summary = (Array.isArray(d.summary) ? d.summary : []).map((s) => str(s, 240)).filter(Boolean).slice(0, 6);
  return { topic: str(d.topic, 140), summary, tools: cleanTools(d.tools).slice(0, 15), category: cleanCategory(d.category) };
}

/**
 * Save a link and summarise it straight away. A link saved before comes back as it is (no new cost),
 * unless `retry` is set — then the stored transcript is reused and only the AI step runs again.
 */
export async function analyse(userId: string, raw: string, opts: { note?: string; retry?: boolean } = {}): Promise<LearningItem> {
  const link = parseLink(raw);
  if (!link) throw new LearnError("That doesn't look like a link.");
  if (isPicturePost(link.url)) throw new LearnError("That's a picture post — add its screenshots instead.");
  const note = (opts.note || "").trim().slice(0, 6_000);
  const db = driveDb();

  const { data: before } = await db.from("learning_items").select(`${LEARNING_COLUMNS}, transcript, supadata_credits`).eq("user_id", userId).eq("link_key", link.key).maybeSingle();
  const prev = before as Row | null;
  if (prev && prev.status === "ready" && !opts.retry && !note) return strip(prev);

  // 1) Title, author, picture (free).
  let title = prev?.title || "";
  let author = prev?.author || "";
  let thumbnail = prev?.thumbnail || null;
  let description = "";
  if (!title) {
    const meta = link.videoId ? await youtubeMeta(link.videoId) : null;
    const page = meta ? null : await pageMeta(link.url);
    title = meta?.title || page?.title || "";
    author = meta?.author || page?.author || "";
    thumbnail = meta?.thumbnail || page?.thumbnail || null;
    description = page?.description || "";
  }

  // 2) The words: YouTube (direct, then your proxies), then Supadata.
  let transcript = prev?.transcript || "";
  let source: string | null = transcript ? prev?.transcript_source ?? null : null;
  let credits = prev?.supadata_credits || 0;
  let noCaptions = false;
  if (!transcript) {
    if (link.videoId) {
      const yt = await youtubeTranscript(link.videoId);
      if ("text" in yt) {
        transcript = yt.text;
        source = yt.via;
      } else {
        noCaptions = yt.fail === "none";
        // Captionless YouTube videos go to Gemini (it can watch them) rather than spend Supadata credits on audio.
        const sd = await supadataTranscript(link.url, false);
        if (sd) {
          transcript = sd.text;
          source = "supadata";
          credits += sd.credits;
        }
      }
    } else if (link.platform !== "web") {
      const sd = await supadataTranscript(link.url, true);
      if (sd) {
        transcript = sd.text;
        source = "supadata";
        credits += sd.credits;
      }
    }
  }

  // 3) Summary + tools: from text with any AI (Gemini → OpenRouter → Groq); Gemini watches the video if there are no words.
  const material = [
    title && `Title: ${title}`,
    author && `By: ${author}`,
    description && `Description: ${description}`,
    note && `Caption / notes pasted by the user: ${note}`,
    transcript && `Transcript: ${transcript.slice(0, MAX_TRANSCRIPT)}`,
  ]
    .filter(Boolean)
    .join("\n");
  let out: { data: unknown; provider: Provider } | null = null;
  let error: string | null = null;
  const cats = await userCategories(userId);
  const system = cats.length ? `${SYSTEM} The person's existing categories: ${cats.join(", ")}.` : SYSTEM;
  if (transcript || note || description.length > 60) {
    out = await askJson(system, material);
    if (!out) error = "The AI allowance is used up for today on all three services. Tap Try again tomorrow.";
  } else if (link.videoId) {
    out = await askGeminiVideo(system, `${material}\nNo transcript was available: watch the video.`, link.url);
    if (out) source = "gemini-video";
    else error = noCaptions ? "This video has no captions and Gemini couldn't watch it right now. Try again later." : "Couldn't read this video right now. Try again later.";
  } else {
    error =
      link.platform === "web"
        ? "Couldn't read this page. Paste the text you want summarised in the notes box."
        : "Couldn't read this post. Paste its caption in the notes box, then Try again.";
  }
  if (!transcript && note) source = source || "note";

  const ai = out ? clean(out.data) : null;
  const row = {
    user_id: userId,
    url: link.url,
    link_key: link.key,
    platform: link.platform,
    title,
    author,
    thumbnail,
    note: note || prev?.note || "",
    transcript,
    transcript_source: source || "none",
    supadata_credits: credits,
    topic: ai?.topic || prev?.topic || "",
    summary: ai?.summary || prev?.summary || [],
    tools: ai?.tools || prev?.tools || [],
    category: prev?.category || ai?.category || null, // your own choice sticks on Try again
    provider: out ? (source === "gemini-video" ? "Gemini (watched the video)" : PROVIDER_LABEL[out.provider]) : prev?.provider || null,
    status: ai && (ai.summary.length || ai.tools.length) ? "ready" : "failed",
    error: ai && (ai.summary.length || ai.tools.length) ? null : error || "The AI couldn't make a summary from this. Try again.",
  };
  const { data, error: dbErr } = await db.from("learning_items").upsert(row, { onConflict: "user_id,link_key" }).select(LEARNING_COLUMNS).single();
  if (dbErr) throw new LearnError(/column/i.test(dbErr.message) ? "Run supabase/learning-categories-screenshots.sql in Supabase." : /relation|does not exist|schema cache/i.test(dbErr.message) ? "Learning isn't set up yet — run supabase/learning.sql." : dbErr.message, 503);
  return data as LearningItem;
}

function strip(r: Row): LearningItem {
  const { transcript: _t, supadata_credits: _c, ...rest } = r;
  void _t;
  void _c;
  return rest;
}

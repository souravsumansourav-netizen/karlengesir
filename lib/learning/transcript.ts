import { ProxyAgent, type Dispatcher } from "undici";
import { getEnvVar } from "@/lib/env";

/**
 * Getting the words of a video, cheapest first:
 *   1. YouTube's own caption track, asked for the way YouTube's mobile apps ask (free)
 *   2. the same, through one of your Webshare proxies — only if YouTube blocked step 1
 *   3. Supadata (free credits) — YouTube if both failed, and Instagram / TikTok / X
 * Gemini watching the video is the last resort and lives in ./summarise.
 */

export interface Meta {
  title: string;
  author: string;
  thumbnail: string | null;
}

/**
 * Proxies, comma-separated, in either form:
 *   host:port:username:password            (Webshare's "download proxy list" format)
 *   http://username:password@host:port
 */
export function toProxyUrl(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return s;
  const parts = s.split(":");
  if (parts.length >= 4 && /^\d+$/.test(parts[1])) {
    const [host, port, user, ...rest] = parts;
    return `http://${encodeURIComponent(user)}:${encodeURIComponent(rest.join(":"))}@${host}:${port}`;
  }
  if (parts.length === 2 && /^\d+$/.test(parts[1])) return `http://${s}`; // host:port, no login
  return null;
}
function proxies(): string[] {
  return (getEnvVar("WEBSHARE_PROXY_URLS") || getEnvVar("WEBSHARE_PROXY_URL") || "")
    .split(/[\s,]+/)
    .map(toProxyUrl)
    .filter((s): s is string => !!s);
}
const agents = new Map<string, Dispatcher>();
const agentFor = (p: string) => {
  if (!agents.has(p)) agents.set(p, new ProxyAgent({ uri: p, connectTimeout: 8_000 }));
  return agents.get(p)!;
};
/** Proxies to try, starting from a random one so they share the load. */
function proxyOrder(): string[] {
  const list = proxies();
  if (list.length < 2) return list;
  const start = Math.floor(Math.random() * list.length);
  return [...list.slice(start), ...list.slice(0, start)].slice(0, 3);
}
export const proxiesConfigured = () => proxies().length > 0;

async function get(url: string, init: RequestInit & { proxy?: string } = {}): Promise<Response> {
  const { proxy, ...rest } = init;
  return fetch(url, { ...rest, signal: rest.signal ?? AbortSignal.timeout(15_000), ...(proxy ? { dispatcher: agentFor(proxy) } : {}) } as RequestInit);
}

/* ── YouTube ── */

export async function youtubeMeta(videoId: string): Promise<Meta | null> {
  try {
    const r = await get(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}`);
    if (!r.ok) return null;
    const j = await r.json();
    return { title: String(j.title || ""), author: String(j.author_name || ""), thumbnail: j.thumbnail_url ? String(j.thumbnail_url) : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` };
  } catch {
    return null;
  }
}

const CLIENTS = [
  { context: { client: { clientName: "IOS", clientVersion: "20.10.4", deviceModel: "iPhone16,2", hl: "en" } }, ua: "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3 like Mac OS X)" },
  { context: { client: { clientName: "ANDROID", clientVersion: "20.10.38", androidSdkVersion: 34, hl: "en" } }, ua: "com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip" },
];

type Track = { baseUrl: string; languageCode?: string; kind?: string };

function pickTrack(tracks: Track[]): Track | null {
  if (!tracks.length) return null;
  const en = (t: Track) => (t.languageCode || "").startsWith("en");
  return tracks.find((t) => en(t) && t.kind !== "asr") || tracks.find(en) || tracks.find((t) => t.kind !== "asr") || tracks[0];
}

function textFromJson3(j: { events?: { segs?: { utf8?: string }[] }[] }): string {
  return (j.events || [])
    .filter((e) => e.segs)
    .map((e) => e.segs!.map((s) => s.utf8 || "").join(""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/** "blocked" = YouTube refused this network (worth trying a proxy); "none" = the video has no captions. */
type YtResult = { text: string } | { fail: "blocked" | "none" };

async function youtubeTry(videoId: string, proxy?: string): Promise<YtResult> {
  let sawCaptionless = false;
  for (const c of CLIENTS) {
    try {
      const r = await get("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
        method: "POST",
        headers: { "content-type": "application/json", "user-agent": c.ua },
        body: JSON.stringify({ context: c.context, videoId }),
        proxy,
      });
      if (!r.ok) continue;
      const p = await r.json();
      const status: string = p?.playabilityStatus?.status || "";
      if (status !== "OK") continue; // LOGIN_REQUIRED / "confirm you're not a bot" = blocked
      const track = pickTrack(p?.captions?.playerCaptionsTracklistRenderer?.captionTracks || []);
      if (!track) {
        sawCaptionless = true;
        continue;
      }
      const cap = await get(`${track.baseUrl}&fmt=json3`, { headers: { "user-agent": c.ua }, proxy });
      if (!cap.ok) continue;
      const body = await cap.text();
      if (!body.trim().startsWith("{")) continue;
      const text = textFromJson3(JSON.parse(body));
      if (text) return { text };
    } catch {
      /* try the next client */
    }
  }
  return { fail: sawCaptionless ? "none" : "blocked" };
}

export async function youtubeTranscript(videoId: string): Promise<{ text: string; via: "youtube" | "proxy" } | { fail: "blocked" | "none" }> {
  const direct = await youtubeTry(videoId);
  if ("text" in direct) return { text: direct.text, via: "youtube" };
  if (direct.fail === "none") return direct;
  for (const p of proxyOrder()) {
    const viaProxy = await youtubeTry(videoId, p);
    if ("text" in viaProxy) return { text: viaProxy.text, via: "proxy" };
    if (viaProxy.fail === "none") return viaProxy;
  }
  return { fail: "blocked" };
}

/* ── Supadata ── */

export const supadataConfigured = () => !!getEnvVar("SUPADATA_API_KEY");

/**
 * Supadata transcript. For YouTube only existing captions are asked for (1 credit); for posts it may
 * transcribe the audio (about 2 credits a minute). Returns null when it can't help (or is out of credits).
 */
export async function supadataTranscript(url: string, allowGenerate: boolean): Promise<{ text: string; credits: number } | null> {
  const key = getEnvVar("SUPADATA_API_KEY");
  if (!key) return null;
  const headers = { "x-api-key": key };
  try {
    const q = new URLSearchParams({ url, text: "true", mode: allowGenerate ? "auto" : "native" });
    let r = await get(`https://api.supadata.ai/v1/transcript?${q}`, { headers, signal: AbortSignal.timeout(30_000) });
    let j = await r.json().catch(() => ({}));
    // Long jobs come back as a job id: check until it's done (up to ~45 s).
    if ((r.status === 202 || j?.jobId) && j?.jobId) {
      const id = String(j.jobId);
      for (let i = 0; i < 15; i++) {
        await new Promise((res) => setTimeout(res, 3_000));
        r = await get(`https://api.supadata.ai/v1/transcript/${encodeURIComponent(id)}`, { headers });
        j = await r.json().catch(() => ({}));
        if (j?.status === "completed" || j?.content) break;
        if (j?.status === "failed") return null;
      }
    }
    if (!r.ok) {
      console.warn("[learning] supadata", r.status, String(j?.message || j?.error || "").slice(0, 120));
      return null;
    }
    const content = j?.content;
    const text = typeof content === "string" ? content : Array.isArray(content) ? content.map((c: { text?: string }) => c.text || "").join(" ") : "";
    if (!text.trim()) return null;
    const generated = allowGenerate && /generat/i.test(String(j?.mode || j?.source || ""));
    return { text: text.replace(/\s+/g, " ").trim(), credits: generated ? 2 : 1 };
  } catch (e) {
    console.warn("[learning] supadata failed", e instanceof Error ? e.message : e);
    return null;
  }
}

/** Title and picture for any page or post, from its Open Graph tags (free). */
export async function pageMeta(url: string): Promise<Meta & { description: string }> {
  try {
    const r = await get(url, { headers: { "user-agent": "Mozilla/5.0 (compatible; FileShareBot/1.0)", accept: "text/html" }, signal: AbortSignal.timeout(10_000) });
    const html = (await r.text()).slice(0, 400_000);
    const tag = (name: string) => {
      const m =
        html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]+content=["']([^"']*)["']`, "i")) ||
        html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${name}["']`, "i"));
      return m ? decode(m[1]) : "";
    };
    const title = tag("og:title") || decode(html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] || "");
    return { title: title.slice(0, 300), author: tag("og:site_name"), thumbnail: tag("og:image") || null, description: (tag("og:description") || tag("description")).slice(0, 2000) };
  } catch {
    return { title: "", author: "", thumbnail: null, description: "" };
  }
}

function decode(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .trim();
}

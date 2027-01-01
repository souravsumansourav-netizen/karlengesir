import type { LearningPlatform } from "./types";

/** The first link in shared text ("Check this out https://youtu.be/…"). */
export function firstUrl(text: string): string | null {
  const m = text.match(/https?:\/\/[^\s<>"')]+/i);
  return m ? m[0].replace(/[.,!?]+$/, "") : null;
}

/** YouTube picture / carousel posts (youtube.com/post/…, channel Community posts): nothing to transcribe. */
export function isPicturePost(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    const host = u.hostname.replace(/^(www\.|m\.)/, "");
    return host === "youtube.com" && (/^\/post\//.test(u.pathname) || (/\/community$/.test(u.pathname) && u.searchParams.has("lb")));
  } catch {
    return false;
  }
}

export function parseLink(raw: string): { url: string; platform: LearningPlatform; key: string; videoId: string | null } | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.replace(/^(www|m|mobile)\./, "");
  if (host === "youtu.be" || host.endsWith("youtube.com")) {
    let id = host === "youtu.be" ? u.pathname.slice(1) : u.searchParams.get("v");
    if (!id) {
      const m = u.pathname.match(/\/(?:shorts|embed|live|v)\/([\w-]{6,})/);
      id = m?.[1] ?? null;
    }
    if (id && /^[\w-]{6,20}$/.test(id)) return { url: `https://www.youtube.com/watch?v=${id}`, platform: "youtube", key: `yt:${id}`, videoId: id };
  }
  const clean = `${u.origin.replace(/\/\/(www|m|mobile)\./, "//")}${u.pathname.replace(/\/$/, "")}`;
  const platform: LearningPlatform =
    host.endsWith("instagram.com") ? "instagram" : host.endsWith("tiktok.com") ? "tiktok" : host === "x.com" || host.endsWith("twitter.com") ? "x" : "web";
  // Keep the query for plain pages (it can matter); drop it for social posts (tracking junk).
  const url = platform === "web" ? u.toString() : clean;
  return { url, platform, key: platform === "web" ? url : clean.toLowerCase(), videoId: null };
}

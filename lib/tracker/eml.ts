/**
 * Minimal .eml (RFC 5322 / MIME) reader for turning an Outlook email into a task.
 * Runs in the browser. Handles multipart bodies, base64 / quoted-printable,
 * charsets, RFC 2047 encoded subjects, and HTML-only emails.
 */

export interface ParsedEmail {
  subject: string;
  from: string;
  date: string | null; // ISO
  text: string;
}

interface Part {
  headers: Map<string, string>;
  body: string; // raw bytes as a binary (latin1) string
}

const bytesToBinary = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return s;
};
const binaryToBytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);

function decodeBytes(bytes: Uint8Array, charset = "utf-8"): string {
  try {
    return new TextDecoder(charset.trim().toLowerCase() || "utf-8").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

function splitPart(raw: string): Part {
  const m = /\r?\n\r?\n/.exec(raw);
  const head = m ? raw.slice(0, m.index) : raw;
  const body = m ? raw.slice(m.index + m[0].length) : "";
  const headers = new Map<string, string>();
  // Unfold continuation lines, then read "Name: value"
  for (const line of head.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i > 0) {
      const name = line.slice(0, i).trim().toLowerCase();
      if (!headers.has(name)) headers.set(name, line.slice(i + 1).trim());
    }
  }
  return { headers, body };
}

function headerParams(value: string): { value: string; params: Record<string, string> } {
  const [first, ...rest] = value.split(";");
  const params: Record<string, string> = {};
  for (const p of rest) {
    const i = p.indexOf("=");
    if (i > 0) params[p.slice(0, i).trim().toLowerCase()] = p.slice(i + 1).trim().replace(/^"|"$/g, "");
  }
  return { value: first.trim().toLowerCase(), params };
}

/** RFC 2047: =?charset?B|Q?text?= (adjacent words are joined). */
function decodeWords(value: string): string {
  const decoded = value.replace(/(=\?[^?]+\?[bBqQ]\?[^?]*\?=)\s+(?==\?)/g, "$1").replace(
    /=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g,
    (_m, charset: string, enc: string, text: string) => {
      const bin =
        enc.toUpperCase() === "B"
          ? (() => {
              try {
                return atob(text);
              } catch {
                return text;
              }
            })()
          : text.replace(/_/g, " ").replace(/=([0-9A-Fa-f]{2})/g, (_x, h: string) => String.fromCharCode(parseInt(h, 16)));
      return decodeBytes(binaryToBytes(bin), charset.split("*")[0]);
    }
  );
  // Raw UTF-8 in headers (common in Outlook exports)
  return /[\u0080-ÿ]/.test(decoded) && !/[^\u0000-ÿ]/.test(decoded)
    ? decodeBytes(binaryToBytes(decoded), "utf-8")
    : decoded;
}

function bodyText(part: Part): string {
  const enc = (part.headers.get("content-transfer-encoding") || "").toLowerCase();
  const charset = headerParams(part.headers.get("content-type") || "").params.charset || "utf-8";
  let bin = part.body;
  if (enc === "base64") {
    try {
      bin = atob(bin.replace(/[^A-Za-z0-9+/=]/g, ""));
    } catch {
      /* keep raw */
    }
  } else if (enc === "quoted-printable") {
    bin = bin.replace(/=\r?\n/g, "").replace(/=([0-9A-Fa-f]{2})/g, (_x, h: string) => String.fromCharCode(parseInt(h, 16)));
  }
  return decodeBytes(binaryToBytes(bin), charset);
}

/** Collect the best text/plain and text/html bodies, skipping attachments. */
function collect(part: Part, out: { plain?: string; html?: string }, depth = 0) {
  if (depth > 8) return;
  const ct = headerParams(part.headers.get("content-type") || "text/plain");
  const disposition = (part.headers.get("content-disposition") || "").toLowerCase();
  if (disposition.startsWith("attachment")) return;

  if (ct.value.startsWith("multipart/") && ct.params.boundary) {
    const b = ct.params.boundary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // Drop the epilogue after the closing delimiter, then split on "--boundary" lines.
    const closing = part.body.search(new RegExp(`(?:^|\\r?\\n)--${b}--`));
    const body = closing >= 0 ? part.body.slice(0, closing) : part.body;
    const pieces = body.split(new RegExp(`(?:^|\\r?\\n)--${b}[ \\t]*(?:\\r?\\n|$)`));
    for (const piece of pieces.slice(1)) {
      if (piece.trim()) collect(splitPart(piece), out, depth + 1);
    }
    return;
  }
  if (ct.value === "message/rfc822") {
    // Forwarded email as a part: only use it if nothing better was found
    const inner: { plain?: string; html?: string } = {};
    collect(splitPart(part.body), inner, depth + 1);
    out.plain ??= inner.plain;
    out.html ??= inner.html;
    return;
  }
  if (ct.value === "text/plain" && out.plain === undefined) out.plain = bodyText(part);
  else if (ct.value === "text/html" && out.html === undefined) out.html = bodyText(part);
}

function htmlToText(html: string): string {
  const marked = html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|h[1-6]|table|blockquote)>/gi, "\n\n")
    .replace(/<\/(div|tr|li)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ");
  if (typeof DOMParser !== "undefined") {
    return new DOMParser().parseFromString(marked, "text/html").body.textContent || "";
  }
  return marked
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/** Keep the newest message; the earlier thread stays in the attached original. */
function tidy(text: string): string {
  let t = text.replace(/\r\n?/g, "\n").replace(/ /g, " ");
  const cut = t.search(
    /\n\s*(-{2,}\s*Original Message\s*-{2,}|_{10,}\s*\n\s*From:|From:\s.+\n\s*Sent:\s.+|On .{6,120} wrote:\s*\n)/i
  );
  if (cut > 40) t = t.slice(0, cut);
  return t
    .split("\n")
    .map((l) => l.replace(/[ \t]+$/g, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 20000);
}

export class EmailFormatError extends Error {}

export async function parseEml(file: File): Promise<ParsedEmail> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    throw new EmailFormatError(
      "That's an Outlook .msg file. In Outlook, open the email and use File → Save As → “.eml”, or drag it from new Outlook."
    );
  }
  const raw = bytesToBinary(bytes);
  const root = splitPart(raw);
  if (!root.headers.has("subject") && !root.headers.has("from") && !root.headers.has("content-type")) {
    throw new EmailFormatError("This doesn't look like an email file (.eml).");
  }

  const found: { plain?: string; html?: string } = {};
  collect(root, found);
  const text = tidy(found.plain?.trim() ? found.plain : found.html ? htmlToText(found.html) : "");

  const dateRaw = root.headers.get("date");
  const date = dateRaw && !Number.isNaN(Date.parse(dateRaw)) ? new Date(dateRaw).toISOString() : null;

  return {
    subject: decodeWords(root.headers.get("subject") || "").replace(/^\s*((re|fw|fwd)\s*:\s*)+/i, "").trim(),
    from: decodeWords(root.headers.get("from") || "").replace(/\s+/g, " ").trim(),
    date,
    text,
  };
}

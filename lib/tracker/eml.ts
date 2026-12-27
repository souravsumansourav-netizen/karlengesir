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

interface Found {
  plain?: string;
  html?: string;
  /** Inline images by Content-ID, as data: URLs (for cid: references in the HTML). */
  cids?: Map<string, string>;
  attachments?: EmailAttachment[];
}

export interface EmailAttachment {
  name: string;
  size: number;
  type: string;
  /** Decodes the file on demand (to download or preview). */
  blob: () => Blob;
}

function partBytes(part: Part): Uint8Array {
  const enc = (part.headers.get("content-transfer-encoding") || "").toLowerCase();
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
  return binaryToBytes(bin);
}

function partName(part: Part): string {
  const disp = headerParams(part.headers.get("content-disposition") || "");
  const ct = headerParams(part.headers.get("content-type") || "");
  return decodeWords(disp.params.filename || disp.params["filename*"] || ct.params.name || "").replace(/^utf-8''/i, "");
}

function rawBase64(part: Part): string {
  return (part.headers.get("content-transfer-encoding") || "").toLowerCase() === "base64"
    ? part.body.replace(/[^A-Za-z0-9+/=]/g, "")
    : btoa(part.body.slice(0, 15 * 1024 * 1024));
}

/** Collect the best text/plain and text/html bodies; note attachments and inline images. */
function collect(part: Part, out: Found, depth = 0) {
  if (depth > 8) return;
  const ct = headerParams(part.headers.get("content-type") || "text/plain");
  const disposition = (part.headers.get("content-disposition") || "").toLowerCase();
  const cid = (part.headers.get("content-id") || "").replace(/^<|>$/g, "").trim();
  if (cid && ct.value.startsWith("image/") && out.cids) {
    try {
      out.cids.set(cid.toLowerCase(), `data:${ct.value};base64,${rawBase64(part)}`);
    } catch {
      /* skip unreadable image */
    }
    if (!disposition.startsWith("attachment")) return;
  }
  if (disposition.startsWith("attachment") || (!ct.value.startsWith("multipart/") && !ct.value.startsWith("text/") && ct.value !== "message/rfc822")) {
    const name = partName(part);
    if (out.attachments && name && !(cid && /^image\d*\.(png|jpe?g|gif)$/i.test(name))) {
      const b64 = (part.headers.get("content-transfer-encoding") || "").toLowerCase() === "base64";
      const type = ct.value || "application/octet-stream";
      out.attachments.push({
        name,
        size: b64 ? Math.floor((part.body.replace(/\s/g, "").length * 3) / 4) : part.body.length,
        type,
        blob: () => new Blob([partBytes(part) as BlobPart], { type }),
      });
    }
    return;
  }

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
    const inner: Found = { cids: out.cids, attachments: out.attachments };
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
    .replace(/<!--[\s\S]*?-->/g, "")
    // Source line breaks mean nothing in HTML: collapse them, then add our own below.
    .replace(/\s+/g, " ")
    // Table cells: flatten their inner paragraphs, separate cells with " | ".
    .replace(/<t([dh])\b[^>]*>([\s\S]*?)<\/t\1>/gi, (_m, _t, inner: string) =>
      `<span>${inner.replace(/<\/?(p|div|br)\b[^>]*>/gi, " ")}</span> | `
    )
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|h[1-6]|table|blockquote)>/gi, "\n\n")
    .replace(/<\/(div|tr|li)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ");
  const rows = (t: string) =>
    t
      .replace(/[ \t]{2,}/g, " ")
      .replace(/[ \t]*\|[ \t]*(?=\n|$)/g, "")
      .replace(/^[ \t]+/gm, "");
  if (typeof DOMParser !== "undefined") {
    return rows(new DOMParser().parseFromString(marked, "text/html").body.textContent || "");
  }
  return rows(marked)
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
  const QUOTE =
    /\n\s*(?:_{10,}\s*\n\s*From:|From:\s.+\n\s*(?:Sent|Date):\s.+|On .{6,120} wrote:\s*\n)|-{2,}\s*Original Message\s*-{2,}/i;
  const meaningful = (x: string) => x.replace(/(Sensitivity|Classification):.*/gi, "").trim();
  const cut = t.search(QUOTE);
  // Keep the newest message; the full thread stays in the attached original.
  // A short reply ("Please share numbers for both") means little on its own, so
  // then also keep the message it answers.
  if (cut > 0 && meaningful(t.slice(0, cut))) {
    const newest = t.slice(0, cut);
    if (meaningful(newest).length < 280) {
      const rest = t.slice(cut).replace(/^[\s_-]+/, "");
      // Skip that message's own From/Sent/To header block before looking for the next quote.
      const bodyAt = Math.max(0, rest.search(/\n\s*\n/));
      const next = rest.slice(bodyAt).search(QUOTE);
      const earlier = next >= 0 ? rest.slice(0, bodyAt + next) : rest;
      t = `${newest.trimEnd()}\n\n— Earlier in the thread —\n${earlier.slice(0, 6000)}`;
    } else {
      t = newest;
    }
  }
  t = t
    .replace(/<mailto:[^>\s]*>/gi, "") // "@Name<mailto:x@y>" → "@Name"
    .replace(/\[cid:[^\]]*\]/gi, "") // inline-image placeholders
    .replace(/^\s*(Sensitivity|Classification)\s*:\s*(Internal|Public|Confidential|Restricted|General)[^\n]*$/gim, "")
    .replace(/^\s*Get Outlook for (iOS|Android)\S*.*$/gim, "");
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

  const found: Found = {};
  collect(root, found);
  // Prefer the HTML body: Outlook's plain-text copy puts every table cell on its own line.
  const fromHtml = found.html ? htmlToText(found.html) : "";
  const text = tidy(fromHtml.trim() ? fromHtml : found.plain || "");

  const dateRaw = root.headers.get("date");
  const date = dateRaw && !Number.isNaN(Date.parse(dateRaw)) ? new Date(dateRaw).toISOString() : null;

  return {
    subject: decodeWords(root.headers.get("subject") || "").replace(/^\s*((re|fw|fwd)\s*:\s*)+/i, "").trim(),
    from: decodeWords(root.headers.get("from") || "").replace(/\s+/g, " ").trim(),
    date,
    text,
  };
}


export interface FullEmail {
  subject: string;
  from: string;
  to: string;
  cc: string;
  date: string | null;
  /** HTML body with inline (cid:) images resolved, or null for plain-text mail. */
  html: string | null;
  /** Plain-text body (untrimmed: whole thread). */
  text: string;
  attachments: EmailAttachment[];
}

/** Everything needed to show the original email as it was received. */
export async function readFullEmail(blob: Blob): Promise<FullEmail> {
  const raw = bytesToBinary(new Uint8Array(await blob.arrayBuffer()));
  const root = splitPart(raw);
  const found: Found = { cids: new Map(), attachments: [] };
  collect(root, found);
  let html = found.html ?? null;
  if (html && found.cids?.size) {
    html = html.replace(/cid:([^"'\s)>]+)/gi, (m, id: string) => found.cids!.get(decodeURIComponent(id).toLowerCase()) ?? m);
  }
  const dateRaw = root.headers.get("date");
  const h = (k: string) => decodeWords(root.headers.get(k) || "").replace(/\s+/g, " ").trim();
  return {
    subject: h("subject"),
    from: h("from"),
    to: h("to"),
    cc: h("cc"),
    date: dateRaw && !Number.isNaN(Date.parse(dateRaw)) ? new Date(dateRaw).toISOString() : null,
    html,
    text: (found.plain || (html ? htmlToText(html) : "")).replace(/\r\n?/g, "\n").trim(),
    attachments: found.attachments ?? [],
  };
}

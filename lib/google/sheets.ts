"use client";

/**
 * "Open in Google Sheets", entirely in the browser:
 *  1. Google Identity Services asks the user (once per hour) to let this app create files
 *     in their Google Drive. Scope drive.file: the app can only see files it created.
 *  2. We fetch the file from our own download route and upload it to the user's Drive with
 *     conversion to a Google Sheet.
 *  3. The new sheet opens in a tab.
 * No npm package and no Google code on the server.
 */

const SCOPE = "https://www.googleapis.com/auth/drive.file";
const GIS_SRC = "https://accounts.google.com/gsi/client";

type TokenResponse = { access_token?: string; expires_in?: number; error?: string; error_description?: string };
type TokenClient = { requestAccessToken: (o?: { prompt?: string }) => void };
type GoogleOAuth = {
  accounts: {
    oauth2: {
      initTokenClient: (cfg: {
        client_id: string;
        scope: string;
        callback: (r: TokenResponse) => void;
        error_callback?: (e: { type?: string; message?: string }) => void;
      }) => TokenClient;
    };
  };
};

const SHEET_EXT = /\.(csv|tsv|xlsx|xlsm|xls|ods)$/i;
const SHEET_MIME =
  /^(text\/(csv|tab-separated-values)|application\/(vnd\.ms-excel|vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet|vnd\.oasis\.opendocument\.spreadsheet))/i;

export function isSpreadsheet(name: string, mime?: string | null) {
  return SHEET_EXT.test(name) || (!!mime && SHEET_MIME.test(mime));
}

function sourceMime(name: string, mime?: string | null) {
  if (mime && SHEET_MIME.test(mime)) return mime;
  const ext = name.split(".").pop()?.toLowerCase();
  if (ext === "csv") return "text/csv";
  if (ext === "tsv") return "text/tab-separated-values";
  if (ext === "xls") return "application/vnd.ms-excel";
  if (ext === "ods") return "application/vnd.oasis.opendocument.spreadsheet";
  return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
}

// ---------------------------------------------------------------- setup (preloaded)

let clientIdPromise: Promise<string | null> | null = null;
export function getGoogleClientId(): Promise<string | null> {
  clientIdPromise ??= fetch("/api/google/config")
    .then((r) => (r.ok ? r.json() : { clientId: null }))
    .then((d: { clientId?: string | null }) => d.clientId || null)
    .catch(() => null);
  return clientIdPromise;
}

let gisPromise: Promise<GoogleOAuth> | null = null;
export function loadGoogleScript(): Promise<GoogleOAuth> {
  const w = window as unknown as { google?: GoogleOAuth };
  if (w.google?.accounts?.oauth2) return Promise.resolve(w.google);
  gisPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = GIS_SRC;
    s.async = true;
    s.onload = () => (w.google?.accounts?.oauth2 ? resolve(w.google) : reject(new Error("Google sign-in failed to load")));
    s.onerror = () => {
      gisPromise = null;
      reject(new Error("Couldn't reach Google. Check your connection or ad-blocker."));
    };
    document.head.appendChild(s);
  });
  return gisPromise;
}

// ---------------------------------------------------------------- access token

let token: { value: string; expires: number } | null = null;
let tokenClient: TokenClient | null = null;
let pending: { resolve: (t: string) => void; reject: (e: Error) => void } | null = null;
let granted = false;

export const hasFreshToken = () => !!token && Date.now() < token.expires - 60_000;

/**
 * Must be called straight from a click (Google's consent window is a popup).
 * Call loadGoogleScript()/getGoogleClientId() beforehand so nothing is awaited first.
 */
function requestToken(google: GoogleOAuth, clientId: string): Promise<string> {
  if (hasFreshToken()) return Promise.resolve(token!.value);
  tokenClient ??= google.accounts.oauth2.initTokenClient({
    client_id: clientId,
    scope: SCOPE,
    callback: (r) => {
      const p = pending;
      pending = null;
      if (!p) return;
      if (r.error || !r.access_token) return p.reject(new Error(r.error === "access_denied" ? "Google access wasn't allowed." : r.error_description || "Google sign-in failed."));
      granted = true;
      token = { value: r.access_token, expires: Date.now() + (r.expires_in ?? 3600) * 1000 };
      p.resolve(r.access_token);
    },
    error_callback: (e) => {
      const p = pending;
      pending = null;
      p?.reject(new Error(e.type === "popup_closed" ? "Google sign-in was closed." : e.type === "popup_failed_to_open" ? "Allow pop-ups for this site to sign in with Google." : e.message || "Google sign-in failed."));
    },
  });
  return new Promise((resolve, reject) => {
    pending?.reject(new Error("Cancelled"));
    pending = { resolve, reject };
    tokenClient!.requestAccessToken({ prompt: granted ? "" : undefined });
  });
}

// ---------------------------------------------------------------- upload

/** Google's own limit for files converted to Google Sheets. */
const SHEETS_IMPORT_MAX = 100 * 1024 * 1024;
/** Chunk size for resumable uploads (must be a multiple of 256 KB). */
const CHUNK = 16 * 1024 * 1024;

async function googleError(res: Response, fallback: string): Promise<Error> {
  if (res.status === 401) {
    token = null;
    return new Error("Google sign-in expired. Click again.");
  }
  const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
  const msg = body?.error?.message || "";
  if (/too large|cell|limit/i.test(msg)) {
    return new Error("Google Sheets can't open a sheet this big (its limit is 10 million cells). Download it instead.");
  }
  return new Error(msg || fallback);
}

/**
 * Resumable upload: Drive's quick "multipart" upload only accepts files up to 5 MB, so
 * anything bigger goes up in 16 MB chunks. Each chunk is retried once on a network error.
 */
async function uploadResumable(
  file: Blob,
  meta: { name: string; mimeType: string },
  contentType: string,
  accessToken: string
): Promise<{ id: string; webViewLink?: string }> {
  if (file.size > SHEETS_IMPORT_MAX) {
    throw new Error(`Google Sheets only opens files up to 100 MB; this one is ${Math.round(file.size / 1048576)} MB. Download it instead.`);
  }
  const start = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,webViewLink", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": contentType,
      "X-Upload-Content-Length": String(file.size),
    },
    body: JSON.stringify(meta),
  });
  if (!start.ok) throw await googleError(start, "Google Drive refused the file.");
  const session = start.headers.get("Location");
  if (!session) throw new Error("Google Drive didn't start the upload.");

  let offset = 0;
  for (;;) {
    const end = Math.min(offset + CHUNK, file.size);
    const put = (): Promise<Response> =>
      fetch(session, {
        method: "PUT",
        headers: { "Content-Range": file.size ? `bytes ${offset}-${end - 1}/${file.size}` : "bytes */0" },
        body: file.slice(offset, end),
      });
    const res = await put().catch(() => put());
    if (res.status === 308) {
      // Chunk stored; Google says how far it got.
      const range = res.headers.get("Range");
      offset = range ? Number(range.split("-")[1]) + 1 : end;
      continue;
    }
    if (!res.ok) throw await googleError(res, "Google Drive couldn't convert the file.");
    return (await res.json()) as { id: string; webViewLink?: string };
  }
}

// ---------------------------------------------------------------- open

export interface SheetSource {
  /** Our own URL that returns the file bytes. */
  url: string;
  name: string;
  mime?: string | null;
  /** Size in bytes, if known: too-big files are refused before reading them from storage. */
  size?: number | null;
}

/**
 * Returns the Google Sheets URL. `tab` is a window opened synchronously in the click
 * (only possible when a token is already cached); it's pointed at the sheet when ready.
 */
export async function openInGoogleSheets(
  src: SheetSource,
  google: GoogleOAuth,
  clientId: string,
  tab: Window | null
): Promise<string> {
  try {
    if (src.size && src.size > SHEETS_IMPORT_MAX) {
      throw new Error(`Google Sheets only opens files up to 100 MB; this one is ${Math.round(src.size / 1048576)} MB. Download it instead.`);
    }
    const tokenPromise = requestToken(google, clientId);
    const fileRes = await fetch(src.url);
    if (!fileRes.ok) {
      const body = (await fileRes.json().catch(() => null)) as { error?: string } | null;
      throw new Error(body?.error || "Couldn't read the file.");
    }
    const bytes = await fileRes.blob();
    const accessToken = await tokenPromise;

    const meta = { name: src.name.replace(/\.[^.]+$/, ""), mimeType: "application/vnd.google-apps.spreadsheet" };
    const { id, webViewLink } = await uploadResumable(bytes, meta, sourceMime(src.name, src.mime), accessToken);
    const link = webViewLink || `https://docs.google.com/spreadsheets/d/${id}/edit`;
    if (tab && !tab.closed) tab.location.href = link;
    return link;
  } catch (err) {
    if (tab && !tab.closed) tab.close();
    throw err;
  }
}

"use client";

import type { DriveItem } from "./types";

const PARALLEL_PARTS = 3;
const PART_RETRIES = 3;

export interface UploadProgress {
  loaded: number;
  total: number;
  phase: "preparing" | "uploading" | "finalizing";
}

class CancelledError extends Error {
  constructor() {
    super("Upload cancelled");
  }
}

async function jsonOrThrow(res: Response) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

/** PUT/POST with upload progress. Resolves with status + ETag; rejects only on network error/abort. */
function send(
  method: "PUT" | "POST",
  url: string,
  body: Blob | FormData,
  onProgress: (loaded: number) => void,
  signal: AbortSignal,
  contentType?: string
): Promise<{ status: number; etag: string | null; text: string }> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new CancelledError());
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    if (contentType) xhr.setRequestHeader("Content-Type", contentType);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded);
    xhr.onload = () =>
      resolve({ status: xhr.status, etag: xhr.getResponseHeader("ETag"), text: xhr.responseText });
    xhr.onerror = () => reject(new Error("network"));
    xhr.onabort = () => reject(new CancelledError());
    signal.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(body);
  });
}

/**
 * Upload one file into a Drive folder (parentId null = My Drive).
 * Tries B2 directly; if the browser can't reach B2 it falls back to the server,
 * which only ever handles ≤10 MB at a time.
 */
export async function uploadToDrive(
  file: File,
  parentId: string | null,
  onProgress: (p: UploadProgress) => void,
  signal: AbortSignal
): Promise<DriveItem> {
  const total = file.size;
  const mimeType = file.type || "application/octet-stream";
  onProgress({ loaded: 0, total, phase: "preparing" });

  const init = await jsonOrThrow(
    await fetch("/api/drive/upload/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: file.name, size: file.size, mimeType, parentId }),
      signal,
    })
  );
  const storageKey: string = init.storageKey;
  let uploadId: string | undefined;
  let parts: { partNumber: number; etag: string }[] | undefined;

  try {
    if (init.mode === "single") {
      let ok = false;
      try {
        const r = await send("PUT", init.uploadUrl, file, (l) => onProgress({ loaded: l, total, phase: "uploading" }), signal, mimeType);
        ok = r.status >= 200 && r.status < 300;
      } catch (e) {
        if (e instanceof CancelledError) throw e;
      }
      if (!ok) {
        // Direct upload blocked → send through our server
        const fd = new FormData();
        fd.append("file", file);
        fd.append("storageKey", storageKey);
        if (parentId) fd.append("parentId", parentId);
        const r = await send("POST", "/api/drive/upload/small", fd, (l) => onProgress({ loaded: Math.min(l, total), total, phase: "uploading" }), signal);
        if (r.status < 200 || r.status >= 300) {
          let msg = "Upload failed";
          try {
            msg = JSON.parse(r.text).error || msg;
          } catch {
            /* ignore */
          }
          throw new Error(msg);
        }
      }
    } else {
      uploadId = init.uploadId;
      const partSize: number = init.partSize;
      const urls: { partNumber: number; url: string }[] = init.parts;
      const loadedPerPart = new Array(urls.length).fill(0);
      const report = () =>
        onProgress({ loaded: Math.min(total, loadedPerPart.reduce((a, b) => a + b, 0)), total, phase: "uploading" });
      let directBlocked = false;
      const done: { partNumber: number; etag: string }[] = [];
      let next = 0;

      const uploadPart = async (p: { partNumber: number; url: string }) => {
        const idx = p.partNumber - 1;
        const chunk = file.slice(idx * partSize, Math.min(total, (idx + 1) * partSize));
        let lastErr: Error | null = null;

        for (let attempt = 1; attempt <= PART_RETRIES; attempt++) {
          if (signal.aborted) throw new CancelledError();
          const track = (l: number) => {
            loadedPerPart[idx] = l;
            report();
          };
          try {
            if (!directBlocked) {
              try {
                const r = await send("PUT", p.url, chunk, track, signal);
                if (r.status >= 200 && r.status < 300 && r.etag) {
                  done.push({ partNumber: p.partNumber, etag: r.etag.replace(/^"|"$/g, "") });
                  loadedPerPart[idx] = chunk.size;
                  report();
                  return;
                }
              } catch (e) {
                if (e instanceof CancelledError) throw e;
                directBlocked = true;
              }
            }
            const fd = new FormData();
            fd.append("chunk", chunk);
            fd.append("key", storageKey);
            fd.append("uploadId", uploadId as string);
            fd.append("partNumber", String(p.partNumber));
            fd.append("storageProvider", "b2");
            const r = await send("POST", "/api/upload/proxy-part", fd, (l) => track(Math.min(l, chunk.size)), signal);
            const data = JSON.parse(r.text || "{}");
            if (r.status >= 200 && r.status < 300 && data.etag) {
              done.push({ partNumber: p.partNumber, etag: data.etag });
              loadedPerPart[idx] = chunk.size;
              report();
              return;
            }
            throw new Error(data.error || `Part ${p.partNumber} failed`);
          } catch (e) {
            if (e instanceof CancelledError) throw e;
            lastErr = e instanceof Error ? e : new Error(String(e));
            loadedPerPart[idx] = 0;
            await new Promise((r) => setTimeout(r, 800 * attempt));
          }
        }
        throw lastErr || new Error(`Part ${p.partNumber} failed`);
      };

      const worker = async () => {
        while (next < urls.length) {
          const p = urls[next++];
          await uploadPart(p);
        }
      };
      await Promise.all(Array.from({ length: Math.min(PARALLEL_PARTS, urls.length) }, worker));
      parts = done;
    }

    onProgress({ loaded: total, total, phase: "finalizing" });
    const result = await jsonOrThrow(
      await fetch("/api/drive/upload/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storageKey, uploadId, parts, name: file.name, size: file.size, mimeType, parentId }),
      })
    );
    return result.item as DriveItem;
  } catch (err) {
    if (uploadId) {
      fetch("/api/upload/abort", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: storageKey, uploadId }),
        keepalive: true,
      }).catch(() => {});
    }
    if (err instanceof CancelledError || signal.aborted) throw new Error("Upload cancelled");
    throw err;
  }
}

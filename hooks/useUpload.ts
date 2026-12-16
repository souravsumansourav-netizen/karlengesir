"use client";

import { useCallback, useRef, useState } from "react";
import { v4 as uuidv4 } from "uuid";
import {
  MAX_FILE_SIZE_BYTES,
  MAX_FILE_SIZE_MB,
  MAX_PARALLEL_UPLOADS,
  MAX_PART_RETRIES,
  ANON_UPLOADER_DEFAULT,
} from "@/lib/constants";
import { formatBytes } from "@/lib/utils";
import type { SubjectRow } from "@/lib/database.types";

export interface FileToUpload {
  id: string;
  file: File;
  progress: number;
  bytesUploaded: number;
  status: "pending" | "uploading" | "done" | "error" | "cancelled";
  error?: string;
  storageKey?: string;
  uploadId?: string;
  abortController?: AbortController;
}

interface UseUploadOptions {
  subjects: SubjectRow[];
  onNewSubject?: (s: SubjectRow) => void;
  onAllComplete?: () => void;
  onError?: (error: string) => void;
}

interface CompletedPart {
  partNumber: number;
  etag: string;
}

/** PUT/POST with byte-level upload progress (fetch can't report upload progress). */
function sendWithProgress(
  method: "PUT" | "POST",
  url: string,
  body: Blob | FormData,
  onProgress: (loaded: number) => void,
  signal: AbortSignal
): Promise<{ status: number; etag: string | null; text: string }> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error("Upload cancelled by user"));
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded);
    };
    xhr.onload = () => resolve({ status: xhr.status, etag: xhr.getResponseHeader("ETag"), text: xhr.responseText });
    xhr.onerror = () => reject(new Error("network"));
    xhr.onabort = () => reject(new Error("Upload cancelled by user"));
    signal.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(body);
  });
}

export function useUpload({ onNewSubject, onAllComplete, onError }: UseUploadOptions) {
  const [files, setFiles] = useState<FileToUpload[]>([]);
  const [uploaderName, setUploaderName] = useState(ANON_UPLOADER_DEFAULT);
  const [description, setDescription] = useState("");
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>("");
  const [newSubjectName, setNewSubjectName] = useState("");
  const [isCreatingSubject, setIsCreatingSubject] = useState(false);
  const [isUploading, setIsUploading] = useState(false);

  // Keep ref to latest files for cancellation / cleanup
  const filesRef = useRef<FileToUpload[]>([]);
  filesRef.current = files;

  const updateFile = useCallback((id: string, patch: Partial<FileToUpload>) => {
    setFiles((prev) =>
      prev.map((f) => (f.id === id ? { ...f, ...patch } : f))
    );
  }, []);

  const addFiles = useCallback((incoming: File[]) => {
    const newEntries: FileToUpload[] = incoming.map((f) => {
      // Validate file size limit
      if (f.size > MAX_FILE_SIZE_BYTES) {
        return {
          id: uuidv4(),
          file: f,
          progress: 0,
          bytesUploaded: 0,
          status: "error",
          error: `File exceeds the ${formatBytes(MAX_FILE_SIZE_BYTES)} (${MAX_FILE_SIZE_MB} MB) limit`,
        };
      }
      return {
        id: uuidv4(),
        file: f,
        progress: 0,
        bytesUploaded: 0,
        status: "pending",
      };
    });
    setFiles((prev) => [...prev, ...newEntries]);
  }, []);

  const removeFile = useCallback((id: string) => {
    setFiles((prev) => prev.filter((f) => f.id !== id));
  }, []);

  const clearDone = useCallback(() => {
    setFiles((prev) => prev.filter((f) => f.status !== "done"));
  }, []);

  // Cancel an active or pending upload
  const cancelUpload = useCallback(async (id: string) => {
    const entry = filesRef.current.find((f) => f.id === id);
    if (!entry) return;

    // Abort active HTTP network requests
    if (entry.abortController) {
      entry.abortController.abort();
    }

    updateFile(id, { status: "cancelled", progress: 0 });

    // If a multipart upload was initiated on Backblaze B2, call /api/upload/abort
    if (entry.uploadId && entry.storageKey) {
      try {
        await fetch("/api/upload/abort", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            key: entry.storageKey,
            uploadId: entry.uploadId,
          }),
          keepalive: true,
        });
      } catch (err) {
        console.warn("Failed to abort multipart upload on server:", err);
      }
    }
  }, [updateFile]);

  // Fallback: upload file via server proxy when direct B2 access is blocked by client network/ISP/adblocker
  const uploadViaServerProxy = async (
    entry: FileToUpload,
    fileId: string,
    storageKey: string,
    storageProvider: string,
    subjectId: string | null,
    controller: AbortController
  ) => {
    const formData = new FormData();
    formData.append("file", entry.file);
    formData.append("fileId", fileId);
    formData.append("storageKey", storageKey);
    formData.append("storageProvider", storageProvider);
    formData.append("fileName", entry.file.name);
    formData.append("sizeBytes", String(entry.file.size));
    formData.append("mimeType", entry.file.type || "application/octet-stream");
    if (subjectId) formData.append("subjectId", subjectId);
    if (uploaderName) formData.append("uploaderName", uploaderName);
    if (description) formData.append("description", description);

    await new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/upload/proxy");

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          const percent = Math.min(99, Math.round((e.loaded / e.total) * 100));
          updateFile(entry.id, {
            progress: percent,
            bytesUploaded: e.loaded,
          });
        }
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve();
        } else {
          try {
            const err = JSON.parse(xhr.responseText);
            reject(new Error(err.error || `Proxy upload failed with status ${xhr.status}`));
          } catch {
            reject(new Error(`Proxy upload failed with status ${xhr.status}`));
          }
        }
      };

      xhr.onerror = () => reject(new Error("Network error during server proxy upload"));
      xhr.onabort = () => reject(new Error("Upload cancelled by user"));

      controller.signal.addEventListener("abort", () => {
        xhr.abort();
      });

      xhr.send(formData);
    });

    updateFile(entry.id, { status: "done", progress: 100, bytesUploaded: entry.file.size });
  };

  // Upload single file via PUT with live progress; automatically falls back to server proxy if B2 is blocked
  const uploadSingle = async (
    entry: FileToUpload,
    uploadUrl: string,
    fileId: string,
    storageKey: string,
    storageProvider: string,
    subjectId: string | null,
    controller: AbortController
  ) => {
    let uploadedViaProxy = false;

    await new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", uploadUrl);
      xhr.setRequestHeader("Content-Type", entry.file.type || "application/octet-stream");

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          const percent = Math.min(98, Math.round((e.loaded / e.total) * 100));
          updateFile(entry.id, {
            progress: percent,
            bytesUploaded: e.loaded,
          });
        }
      };

      const handleFallback = async () => {
        console.warn("Direct B2 upload failed/blocked, falling back to server proxy upload...");
        try {
          await uploadViaServerProxy(
            entry,
            fileId,
            storageKey,
            storageProvider,
            subjectId,
            controller
          );
          uploadedViaProxy = true;
          resolve();
        } catch (proxyErr: unknown) {
          console.error("Direct B2 and server proxy uploads both failed:", proxyErr);
          const detail = proxyErr instanceof Error ? proxyErr.message : String(proxyErr);
          reject(new Error(`Upload failed: ${detail}`));
        }
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve();
        } else {
          // If direct upload to B2 returns non-2xx status, attempt server proxy upload
          handleFallback();
        }
      };

      xhr.onerror = async () => {
        // Attempt quick fetch fallback first
        try {
          const res = await fetch(uploadUrl, {
            method: "PUT",
            headers: {
              "Content-Type": entry.file.type || "application/octet-stream",
            },
            body: entry.file,
            signal: controller.signal,
          });

          if (res.ok) {
            updateFile(entry.id, { progress: 99 });
            resolve();
            return;
          }
        } catch {
          // Direct fetch failed (likely ISP DNS block on B2 or ad-blocker)
        }

        // Direct B2 connection is blocked on client's network/browser.
        // Fall back seamlessly to server proxy upload:
        await handleFallback();
      };

      xhr.onabort = () => reject(new Error("Upload cancelled by user"));

      controller.signal.addEventListener("abort", () => {
        xhr.abort();
      });

      xhr.send(entry.file);
    });

    // If file was uploaded via server proxy, database record is already inserted!
    if (uploadedViaProxy) {
      return;
    }

    // Notify backend to insert row into Supabase database (for direct B2 upload)
    const completeRes = await fetch("/api/upload/complete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fileId,
        storageKey,
        storageProvider,
        fileName: entry.file.name,
        sizeBytes: entry.file.size,
        mimeType: entry.file.type || null,
        subjectId,
        uploaderName,
        description,
        mode: "single",
      }),
    });

    if (!completeRes.ok) {
      const errData = await completeRes.json().catch(() => ({}));
      throw new Error(errData.error || "Failed to record upload in database");
    }

    updateFile(entry.id, { status: "done", progress: 100, bytesUploaded: entry.file.size });
  };

  // Upload multipart file with concurrent workers, retries, and ETag capture
  const uploadMultipart = async (
    entry: FileToUpload,
    uploadId: string,
    fileId: string,
    storageKey: string,
    storageProvider: string,
    subjectId: string | null,
    partSize: number,
    presignedParts: { partNumber: number; url: string }[],
    controller: AbortController
  ) => {
    const totalParts = presignedParts.length;
    const completedParts: CompletedPart[] = [];
    const partBytesUploaded = new Array(totalParts).fill(0);

    // Live progress: count bytes of every part as they are sent, not only finished parts.
    let lastReport = 0;
    const reportProgress = (force = false) => {
      const now = Date.now();
      if (!force && now - lastReport < 120) return; // ~8 updates a second is plenty
      lastReport = now;
      const totalBytesUploaded = Math.min(entry.file.size, partBytesUploaded.reduce((a, b) => a + b, 0));
      updateFile(entry.id, {
        progress: Math.min(98, Math.round((totalBytesUploaded / entry.file.size) * 100)),
        bytesUploaded: totalBytesUploaded,
      });
    };

    // Queue of part indexes to process
    let currentPartIndex = 0;
    // If direct B2 connection fails on any part (ISP block, ad-blocker, etc.), switch all parts to server proxy
    let directBlocked = false;

    const uploadPartWithRetry = async (part: { partNumber: number; url: string }) => {
      const partIdx = part.partNumber - 1;
      const start = partIdx * partSize;
      const end = Math.min(start + partSize, entry.file.size);
      const chunk = entry.file.slice(start, end);

      let lastError: Error | null = null;

      for (let attempt = 1; attempt <= MAX_PART_RETRIES; attempt++) {
        if (controller.signal.aborted) {
          throw new Error("Upload cancelled by user");
        }

        let cleanEtag: string | null = null;

        // Try direct B2 PUT first if not previously blocked
        const track = (loaded: number) => {
          partBytesUploaded[partIdx] = Math.min(loaded, chunk.size);
          reportProgress();
        };

        if (!directBlocked) {
          try {
            const res = await sendWithProgress("PUT", part.url, chunk, track, controller.signal);

            if (res.status >= 200 && res.status < 300) {
              if (res.etag) {
                cleanEtag = res.etag.replace(/^"|"$/g, "");
              }
            } else {
              console.warn(`Direct B2 upload for part ${part.partNumber} returned status ${res.status}`);
            }
          } catch (directErr) {
            if (controller.signal.aborted) throw directErr;
            console.warn(
              `Direct B2 upload for part ${part.partNumber} failed (network/adblock/ISP). Switching all parts to server proxy...`
            );
            directBlocked = true;
          }
        }

        // If direct upload didn't produce an ETag (or was blocked), use server proxy fallback
        if (!cleanEtag) {
          try {
            const formData = new FormData();
            formData.append("chunk", chunk);
            formData.append("key", storageKey);
            formData.append("uploadId", uploadId);
            formData.append("partNumber", String(part.partNumber));
            formData.append("storageProvider", storageProvider);

            partBytesUploaded[partIdx] = 0; // restart this part's count on the proxy route
            const proxyRes = await sendWithProgress("POST", "/api/upload/proxy-part", formData, track, controller.signal);
            let proxyData: { etag?: string; error?: string } = {};
            try {
              proxyData = JSON.parse(proxyRes.text || "{}");
            } catch {
              // non-JSON error page
            }
            if (proxyRes.status < 200 || proxyRes.status >= 300) {
              throw new Error(proxyData.error || `Proxy part upload failed with status ${proxyRes.status}`);
            }
            cleanEtag = proxyData.etag ?? null;
          } catch (proxyErr: unknown) {
            lastError = proxyErr instanceof Error ? proxyErr : new Error(String(proxyErr));
            if (controller.signal.aborted) throw lastError;

            if (attempt < MAX_PART_RETRIES) {
              const delay = 1000 * Math.pow(2, attempt - 1);
              await new Promise((r) => setTimeout(r, delay));
              continue;
            }
          }
        }

        if (cleanEtag) {
          completedParts.push({
            partNumber: part.partNumber,
            etag: cleanEtag,
          });

          partBytesUploaded[partIdx] = chunk.size;
          reportProgress(true);

          return; // Success
        }
      }

      throw lastError || new Error(`Part ${part.partNumber} failed after ${MAX_PART_RETRIES} retries`);
    };

    // Worker pool running up to MAX_PARALLEL_UPLOADS (3) parts in parallel
    const worker = async () => {
      while (currentPartIndex < presignedParts.length) {
        if (controller.signal.aborted) break;
        const partToUpload = presignedParts[currentPartIndex++];
        await uploadPartWithRetry(partToUpload);
      }
    };

    const workers = Array.from(
      { length: Math.min(MAX_PARALLEL_UPLOADS, presignedParts.length) },
      () => worker()
    );

    await Promise.all(workers);

    if (controller.signal.aborted) {
      throw new Error("Upload cancelled by user");
    }

    // Call CompleteMultipartUpload on server
    const completeRes = await fetch("/api/upload/complete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fileId,
        storageKey,
        storageProvider,
        fileName: entry.file.name,
        sizeBytes: entry.file.size,
        mimeType: entry.file.type || null,
        subjectId,
        uploaderName,
        description,
        mode: "multipart",
        uploadId,
        parts: completedParts,
      }),
    });

    if (!completeRes.ok) {
      const errData = await completeRes.json().catch(() => ({}));
      throw new Error(errData.error || "Failed to finalize multipart upload");
    }

    updateFile(entry.id, { status: "done", progress: 100, bytesUploaded: entry.file.size });
  };

  // Start processing all pending uploads
  const startUpload = async () => {
    const pendingFiles = files.filter((f) => f.status === "pending");
    if (pendingFiles.length === 0) return;

    setIsUploading(true);

    for (const entry of pendingFiles) {
      const controller = new AbortController();
      updateFile(entry.id, {
        status: "uploading",
        progress: 0,
        bytesUploaded: 0,
        abortController: controller,
      });

      try {
        // Step 1: Call /api/upload/init to validate size, quota, subject and get presigned URL(s)
        const initRes = await fetch("/api/upload/init", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileName: entry.file.name,
            sizeBytes: entry.file.size,
            mimeType: entry.file.type || "application/octet-stream",
            subjectId: selectedSubjectId || null,
            newSubjectName: isCreatingSubject ? newSubjectName.trim() : null,
          }),
        });

        const initData = await initRes.json();
        if (!initRes.ok) {
          throw new Error(initData.error || `Initialization failed with status ${initRes.status}`);
        }

        const {
          fileId,
          storageKey,
          storageProvider,
          subjectId: resolvedSubjectId,
          mode,
          uploadUrl,
          uploadId,
          partSize,
          parts,
        } = initData;

        updateFile(entry.id, { storageKey, uploadId });

        // If a new subject was created on the fly, notify parent
        if (isCreatingSubject && resolvedSubjectId && onNewSubject) {
          onNewSubject({
            id: resolvedSubjectId,
            name: newSubjectName.trim(),
            slug: resolvedSubjectId,
            created_at: new Date().toISOString(),
          });
        }

        // Step 2: Upload directly to Backblaze B2
        if (mode === "single") {
          await uploadSingle(
            entry,
            uploadUrl,
            fileId,
            storageKey,
            storageProvider,
            resolvedSubjectId,
            controller
          );
        } else if (mode === "multipart") {
          await uploadMultipart(
            entry,
            uploadId,
            fileId,
            storageKey,
            storageProvider,
            resolvedSubjectId,
            partSize,
            parts,
            controller
          );
        }
      } catch (err: unknown) {
        if (controller.signal.aborted) {
          updateFile(entry.id, { status: "cancelled", error: "Upload cancelled" });
        } else {
          const message = err instanceof Error ? err.message : String(err);
          updateFile(entry.id, { status: "error", error: message });
        }
      }
    }

    setIsUploading(false);
    const finalFiles = filesRef.current;
    const hasErrors = finalFiles.some((f) => f.status === "error");
    const anyDone = finalFiles.some((f) => f.status === "done");

    if (hasErrors) {
      const firstError = finalFiles.find((f) => f.status === "error");
      onError?.(firstError?.error || "Upload failed for one or more files.");
    } else if (anyDone) {
      onAllComplete?.();
    }
  };

  return {
    files,
    addFiles,
    removeFile,
    clearDone,
    cancelUpload,
    uploaderName,
    setUploaderName,
    description,
    setDescription,
    selectedSubjectId,
    setSelectedSubjectId,
    newSubjectName,
    setNewSubjectName,
    isCreatingSubject,
    setIsCreatingSubject,
    isUploading,
    startUpload,
  };
}

"use client";

import { useState, type CSSProperties } from "react";
import { formatBytes, getFileCategory } from "@/lib/utils";
import { FileIcon } from "./FileIcon";
import { FilePreviewModal } from "./FilePreviewModal";
import { OpenInSheetsButton } from "./OpenInSheetsButton";
import type { FileRow, SubjectRow } from "@/lib/database.types";
import { createClient } from "@/lib/supabase/client";
import toast from "react-hot-toast";
import { askKind, MAX_READ_BYTES } from "@/lib/ai/extract";

/** Glow colours per file type — same idea as the Notes cards. */
const GLOWS: Record<string, [string, string]> = {
  image: ["#64d2ff", "#0a84ff"],
  video: ["#bf5af2", "#5e5ce6"],
  audio: ["#ff6482", "#ff375f"],
  pdf: ["#ff9f0a", "#ff453a"],
  document: ["#64d2ff", "#5e5ce6"],
  spreadsheet: ["#30d158", "#b4e86b"],
  presentation: ["#ffb340", "#ff6482"],
  archive: ["#ffd60a", "#ff9f0a"],
  text: ["#a0a0ff", "#64d2ff"],
  other: ["#bf5af2", "#64d2ff"],
};

const fileDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

const extOf = (name: string) => {
  const i = name.lastIndexOf(".");
  return i > 0 && name.length - i <= 6 ? name.slice(i + 1).toUpperCase() : "";
};

const IconDownload = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 4v11M7 10.5l5 5 5-5M5 19.5h14" />
  </svg>
);
const IconEye = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);
const IconTrash = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4.5 7h15M9.5 7V5.2c0-.7.5-1.2 1.2-1.2h2.6c.7 0 1.2.5 1.2 1.2V7M6.5 7l.8 11.3c.1 1 .9 1.7 1.9 1.7h5.6c1 0 1.8-.7 1.9-1.7L17.5 7" />
  </svg>
);

interface FileCardProps {
  file: FileRow & { subjects: SubjectRow | null };
  isAdmin: boolean;
  onDeleted: (id: string) => void;
  view: "grid" | "list";
  /** Open Ask AI about this file (shown for sheets, PDF, Word and text files). */
  onAsk?: (file: FileRow) => void;
}

export function FileCard({ file, isAdmin, onDeleted, view, onAsk }: FileCardProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [downloadCount, setDownloadCount] = useState(file.download_count);

  const category = getFileCategory(file.mime_type);
  const canPreview = ["image", "pdf", "audio", "video"].includes(category);
  const canAsk = !!onAsk && !!askKind(file.file_name, file.mime_type || "") && file.size_bytes <= MAX_READ_BYTES;
  const downloadUrl = `/api/download/${file.id}`;
  const previewThumbnailUrl = `/api/preview/${file.id}`;

  const handleDownloadClick = () => {
    // Optimistically increment download count in UI
    setDownloadCount((prev) => prev + 1);
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      const supabase = createClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();

      const headers: Record<string, string> = {};
      if (session?.access_token) {
        headers["Authorization"] = `Bearer ${session.access_token}`;
      }

      const res = await fetch(`/api/files/${file.id}`, {
        method: "DELETE",
        headers,
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        throw new Error(data.error || `Delete failed with status ${res.status}`);
      }

      toast.success(data.message || "File deleted successfully");
      onDeleted(file.id);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to delete file";
      toast.error(message);
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  if (view === "list") {
    return (
      <>
        <div className="file-list-row">
          <FileIcon mimeType={file.mime_type} className="file-list-row__icon" />
          <div className="file-list-row__main">
            <span className="file-list-row__name">{file.file_name}</span>
            <span className="file-list-row__meta">
              {file.subjects?.name ?? "General"} · {formatBytes(file.size_bytes)} ·{" "}
              {new Date(file.created_at).toLocaleDateString()} · by {file.uploader_name} ·{" "}
              {downloadCount} {downloadCount === 1 ? "download" : "downloads"}
            </span>
            {file.description && (
              <span className="file-list-row__desc">{file.description}</span>
            )}
          </div>
          <div className="file-list-row__actions">
            {canPreview && (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setPreviewOpen(true)}
              >
                👁 Preview
              </button>
            )}
            <a
              href={downloadUrl}
              className="btn btn--primary btn--sm"
              onClick={handleDownloadClick}
              title={`Download ${file.file_name}`}
            >
              ↓ Download
            </a>
            <OpenInSheetsButton url={downloadUrl} name={file.file_name} mime={file.mime_type} size={file.size_bytes} />
            {canAsk && (
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => onAsk!(file)} title="Ask AI about this file">
                ✦ Ask
              </button>
            )}
            {isAdmin && !confirmDelete && (
              <button
                type="button"
                className="btn btn--danger btn--sm"
                onClick={() => setConfirmDelete(true)}
                title="Delete file (Admin only)"
              >
                Delete
              </button>
            )}
            {isAdmin && confirmDelete && (
              <div style={{ display: "flex", gap: "0.25rem" }}>
                <button
                  type="button"
                  className="btn btn--danger btn--sm"
                  disabled={deleting}
                  onClick={handleDelete}
                >
                  {deleting ? "…" : "Confirm"}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => setConfirmDelete(false)}
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </div>

        {previewOpen && (
          <FilePreviewModal file={file} onClose={() => setPreviewOpen(false)} />
        )}
      </>
    );
  }

  // Grid view — a frosted card in the Notes card style, tinted by file type
  const glow = GLOWS[category] ?? GLOWS.other;
  const openPreview = () => canPreview && setPreviewOpen(true);
  return (
    <>
      <article className="fc" style={{ "--fc-a": glow[0], "--fc-b": glow[1] } as CSSProperties}>
        <header className="fc__head">
          <span className="fc__eyebrow">
            <span className="fc__subject">{file.subjects?.name ?? "General"}</span>
            <span aria-hidden="true">·</span>
            <span>{fileDate(file.created_at)}</span>
          </span>
          <h3 className="fc__title" title={file.file_name}>
            <span className="fc__title-text">{file.file_name}</span>
            <span className="fc__dot" aria-hidden="true" />
          </h3>
        </header>

        {/* Thumbnail / icon tile — opens the preview when the file can be previewed */}
        <div
          className={`fc__thumb ${canPreview ? "fc__thumb--clickable" : ""}`}
          onClick={openPreview}
          role={canPreview ? "button" : undefined}
          tabIndex={canPreview ? 0 : undefined}
          aria-label={canPreview ? `Preview ${file.file_name}` : undefined}
          onKeyDown={(e) => e.key === "Enter" && openPreview()}
        >
          {category === "image" ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img src={previewThumbnailUrl} alt={file.file_name} className="fc__img" loading="lazy" />
          ) : (
            <div className="fc__tile">
              <FileIcon mimeType={file.mime_type} className="fc__glyph" />
              <span className="fc__kind">{extOf(file.file_name) || category}</span>
            </div>
          )}
          {canPreview && <span className="fc__peek">Preview</span>}
        </div>

        {file.description && (
          <p className="fc__desc" title={file.description}>
            {file.description}
          </p>
        )}

        <div className="fc__meta">
          <span>{formatBytes(file.size_bytes)}</span>
          <span aria-hidden="true">·</span>
          <span className="fc__by">by {file.uploader_name}</span>
          <span aria-hidden="true">·</span>
          <span title={`${downloadCount} ${downloadCount === 1 ? "download" : "downloads"}`}>{downloadCount} ⬇</span>
        </div>

        <footer className="fc__foot">
          {confirmDelete ? (
            <div className="fc__confirm">
              <span>Delete this file?</span>
              <button type="button" className="fc__pill" onClick={() => setConfirmDelete(false)}>
                Keep
              </button>
              <button type="button" className="fc__pill fc__pill--danger" disabled={deleting} onClick={handleDelete}>
                {deleting ? "Deleting…" : "Delete"}
              </button>
            </div>
          ) : (
            <>
              <a href={downloadUrl} className="fc__pill fc__pill--primary" onClick={handleDownloadClick} title={`Download ${file.file_name}`}>
                <IconDownload />
                Download
              </a>
              <OpenInSheetsButton
                url={downloadUrl}
                name={file.file_name}
                mime={file.mime_type}
                size={file.size_bytes}
                className="fc__pill"
              />
              {canAsk && (
                <button type="button" className="fc__pill fc__pill--ai" onClick={() => onAsk!(file)} title="Ask AI about this file">
                  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5c.6 4.6 2.9 6.9 7.5 7.5-4.6.6-6.9 2.9-7.5 7.5-.6-4.6-2.9-6.9-7.5-7.5 4.6-.6 6.9-2.9 7.5-7.5Z" fill="currentColor" /></svg>
                  Ask
                </button>
              )}
              <span className="fc__grow" />
              {canPreview && (
                <button type="button" className="fc__round" onClick={openPreview} title="Preview" aria-label="Preview">
                  <IconEye />
                </button>
              )}
              {isAdmin && (
                <button
                  type="button"
                  className="fc__round fc__round--danger"
                  onClick={() => setConfirmDelete(true)}
                  title="Delete file"
                  aria-label="Delete file"
                >
                  <IconTrash />
                </button>
              )}
            </>
          )}
        </footer>
      </article>

      {previewOpen && <FilePreviewModal file={file} onClose={() => setPreviewOpen(false)} />}
    </>
  );
}

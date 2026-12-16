"use client";

import { useState, MouseEvent, type CSSProperties } from "react";
import type { Note } from "@/lib/notes/types";
import { copyTextToClipboard } from "@/lib/notes/clipboard";
import { NoteContent } from "./NoteContent";
import { cardDate, cardTime, glowFor, splitNote } from "./noteLook";
import toast from "react-hot-toast";
import styles from "./notes.module.css";

interface NoteCardProps {
  note: Note;
  onClick: (note: Note) => void;
  onDelete: (id: string) => void;
}

const IconCopy = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="8.5" y="8.5" width="11" height="11" rx="2.6" />
    <path d="M15.5 8.5V6.6A2.1 2.1 0 0 0 13.4 4.5H6.6A2.1 2.1 0 0 0 4.5 6.6v6.8a2.1 2.1 0 0 0 2.1 2.1h1.9" />
  </svg>
);
const IconCheck = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 12.5l4.2 4.2L19 7" />
  </svg>
);
const IconTrash = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4.5 7h15M9.5 7V5.2c0-.7.5-1.2 1.2-1.2h2.6c.7 0 1.2.5 1.2 1.2V7M6.5 7l.8 11.3c.1 1 .9 1.7 1.9 1.7h5.6c1 0 1.8-.7 1.9-1.7L17.5 7" />
  </svg>
);
export const IconTimer = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <circle cx="12" cy="13.5" r="7.5" />
    <path d="M12 9.5v4l2.5 1.5M9.5 2.8h5" />
  </svg>
);

export function NoteCard({ note, onClick, onDelete }: NoteCardProps) {
  const [copied, setCopied] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const glow = glowFor(note.id);
  const { title, body } = splitNote(note.content, note.updated_at);

  const handleCopy = async (e: MouseEvent) => {
    e.stopPropagation();
    // Copy the ENTIRE note text / rich table, never the preview
    const success = await copyTextToClipboard(note.content);
    if (success) {
      setCopied(true);
      toast.success("Copied to clipboard");
      setTimeout(() => setCopied(false), 2000);
    } else {
      toast.error("Failed to copy note");
    }
  };

  return (
    <article
      className={styles.card}
      style={{ "--glow-a": glow.a, "--glow-b": glow.b } as CSSProperties}
      onClick={() => onClick(note)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick(note);
        }
      }}
      aria-label={`Open note: ${title}`}
    >
      <div className={styles.cardHead}>
        <span className={styles.cardDate}>{cardDate(note.updated_at)}</span>
        <h3 className={styles.cardTitle}>
          <span className={styles.cardTitleText}>{title}</span>
          <span className={styles.cardDot} aria-hidden="true" />
        </h3>
      </div>

      {/* Rich note preview: supports text, tables, and images */}
      <div className={styles.cardPreview}>
        <NoteContent content={body} mode="preview" />
      </div>

      <div className={styles.cardFooter}>
        <span className={styles.timestamp} title={new Date(note.updated_at).toLocaleString()}>
          <IconTimer />
          {cardTime(note.updated_at)}
        </span>

        <div className={styles.cardActions} onClick={(e) => e.stopPropagation()}>
          {confirmDelete ? (
            <div className={styles.confirmDeleteWrap}>
              <button type="button" className={styles.pillBtn} onClick={() => setConfirmDelete(false)}>
                Keep
              </button>
              <button
                type="button"
                className={`${styles.pillBtn} ${styles.pillBtnDanger}`}
                onClick={() => {
                  setConfirmDelete(false);
                  onDelete(note.id);
                }}
              >
                Delete
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                className={`${styles.roundBtn} ${copied ? styles.roundBtnDone : ""}`}
                onClick={handleCopy}
                title="Copy full note"
                aria-label={copied ? "Copied" : "Copy full note"}
              >
                {copied ? <IconCheck /> : <IconCopy />}
              </button>
              <button
                type="button"
                className={`${styles.roundBtn} ${styles.roundBtnDanger}`}
                onClick={() => setConfirmDelete(true)}
                title="Delete note"
                aria-label="Delete note"
              >
                <IconTrash />
              </button>
            </>
          )}
        </div>
      </div>
    </article>
  );
}

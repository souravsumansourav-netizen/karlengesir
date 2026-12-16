"use client";

import styles from "./notes.module.css";

export function EmptyNotes({ onNew }: { onNew?: () => void }) {
  return (
    <div className={styles.emptyState}>
      <span className={styles.emptyIcon} aria-hidden="true">
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z" />
          <path d="M13.5 6.5l4 4" />
        </svg>
      </span>
      <h3 className={styles.emptyTitle}>No notes yet</h3>
      <p className={styles.emptyDesc}>Write or paste anything: text, tables from Excel, or images.</p>
      {onNew && (
        <button type="button" className={styles.primaryPill} onClick={onNew}>
          New Note
        </button>
      )}
    </div>
  );
}

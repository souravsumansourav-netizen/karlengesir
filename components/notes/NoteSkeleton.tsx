"use client";

import styles from "./notes.module.css";

export function NoteSkeleton() {
  return (
    <div className={styles.masonryGrid} aria-label="Loading notes">
      {[1, 2, 3, 4].map((n) => (
        <div key={n} className={`${styles.card} ${styles.cardSkeleton}`}>
          <div className="skeleton" style={{ width: "40%", height: "12px", marginBottom: "12px" }} />
          <div className="skeleton" style={{ width: "70%", height: "26px", marginBottom: "18px" }} />
          <div className="skeleton" style={{ width: "95%", height: "14px", marginBottom: "8px" }} />
          <div className="skeleton" style={{ width: "85%", height: "14px", marginBottom: "8px" }} />
          <div className="skeleton" style={{ width: "60%", height: "14px", marginBottom: "auto" }} />
          <div className="skeleton" style={{ width: "45%", height: "12px", marginTop: "24px" }} />
        </div>
      ))}
    </div>
  );
}

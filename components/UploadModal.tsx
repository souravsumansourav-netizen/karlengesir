"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useUpload, type FileToUpload } from "@/hooks/useUpload";
import type { SubjectRow } from "@/lib/database.types";
import { ANON_UPLOADER_DEFAULT, MAX_FILE_SIZE_BYTES } from "@/lib/constants";
import { formatBytes, getFileCategory } from "@/lib/utils";
import toast from "react-hot-toast";

interface UploadModalProps {
  subjects: SubjectRow[];
  onClose: () => void;
  onSuccess: () => void;
  onNewSubject: (s: SubjectRow) => void;
  /** Files picked or dropped before the sheet opened (from the hero drop zone). */
  initialFiles?: File[];
}

interface QuotaState {
  usedGb: number;
  quotaGb: number;
  percentUsed: number;
  formattedUsed: string;
  formattedQuota: string;
  loading: boolean;
}

type StatusTone = "ready" | "queued" | "active" | "done" | "error" | "cancelled";

interface StatusInfo {
  tone: StatusTone;
  label: string;
  detail: string;
  indeterminate?: boolean;
}

/** Derive a human-readable status for every file so no state is ever "unknown". */
function getStatus(f: FileToUpload, batchRunning: boolean): StatusInfo {
  const size = formatBytes(f.file.size);
  switch (f.status) {
    case "pending":
      return batchRunning
        ? { tone: "queued", label: "Waiting", detail: size }
        : { tone: "ready", label: "Ready", detail: size };
    case "uploading":
      if (f.bytesUploaded === 0 && f.progress === 0) {
        return { tone: "active", label: "Starting…", detail: `0% · 0 B of ${size}`, indeterminate: true };
      }
      if (f.progress >= 98) {
        return { tone: "active", label: "Finalizing", detail: size, indeterminate: true };
      }
      return {
        tone: "active",
        label: `Uploading ${f.progress}%`,
        detail: `${formatBytes(f.bytesUploaded)} of ${size}`,
      };
    case "done":
      return { tone: "done", label: "Uploaded", detail: size };
    case "cancelled":
      return { tone: "cancelled", label: "Cancelled", detail: size };
    case "error":
    default:
      return { tone: "error", label: "Failed", detail: size };
  }
}

function StatusGlyph({ tone }: { tone: StatusTone }) {
  const common = { width: 14, height: 14, viewBox: "0 0 16 16", "aria-hidden": true as const, className: "status-glyph" };
  switch (tone) {
    case "done":
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="8" fill="currentColor" />
          <path d="M4.6 8.3l2.2 2.2 4.6-4.9" fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "error":
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="8" fill="currentColor" />
          <path d="M8 4.4v4.2M8 11.2v.1" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case "cancelled":
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="8" fill="currentColor" />
          <path d="M5.2 8h5.6" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case "active":
      return (
        <svg {...common} className="status-glyph status-glyph--spin">
          <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
          <path d="M8 1.8a6.2 6.2 0 0 1 6.2 6.2" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      );
    case "queued":
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path d="M8 4.6V8l2.2 1.4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      );
  }
}

const R = 102;
const CIRC = 2 * Math.PI * R;
const GB = 1024 ** 3;

/** Tint + glyph for a queued file's tile, by kind. */
function kindOf(mime: string | null): { kind: string; label: string } {
  const c = getFileCategory(mime);
  const map: Record<string, string> = {
    image: "IMG", video: "VID", audio: "AUD", pdf: "PDF", spreadsheet: "XLS",
    presentation: "PPT", document: "DOC", archive: "ZIP", text: "TXT",
  };
  return { kind: c, label: map[c] ?? "FILE" };
}

function initials(name: string) {
  const clean = name.trim();
  if (!clean || clean === ANON_UPLOADER_DEFAULT) return "A";
  const parts = clean.split(/\s+/);
  return (parts.length >= 2 ? parts[0][0] + parts[1][0] : clean.slice(0, 2)).toUpperCase();
}

const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function UploadModal({ subjects, onClose, onSuccess, onNewSubject, initialFiles }: UploadModalProps) {
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const shellRef = useRef<HTMLFormElement>(null);
  const wingRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [quota, setQuota] = useState<QuotaState>({
    usedGb: 0,
    quotaGb: 9.5,
    percentUsed: 0,
    formattedUsed: "0 B",
    formattedQuota: "9.5 GB",
    loading: true,
  });

  // Fetch real-time storage quota usage on modal open
  useEffect(() => {
    let mounted = true;
    fetch("/api/quota")
      .then((r) => r.json())
      .then((data) => {
        if (mounted && !data.error) {
          setQuota({
            usedGb: data.usedGb,
            quotaGb: data.quotaGb,
            percentUsed: data.percentUsed,
            formattedUsed: data.formattedUsed,
            formattedQuota: data.formattedQuota,
            loading: false,
          });
        }
      })
      .catch((err) => {
        console.warn("Could not fetch quota:", err);
        if (mounted) setQuota((prev) => ({ ...prev, loading: false }));
      });

    return () => {
      mounted = false;
    };
  }, []);

  /* ── Finish: liquid bubble, then the sheet leaves on its own ── */
  const [finish, setFinish] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const successRef = useRef(onSuccess);
  successRef.current = onSuccess;
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  const celebrate = useCallback(() => {
    setFinish(true);
    const calm = prefersReducedMotion();
    timers.current.push(
      window.setTimeout(() => setLeaving(true), calm ? 1400 : 1750),
      window.setTimeout(() => successRef.current(), calm ? 1700 : 2200)
    );
  }, []);

  const {
    files,
    addFiles,
    removeFile,
    clearDone,
    cancelUpload,
    uploaderName,
    setUploaderName,
    isUploading,
    startUpload,
  } = useUpload({
    subjects,
    onNewSubject,
    onAllComplete: celebrate,
    onError: (errMsg: string) => {
      toast.error(errMsg);
    },
  });

  // Queue files handed over from the hero drop zone, once.
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || !initialFiles?.length) return;
    seeded.current = true;
    addFiles(initialFiles);
  }, [initialFiles, addFiles]);

  const hasFiles = files.length > 0;
  const pendingCount = files.filter((f) => f.status === "pending").length;
  const doneCount = files.filter((f) => f.status === "done").length;
  const isAllDone = hasFiles && files.every((f) => f.status === "done");
  const locked = isUploading || finish;
  const doneFiles = files.filter((f) => f.status === "done");
  const doneBytes = doneFiles.reduce((a, f) => a + f.file.size, 0);

  /* ── Orbital dial: used storage + a ghost arc for what's queued ── */
  const dial = useMemo(() => {
    const quotaBytes = Math.max(1, quota.quotaGb * GB);
    const base = quota.usedGb * GB;
    let landed = 0; // bytes that reached B2 in this sheet
    let waiting = 0; // bytes still to go
    let batchTotal = 0;
    let batchDone = 0;
    for (const f of files) {
      if (f.status === "done") { landed += f.file.size; batchTotal += f.file.size; batchDone += f.file.size; }
      else if (f.status === "uploading") {
        landed += f.bytesUploaded; waiting += f.file.size - f.bytesUploaded;
        batchTotal += f.file.size; batchDone += f.bytesUploaded;
      } else if (f.status === "pending") { waiting += f.file.size; batchTotal += f.file.size; }
    }
    const used = Math.min(1, (base + landed) / quotaBytes);
    const ghost = waiting > 0 ? Math.min(1, used + Math.max(0.018, waiting / quotaBytes)) : used;
    return {
      usedOffset: CIRC * (1 - used),
      ghostOffset: CIRC * (1 - ghost),
      pct: (used * 100).toFixed(1),
      usedLabel: formatBytes(base + landed),
      waiting,
      overall: batchTotal ? Math.round((batchDone / batchTotal) * 100) : 0,
    };
  }, [files, quota]);

  /* ── Drag & drop anywhere on the sheet; the vault reacts ── */
  const onDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    if (locked || !e.dataTransfer.types.includes("Files")) return;
    dragDepth.current += 1;
    setDragging(true);
  }, [locked]);
  const onDragOver = useCallback((e: React.DragEvent) => e.preventDefault(), []);
  const onDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  }, []);
  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      if (locked) return;
      const dropped = Array.from(e.dataTransfer.files);
      if (dropped.length > 0) addFiles(dropped);
    },
    [addFiles, locked]
  );

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files ? Array.from(e.target.files) : [];
    if (selected.length > 0) addFiles(selected);
    e.target.value = "";
  };

  // New files slide in at the bottom of the stack — keep them in view.
  const lastCount = useRef(files.length);
  useEffect(() => {
    if (files.length > lastCount.current) {
      listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: prefersReducedMotion() ? "auto" : "smooth" });
    }
    lastCount.current = files.length;
  }, [files.length]);

  /* ── 3D tilt of the dial toward the pointer (fine pointers only) ── */
  useEffect(() => {
    const wing = wingRef.current;
    const stage = stageRef.current;
    if (!wing || !stage) return;
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches || prefersReducedMotion()) return;
    let raf = 0;
    const move = (e: PointerEvent) => {
      const r = wing.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5;
      const y = (e.clientY - r.top) / r.height - 0.5;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        stage.style.transform = `rotateY(${(x * 16).toFixed(2)}deg) rotateX(${(-y * 16).toFixed(2)}deg)`;
      });
    };
    const leave = () => {
      cancelAnimationFrame(raf);
      stage.style.transform = "";
    };
    wing.addEventListener("pointermove", move);
    wing.addEventListener("pointerleave", leave);
    return () => {
      cancelAnimationFrame(raf);
      wing.removeEventListener("pointermove", move);
      wing.removeEventListener("pointerleave", leave);
    };
  }, []);

  /* ── Data stream: particles flow from the uploading card into the vault ── */
  useEffect(() => {
    if (!isUploading || prefersReducedMotion()) return;
    const canvas = canvasRef.current;
    const shell = shellRef.current;
    const stage = stageRef.current;
    if (!canvas || !shell || !stage) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    type P = { x: number; y: number; tx: number; ty: number; t: number; v: number; s: number; c: string };
    let parts: P[] = [];
    let running = true;
    let raf = 0;
    const fit = () => {
      const r = shell.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = r.width * dpr;
      canvas.height = r.height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    fit();
    window.addEventListener("resize", fit);
    const tick = () => {
      const m = shell.getBoundingClientRect();
      ctx.clearRect(0, 0, m.width, m.height);
      if (running && parts.length < 70 && Math.random() < 0.6) {
        const v = stage.getBoundingClientRect();
        const src = shell.querySelector(".uv-card--uploading") as HTMLElement | null;
        const sr = src?.getBoundingClientRect();
        const sx = sr ? sr.left - m.left + sr.width * (0.15 + Math.random() * 0.7) : m.width * (0.6 + Math.random() * 0.3);
        const sy = sr ? sr.top - m.top + sr.height * Math.random() : m.height * (0.3 + Math.random() * 0.4);
        parts.push({
          x: sx, y: sy,
          tx: v.left - m.left + v.width / 2 + (Math.random() - 0.5) * 26,
          ty: v.top - m.top + v.height / 2 + (Math.random() - 0.5) * 26,
          t: 0, v: 0.02 + Math.random() * 0.018, s: 1.6 + Math.random() * 2.2,
          c: Math.random() > 0.4 ? "56,189,248" : "0,122,255",
        });
      }
      parts = parts.filter((p) => (p.t += p.v) < 1);
      for (const p of parts) {
        const e = 1 - Math.pow(1 - p.t, 3);
        const x = p.x + (p.tx - p.x) * e;
        const y = p.y + (p.ty - p.y) * e - Math.sin(p.t * Math.PI) * 38;
        ctx.beginPath();
        ctx.arc(x, y, p.s * (1 - p.t * 0.4), 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${p.c},${(Math.sin(p.t * Math.PI) * 0.9).toFixed(3)})`;
        ctx.shadowColor = `rgb(${p.c})`;
        ctx.shadowBlur = 10;
        ctx.fill();
      }
      if (running || parts.length) raf = requestAnimationFrame(tick);
      else ctx.clearRect(0, 0, m.width, m.height);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      running = false; // let the last particles land, then stop
      window.removeEventListener("resize", fit);
      window.setTimeout(() => cancelAnimationFrame(raf), 1200);
    };
  }, [isUploading]);

  /* ── Identity pill ("Uploading as …") ── */
  const [editingName, setEditingName] = useState(false);
  const shownName = uploaderName.trim() || ANON_UPLOADER_DEFAULT;

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pendingCount === 0 || locked) return;
    await startUpload();
  };

  const prompt = finish ? "Synced" : dragging ? "Release to drop" : isUploading ? "Syncing to B2…" : "Drop or browse";

  return (
    <div
      className={`modal-overlay uv-overlay${leaving ? " is-leaving" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !locked) onClose();
      }}
    >
      <form
        ref={shellRef}
        onSubmit={handleUploadSubmit}
        className={`uv${finish ? " is-finished" : ""}${leaving ? " is-leaving" : ""}`}
        onDragEnter={onDragEnter}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        <canvas ref={canvasRef} className="uv__stream" aria-hidden="true" />

        {/* ── Left wing: the vault ── */}
        <div
          ref={wingRef}
          className={`uv-wing${dragging ? " is-drag" : ""}${isUploading ? " is-busy" : ""}`}
          role="button"
          tabIndex={0}
          aria-label="Drop files here, or press to choose files"
          onClick={() => !locked && inputRef.current?.click()}
          onKeyDown={(e) => {
            if ((e.key === "Enter" || e.key === " ") && !locked) {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
        >
          <input ref={inputRef} type="file" multiple className="sr-only" onChange={handleFileChange} id="file-input" />

          <div className="uv-wing__top">
            <span>Storage</span>
            <span className="uv-num">{quota.loading ? "—" : `${dial.pct}% used`}</span>
          </div>

          <div ref={stageRef} className="uv-stage">
            <div className="uv-stage__aura" />
            <div className="uv-ring uv-ring--1" />
            <div className="uv-ring uv-ring--2" />
            <svg className="uv-dial" viewBox="0 0 240 240" aria-hidden="true">
              <defs>
                <linearGradient id="uvUsed" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#007aff" />
                  <stop offset="100%" stopColor="#38bdf8" />
                </linearGradient>
              </defs>
              <circle cx="120" cy="120" r={R} className="uv-dial__track" />
              <circle cx="120" cy="120" r={R} className="uv-dial__arc uv-dial__ghost"
                strokeDasharray={CIRC} strokeDashoffset={quota.loading ? CIRC : dial.ghostOffset} />
              <circle cx="120" cy="120" r={R} className="uv-dial__arc uv-dial__used" stroke="url(#uvUsed)"
                strokeDasharray={CIRC} strokeDashoffset={quota.loading ? CIRC : dial.usedOffset} />
            </svg>
            <div className="uv-core">
              <VaultGlyph />
              <span className="uv-core__prompt">{prompt}</span>
            </div>
          </div>

          <div className="uv-wing__foot">
            <div className="uv-num uv-wing__used">
              {quota.loading ? "Checking storage…" : dial.usedLabel}
              {!quota.loading && <span> / {quota.formattedQuota}</span>}
            </div>
            <div className={`uv-num uv-wing__delta${dial.waiting > 0 ? " is-on" : ""}`}>
              {dial.waiting > 0 ? `+${formatBytes(dial.waiting)} queued` : finish ? "All synced to B2" : `Up to ${formatBytes(MAX_FILE_SIZE_BYTES, 0)} per file`}
            </div>
          </div>
        </div>

        {/* ── Right wing: the manifest ── */}
        <div className="uv-main">
          <header className="uv-head">
            <div className="uv-head__title">
              <h2 id="modal-title">Upload files</h2>
              <span className="uv-badge"><i />Direct to B2 · {formatBytes(MAX_FILE_SIZE_BYTES, 0)}</span>
            </div>
            <button type="button" className="uv-x" onClick={onClose} aria-label="Close upload modal" disabled={locked}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
            </button>
          </header>

          <section className="uv-queue">
            <div className="uv-queue__bar">
              <span>Queue <em className="uv-num">({files.length})</em></span>
              {doneCount > 0 && !locked && (
                <button type="button" className="uv-link" onClick={clearDone}>Clear completed</button>
              )}
            </div>

            {hasFiles ? (
              <div ref={listRef} className="uv-list">
                {files.map((f) => {
                  const st = getStatus(f, isUploading);
                  const k = kindOf(f.file.type || null);
                  const sweep = f.status === "done" ? 100 : f.status === "uploading" ? f.progress : 0;
                  return (
                    <div key={f.id} className={`uv-card uv-card--${f.status}`} data-kind={k.kind}>
                      <div className={`uv-card__sweep${st.indeterminate ? " is-wait" : ""}`} style={{ width: `${st.indeterminate ? 100 : sweep}%` }} />
                      <div className="uv-card__row">
                        <span className="uv-card__tile" aria-hidden="true">{k.label}</span>
                        <div className="uv-card__main">
                          <span className="uv-card__name" title={f.file.name}>{f.file.name}</span>
                          <span className={`uv-card__status file-item__status--${st.tone}`} aria-live="polite">
                            <StatusGlyph tone={st.tone} />
                            <span>{st.label}</span>
                            <span className="uv-card__dot">·</span>
                            <span className="uv-card__size">{st.detail}</span>
                          </span>
                        </div>
                        {f.status === "uploading" && (
                          <button type="button" className="uv-chip uv-chip--danger" onClick={() => cancelUpload(f.id)} title="Cancel upload">
                            Cancel
                          </button>
                        )}
                        {(f.status === "pending" || f.status === "error" || f.status === "cancelled") && (
                          <button
                            type="button"
                            className="uv-rm"
                            onClick={() => removeFile(f.id)}
                            aria-label={`Remove ${f.file.name}`}
                            disabled={f.status === "pending" && isUploading}
                          >
                            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
                          </button>
                        )}
                      </div>
                      {f.status === "uploading" && (
                        <span className="sr-only" role="progressbar" aria-valuemin={0} aria-valuemax={100}
                          aria-valuenow={st.indeterminate ? undefined : f.progress} aria-label={`${f.file.name} upload progress`} />
                      )}
                      {f.error && f.status !== "cancelled" && <p className="uv-card__err">{f.error}</p>}
                    </div>
                  );
                })}
              </div>
            ) : (
              <button type="button" className="uv-empty" onClick={() => inputRef.current?.click()}>
                <b>Nothing queued yet</b>
                <span>
                  <span className="desktop-only-inline">Drop files on the vault, or </span>
                  <u>choose files</u>
                </span>
              </button>
            )}
          </section>

          <footer className="uv-foot">
            <div
              className={`uv-who${editingName ? " is-editing" : ""}`}
              onClick={() => !locked && setEditingName(true)}
              title="Your name (optional)"
            >
              <span className="uv-who__avatar" aria-hidden="true">{initials(uploaderName)}</span>
              {editingName ? (
                <input
                  id="uploader-name"
                  className="uv-who__input"
                  placeholder="Your name (optional)"
                  aria-label="Your name (optional)"
                  value={uploaderName === ANON_UPLOADER_DEFAULT ? "" : uploaderName}
                  onChange={(e) => setUploaderName(e.target.value)}
                  onBlur={() => {
                    if (!uploaderName.trim()) setUploaderName(ANON_UPLOADER_DEFAULT);
                    setEditingName(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === "Escape") {
                      e.preventDefault();
                      (e.target as HTMLInputElement).blur();
                    }
                  }}
                  maxLength={50}
                  autoFocus
                />
              ) : (
                <button type="button" className="uv-who__text" disabled={locked}>
                  <small>Uploading as</small>
                  <b>{shownName}</b>
                </button>
              )}
            </div>

            <div className="uv-foot__actions">
              <button type="button" className="uv-ghost" onClick={onClose} disabled={locked}>
                {isAllDone ? "Close" : "Cancel"}
              </button>
              <button type="submit" className="uv-cta" disabled={locked || pendingCount === 0}>
                {isUploading ? (
                  <span className="uv-num">Uploading {dial.overall}%…</span>
                ) : (
                  `Upload ${pendingCount > 0 ? `${pendingCount} ${pendingCount === 1 ? "file" : "files"}` : "files"}`
                )}
              </button>
            </div>
          </footer>
        </div>

        {/* ── Finish: a liquid bubble that blooms, ticks, then lets go ── */}
        {finish && (
          <div className="uv-done" role="status" aria-live="assertive">
            <div className="uv-done__bubble">
              <span className="uv-done__ripple" />
              <span className="uv-done__ripple uv-done__ripple--2" />
              <span className="uv-done__blob">
                <svg viewBox="0 0 52 52" aria-hidden="true">
                  <path className="uv-done__tick" d="M15 27.5l7.5 7.5L38 18.5" />
                </svg>
              </span>
            </div>
            <p className="uv-done__title">Upload completed</p>
            <p className="uv-done__sub uv-num">
              {doneFiles.length} {doneFiles.length === 1 ? "file" : "files"} · {formatBytes(doneBytes)} synced
            </p>
          </div>
        )}
      </form>
    </div>
  );
}

function VaultGlyph() {
  return (
    <svg width="72" height="62" viewBox="0 0 72 62" fill="none" aria-hidden="true" className="uv-core__icon">
      <defs>
        <linearGradient id="uvBack" x1="8" y1="6" x2="62" y2="52" gradientUnits="userSpaceOnUse">
          <stop stopColor="#60A5FA" />
          <stop offset="1" stopColor="#2563EB" />
        </linearGradient>
        <linearGradient id="uvFront" x1="6" y1="18" x2="66" y2="56" gradientUnits="userSpaceOnUse">
          <stop stopColor="#BAE6FD" stopOpacity="0.92" />
          <stop offset="0.5" stopColor="#3B82F6" stopOpacity="0.88" />
          <stop offset="1" stopColor="#1D4ED8" stopOpacity="0.96" />
        </linearGradient>
        <linearGradient id="uvGlass" x1="36" y1="10" x2="36" y2="36" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FFFFFF" stopOpacity="0.96" />
          <stop offset="1" stopColor="#E2E8F0" stopOpacity="0.82" />
        </linearGradient>
      </defs>
      <path d="M8 13C8 9.134 11.134 6 15 6H27.4C29.3 6 31.05 6.95 32.1 8.5L34.5 12H57C60.866 12 64 15.134 64 19V48C64 51.866 60.866 55 57 55H15C11.134 55 8 51.866 8 48V13Z" fill="url(#uvBack)" />
      <rect x="16" y="13" width="40" height="27" rx="6" fill="url(#uvGlass)" />
      <rect x="23" y="20" width="16" height="2.6" rx="1.3" fill="#94A3B8" fillOpacity="0.55" />
      <rect x="23" y="25" width="24" height="2.6" rx="1.3" fill="#94A3B8" fillOpacity="0.35" />
      <rect x="5" y="19" width="62" height="37" rx="10" fill="url(#uvFront)" />
      <rect x="6" y="20" width="60" height="10" rx="8" fill="#FFFFFF" fillOpacity="0.32" />
      <circle cx="36" cy="38" r="10" fill="#FFFFFF" fillOpacity="0.22" />
      <path d="M36 42V34M36 34L32.6 37.4M36 34L39.4 37.4" stroke="#FFFFFF" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { formatBytes } from "@/lib/utils";

type Source = "files" | "drive" | "both";
interface Item {
  id: string;
  source: "files" | "drive";
  name: string;
  size: number;
  createdAt: string;
  where: string;
  mime: string | null;
}

/** YYYY-MM-DD in IST, `daysAgo` days back. */
function dayIST(daysAgo = 0) {
  const d = new Date(Date.now() + 5.5 * 3600_000 - daysAgo * 86_400_000);
  return d.toISOString().slice(0, 10);
}

const PRESETS: { label: string; from: () => string; to: () => string }[] = [
  { label: "Today", from: () => dayIST(0), to: () => dayIST(0) },
  { label: "Last 7 days", from: () => dayIST(6), to: () => dayIST(0) },
  { label: "Last 30 days", from: () => dayIST(29), to: () => dayIST(0) },
  { label: "Older than 90 days", from: () => "2000-01-01", to: () => dayIST(90) },
];

const SOURCES: { key: Source; label: string }[] = [
  { key: "files", label: "Files" },
  { key: "drive", label: "Drive" },
  { key: "both", label: "Files + Drive" },
];

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * Admin: delete everything uploaded in a date range (Files, Drive or both),
 * with the option to keep chosen files.
 */
export function BulkDeleteModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [from, setFrom] = useState(dayIST(29));
  const [to, setTo] = useState(dayIST(0));
  const [source, setSource] = useState<Source>("files");
  const [items, setItems] = useState<Item[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [keep, setKeep] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  // Any change to the range or source makes the old list stale.
  useEffect(() => {
    setItems(null);
    setKeep(new Set());
    setConfirming(false);
  }, [from, to, source]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !deleting) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [deleting, onClose]);

  const find = async () => {
    setSearching(true);
    try {
      const res = await fetch(`/api/admin/bulk-delete?${new URLSearchParams({ from, to, source })}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Search failed");
      setItems(data.items);
      setKeep(new Set());
      setQuery("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Search failed");
    } finally {
      setSearching(false);
    }
  };

  const toggleKeep = (id: string) =>
    setKeep((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const targets = useMemo(() => (items ?? []).filter((i) => !keep.has(i.id)), [items, keep]);
  const kept = useMemo(() => (items ?? []).filter((i) => keep.has(i.id)), [items, keep]);
  const targetBytes = targets.reduce((a, i) => a + i.size, 0);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!items) return [];
    return q ? items.filter((i) => i.name.toLowerCase().includes(q) || i.where.toLowerCase().includes(q)) : items;
  }, [items, query]);

  const counts = useMemo(() => {
    const files = targets.filter((t) => t.source === "files").length;
    return { files, drive: targets.length - files };
  }, [targets]);

  const remove = async () => {
    setDeleting(true);
    try {
      const res = await fetch("/api/admin/bulk-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from, to, source, keepIds: [...keep], expectedCount: targets.length }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Delete failed");
      if (data.failed) toast.error(`${data.failed} file(s) couldn't be deleted. Search again to retry them.`);
      toast.success(`Deleted ${data.deleted} file${data.deleted === 1 ? "" : "s"} · freed ${formatBytes(data.freedBytes)}`);
      onDone();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed");
      setConfirming(false);
    } finally {
      setDeleting(false);
    }
  };

  const where = source === "both" ? "Files and Drive" : source === "files" ? "Files" : "Drive";

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bulkdel-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !deleting) onClose();
      }}
    >
      <div className="modal modal-panel bulkdel">
        <div className="modal__header">
          <div style={{ minWidth: 0, flex: 1 }}>
            <h2 id="bulkdel-title" className="modal__title">Delete by date</h2>
            <p className="modal__subtitle">Permanently remove everything uploaded between two dates. Dates are in IST.</p>
          </div>
          <button type="button" className="icon-btn modal-close-btn" onClick={onClose} aria-label="Close" disabled={deleting}>
            ✕
          </button>
        </div>

        <div className="bulkdel__body">
          {/* 1. Range and source */}
          <div className="bulkdel__range">
            <label className="form-group">
              <span className="form-label">From</span>
              <input type="date" className="form-input" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label className="form-group">
              <span className="form-label">To</span>
              <input type="date" className="form-input" value={to} min={from} max={dayIST(0)} onChange={(e) => setTo(e.target.value)} />
            </label>
          </div>
          <div className="bulkdel__chips" aria-label="Quick ranges">
            {PRESETS.map((p) => {
              const active = from === p.from() && to === p.to();
              return (
                <button key={p.label} type="button" className={`chip ${active ? "chip--active" : ""}`} onClick={() => { setFrom(p.from()); setTo(p.to()); }}>
                  {p.label}
                </button>
              );
            })}
          </div>

          <div className="form-group">
            <span className="form-label">Delete from</span>
            <div className="bulkdel__seg" role="radiogroup" aria-label="Delete from">
              {SOURCES.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  role="radio"
                  aria-checked={source === s.key}
                  className={`bulkdel__segbtn ${source === s.key ? "bulkdel__segbtn--on" : ""}`}
                  onClick={() => setSource(s.key)}
                >
                  {s.label}
                </button>
              ))}
            </div>
            {source !== "files" && <p className="bulkdel__note">Drive folders stay; only files inside the range are deleted, including files in Trash.</p>}
          </div>

          {!items && (
            <button type="button" className="btn btn--primary bulkdel__find" onClick={find} disabled={searching || !from || !to}>
              {searching ? "Searching…" : "Find files"}
            </button>
          )}

          {/* 2. Review and choose files to keep */}
          {items && (
            <div className="bulkdel__results">
              <div className="bulkdel__summary">
                {items.length === 0 ? (
                  <span>No files were uploaded to {where} in this range.</span>
                ) : (
                  <>
                    <strong>{targets.length}</strong> of {items.length} file{items.length === 1 ? "" : "s"} will be deleted
                    <span className="bulkdel__dot">·</span>
                    {formatBytes(targetBytes)}
                    {keep.size > 0 && (
                      <>
                        <span className="bulkdel__dot">·</span>
                        <span className="bulkdel__keepcount">{keep.size} kept</span>
                      </>
                    )}
                  </>
                )}
                <button type="button" className="btn btn--ghost btn--sm" onClick={find} disabled={searching} style={{ marginLeft: "auto" }}>
                  {searching ? "…" : "Refresh"}
                </button>
              </div>

              {items.length > 0 && (
                <>
                  <div className="bulkdel__search">
                    <input
                      ref={searchRef}
                      type="search"
                      className="form-input"
                      placeholder="Search files to keep…"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      aria-label="Search files to keep"
                    />
                  </div>

                  {kept.length > 0 && (
                    <div className="bulkdel__kept" aria-label="Files that will be kept">
                      {kept.map((k) => (
                        <button key={k.id} type="button" className="bulkdel__keptchip" onClick={() => toggleKeep(k.id)} title="Remove from kept files">
                          {k.name}
                          <span aria-hidden="true">✕</span>
                        </button>
                      ))}
                    </div>
                  )}

                  <ul className="bulkdel__list">
                    {shown.map((i) => {
                      const isKept = keep.has(i.id);
                      return (
                        <li key={i.id} className={`bulkdel__row ${isKept ? "bulkdel__row--kept" : ""}`}>
                          <label className="bulkdel__rowlabel">
                            <input type="checkbox" checked={isKept} onChange={() => toggleKeep(i.id)} />
                            <span className="bulkdel__keep">Keep</span>
                            <span className="bulkdel__info">
                              <span className="bulkdel__name">{i.name}</span>
                              <span className="bulkdel__meta">
                                {i.where} · {fmtDate(i.createdAt)}
                              </span>
                            </span>
                            <span className="bulkdel__size">{formatBytes(i.size)}</span>
                          </label>
                        </li>
                      );
                    })}
                    {shown.length === 0 && <li className="bulkdel__empty">No files match “{query}”.</li>}
                  </ul>
                </>
              )}
            </div>
          )}
        </div>

        <div className="modal__footer bulkdel__footer">
          {confirming ? (
            <>
              <p className="bulkdel__warn">
                Permanently delete {targets.length} file{targets.length === 1 ? "" : "s"} ({formatBytes(targetBytes)})
                {counts.files && counts.drive ? ` — ${counts.files} from Files, ${counts.drive} from Drive` : ` from ${where}`}? This can&apos;t be undone.
              </p>
              <button type="button" className="btn btn--ghost" onClick={() => setConfirming(false)} disabled={deleting}>
                Go back
              </button>
              <button type="button" className="btn btn--danger" onClick={remove} disabled={deleting}>
                {deleting ? "Deleting…" : "Delete forever"}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn btn--ghost" onClick={onClose}>
                Cancel
              </button>
              <button type="button" className="btn btn--danger" disabled={!items || targets.length === 0} onClick={() => setConfirming(true)}>
                {items && targets.length ? `Delete ${targets.length} file${targets.length === 1 ? "" : "s"}` : "Delete"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

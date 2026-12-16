"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { coverOf, type DocSummary } from "@/lib/docs/types";

function ago(iso: string): string {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export default function DocsListPage() {
  const router = useRouter();
  const [docs, setDocs] = useState<DocSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  useEffect(() => {
    document.title = "Docs";
    fetch("/api/docs", { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || "Could not load docs");
        setDocs(d.docs);
      })
      .catch((e) => setError(e.message));
  }, []);

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!docs || !term) return docs ?? [];
    return docs.filter((d) => `${d.title} ${d.excerpt}`.toLowerCase().includes(term));
  }, [docs, q]);

  const create = async () => {
    setCreating(true);
    try {
      const res = await fetch("/api/docs", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "Could not create a doc");
      router.push(`/docs/${d.doc.id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not create a doc");
      setCreating(false);
    }
  };

  const remove = async (id: string) => {
    const before = docs;
    setDocs((list) => list?.filter((d) => d.id !== id) ?? null);
    setConfirmId(null);
    const res = await fetch(`/api/docs/${id}`, { method: "DELETE" });
    if (!res.ok) {
      setDocs(before);
      toast.error("Could not delete the doc");
    } else toast.success("Doc deleted");
  };

  return (
    <div className="dk-list">
      <header className="dk-list__head">
        <div>
          <h1>Docs</h1>
          <p>Pages you can write, organise and share by link.</p>
        </div>
        <button type="button" className="dk-btn dk-btn--primary dk-btn--lg" onClick={create} disabled={creating}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
          {creating ? "Creating…" : "New doc"}
        </button>
      </header>

      <label className="dk-search">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search docs" aria-label="Search docs" />
      </label>

      {error ? (
        <div className="dk-empty">
          <h2>Couldn&apos;t load docs</h2>
          <p>{error}</p>
        </div>
      ) : !docs ? (
        <div className="dk-grid" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="dk-card dk-card--skeleton" />
          ))}
        </div>
      ) : docs.length === 0 ? (
        <div className="dk-empty">
          <div className="dk-empty__icon">📄</div>
          <h2>No docs yet</h2>
          <p>Start a new doc, or open a note and choose “Make as doc”.</p>
          <button type="button" className="dk-btn dk-btn--primary dk-btn--lg" onClick={create} disabled={creating}>
            New doc
          </button>
        </div>
      ) : (
        <div className="dk-grid">
          {shown.map((d) => {
            const cv = coverOf(d.cover);
            return (
              <article key={d.id} className="dk-card">
                <Link href={`/docs/${d.id}`} className="dk-card__link" aria-label={`Open ${d.title || "Untitled"}`} />
                <div
                  className={`dk-card__cover ${cv ? "" : "is-plain"}`}
                  style={cv ? { ["--c-from" as string]: cv.from, ["--c-to" as string]: cv.to } : undefined}
                />
                <div className="dk-card__body">
                  <span className="dk-card__icon" aria-hidden="true">
                    {d.icon || "📄"}
                  </span>
                  <h2 className="dk-card__title">{d.title || "Untitled"}</h2>
                  <p className="dk-card__excerpt">{d.excerpt || "Empty page"}</p>
                </div>
                <footer className="dk-card__foot">
                  <span>
                    {ago(d.updated_at)}
                    {d.created_by_name ? ` · ${d.created_by_name}` : ""}
                  </span>
                  <span className="dk-grow" />
                  {d.shared && <span className="dk-badge">{d.shared === "edit" ? "🔗 Can edit" : "🔗 Shared"}</span>}
                  {confirmId === d.id ? (
                    <span className="dk-card__confirm">
                      <button type="button" className="dk-btn dk-btn--sm" onClick={() => setConfirmId(null)}>
                        Keep
                      </button>
                      <button type="button" className="dk-btn dk-btn--sm dk-btn--danger" onClick={() => remove(d.id)}>
                        Delete
                      </button>
                    </span>
                  ) : (
                    <button type="button" className="dk-round dk-round--sm" aria-label={`Delete ${d.title || "Untitled"}`} onClick={() => setConfirmId(d.id)}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
                      </svg>
                    </button>
                  )}
                </footer>
              </article>
            );
          })}
          {shown.length === 0 && <p className="dk-none">No docs match “{q}”.</p>}
        </div>
      )}
    </div>
  );
}

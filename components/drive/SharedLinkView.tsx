"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { Crumb, DriveItem } from "@/lib/drive/types";
import { formatBytes } from "@/lib/utils";
import { PreviewModal } from "./dialogs";
import { IconChevronRight, IconDownload, IconDrive, IconGlobe, ItemGlyph, kindOf } from "./icons";

interface PublicData {
  root: { id: string; name: string; type: "folder" | "file" };
  current: DriveItem;
  items: DriveItem[];
  crumbs: Crumb[];
}

export function SharedLinkView({ token }: { token: string }) {
  const [folderId, setFolderId] = useState<string | null>(null);
  const [data, setData] = useState<PublicData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<number | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const r = await fetch(`/api/drive/public/${encodeURIComponent(token)}${folderId ? `?folder=${folderId}` : ""}`);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      setError(d.error || "This link isn't available.");
      return;
    }
    setData(d);
  }, [token, folderId]);

  useEffect(() => {
    load();
  }, [load]);

  const dl = (id: string) => `/api/drive/download/${id}?token=${encodeURIComponent(token)}`;
  const files = data?.items.filter((i) => i.type === "file") || [];
  const single = data && data.current.type === "file" ? data.current : null;

  return (
    <div className="dv dv--public">
      <header className="dv-top">
        <Link href="/drive" className="dv-brand">
          <span className="dv-brand__mark"><IconDrive size={20} /></span>
          <span>Drive</span>
        </Link>
        <div className="dv-top__right">
          <Link href="/login" className="btn btn--ghost btn--sm">Sign in</Link>
        </div>
      </header>

      <main className="dv-public">
        {error ? (
          <div className="dv-empty">
            <div className="dv-empty__art">🔒</div>
            <h2>Link not available</h2>
            <p>{error}</p>
          </div>
        ) : !data ? (
          <div className="dv-skeleton">{Array.from({ length: 5 }).map((_, i) => <div key={i} className="dv-skeleton__row" />)}</div>
        ) : single ? (
          <div className="dv-public__file">
            <ItemGlyph type="file" mime={single.mime_type} name={single.name} size={88} />
            <h1>{single.name}</h1>
            <p className="dv-public__meta">
              {formatBytes(single.size_bytes)} · Shared by {single.owner_name}
              <span className="dv-public__tag"><IconGlobe size={14} /> Anyone with the link</span>
            </p>
            <div className="dv-public__actions">
              {["image", "video", "audio", "pdf", "text", "code"].includes(kindOf("file", single.mime_type, single.name)) && (
                <button type="button" className="btn btn--ghost btn--lg" onClick={() => setPreview(0)}>Preview</button>
              )}
              <a className="btn btn--primary btn--lg" href={dl(single.id)}>
                <IconDownload size={18} /> Download
              </a>
            </div>
          </div>
        ) : (
          <>
            <div className="dv-toolbar">
              <nav className="dv-crumbs" aria-label="Breadcrumb">
                {data.crumbs.map((c, i) => (
                  <span key={c.id} className="dv-crumb-wrap">
                    {i > 0 && <IconChevronRight size={16} />}
                    {i === data.crumbs.length - 1 ? (
                      <span className="dv-crumb is-current">{c.name}</span>
                    ) : (
                      <button type="button" className="dv-crumb" onClick={() => setFolderId(c.id === data.root.id ? null : c.id)}>
                        {c.name}
                      </button>
                    )}
                  </span>
                ))}
                <span className="dv-rolechip"><IconGlobe size={13} /> View only</span>
              </nav>
            </div>
            {data.items.length === 0 ? (
              <div className="dv-empty"><h2>This folder is empty</h2></div>
            ) : (
              <div className="dv-table" role="grid">
                <div className="dv-thead" role="row">
                  <span className="dv-th dv-cell--name">Name</span>
                  <span className="dv-th dv-cell--owner">Owner</span>
                  <span className="dv-th dv-cell--date">Last modified</span>
                  <span className="dv-th dv-cell--size">File size</span>
                  <span className="dv-th dv-cell--more" />
                </div>
                {data.items.map((item) => (
                  <div
                    key={item.id}
                    role="row"
                    tabIndex={0}
                    className="dv-row"
                    onDoubleClick={() => (item.type === "folder" ? setFolderId(item.id) : setPreview(files.findIndex((f) => f.id === item.id)))}
                    onClick={() => (item.type === "folder" ? setFolderId(item.id) : setPreview(files.findIndex((f) => f.id === item.id)))}
                    onKeyDown={(e) => e.key === "Enter" && (item.type === "folder" ? setFolderId(item.id) : setPreview(files.findIndex((f) => f.id === item.id)))}
                  >
                    <span className="dv-cell dv-cell--name">
                      <ItemGlyph type={item.type} mime={item.mime_type} name={item.name} size={24} />
                      <span className="dv-trunc">{item.name}</span>
                    </span>
                    <span className="dv-cell dv-cell--owner">{item.owner_name}</span>
                    <span className="dv-cell dv-cell--date">{new Date(item.updated_at).toLocaleDateString()}</span>
                    <span className="dv-cell dv-cell--size">{item.type === "folder" ? "—" : formatBytes(item.size_bytes)}</span>
                    <span className="dv-cell dv-cell--more">
                      {item.type === "file" && (
                        <a className="dv-iconbtn dv-iconbtn--sm" href={dl(item.id)} onClick={(e) => e.stopPropagation()} aria-label={`Download ${item.name}`}>
                          <IconDownload size={18} />
                        </a>
                      )}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </main>

      {preview !== null && preview >= 0 && (single ? [single] : files).length > 0 && (
        <PreviewModal
          items={single ? [single] : files}
          index={preview}
          onIndex={setPreview}
          onClose={() => setPreview(null)}
          token={token}
        />
      )}
    </div>
  );
}

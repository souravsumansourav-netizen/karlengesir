"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import type { DriveItem, DriveShare } from "@/lib/drive/types";
import { formatBytes } from "@/lib/utils";
import {
  IconChevronLeft,
  IconChevronRight,
  IconClose,
  IconDownload,
  IconGlobe,
  IconLink,
  IconLock,
  ItemGlyph,
  kindOf,
} from "./icons";

/* ── Shared shell ── */
export function Sheet({
  title,
  onClose,
  children,
  width = 460,
  labelledBy = "dv-sheet-title",
}: {
  title: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
  width?: number;
  labelledBy?: string;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="dv-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dv-sheet" role="dialog" aria-modal="true" aria-labelledby={labelledBy} style={{ maxWidth: width }}>
        <div className="dv-sheet__head">
          <h2 id={labelledBy} className="dv-sheet__title">{title}</h2>
          <button type="button" className="dv-iconbtn" onClick={onClose} aria-label="Close">
            <IconClose size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/* ── New folder / Rename ── */
export function NameDialog({
  title,
  initial,
  confirmLabel,
  onSubmit,
  onClose,
}: {
  title: string;
  initial: string;
  confirmLabel: string;
  onSubmit: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    // Select the name without the extension, like Drive/Finder
    const dot = initial.lastIndexOf(".");
    el.setSelectionRange(0, dot > 0 ? dot : initial.length);
  }, [initial]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!value.trim()) return;
    setBusy(true);
    try {
      await onSubmit(value.trim());
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong");
      setBusy(false);
    }
  };

  return (
    <Sheet title={title} onClose={onClose} width={400}>
      <form onSubmit={submit} className="dv-form">
        <input ref={inputRef} className="form-input" value={value} onChange={(e) => setValue(e.target.value)} maxLength={255} aria-label="Name" />
        <div className="dv-sheet__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn--primary" disabled={busy || !value.trim()}>{confirmLabel}</button>
        </div>
      </form>
    </Sheet>
  );
}

/* ── Confirm ── */
export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  danger,
  onConfirm,
  onClose,
}: {
  title: string;
  body: React.ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Sheet title={title} onClose={onClose} width={420}>
      <p className="dv-sheet__body">{body}</p>
      <div className="dv-sheet__actions">
        <button type="button" className="btn btn--ghost" onClick={onClose}>Cancel</button>
        <button
          type="button"
          className={`btn ${danger ? "btn--destructive" : "btn--primary"}`}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onConfirm();
              onClose();
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Something went wrong");
              setBusy(false);
            }
          }}
        >
          {confirmLabel}
        </button>
      </div>
    </Sheet>
  );
}

/* ── Share ── */
export function ShareDialog({ item, onClose, onChanged }: { item: DriveItem; onClose: () => void; onChanged: () => void }) {
  const [loading, setLoading] = useState(true);
  const [owner, setOwner] = useState<{ username: string; email: string | null } | null>(null);
  const [people, setPeople] = useState<DriveShare[]>([]);
  const [link, setLink] = useState<{ enabled: boolean; token: string | null }>({ enabled: false, token: null });
  const [who, setWho] = useState("");
  const [role, setRole] = useState<"viewer" | "editor">("viewer");
  const [busy, setBusy] = useState(false);

  const base = `/api/drive/items/${item.id}/shares`;
  const linkUrl = link.token ? `${typeof window !== "undefined" ? window.location.origin : ""}/s/${link.token}` : "";

  const load = useCallback(async () => {
    const r = await fetch(base);
    const d = await r.json();
    if (!r.ok) {
      toast.error(d.error || "Could not load sharing");
      onClose();
      return;
    }
    setOwner(d.owner);
    setPeople(d.people);
    setLink(d.link);
    setLoading(false);
  }, [base, onClose]);

  useEffect(() => {
    load();
  }, [load]);

  const addPerson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!who.trim()) return;
    setBusy(true);
    const r = await fetch(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ user: who, role }) });
    const d = await r.json();
    setBusy(false);
    if (!r.ok) return toast.error(d.error || "Could not share");
    setPeople((p) => [...p.filter((x) => x.user_id !== d.person.user_id), d.person]);
    setWho("");
    toast.success(`Shared with ${d.person.username}`);
    onChanged();
  };

  const changeRole = async (p: DriveShare, newRole: "viewer" | "editor" | "remove") => {
    if (newRole === "remove") {
      await fetch(`${base}?userId=${p.user_id}`, { method: "DELETE" });
      setPeople((list) => list.filter((x) => x.user_id !== p.user_id));
      onChanged();
      return;
    }
    await fetch(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ user: p.email || p.username, role: newRole }) });
    setPeople((list) => list.map((x) => (x.user_id === p.user_id ? { ...x, role: newRole } : x)));
  };

  const setLinkEnabled = async (enabled: boolean) => {
    const r = await fetch(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ link: enabled }) });
    const d = await r.json();
    if (!r.ok) return toast.error(d.error || "Could not update link");
    setLink(d.link);
    onChanged();
    if (enabled && d.link.token) {
      await navigator.clipboard?.writeText(`${window.location.origin}/s/${d.link.token}`).catch(() => {});
      toast.success("Link copied");
    }
  };

  return (
    <Sheet title={<>Share “<span className="dv-trunc">{item.name}</span>”</>} onClose={onClose} width={520}>
      {loading ? (
        <div className="dv-sheet__loading">Loading…</div>
      ) : (
        <>
          <form className="dv-share__add" onSubmit={addPerson}>
            <input
              className="form-input"
              placeholder="Add people by email or username"
              value={who}
              onChange={(e) => setWho(e.target.value)}
              aria-label="Email or username"
              autoFocus
            />
            <select className="form-select dv-share__role" value={role} onChange={(e) => setRole(e.target.value as "viewer" | "editor")} aria-label="Access level">
              <option value="viewer">Viewer</option>
              <option value="editor">Editor</option>
            </select>
            <button type="submit" className="btn btn--primary" disabled={busy || !who.trim()}>Share</button>
          </form>

          <div className="dv-share__section">People with access</div>
          <ul className="dv-share__people">
            {owner && (
              <li>
                <span className="dv-avatar">{owner.username[0]?.toUpperCase()}</span>
                <span className="dv-share__who">
                  <strong>{owner.username}</strong>
                  <small>{owner.email}</small>
                </span>
                <span className="dv-share__owner">Owner</span>
              </li>
            )}
            {people.map((p) => (
              <li key={p.user_id}>
                <span className="dv-avatar">{p.username[0]?.toUpperCase()}</span>
                <span className="dv-share__who">
                  <strong>{p.username}</strong>
                  <small>{p.email}</small>
                </span>
                <select
                  className="form-select dv-share__role"
                  value={p.role}
                  onChange={(e) => changeRole(p, e.target.value as "viewer" | "editor" | "remove")}
                  aria-label={`Access for ${p.username}`}
                >
                  <option value="viewer">Viewer</option>
                  <option value="editor">Editor</option>
                  <option value="remove">Remove access</option>
                </select>
              </li>
            ))}
          </ul>

          <div className="dv-share__section">General access</div>
          <div className="dv-share__general">
            <span className={`dv-share__badge ${link.enabled ? "is-on" : ""}`}>
              {link.enabled ? <IconGlobe size={18} /> : <IconLock size={18} />}
            </span>
            <span className="dv-share__who">
              <select
                className="dv-share__plain"
                value={link.enabled ? "anyone" : "restricted"}
                onChange={(e) => setLinkEnabled(e.target.value === "anyone")}
                aria-label="General access"
              >
                <option value="restricted">Restricted</option>
                <option value="anyone">Anyone with the link</option>
              </select>
              <small>
                {link.enabled
                  ? "Anyone on the internet with the link can view and download"
                  : "Only people with access can open with the link"}
              </small>
            </span>
          </div>

          <div className="dv-sheet__actions dv-sheet__actions--split">
            <button
              type="button"
              className="btn btn--ghost"
              onClick={async () => {
                if (!link.enabled) return setLinkEnabled(true);
                await navigator.clipboard?.writeText(linkUrl).catch(() => {});
                toast.success("Link copied");
              }}
            >
              <IconLink size={16} /> Copy link
            </button>
            <button type="button" className="btn btn--primary" onClick={onClose}>Done</button>
          </div>
        </>
      )}
    </Sheet>
  );
}

/* ── Move ── */
export function MoveDialog({
  items,
  onMove,
  onClose,
}: {
  items: DriveItem[];
  onMove: (targetId: string | null) => Promise<void>;
  onClose: () => void;
}) {
  const [stack, setStack] = useState<{ id: string | null; name: string }[]>([{ id: null, name: "My Drive" }]);
  const [folders, setFolders] = useState<DriveItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const current = stack[stack.length - 1];
  const movingIds = new Set(items.map((i) => i.id));

  useEffect(() => {
    setLoading(true);
    const qs = current.id ? `parent=${current.id}` : "view=my";
    fetch(`/api/drive/items?${qs}&foldersOnly=1`)
      .then((r) => r.json())
      .then((d) => setFolders((d.items || []).filter((f: DriveItem) => f.role === "owner")))
      .finally(() => setLoading(false));
  }, [current.id]);

  const alreadyHere = items.every((i) => (i.parent_id || null) === current.id);

  return (
    <Sheet title={items.length === 1 ? <>Move “<span className="dv-trunc">{items[0].name}</span>”</> : `Move ${items.length} items`} onClose={onClose} width={480}>
      <div className="dv-move__bar">
        {stack.length > 1 && (
          <button type="button" className="dv-iconbtn" onClick={() => setStack((s) => s.slice(0, -1))} aria-label="Back">
            <IconChevronLeft size={18} />
          </button>
        )}
        <strong className="dv-trunc">{current.name}</strong>
      </div>
      <div className="dv-move__list" role="listbox" aria-label="Folders">
        {loading ? (
          <div className="dv-sheet__loading">Loading…</div>
        ) : folders.length === 0 ? (
          <div className="dv-sheet__loading">No folders here</div>
        ) : (
          folders.map((f) => {
            const disabled = movingIds.has(f.id);
            return (
              <button
                key={f.id}
                type="button"
                className="dv-move__row"
                disabled={disabled}
                onClick={() => setStack((s) => [...s, { id: f.id, name: f.name }])}
              >
                <ItemGlyph type="folder" mime={null} name={f.name} size={22} />
                <span className="dv-trunc">{f.name}</span>
                <IconChevronRight size={16} />
              </button>
            );
          })
        )}
      </div>
      <div className="dv-sheet__actions">
        <button type="button" className="btn btn--ghost" onClick={onClose}>Cancel</button>
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy || alreadyHere}
          onClick={async () => {
            setBusy(true);
            try {
              await onMove(current.id);
              onClose();
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Move failed");
              setBusy(false);
            }
          }}
        >
          Move here
        </button>
      </div>
    </Sheet>
  );
}

/* ── Preview ── */
export function PreviewModal({
  items,
  index,
  onIndex,
  onClose,
  token,
}: {
  items: DriveItem[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
  token?: string;
}) {
  const item = items[index];
  const qs = token ? `&token=${encodeURIComponent(token)}` : "";
  const src = `/api/drive/download/${item.id}?inline=1${qs}`;
  const dl = `/api/drive/download/${item.id}?${token ? `token=${encodeURIComponent(token)}` : ""}`;
  const kind = kindOf(item.type, item.mime_type, item.name);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight" && index < items.length - 1) onIndex(index + 1);
      if (e.key === "ArrowLeft" && index > 0) onIndex(index - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, items.length, onClose, onIndex]);

  let body: React.ReactNode;
  // eslint-disable-next-line @next/next/no-img-element
  if (kind === "image") body = <img src={src} alt={item.name} className="dv-preview__media" />;
  else if (kind === "video") body = <video src={src} controls autoPlay className="dv-preview__media" />;
  else if (kind === "audio") body = <audio src={src} controls autoPlay className="dv-preview__audio" />;
  else if (kind === "pdf" || kind === "text" || kind === "code") body = <iframe src={src} title={item.name} className="dv-preview__frame" />;
  else
    body = (
      <div className="dv-preview__none">
        <ItemGlyph type="file" mime={item.mime_type} name={item.name} size={72} />
        <p>No preview available</p>
        <a className="btn btn--primary" href={dl}>
          <IconDownload size={16} /> Download
        </a>
      </div>
    );

  return (
    <div className="dv-preview" role="dialog" aria-modal="true" aria-label={`Preview ${item.name}`}>
      <div className="dv-preview__bar">
        <button type="button" className="dv-iconbtn dv-iconbtn--light" onClick={onClose} aria-label="Close preview">
          <IconClose size={20} />
        </button>
        <ItemGlyph type="file" mime={item.mime_type} name={item.name} size={22} />
        <span className="dv-preview__name">{item.name}</span>
        <span className="dv-preview__meta">{formatBytes(item.size_bytes)}</span>
        <a className="dv-iconbtn dv-iconbtn--light" href={dl} aria-label="Download" title="Download">
          <IconDownload size={20} />
        </a>
      </div>
      <div className="dv-preview__stage" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        {index > 0 && (
          <button type="button" className="dv-preview__nav dv-preview__nav--prev" onClick={() => onIndex(index - 1)} aria-label="Previous">
            <IconChevronLeft size={26} />
          </button>
        )}
        <div className="dv-preview__content" key={item.id}>{body}</div>
        {index < items.length - 1 && (
          <button type="button" className="dv-preview__nav dv-preview__nav--next" onClick={() => onIndex(index + 1)} aria-label="Next">
            <IconChevronRight size={26} />
          </button>
        )}
      </div>
    </div>
  );
}

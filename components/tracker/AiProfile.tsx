"use client";

import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { IconClose } from "./icons";

interface Profile {
  profile: string;
  edited: boolean;
  built_at: string;
}

/** "What the AI knows about how I work": read it, correct it, or go back to automatic. */
export function AiProfile({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [data, setData] = useState<Profile | null>(null);
  const [text, setText] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setEditing(false);
    setData(null);
    fetch("/api/tracker/ai/profile")
      .then((r) => r.json())
      .then((d: Profile & { error?: string }) => {
        if (d.error) throw new Error(d.error);
        setData(d);
        setText(d.profile);
      })
      .catch((e) => toast.error(e instanceof Error ? e.message : "Couldn't load it"));
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const save = async (profile: string | null) => {
    setBusy(true);
    try {
      const r = await fetch("/api/tracker/ai/profile", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ profile }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Couldn't save");
      setData(d);
      setText(d.profile);
      setEditing(false);
      toast.success(profile === null ? "Back to automatic" : "Saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save");
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;
  return (
    <div className="ap-layer" role="presentation" onClick={onClose}>
      <div className="ap-sheet" role="dialog" aria-modal="true" aria-label="How you work" onClick={(e) => e.stopPropagation()}>
        <header className="ap-head">
          <div>
            <p className="ap-eyebrow">✦ AI profile</p>
            <h2>How you work</h2>
          </div>
          <button type="button" className="sb-close" onClick={onClose} aria-label="Close">
            <IconClose size={16} />
          </button>
        </header>
        <p className="ap-note">
          Built from your history (what you finish, how fast, which deadlines move, which suggestions you take) and sent with your tasks when the AI orders your day.
          {data?.edited ? " You've edited it, so it won't be rebuilt automatically." : " Rebuilt about once a day."}
        </p>
        {!data ? (
          <p className="ap-loading">Loading…</p>
        ) : editing ? (
          <textarea className="ap-text" value={text} onChange={(e) => setText(e.target.value)} rows={12} maxLength={2500} autoFocus />
        ) : (
          <div className="ap-read">{data.profile ? data.profile : "Nothing yet — it fills in as you use the Tracker."}</div>
        )}
        <footer className="ap-foot">
          {data?.edited && !editing && (
            <button type="button" className="tk-btn tk-btn--plain" disabled={busy} onClick={() => save(null)}>
              Back to automatic
            </button>
          )}
          <span className="tk-grow" />
          {editing ? (
            <>
              <button type="button" className="tk-btn tk-btn--plain" onClick={() => setEditing(false)}>
                Cancel
              </button>
              <button type="button" className="tk-btn tk-btn--primary" disabled={busy} onClick={() => save(text)}>
                {busy ? "Saving…" : "Save"}
              </button>
            </>
          ) : (
            <button type="button" className="tk-btn tk-btn--primary" disabled={!data} onClick={() => setEditing(true)}>
              Edit
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}

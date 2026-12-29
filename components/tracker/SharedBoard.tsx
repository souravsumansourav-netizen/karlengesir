"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { daysFromToday, friendlyDate } from "@/lib/tracker/dates";
import { gradientOf, type TrackerCategory, type TrackerTask } from "@/lib/tracker/types";
import { IconCalendar, IconCheck, IconClose, IconPeople, IconPlus, IconSearch } from "./icons";

interface Props {
  open: boolean;
  meId: string | null;
  /** Every task the API returned; this panel shows the shared ones. */
  tasks: TrackerTask[];
  categories: TrackerCategory[];
  busy: string | null;
  onClose: () => void;
  onAdd: (t: TrackerTask) => void;
}

/**
 * The shared board: tasks people chose to share, from everyone. Add one to your board and
 * it stays in sync — anyone who added it can edit and finish it.
 */
export function SharedBoard({ open, meId, tasks, categories, busy, onClose, onAdd }: Props) {
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [tab, setTab] = useState<"others" | "mine">("others");
  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const shared = tasks.filter((t) => t.space === "shared" && t.status !== "done");
  const q = query.trim().toLowerCase();
  const list = shared
    .filter((t) => (tab === "mine" ? t.owner_id === meId : t.owner_id !== meId))
    .filter((t) => !q || t.title.toLowerCase().includes(q) || (t.owner_name || "").toLowerCase().includes(q))
    .sort((a, b) => Number(a.on_board) - Number(b.on_board) || b.created_at.localeCompare(a.created_at));
  const newCount = shared.filter((t) => t.owner_id !== meId && !t.on_board).length;

  return (
    <div className={`sb-layer ${open ? "is-open" : ""}`} aria-hidden={!open}>
      <div className="sb-scrim" onClick={onClose} />
      <aside className="sb-panel" role="dialog" aria-modal="true" aria-label="Shared board" inert={!open}>
        <header className="sb-head">
          <span className="sb-head__icon" aria-hidden="true">
            <IconPeople size={18} />
          </span>
          <div>
            <h2>Shared board</h2>
            <p>Tasks people shared. Add one and it stays in sync for everyone who has it.</p>
          </div>
          <button type="button" className="sb-close" onClick={onClose} aria-label="Close shared board">
            <IconClose size={16} />
          </button>
        </header>

        <div className="sb-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === "others"} className={tab === "others" ? "is-on" : ""} onClick={() => setTab("others")}>
            From others {newCount > 0 && <b>{newCount}</b>}
          </button>
          <button type="button" role="tab" aria-selected={tab === "mine"} className={tab === "mine" ? "is-on" : ""} onClick={() => setTab("mine")}>
            Shared by me
          </button>
        </div>
        <label className="sb-search">
          <IconSearch size={15} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search shared tasks or people…" aria-label="Search shared tasks" />
        </label>

        <div className="sb-list">
          {list.length === 0 && (
            <p className="sb-empty">
              {tab === "mine" ? "You haven't shared anything yet. Turn on “Share to board” in a task." : q ? "Nothing matches." : "Nothing shared by others yet."}
            </p>
          )}
          {list.map((t) => {
            const cat = t.category_id ? catById.get(t.category_id) : undefined;
            const overdue = t.due_date && daysFromToday(t.due_date) < 0;
            return (
              <div key={t.id} className="sb-row" style={{ "--sb-c": cat?.color || gradientOf(t).to } as CSSProperties}>
                <button type="button" className="sb-row__main" aria-expanded={openId === t.id} onClick={() => setOpenId(openId === t.id ? null : t.id)}>
                  <span className="sb-row__title">{t.title}</span>
                  <span className="sb-row__meta">
                    {tab === "others" && <span>{t.owner_name || "Someone"}</span>}
                    {cat && (
                      <span className="sb-row__cat">
                        <i aria-hidden="true" />
                        {cat.name}
                      </span>
                    )}
                    {t.due_date && (
                      <span className={overdue ? "is-overdue" : ""}>
                        <IconCalendar size={11} /> {friendlyDate(t.due_date)}
                      </span>
                    )}
                    {t.board_count > 0 && <span>{t.board_count === 1 ? "1 person added" : `${t.board_count} people added`}</span>}
                  </span>
                  {openId === t.id && (
                    <span className="sb-row__more">
                      {t.description ? t.description.slice(0, 600) : "No notes."}
                      {t.milestones?.length ? ` · ${t.milestones.filter((m) => m.done).length} of ${t.milestones.length} milestones done` : ""}
                    </span>
                  )}
                </button>
                {tab === "others" &&
                  (t.on_board ? (
                    <span className="sb-added">
                      <IconCheck size={13} /> On your board
                    </span>
                  ) : (
                    <button type="button" className="sb-add" disabled={busy === t.id} onClick={() => onAdd(t)}>
                      <IconPlus size={14} /> Add to my board
                    </button>
                  ))}
              </div>
            );
          })}
        </div>
      </aside>
    </div>
  );
}

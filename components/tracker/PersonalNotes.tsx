"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { PERSONAL_COLORS, type PersonalColor, type PersonalTask } from "@/lib/tracker/personal";
import { IconBell, IconLock, IconPlus, IconSearch, IconSidebar, IconTrash } from "./icons";
import { ReminderPicker } from "./Reminders";
import { NoteBody, checklistCount, plainLine } from "./NoteBody";
import { useTabAction } from "@/lib/app/tabAction";

interface PersonalReminder {
  id: string;
  personal_id: string;
  remind_at: string;
}

const shortWhen = (iso: string) => {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today
    ? d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })
    : d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
};

/**
 * Personal: private, notes-style tasks (Apple Notes layout — list on the left, the open note on the right).
 * Separate from every other Tracker list; never shared. Completed notes clear after 24 hours.
 */

const RIBBON: Record<PersonalColor, string> = { blue: "#4285F4", red: "#EA4335", yellow: "#FBBC05", green: "#34A853" };
const COLOR_NAME: Record<PersonalColor, string> = { blue: "Blue", red: "Red", yellow: "Yellow", green: "Green" };
const DAY = 24 * 3_600_000;

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { "content-type": "application/json", ...(init?.headers || {}) } });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || "Something went wrong.");
  return json as T;
}

function when(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  if (now.getTime() - d.getTime() < 6 * DAY) return d.toLocaleDateString("en-IN", { weekday: "long" });
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}

function clearsIn(doneAt: string): string {
  const left = Math.max(0, DAY - (Date.now() - Date.parse(doneAt)));
  const h = Math.floor(left / 3_600_000);
  return h >= 1 ? `Clears in ${h}h` : `Clears in ${Math.max(1, Math.round(left / 60_000))} min`;
}

const preview = (t: PersonalTask) => t.body.split("\n").map(plainLine).find((l) => l.trim())?.trim() || "No additional text";

export function PersonalNotes({ isPhone, onMenu, openId: wantOpen = null }: { isPhone: boolean; onMenu: () => void; openId?: string | null }) {
  const [items, setItems] = useState<PersonalTask[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [justDone, setJustDone] = useState<string | null>(null);
  const timers = useRef(new Map<string, number>());
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const [reminders, setReminders] = useState<PersonalReminder[]>([]);

  useEffect(() => {
    api<{ items: PersonalTask[] }>("/api/tracker/personal")
      .then((r) => {
        setItems(r.items);
        if (wantOpen && r.items.some((x) => x.id === wantOpen)) setOpenId(wantOpen);
        else if (!isPhone) setOpenId(r.items.find((x) => !x.done_at)?.id ?? null);
      })
      .catch((e) => {
        setError(e instanceof Error ? e.message : "Couldn't load personal tasks.");
        setItems([]);
      });
    api<{ items: PersonalReminder[] }>("/api/tracker/personal/reminders")
      .then((r) => setReminders(r.items || []))
      .catch(() => {});
    const t = timers.current;
    return () => t.forEach((id) => window.clearTimeout(id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const q = query.trim().toLowerCase();
  const match = (t: PersonalTask) => !q || t.title.toLowerCase().includes(q) || t.body.toLowerCase().includes(q);
  const open = useMemo(() => (items || []).filter((t) => !t.done_at && match(t)), [items, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const done = useMemo(() => (items || []).filter((t) => t.done_at && match(t)).sort((a, b) => Date.parse(b.done_at!) - Date.parse(a.done_at!)), [items, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const current = items?.find((t) => t.id === openId) || null;

  const patchLocal = (id: string, p: Partial<PersonalTask>) => setItems((list) => (list || []).map((t) => (t.id === id ? { ...t, ...p } : t)));

  /** Typing saves on its own, a moment after you stop. */
  const edit = (id: string, p: Partial<Pick<PersonalTask, "title" | "body">>) => {
    patchLocal(id, { ...p, updated_at: new Date().toISOString() });
    const key = `${id}:${Object.keys(p)[0]}`;
    window.clearTimeout(timers.current.get(key));
    timers.current.set(
      key,
      window.setTimeout(() => {
        timers.current.delete(key);
        api(`/api/tracker/personal/${id}`, { method: "PATCH", body: JSON.stringify(p) }).catch(() => toast.error("Couldn't save — check your connection."));
      }, 600)
    );
  };

  const setColor = (t: PersonalTask, color: PersonalColor) => {
    patchLocal(t.id, { color });
    api(`/api/tracker/personal/${t.id}`, { method: "PATCH", body: JSON.stringify({ color }) }).catch(() => toast.error("Couldn't change the colour."));
  };

  const create = async () => {
    // Reuse an untouched blank note instead of stacking empties.
    const blank = (items || []).find((t) => !t.done_at && !t.title.trim() && !t.body.trim());
    if (blank) {
      setOpenId(blank.id);
      window.setTimeout(() => titleRef.current?.focus(), 60);
      return;
    }
    const used = (items || []).filter((t) => !t.done_at).map((t) => t.color);
    const color = PERSONAL_COLORS.find((c) => !used.includes(c)) || PERSONAL_COLORS[(items?.length || 0) % PERSONAL_COLORS.length];
    try {
      const t = await api<PersonalTask>("/api/tracker/personal", { method: "POST", body: JSON.stringify({ color }) });
      setItems((list) => [t, ...(list || [])]);
      setQuery("");
      setOpenId(t.id);
      window.setTimeout(() => titleRef.current?.focus(), 60);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't create it.");
    }
  };

  const toggleDone = (t: PersonalTask) => {
    const done_at = t.done_at ? null : new Date().toISOString();
    if (done_at) {
      setJustDone(t.id);
      window.setTimeout(() => setJustDone((x) => (x === t.id ? null : x)), 700);
    }
    patchLocal(t.id, { done_at });
    if (done_at && t.id === openId && !isPhone) setOpenId(open.find((x) => x.id !== t.id)?.id ?? t.id);
    api(`/api/tracker/personal/${t.id}`, { method: "PATCH", body: JSON.stringify({ done: !!done_at }) }).catch(() => {
      patchLocal(t.id, { done_at: t.done_at });
      toast.error("Couldn't update it.");
    });
    if (done_at) toast.success("Done — it clears in 24 hours", { id: "personal-done" });
  };

  const addReminder = async (t: PersonalTask, iso: string) => {
    const r = await api<{ item: PersonalReminder }>("/api/tracker/personal/reminders", { method: "POST", body: JSON.stringify({ personalId: t.id, remindAt: iso }) });
    setReminders((l) => [...l, r.item].sort((a, b) => a.remind_at.localeCompare(b.remind_at)));
    toast.success(`Reminder set for ${shortWhen(iso)}`, { id: "personal-rem" });
  };
  const removeReminder = (id: string) => {
    const before = reminders;
    setReminders((l) => l.filter((r) => r.id !== id));
    api(`/api/tracker/personal/reminders?id=${id}`, { method: "DELETE" }).catch(() => {
      setReminders(before);
      toast.error("Couldn't remove the reminder.");
    });
  };
  const remOf = (id: string) => reminders.filter((r) => r.personal_id === id && Date.parse(r.remind_at) > Date.now() - 60_000);

  const remove = (t: PersonalTask) => {
    const before = items;
    setItems((list) => (list || []).filter((x) => x.id !== t.id));
    if (openId === t.id) setOpenId(isPhone ? null : open.find((x) => x.id !== t.id)?.id ?? null);
    api(`/api/tracker/personal/${t.id}`, { method: "DELETE" }).catch(() => {
      setItems(before);
      toast.error("Couldn't delete it.");
    });
  };

  useTabAction("New personal task", () => void create());

  /* Leaving a note that was never written in removes it. */
  const leave = () => {
    if (current && !current.title.trim() && !current.body.trim() && !current.done_at) remove(current);
    setOpenId(null);
  };

  const row = (t: PersonalTask) => (
    <li key={t.id} className={`pn-row ${t.id === openId ? "is-open" : ""} ${t.done_at ? "is-done" : ""} ${justDone === t.id ? "is-ticking" : ""}`} style={{ ["--rb" as string]: RIBBON[t.color] }}>
      <button type="button" className={`pn-check ${t.done_at ? "is-on" : ""}`} onClick={() => toggleDone(t)} aria-label={t.done_at ? "Mark not done" : "Mark complete"} title={t.done_at ? "Mark not done" : "Complete"}>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
      </button>
      <button
        type="button"
        className="pn-row__main"
        onClick={() => {
          if (current && current.id !== t.id && !current.title.trim() && !current.body.trim() && !current.done_at) remove(current);
          setOpenId(t.id);
        }}
      >
        <b>{t.title.trim() || "New task"}</b>
        <span>
          <time>{t.done_at ? clearsIn(t.done_at) : when(t.updated_at)}</time>
          {(() => {
            const c = checklistCount(t.body);
            return c.total > 0 && <em className={`pn-row__count ${c.done === c.total ? "is-all" : ""}`}>{c.done}/{c.total}</em>;
          })()}
          {!t.done_at && remOf(t.id)[0] && (
            <em className="pn-row__rem">
              <IconBell size={10} />
              {shortWhen(remOf(t.id)[0].remind_at)}
            </em>
          )}{" "}
          {preview(t)}
        </span>
      </button>
    </li>
  );

  const list = (
    <section className="pn-list" aria-label="Personal tasks">
      <header className="pn-list__head">
        {isPhone && (
          <button type="button" className="tk-iconbtn" onClick={onMenu} aria-label="Open sidebar">
            <IconSidebar />
          </button>
        )}
        <div className="pn-list__titles">
          <h1>Personal</h1>
          <p><IconLock size={12} /> Only you can see these</p>
        </div>
        <button type="button" className="pn-new" onClick={create} aria-label="New personal task" title="New personal task">
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>
        </button>
      </header>
      <label className="pn-search">
        <IconSearch />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" aria-label="Search personal tasks" />
      </label>
      <div className="pn-list__scroll">
        {items === null ? (
          <div className="pn-skel">{[0, 1, 2].map((i) => <i key={i} />)}</div>
        ) : error ? (
          <p className="pn-empty">{error}</p>
        ) : !open.length && !done.length ? (
          <div className="pn-empty">
            <p>{q ? "Nothing matches." : "Nothing here yet."}</p>
            {!q && <button type="button" className="pn-empty__btn" onClick={create}><IconPlus size={14} /> New personal task</button>}
          </div>
        ) : (
          <>
            {open.length > 0 && <ul className="pn-rows">{open.map(row)}</ul>}
            {done.length > 0 && (
              <>
                <p className="pn-section">Completed · clears after 24 hours</p>
                <ul className="pn-rows">{done.map(row)}</ul>
              </>
            )}
          </>
        )}
      </div>
      <footer className="pn-list__foot">{open.length} {open.length === 1 ? "task" : "tasks"}</footer>
    </section>
  );

  const note = current ? (
    <article className={`pn-note ${current.done_at ? "is-done" : ""}`} style={{ ["--rb" as string]: RIBBON[current.color] }} key={current.id} data-hide-tabbar={isPhone || undefined}>
      <span className="pn-ribbon" aria-hidden="true" />
      <header className="pn-note__bar">
        {isPhone && (
          <button type="button" className="pn-back" onClick={leave}>
            <svg width="11" height="18" viewBox="0 0 11 18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 2 2 9l7 7" /></svg>
            Personal
          </button>
        )}
        <div className="pn-colors" role="radiogroup" aria-label="Ribbon colour">
          {PERSONAL_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={current.color === c}
              aria-label={COLOR_NAME[c]}
              title={COLOR_NAME[c]}
              className={`pn-color ${current.color === c ? "is-on" : ""}`}
              style={{ ["--c" as string]: RIBBON[c] }}
              onClick={() => setColor(current, c)}
            />
          ))}
        </div>
        <span className="pn-grow" />
        <button type="button" className="pn-icon" onClick={() => remove(current)} aria-label="Delete" title="Delete">
          <IconTrash size={17} />
        </button>
        <button type="button" className={`pn-complete ${current.done_at ? "is-on" : ""}`} onClick={() => toggleDone(current)}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
          {current.done_at ? "Completed" : "Complete"}
        </button>
      </header>
      <div className="pn-note__page">
        <time className="pn-note__date">
          {new Date(current.updated_at).toLocaleString("en-IN", { day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" })}
          {current.done_at ? ` · ${clearsIn(current.done_at)}` : ""}
        </time>
        <div className="pn-note__rem">
          <ReminderPicker
            items={remOf(current.id).map((r) => ({ id: r.id, task_id: r.personal_id, remind_at: r.remind_at }))}
            due={null}
            done={!!current.done_at}
            onAdd={(iso) => addReminder(current, iso)}
            onRemove={removeReminder}
          />
        </div>
        <textarea
          ref={titleRef}
          className="pn-note__title"
          value={current.title}
          rows={1}
          placeholder="Title"
          onChange={(e) => edit(current.id, { title: e.target.value.replace(/\n/g, " ") })}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.parentElement?.querySelector<HTMLElement>(".pn-body textarea, .pn-body input")?.focus();
            }
          }}
          aria-label="Title"
        />
        <NoteBody value={current.body} onChange={(body) => edit(current.id, { body })} />
      </div>
    </article>
  ) : (
    <div className="pn-blank">
      <span className="pn-blank__ico"><IconLock size={22} /></span>
      <p>Pick a personal task, or start a new one.</p>
      <button type="button" className="pn-empty__btn" onClick={create}><IconPlus size={14} /> New personal task</button>
    </div>
  );

  /* Auto-grow the title box. */
  useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [current?.title, current?.id]);

  if (isPhone) return <div className="pn pn--phone">{current ? note : list}</div>;
  return (
    <div className="pn">
      {list}
      {note}
    </div>
  );
}

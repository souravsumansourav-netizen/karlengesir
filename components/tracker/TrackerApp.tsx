"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { useTheme } from "@/components/ThemeProvider";
import { daysFromToday, friendlyDate } from "@/lib/tracker/dates";
import { EmailFormatError, parseEml } from "@/lib/tracker/eml";
import { EmailViewer, type EmailRef } from "./EmailViewer";
import { NotifyButton } from "./NotifyButton";
import {
  EMAIL_MAX_BYTES,
  STATUSES,
  TIMELINES,
  TYPES,
  type TaskSpace,
  type TaskStatus,
  type TaskTimeline,
  type TaskType,
  type TrackerMe,
  type TrackerTask,
} from "@/lib/tracker/types";
import { TaskSheet, type EmailSource, type TaskDraft } from "./TaskSheet";
import {
  IconApps,
  IconCalendar,
  IconCheck,
  IconLock,
  IconMail,
  IconMoon,
  IconPeople,
  IconPlus,
  IconSearch,
  IconSun,
  IconTracker,
} from "./icons";

const TIMELINE_RANK: Record<TaskTimeline, number> = { immediate: 0, short: 1, long: 2 };
const typeLabel = (t: TaskType) => TYPES.find((x) => x.key === t)?.label ?? t;

/** Each person gets their own avatar colour (assigned in a stable order, so no two people share one). */
const AVATAR_COLOURS: [string, string][] = [
  ["#5e5ce6", "#0a84ff"],
  ["#ff375f", "#ff9f0a"],
  ["#30d158", "#00c7be"],
  ["#bf5af2", "#ff375f"],
  ["#ff9f0a", "#ffd60a"],
  ["#64d2ff", "#5e5ce6"],
];
/** A small, stable tilt per note (−0.9° … +0.9°) so the board feels hand-placed. */
function tilt(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return `${((h % 19) - 9) / 10}deg`;
}

const avatarStyle = (index: number): React.CSSProperties => {
  const [a, b] = AVATAR_COLOURS[Math.max(0, index) % AVATAR_COLOURS.length];
  return { ["--av-a" as string]: a, ["--av-b" as string]: b };
};

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: init?.body && !(init.body instanceof FormData) ? { "Content-Type": "application/json" } : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    window.location.href = `/login?next=${encodeURIComponent(location.pathname)}`;
  }
  if (!res.ok) throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  return data as T;
}

function sortTasks(list: TrackerTask[], status: TaskStatus): TrackerTask[] {
  if (status === "done") {
    return [...list].sort((a, b) => (b.completed_at || b.updated_at).localeCompare(a.completed_at || a.updated_at));
  }
  return [...list].sort(
    (a, b) =>
      TIMELINE_RANK[a.timeline] - TIMELINE_RANK[b.timeline] ||
      (a.due_date || "9999").localeCompare(b.due_date || "9999") ||
      b.created_at.localeCompare(a.created_at)
  );
}

type SheetState =
  | { mode: "create"; draft: TaskDraft; email?: EmailSource | null }
  | { mode: "edit"; task: TrackerTask };

export function TrackerApp() {
  const { theme, toggle } = useTheme();
  const [me, setMe] = useState<TrackerMe | null>(null);
  const [tasks, setTasks] = useState<TrackerTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [space, setSpace] = useState<TaskSpace>("shared");
  const [mailView, setMailView] = useState<EmailRef | null>(null);
  const [timelineFilter, setTimelineFilter] = useState<TaskTimeline | null>(null);
  const [typeFilter, setTypeFilter] = useState<TaskType | null>(null);
  const [query, setQuery] = useState("");
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropCol, setDropCol] = useState<TaskStatus | null>(null);
  const [fileOver, setFileOver] = useState(false);
  const [appsOpen, setAppsOpen] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);

  /* ── data ── */
  const load = useCallback(async (quiet = false) => {
    try {
      const d = await api<{ me: TrackerMe; tasks: TrackerTask[] }>("/api/tracker/tasks");
      setMe(d.me);
      setTasks(d.tasks);
      setLoadError(null);
    } catch (err) {
      if (!quiet) setLoadError(err instanceof Error ? err.message : "Could not load tasks");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("tk-space");
      if (saved === "shared" || saved === "private") setSpace(saved);
    } catch {
      /* ignore */
    }
    load();
    // Pick up the other person's changes when you come back to the tab, and every minute while it's open.
    const onFocus = () => document.visibilityState === "visible" && load(true);
    document.addEventListener("visibilitychange", onFocus);
    window.addEventListener("focus", onFocus);
    const timer = window.setInterval(onFocus, 60_000);
    return () => {
      document.removeEventListener("visibilitychange", onFocus);
      window.removeEventListener("focus", onFocus);
      window.clearInterval(timer);
    };
  }, [load]);

  const chooseSpace = (s: TaskSpace) => {
    setSpace(s);
    try {
      localStorage.setItem("tk-space", s);
    } catch {
      /* ignore */
    }
  };

  /* ── derived ── */
  const inSpace = useMemo(
    () => tasks.filter((t) => (space === "shared" ? t.space === "shared" : t.space === "private" && t.owner_id === me?.id)),
    [tasks, space, me]
  );
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return inSpace.filter(
      (t) =>
        (!timelineFilter || t.timeline === timelineFilter) &&
        (!typeFilter || t.type === typeFilter) &&
        (!q || t.title.toLowerCase().includes(q) || t.description.toLowerCase().includes(q))
    );
  }, [inSpace, timelineFilter, typeFilter, query]);

  const people = useMemo(() => [...new Set(tasks.map((t) => t.owner_id).concat(me ? [me.id] : []))].sort(), [tasks, me]);
  const colourOf = (id: string) => avatarStyle(people.indexOf(id));

  const open = inSpace.filter((t) => t.status !== "done");
  const stats = {
    now: open.filter((t) => t.timeline === "immediate").length,
    overdue: open.filter((t) => t.due_date && daysFromToday(t.due_date) < 0).length,
    week: open.filter((t) => t.due_date && daysFromToday(t.due_date) >= 0 && daysFromToday(t.due_date) <= 7).length,
    done: inSpace.length - open.length,
  };
  const counts = (key: TaskTimeline) => open.filter((t) => t.timeline === key).length;

  /* ── actions ── */
  const blankDraft = (over: Partial<TaskDraft> = {}): TaskDraft => ({
    title: "",
    description: "",
    type: typeFilter || "operational",
    timeline: timelineFilter || "short",
    status: "todo",
    space,
    dueDate: null,
    milestones: [],
    ...over,
  });

  const flash = (id: string) => {
    setFresh(id);
    window.setTimeout(() => setFresh((f) => (f === id ? null : f)), 1200);
  };

  const create = async (draft: TaskDraft, email?: EmailSource | null) => {
    try {
      const { task } = await api<{ task: TrackerTask }>("/api/tracker/tasks", {
        method: "POST",
        body: JSON.stringify({ ...draft, email: email ? { from: email.from, date: email.date } : undefined }),
      });
      let saved = task;
      if (email) {
        try {
          const fd = new FormData();
          fd.append("file", email.file);
          saved = (await api<{ task: TrackerTask }>(`/api/tracker/tasks/${task.id}/email`, { method: "POST", body: fd })).task;
        } catch (err) {
          toast.error(`Task added, but the email couldn't be attached: ${err instanceof Error ? err.message : ""}`);
        }
      }
      setTasks((list) => [saved, ...list]);
      if (draft.space !== space) chooseSpace(draft.space);
      flash(saved.id);
      toast.success("Task added");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not add the task");
      throw err;
    }
  };

  const update = async (id: string, patch: Partial<TaskDraft>, optimistic = true) => {
    const before = tasks;
    if (optimistic) {
      setTasks((list) =>
        list.map((t) =>
          t.id === id
            ? {
                ...t,
                ...("title" in patch ? { title: patch.title! } : {}),
                ...("description" in patch ? { description: patch.description! } : {}),
                ...("type" in patch ? { type: patch.type! } : {}),
                ...("timeline" in patch ? { timeline: patch.timeline! } : {}),
                ...("status" in patch
                  ? { status: patch.status!, completed_at: patch.status === "done" ? new Date().toISOString() : null }
                  : {}),
                ...("space" in patch ? { space: patch.space! } : {}),
                ...("dueDate" in patch ? { due_date: patch.dueDate ?? null } : {}),
                ...("milestones" in patch ? { milestones: patch.milestones! } : {}),
              }
            : t
        )
      );
    }
    try {
      const { task } = await api<{ task: TrackerTask }>(`/api/tracker/tasks/${id}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      setTasks((list) => list.map((t) => (t.id === id ? task : t)));
    } catch (err) {
      setTasks(before);
      toast.error(err instanceof Error ? err.message : "Could not save");
      throw err;
    }
  };

  const remove = async (id: string) => {
    try {
      await api(`/api/tracker/tasks/${id}`, { method: "DELETE" });
      setTasks((list) => list.filter((t) => t.id !== id));
      toast.success("Task deleted");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not delete");
      throw err;
    }
  };

  const importEmail = async (file: File) => {
    if (file.size > EMAIL_MAX_BYTES) {
      toast.error("That email is larger than 20 MB.");
      return;
    }
    if (!/\.(eml|msg)$/i.test(file.name) && file.type !== "message/rfc822") {
      toast.error("Drop an Outlook email saved as .eml");
      return;
    }
    try {
      const mail = await parseEml(file);
      const name = /\.eml$/i.test(file.name) ? file.name : `${(mail.subject || "email").slice(0, 80)}.eml`;
      const named = name === file.name ? file : new File([file], name, { type: "message/rfc822" });
      setSheet({
        mode: "create",
        draft: blankDraft({
          title: mail.subject || file.name.replace(/\.eml$/i, ""),
          description: mail.text,
        }),
        email: { file: named, from: mail.from, date: mail.date },
      });
    } catch (err) {
      toast.error(err instanceof EmailFormatError ? err.message : "Couldn't read that email.");
    }
  };

  /* ── keyboard: N = new task, / = search ── */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (sheet || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, select, [contenteditable]")) return;
      if (e.key === "n" || e.key === "N") {
        e.preventDefault();
        setSheet({ mode: "create", draft: blankDraft() });
      } else if (e.key === "/") {
        e.preventDefault();
        document.getElementById("tk-search")?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(() => {
    if (!appsOpen) return;
    const close = () => setAppsOpen(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [appsOpen]);

  /* ── drag & drop: cards between columns, .eml files onto the board ── */
  const isFileDrag = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes("Files");

  const onCardDrop = (status: TaskStatus) => {
    const id = dragId;
    setDragId(null);
    setDropCol(null);
    const t = tasks.find((x) => x.id === id);
    if (t && t.status !== status) {
      update(t.id, { status }).catch(() => {});
      if (status === "done") toast.success("Nice — marked done", { icon: "✓" });
    }
  };

  const filtersOn = !!(timelineFilter || typeFilter || query);

  return (
    <div
      className="tk-app"
      onDragEnter={(e) => {
        if (!isFileDrag(e)) return;
        dragDepth.current += 1;
        setFileOver(true);
      }}
      onDragLeave={(e) => {
        if (!isFileDrag(e)) return;
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (!dragDepth.current) setFileOver(false);
      }}
      onDragOver={(e) => isFileDrag(e) && e.preventDefault()}
      onDrop={(e) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        dragDepth.current = 0;
        setFileOver(false);
        const files = Array.from(e.dataTransfer.files);
        if (files[0]) importEmail(files[0]);
        if (files.length > 1) toast("One email at a time — imported the first.", { icon: "✉️" });
      }}
    >
      {/* ── Top bar ── */}
      <header className="tk-top">
        <Link href="/tracker" className="tk-brand">
          <span className="tk-brand__mark"><IconTracker size={18} /></span>
          <span>Tracker</span>
        </Link>

        <div className="tk-spaces" role="tablist" aria-label="Space">
          {(["shared", "private"] as const).map((s) => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={space === s}
              className={space === s ? "is-active" : ""}
              onClick={() => chooseSpace(s)}
            >
              {s === "shared" ? <IconPeople /> : <IconLock />}
              {s === "shared" ? "Shared" : "Private"}
            </button>
          ))}
        </div>

        <div className="tk-top__right">
          <NotifyButton />
          <button type="button" className="tk-iconbtn" onClick={toggle} aria-label="Toggle theme">
            {theme === "dark" ? <IconSun /> : <IconMoon />}
          </button>
          <div className="tk-pop">
            <button
              type="button"
              className="tk-iconbtn"
              aria-label="Apps"
              aria-expanded={appsOpen}
              onClick={(e) => {
                e.stopPropagation();
                setAppsOpen((v) => !v);
              }}
            >
              <IconApps />
            </button>
            {appsOpen && (
              <div className="tk-menu" role="menu">
                <Link href="/" role="menuitem">📁 Files</Link>
                <Link href="/board" role="menuitem">🗒️ Notes Board</Link>
                <Link href="/drive" role="menuitem">☁️ Drive</Link>
                <Link href="/admin" role="menuitem">⚙️ Admin</Link>
              </div>
            )}
          </div>
          {me && (
            <span className="tk-avatar" title={me.name} style={colourOf(me.id)}>
              {me.name.slice(0, 1).toUpperCase()}
            </span>
          )}
        </div>
      </header>

      <main className="tk-main">
        {/* ── Page head ── */}
        <section className="tk-head">
          <div>
            <h1 className="tk-h1">{space === "shared" ? "Shared" : "Private"}</h1>
            <p className="tk-sub">
              {space === "shared" ? "Everyone with full access sees these." : "Only you can see these."}
            </p>
          </div>
          <div className="tk-head__actions">
            <button type="button" className="tk-btn tk-btn--secondary" onClick={() => emailInput.current?.click()}>
              <IconMail size={16} /> Import email
            </button>
            <button type="button" className="tk-btn tk-btn--primary" onClick={() => setSheet({ mode: "create", draft: blankDraft() })}>
              <IconPlus size={16} /> New task
            </button>
            <input
              ref={emailInput}
              type="file"
              accept=".eml,message/rfc822"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) importEmail(f);
                e.target.value = "";
              }}
            />
          </div>
        </section>

        {/* ── At a glance ── */}
        <section className="tk-glance" aria-label="Summary">
          <button type="button" className={`tk-stat tk-tl--immediate ${timelineFilter === "immediate" ? "is-active" : ""}`} onClick={() => setTimelineFilter((f) => (f === "immediate" ? null : "immediate"))}>
            <b>{stats.now}</b>
            <span><span className="tk-dot" /> Need attention now</span>
          </button>
          <div className={`tk-stat ${stats.overdue ? "tk-stat--alert" : ""}`}>
            <b>{stats.overdue}</b>
            <span>Overdue</span>
          </div>
          <div className="tk-stat">
            <b>{stats.week}</b>
            <span>Due in 7 days</span>
          </div>
          <div className="tk-stat">
            <b>{stats.done}</b>
            <span>Done</span>
          </div>
        </section>

        {/* ── Filters ── */}
        <section className="tk-filters">
          <div className="tk-chips" role="group" aria-label="Filter by timeline">
            {TIMELINES.map((t) => (
              <button
                key={t.key}
                type="button"
                className={`tk-chip tk-tl--${t.key} ${timelineFilter === t.key ? "is-active" : ""}`}
                aria-pressed={timelineFilter === t.key}
                onClick={() => setTimelineFilter((f) => (f === t.key ? null : t.key))}
              >
                <span className="tk-dot" />
                {t.label}
                <span className="tk-chip__count">{counts(t.key)}</span>
              </button>
            ))}
            <span className="tk-divider" />
            {TYPES.map((t) => (
              <button
                key={t.key}
                type="button"
                className={`tk-chip ${typeFilter === t.key ? "is-active" : ""}`}
                aria-pressed={typeFilter === t.key}
                onClick={() => setTypeFilter((f) => (f === t.key ? null : t.key))}
              >
                {t.label}
              </button>
            ))}
            {filtersOn && (
              <button type="button" className="tk-chip tk-chip--clear" onClick={() => { setTimelineFilter(null); setTypeFilter(null); setQuery(""); }}>
                Clear
              </button>
            )}
          </div>
          <label className="tk-search">
            <IconSearch />
            <input id="tk-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" aria-label="Search tasks" />
            <kbd>/</kbd>
          </label>
        </section>

        {/* ── Board ── */}
        {loadError ? (
          <div className="tk-empty">
            <h2>Couldn&apos;t load tasks</h2>
            <p>{loadError}</p>
            <button type="button" className="tk-btn tk-btn--secondary" onClick={() => { setLoading(true); load(); }}>
              Try again
            </button>
          </div>
        ) : (
          <section className="tk-board">
            {STATUSES.map((col) => {
              const list = sortTasks(visible.filter((t) => t.status === col.key), col.key);
              return (
                <div
                  key={col.key}
                  className={`tk-col tk-col--${col.key} ${dropCol === col.key ? "is-drop" : ""}`}
                  onDragOver={(e) => {
                    if (!dragId) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (dropCol !== col.key) setDropCol(col.key);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropCol((c) => (c === col.key ? null : c));
                  }}
                  onDrop={(e) => {
                    if (!dragId) return;
                    e.preventDefault();
                    e.stopPropagation();
                    onCardDrop(col.key);
                  }}
                >
                  <div className="tk-col__head">
                    <span className="tk-col__title">
                      {col.key === "done" ? <IconCheck size={14} /> : <span className={`tk-ring tk-ring--${col.key}`} />}
                      {col.label}
                    </span>
                    <span className="tk-col__count">{list.length}</span>
                  </div>

                  <div className="tk-col__list">
                    {loading &&
                      [0, 1].map((i) => <div key={i} className="tk-card tk-card--skeleton" aria-hidden="true" />)}
                    {!loading &&
                      list.map((t) => {
                        const overdue = t.status !== "done" && t.due_date && daysFromToday(t.due_date) < 0;
                        const soon = t.status !== "done" && t.due_date && daysFromToday(t.due_date) <= 1 && !overdue;
                        return (
                          <article
                            key={t.id}
                            className={`tk-card tk-tl--${t.timeline} ${dragId === t.id ? "is-dragging" : ""} ${fresh === t.id ? "is-fresh" : ""} ${t.status === "done" ? "is-done" : ""}`}
                            style={{ ["--tilt" as string]: tilt(t.id) }}
                            draggable
                            tabIndex={0}
                            role="button"
                            aria-label={`${t.title}. ${TIMELINES.find((x) => x.key === t.timeline)?.label}, ${typeLabel(t.type)}. Open`}
                            onDragStart={(e) => {
                              setDragId(t.id);
                              e.dataTransfer.effectAllowed = "move";
                              e.dataTransfer.setData("text/plain", t.id);
                            }}
                            onDragEnd={() => {
                              setDragId(null);
                              setDropCol(null);
                            }}
                            onClick={() => setSheet({ mode: "edit", task: t })}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                setSheet({ mode: "edit", task: t });
                              }
                            }}
                          >
                            <div className="tk-card__row">
                              <button
                                type="button"
                                className={`tk-check ${t.status === "done" ? "is-on" : ""}`}
                                aria-label={t.status === "done" ? "Mark not done" : "Mark done"}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  update(t.id, { status: t.status === "done" ? "todo" : "done" }).catch(() => {});
                                }}
                              >
                                <IconCheck size={12} />
                              </button>
                              <h3 className="tk-card__title">{t.title}</h3>
                            </div>
                            {t.description && <p className="tk-card__desc">{t.description}</p>}
                            {t.milestones?.length > 0 && (() => {
                              const doneCount = t.milestones.filter((m) => m.done).length;
                              return (
                                <div className="tk-card__ms">
                                  <div className="tk-card__ms-head">
                                    <span>Milestones</span>
                                    <span className="tk-card__ms-bar" aria-hidden="true">
                                      <i style={{ width: `${(doneCount / t.milestones.length) * 100}%` }} />
                                    </span>
                                    <span className="tk-card__ms-count">
                                      {doneCount}/{t.milestones.length}
                                    </span>
                                  </div>
                                  {t.status !== "done" && (
                                    <ul>
                                      {t.milestones.map((m) => (
                                        <li key={m.id} className={m.done ? "is-done" : ""}>
                                          <button
                                            type="button"
                                            className={`tk-ms__check ${m.done ? "is-on" : ""}`}
                                            aria-pressed={m.done}
                                            aria-label={`${m.title}: ${m.done ? "achieved, mark not achieved" : "mark achieved"}`}
                                            onPointerDown={(e) => e.stopPropagation()}
                                            onKeyDown={(e) => e.stopPropagation()}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              update(t.id, {
                                                milestones: t.milestones.map((x) => (x.id === m.id ? { ...x, done: !x.done } : x)),
                                              }).catch(() => {});
                                            }}
                                          >
                                            <IconCheck size={10} />
                                          </button>
                                          <span title={m.title}>{m.title}</span>
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </div>
                              );
                            })()}
                            <div className="tk-card__foot">
                              <span className="tk-tag">
                                <span className="tk-dot" />
                                {typeLabel(t.type)}
                              </span>
                              {t.due_date && (
                                <span className={`tk-due ${overdue ? "is-overdue" : soon ? "is-soon" : ""}`}>
                                  <IconCalendar size={12} />
                                  {friendlyDate(t.due_date)}
                                </span>
                              )}
                              <span className="tk-grow" />
                              {t.has_email && (
                                <button
                                  type="button"
                                  className="tk-meta tk-meta--mail"
                                  title={t.email_from ? `Open email from ${t.email_from}` : "Open the original email"}
                                  aria-label="Open the original email"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setMailView({ kind: "task", taskId: t.id, name: t.email_name || "email.eml" });
                                  }}
                                  onPointerDown={(e) => e.stopPropagation()}
                                >
                                  <IconMail size={13} />
                                </button>
                              )}
                              {space === "shared" && t.owner_name && (
                                <span className="tk-avatar tk-avatar--sm" title={`Added by ${t.owner_name}`} style={colourOf(t.owner_id)}>
                                  {t.owner_name.slice(0, 1).toUpperCase()}
                                </span>
                              )}
                            </div>
                          </article>
                        );
                      })}
                    {!loading && !list.length && (
                      <div className="tk-col__empty">
                        {col.key === "todo"
                          ? filtersOn
                            ? "Nothing matches these filters."
                            : "All clear. Add a task or drop an email here."
                          : col.key === "doing"
                            ? "Drag a task here when you start it."
                            : "Finished tasks land here."}
                      </div>
                    )}
                  </div>

                  {col.key !== "done" && (
                    <button
                      type="button"
                      className="tk-col__add"
                      onClick={() => setSheet({ mode: "create", draft: blankDraft({ status: col.key }) })}
                    >
                      <IconPlus size={14} /> Add task
                    </button>
                  )}
                </div>
              );
            })}
          </section>
        )}
      </main>

      {fileOver && (
        <div className="tk-dropzone" aria-hidden="true">
          <div className="tk-dropzone__card">
            <IconMail size={28} />
            <b>Drop email to create a task</b>
            <span>Outlook .eml — subject and message fill in for you</span>
          </div>
        </div>
      )}

      {sheet && (
        <TaskSheet
          key={sheet.mode === "edit" ? sheet.task.id : `new-${sheet.email?.file.name || ""}`}
          task={sheet.mode === "edit" ? sheet.task : null}
          initial={
            sheet.mode === "edit"
              ? {
                  title: sheet.task.title,
                  description: sheet.task.description,
                  type: sheet.task.type,
                  timeline: sheet.task.timeline,
                  status: sheet.task.status,
                  space: sheet.task.space,
                  dueDate: sheet.task.due_date,
                  milestones: sheet.task.milestones ?? [],
                }
              : sheet.draft
          }
          email={sheet.mode === "create" ? sheet.email : null}
          canChangeSpace={sheet.mode === "create" || sheet.task.owner_id === me?.id}
          onClose={() => setSheet(null)}
          onSave={async (draft) => {
            if (sheet.mode === "create") return create(draft, sheet.email);
            const t = sheet.task;
            const patch: Partial<TaskDraft> = {};
            (Object.keys(draft) as (keyof TaskDraft)[]).forEach((k) => {
              const current =
                k === "dueDate" ? t.due_date : (t as unknown as Record<string, unknown>)[k];
              const changed =
                k === "milestones" ? JSON.stringify(draft[k]) !== JSON.stringify(current ?? []) : draft[k] !== current;
              if (changed) (patch as Record<string, unknown>)[k] = draft[k];
            });
            if (Object.keys(patch).length) await update(t.id, patch);
          }}
          onDelete={sheet.mode === "edit" ? () => remove(sheet.task.id) : undefined}
        />
      )}
      {mailView && <EmailViewer source={mailView} onClose={() => setMailView(null)} />}
    </div>
  );
}

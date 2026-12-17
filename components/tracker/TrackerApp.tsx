"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { useTheme } from "@/components/ThemeProvider";
import { daysFromToday, friendlyDate } from "@/lib/tracker/dates";
import { EmailFormatError, parseEml } from "@/lib/tracker/eml";
import { EmailViewer, type EmailRef } from "./EmailViewer";
import {
  EMAIL_MAX_BYTES,
  STATUSES,
  TIMELINES,
  TYPES,
  gradientOf,
  type TaskSpace,
  type TaskStatus,
  type TaskTimeline,
  type TaskType,
  statusFromMilestones,
  type TrackerCategory,
  type TrackerMe,
  type TodayItem,
  type TrackerTask,
} from "@/lib/tracker/types";
import { CategoryEditor, CategoryMap, IconMap, MiniJourney, StatusTabs } from "./Categories";
import { TaskSheet, type EmailSource, type TaskDraft } from "./TaskSheet";
import { STACK_MAX, TaskRail, TaskStack } from "./TaskStack";
import { TodaySheet, type TodayEntry } from "./TodaySheet";
import {
  IconApps,
  IconCalendar,
  IconCheck,
  IconLock,
  IconMail,
  IconMoon,
  IconPencil,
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
  // Immediate first, then the most recently added.
  return [...list].sort(
    (a, b) => TIMELINE_RANK[a.timeline] - TIMELINE_RANK[b.timeline] || b.created_at.localeCompare(a.created_at)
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
  const [categories, setCategories] = useState<TrackerCategory[]>([]);
  const [tab, setTab] = useState<TaskStatus>("todo");
  /** A category id, "none" for Uncategorised, or null for all. */
  const [catFilter, setCatFilter] = useState<string | null>(null);
  const [catEditor, setCatEditor] = useState<{ id: string | null } | null>(null);
  const [mapCat, setMapCat] = useState<string | null>(null);
  const [showOlder, setShowOlder] = useState(false);
  const [fileOver, setFileOver] = useState(false);
  const [appsOpen, setAppsOpen] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);
  const [todayItems, setTodayItems] = useState<TodayItem[]>([]);
  const [todayDate, setTodayDate] = useState("");
  const [todayOpen, setTodayOpen] = useState(false);
  const [todayReady, setTodayReady] = useState(false);
  const pillRef = useRef<HTMLButtonElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);

  /* ── data ── */
  const load = useCallback(async (quiet = false) => {
    try {
      const [d, c, td] = await Promise.all([
        api<{ me: TrackerMe; tasks: TrackerTask[] }>("/api/tracker/tasks"),
        api<{ categories: TrackerCategory[] }>("/api/tracker/categories").catch(() => null),
        api<{ today: string; items: TodayItem[] }>("/api/tracker/today").catch(() => null),
      ]);
      setMe(d.me);
      setTasks(d.tasks);
      if (c) setCategories(c.categories);
      if (td) {
        setTodayItems(td.items);
        setTodayDate(td.today);
        setTodayReady(true);
      }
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
    setCatFilter(null);
    try {
      localStorage.setItem("tk-space", s);
    } catch {
      /* ignore */
    }
  };

  /* ── Today (each person's own list) ── */
  const todayIds = useMemo(() => new Set(todayItems.map((i) => i.task_id)), [todayItems]);
  const todayEntries = useMemo<TodayEntry[]>(() => {
    const byId = new Map(tasks.map((t) => [t.id, t]));
    return todayItems
      .map((item) => ({ item, task: byId.get(item.task_id) }))
      .filter((e): e is TodayEntry => !!e.task)
      .sort((a, b) => a.item.position - b.item.position);
  }, [todayItems, tasks]);
  const todayLeft = todayEntries.filter((e) => e.task.status !== "done").length;
  const todayCandidates = useMemo(
    () =>
      tasks
        .filter((t) => t.status !== "done" && !todayIds.has(t.id) && (t.space === "shared" || t.owner_id === me?.id))
        .sort((a, b) => TIMELINE_RANK[a.timeline] - TIMELINE_RANK[b.timeline]),
    [tasks, todayIds, me]
  );

  /** A small sun flies from the card to the Today pill, so you see where it went. */
  const flyToPill = (from?: HTMLElement | null) => {
    const pill = pillRef.current;
    if (!from || !pill || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const a = from.getBoundingClientRect();
    const b = pill.getBoundingClientRect();
    const dot = document.createElement("span");
    dot.className = "td-fly";
    dot.style.left = `${a.left + a.width / 2 - 14}px`;
    dot.style.top = `${a.top + a.height / 2 - 14}px`;
    document.body.appendChild(dot);
    const dx = b.left + 30 - (a.left + a.width / 2);
    const dy = b.top + b.height / 2 - (a.top + a.height / 2);
    const anim = dot.animate(
      [
        { transform: "translate(0, 0) scale(1)", opacity: 1 },
        { transform: `translate(${dx * 0.45}px, ${dy * 0.45 - 70}px) scale(1.15)`, opacity: 1, offset: 0.45 },
        { transform: `translate(${dx}px, ${dy}px) scale(0.5)`, opacity: 0.2 },
      ],
      { duration: 620, easing: "cubic-bezier(0.32, 0.72, 0, 1)" }
    );
    anim.onfinish = () => {
      dot.remove();
      pill.animate([{ transform: "scale(1)" }, { transform: "scale(1.12)" }, { transform: "scale(1)" }], { duration: 360, easing: "cubic-bezier(0.34, 1.56, 0.64, 1)" });
    };
  };

  const addToday = async (t: TrackerTask, from?: HTMLElement | null) => {
    if (todayIds.has(t.id)) return;
    const temp: TodayItem = { task_id: t.id, planned_on: todayDate || new Date().toISOString().slice(0, 10), position: Number.MAX_SAFE_INTEGER };
    setTodayItems((list) => [...list, temp]);
    flyToPill(from);
    try {
      const { item } = await api<{ item: TodayItem }>("/api/tracker/today", { method: "POST", body: JSON.stringify({ taskId: t.id }) });
      setTodayItems((list) => list.map((i) => (i.task_id === t.id ? item : i)));
    } catch (err) {
      setTodayItems((list) => list.filter((i) => i.task_id !== t.id));
      toast.error(err instanceof Error ? err.message : "Could not add to Today");
    }
  };

  const removeToday = async (t: TrackerTask) => {
    const before = todayItems;
    setTodayItems((list) => list.filter((i) => i.task_id !== t.id));
    try {
      await api(`/api/tracker/today?taskId=${encodeURIComponent(t.id)}`, { method: "DELETE" });
    } catch (err) {
      setTodayItems(before);
      toast.error(err instanceof Error ? err.message : "Could not remove from Today");
    }
  };

  const reorderToday = async (ids: string[]) => {
    const before = todayItems;
    const pos = new Map(ids.map((id, i) => [id, i]));
    setTodayItems((list) => list.map((i) => ({ ...i, position: pos.get(i.task_id) ?? i.position })));
    try {
      await api("/api/tracker/today", { method: "PATCH", body: JSON.stringify({ order: ids }) });
    } catch (err) {
      setTodayItems(before);
      toast.error(err instanceof Error ? err.message : "Could not reorder");
    }
  };

  const toggleDone = (t: TrackerTask) => update(t.id, { status: t.status === "done" ? "doing" : "done" }).catch(() => {});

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

  /** Categories usable in this space: built-ins plus ones added here. */
  const spaceCats = useMemo(() => categories.filter((c) => c.space === "both" || c.space === space), [categories, space]);
  const catOf = useCallback(
    (t: TrackerTask) => (t.category_id && spaceCats.some((c) => c.id === t.category_id) ? t.category_id : "none"),
    [spaceCats]
  );
  const tabCounts = useMemo(() => {
    const c: Record<TaskStatus, number> = { todo: 0, doing: 0, done: 0 };
    for (const t of visible) if (!catFilter || catOf(t) === catFilter) c[t.status]++;
    return c;
  }, [visible, catFilter, catOf]);
  const OLDER_DAYS = 30;
  const inTab = useMemo(() => {
    const list = visible.filter((t) => t.status === tab);
    if (tab !== "done" || showOlder) return list;
    const cutoff = Date.now() - OLDER_DAYS * 86_400_000;
    return list.filter((t) => Date.parse(t.completed_at || t.updated_at) >= cutoff);
  }, [visible, tab, showOlder]);
  const hiddenOlder = tab === "done" && !showOlder ? visible.filter((t) => t.status === "done").length - inTab.length : 0;
  const sections = useMemo(() => {
    const groups = [
      ...spaceCats.map((c) => ({ id: c.id, name: c.name, color: c.color, cat: c as TrackerCategory | null })),
      { id: "none", name: "Uncategorised", color: "#8e8e93", cat: null },
    ];
    return groups
      .filter((g) => !catFilter || g.id === catFilter)
      .map((g) => ({ ...g, list: sortTasks(inTab.filter((t) => catOf(t) === g.id), tab) }))
      .filter((g) => g.list.length > 0);
  }, [spaceCats, inTab, catFilter, catOf, tab]);

  const people = useMemo(() => [...new Set(tasks.map((t) => t.owner_id).concat(me ? [me.id] : []))].sort(), [tasks, me]);
  const colourOf = (id: string) => avatarStyle(people.indexOf(id));

  /** One frosted card: details on a light, frosted top; the task's colour fills the bottom. */
  const renderCard = (t: TrackerTask, isFront: boolean) => {
    const overdue = t.status !== "done" && t.due_date && daysFromToday(t.due_date) < 0;
    const soon = t.status !== "done" && t.due_date && daysFromToday(t.due_date) <= 1 && !overdue;
    const next = t.milestones?.find((m) => !m.done);
    const g = gradientOf(t);
    const tl = TIMELINES.find((x) => x.key === t.timeline);
    return (
      <article
        className={`tf-card tk-tl--${t.timeline} tf-ink--${t.status === "done" ? "dark" : g.ink} ${fresh === t.id ? "is-fresh" : ""} ${t.status === "done" ? "is-done" : ""}`}
        style={{ ["--g-from" as string]: g.from, ["--g-to" as string]: g.to }}
        tabIndex={0}
        role="button"
        aria-label={`${t.title}. ${tl?.label}, ${typeLabel(t.type)}. Open`}
        aria-hidden={isFront ? undefined : true}
        onClick={() => setSheet({ mode: "edit", task: t })}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setSheet({ mode: "edit", task: t });
          }
        }}
      >
        <div className="tf-card__top">
          <div className="tf-card__meta">
            <span className="tf-tl">
              <span className="tk-dot" />
              {tl?.label}
            </span>
            <span className="tk-grow" />
            {todayReady && (t.status !== "done" || todayIds.has(t.id)) && (
              <button
                type="button"
                className={`tf-today ${todayIds.has(t.id) ? "is-on" : ""}`}
                aria-pressed={todayIds.has(t.id)}
                aria-label={todayIds.has(t.id) ? "Remove from Today" : "Add to Today"}
                title={todayIds.has(t.id) ? "On your Today list — tap to remove" : "Add to Today"}
                tabIndex={isFront ? 0 : -1}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  if (todayIds.has(t.id)) removeToday(t);
                  else addToday(t, e.currentTarget);
                }}
              >
                <IconSun size={14} />
              </button>
            )}
            {space === "shared" && t.owner_name && (
              <span className="tk-avatar tk-avatar--sm" title={`Added by ${t.owner_name}`} style={colourOf(t.owner_id)}>
                {t.owner_name.slice(0, 1).toUpperCase()}
              </span>
            )}
          </div>
          <div className="tf-card__row">
            <button
              type="button"
              className={`tk-check ${t.status === "done" ? "is-on" : ""}`}
              aria-label={t.status === "done" ? "Mark not done" : "Mark done"}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                update(t.id, { status: t.status === "done" ? "doing" : "done" }).catch(() => {});
              }}
            >
              <IconCheck size={13} />
            </button>
            <h3 className="tf-card__title">{t.title}</h3>
          </div>
          {t.description && <p className="tf-card__desc">{t.description}</p>}
        </div>

        <div className="tf-card__band">
          {t.milestones?.length ? (
            <MiniJourney task={t} onTickNext={next ? () => toggleMilestone(t, next.id) : undefined} />
          ) : (
            <span className="tf-card__nomilestone">No milestones yet</span>
          )}
          <div className="tf-card__foot">
            <span className="tf-pill">{typeLabel(t.type)}</span>
            {t.due_date && (
              <span className={`tf-pill tf-pill--due ${overdue ? "is-overdue" : soon ? "is-soon" : ""}`}>
                <IconCalendar size={12} />
                {friendlyDate(t.due_date)}
              </span>
            )}
            <span className="tk-grow" />
            {t.has_email && (
              <button
                type="button"
                className="tf-mail"
                title={t.email_from ? `Open email from ${t.email_from}` : "Open the original email"}
                aria-label="Open the original email"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  setMailView({ kind: "task", taskId: t.id, name: t.email_name || "email.eml" });
                }}
              >
                <IconMail size={14} />
              </button>
            )}
          </div>
        </div>
      </article>
    );
  };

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
    categoryId: catFilter && catFilter !== "none" ? catFilter : null,
    gradient: null,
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
                ...("gradient" in patch ? { gradient: patch.gradient ?? null } : {}),
                ...("milestones" in patch ? { milestones: patch.milestones! } : {}),
                ...("categoryId" in patch ? { category_id: patch.categoryId ?? null } : {}),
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

  /** Tick a milestone (from a card or the map). Status follows; a change gets an Undo. */
  const toggleMilestone = (t: TrackerTask, milestoneId: string) => {
    const milestones = t.milestones.map((m) =>
      m.id === milestoneId ? { ...m, done: !m.done, done_on: !m.done ? new Date().toISOString().slice(0, 10) : null } : m
    );
    const status = statusFromMilestones(milestones, t.status);
    const patch: Partial<TaskDraft> = { milestones };
    if (status !== t.status) patch.status = status;
    update(t.id, patch)
      .then(() => {
        if (status === t.status) return;
        toast(
          (tt) => (
            <span className="tv-toast">
              <span>
                <b>{t.title}</b> moved to {STATUSES.find((x) => x.key === status)?.label}
              </span>
              <button
                type="button"
                onClick={() => {
                  toast.dismiss(tt.id);
                  update(t.id, { milestones: t.milestones, status: t.status }).catch(() => {});
                }}
              >
                Undo
              </button>
            </span>
          ),
          { id: `moved-${t.id}`, duration: 5000 }
        );
      })
      .catch(() => {});
  };

  const saveCategory = async (id: string | null, v: { name: string; color: string }) => {
    try {
      if (id) {
        const { category } = await api<{ category: TrackerCategory }>(`/api/tracker/categories/${id}`, {
          method: "PATCH",
          body: JSON.stringify(v),
        });
        setCategories((all) => all.map((c) => (c.id === id ? category : c)));
      } else {
        const { category } = await api<{ category: TrackerCategory }>("/api/tracker/categories", {
          method: "POST",
          body: JSON.stringify({ ...v, space }),
        });
        setCategories((all) => [...all, category]);
        toast.success(`Added “${category.name}”`);
      }
      setCatEditor(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save the category");
      throw err;
    }
  };

  const deleteCategory = async (id: string) => {
    try {
      await api(`/api/tracker/categories/${id}`, { method: "DELETE" });
      setCategories((all) => all.filter((c) => c.id !== id));
      setTasks((all) => all.map((t) => (t.category_id === id ? { ...t, category_id: null } : t)));
      if (catFilter === id) setCatFilter(null);
      setCatEditor(null);
      toast.success("Category removed");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not remove the category");
      throw err;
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
                <Link href="/docs" role="menuitem">📄 Docs</Link>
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

        {/* ── Status (one view at a time) and categories ── */}
        <StatusTabs value={tab} counts={tabCounts} onChange={(t) => { setTab(t); setShowOlder(false); }} />

        <div className="tv-cats" role="group" aria-label="Filter by category">
          <button type="button" className={`tv-cat ${!catFilter ? "is-active" : ""}`} aria-pressed={!catFilter} onClick={() => setCatFilter(null)}>
            All
          </button>
          {[...spaceCats, ...(visible.some((t) => catOf(t) === "none") ? [{ id: "none", name: "Uncategorised", color: "#8e8e93" }] : [])].map((c) => (
            <button
              key={c.id}
              type="button"
              className={`tv-cat ${catFilter === c.id ? "is-active" : ""}`}
              aria-pressed={catFilter === c.id}
              style={{ ["--cat" as string]: c.color }}
              onClick={() => setCatFilter((f) => (f === c.id ? null : c.id))}
            >
              <span className="tv-cat__dot" />
              {c.name}
              <span className="tv-cat__n">{inTab.filter((t) => catOf(t) === c.id).length}</span>
            </button>
          ))}
          <div className="tk-pop">
            <button
              type="button"
              className="tv-cat tv-cat--new"
              aria-expanded={catEditor?.id === null}
              onClick={(e) => {
                e.stopPropagation();
                setCatEditor((v) => (v && v.id === null ? null : { id: null }));
              }}
            >
              <IconPlus size={14} /> New category
            </button>
            {catEditor && catEditor.id === null && (
              <CategoryEditor onSave={(v) => saveCategory(null, v)} onClose={() => setCatEditor(null)} />
            )}
          </div>
        </div>

        {/* ── Sections: one per category, notes in a grid ── */}
        {loadError ? (
          <div className="tk-empty">
            <h2>Couldn&apos;t load tasks</h2>
            <p>{loadError}</p>
            <button type="button" className="tk-btn tk-btn--secondary" onClick={() => { setLoading(true); load(); }}>
              Try again
            </button>
          </div>
        ) : loading ? (
          <div className="tv-grid tv-grid--loading">
            {[0, 1, 2].map((i) => <div key={i} className="tk-card tk-card--skeleton" aria-hidden="true" />)}
          </div>
        ) : (
          <div key={`${tab}-${catFilter}-${space}`} className="tv-sections">
            {sections.map((g, si) => (
              <section key={g.id} className="tv-section" style={{ ["--cat" as string]: g.color, ["--si" as string]: si }} aria-label={g.name}>
                <header className="tv-section__head">
                  <span className="tv-section__mark" />
                  <h2>{g.name}</h2>
                  <span className="tv-section__n">
                    {g.list.length} {g.list.length === 1 ? "task" : "tasks"}
                  </span>
                  <span className="tk-grow" />
                  {g.cat?.editable && (
                    <div className="tk-pop">
                      <button
                        type="button"
                        className="tk-iconbtn tv-section__edit"
                        aria-label={`Edit ${g.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setCatEditor((v) => (v?.id === g.id ? null : { id: g.id }));
                        }}
                      >
                        <IconPencil size={14} />
                      </button>
                      {catEditor?.id === g.id && (
                        <CategoryEditor
                          category={g.cat}
                          align="right"
                          onSave={(v) => saveCategory(g.id, v)}
                          onDelete={() => deleteCategory(g.id)}
                          onClose={() => setCatEditor(null)}
                        />
                      )}
                    </div>
                  )}
                  {tab !== "done" && (
                    <button
                      type="button"
                      className="tk-iconbtn"
                      aria-label={`New task in ${g.name}`}
                      title={`New task in ${g.name}`}
                      onClick={() => setSheet({ mode: "create", draft: blankDraft({ categoryId: g.cat ? g.id : null, status: tab }) })}
                    >
                      <IconPlus size={16} />
                    </button>
                  )}
                  <button type="button" className="tv-mapbtn" onClick={() => setMapCat(g.id)}>
                    <IconMap /> View map
                  </button>
                </header>
                <div className={`tf-body ${g.list.length > STACK_MAX ? "has-rail" : ""}`}>
                  <TaskStack
                    items={g.list.slice(0, STACK_MAX)}
                    render={renderCard}
                    focusId={fresh}
                    label={`${g.name} tasks`}
                  />
                  <TaskRail
                    items={g.list.slice(STACK_MAX)}
                    focusId={fresh}
                    onOpen={(t) => setSheet({ mode: "edit", task: t })}
                    today={todayReady ? { ids: todayIds, add: addToday, remove: removeToday } : undefined}
                  />
                </div>
              </section>
            ))}

            {!sections.length && (
              <div className="tv-empty">
                <h2>{tab === "done" ? "Nothing finished yet" : tab === "doing" ? "Nothing in progress" : "Nothing to do"}</h2>
                <p>
                  {filtersOn || catFilter
                    ? "Nothing matches these filters."
                    : tab === "todo"
                      ? "Add a task, or drop an Outlook email here."
                      : tab === "doing"
                        ? "Tasks move here when you tick their first milestone."
                        : "Finished tasks land here."}
                </p>
              </div>
            )}

            {hiddenOlder > 0 && (
              <button type="button" className="tk-btn tk-btn--secondary tv-older" onClick={() => setShowOlder(true)}>
                Show {hiddenOlder} older finished {hiddenOlder === 1 ? "task" : "tasks"}
              </button>
            )}
          </div>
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

      {mapCat && (() => {
        const g = mapCat === "none" ? { name: "Uncategorised", color: "#8e8e93" } : spaceCats.find((c) => c.id === mapCat);
        if (!g) return null;
        return (
          <CategoryMap
            name={g.name}
            color={g.color}
            tasks={inSpace.filter((t) => catOf(t) === mapCat)}
            escapeEnabled={!sheet && !mailView && !todayOpen}
            onClose={() => setMapCat(null)}
            onOpenTask={(t) => setSheet({ mode: "edit", task: t })}
            onToggle={toggleMilestone}
          />
        );
      })()}

      {todayReady && (
        <>
          <button
            ref={pillRef}
            type="button"
            className={`td-pill ${todayOpen ? "is-hidden" : ""} ${todayEntries.length && !todayLeft ? "is-clear" : ""}`}
            onClick={() => setTodayOpen(true)}
            aria-label={`Open Today: ${todayLeft} left of ${todayEntries.length}`}
          >
            <span className="td-pill__sun" aria-hidden="true">
              <IconSun size={16} />
            </span>
            Today
            <span className="td-pill__count">
              {todayEntries.length ? (todayLeft ? `${todayEntries.length - todayLeft}/${todayEntries.length}` : "All done") : "0"}
            </span>
          </button>
          <TodaySheet
            open={todayOpen}
            today={todayDate}
            entries={todayEntries}
            candidates={todayCandidates}
            categories={categories}
            onClose={() => setTodayOpen(false)}
            onToggleDone={toggleDone}
            onRemove={removeToday}
            onAdd={(t) => addToday(t)}
            onOpenTask={(t) => setSheet({ mode: "edit", task: t })}
            onReorder={reorderToday}
          />
        </>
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
                  categoryId: sheet.task.category_id ?? null,
                  gradient: sheet.task.gradient ?? null,
                }
              : sheet.draft
          }
          email={sheet.mode === "create" ? sheet.email : null}
          canChangeSpace={sheet.mode === "create" || sheet.task.owner_id === me?.id}
          categories={categories}
          onClose={() => setSheet(null)}
          onSave={async (draft) => {
            if (sheet.mode === "create") return create(draft, sheet.email);
            const t = sheet.task;
            const patch: Partial<TaskDraft> = {};
            (Object.keys(draft) as (keyof TaskDraft)[]).forEach((k) => {
              const current =
                k === "dueDate" ? t.due_date : k === "categoryId" ? t.category_id ?? null : (t as unknown as Record<string, unknown>)[k];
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

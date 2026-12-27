"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { useTheme } from "@/components/ThemeProvider";
import { addDays, daysFromToday, friendlyDate, fromISODate, today as todayISO } from "@/lib/tracker/dates";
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
import { BUDDY_NAME, BUDDY_OF, BuddyFace, ClapRabbit, IconPaw } from "./Buddies";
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
  IconSidebar,
  IconSort,
  IconStack,
  IconList,
  IconChevron,
  IconFolder,
  IconAlert,
  IconCalendarAlert,
  IconDoneCircle,
  IconFilter,
  IconUpNext,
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

type SortBy = "priority" | "due" | "newest";
type ViewMode = "stack" | "list";
type DueFilter = "overdue" | "week" | null;
const SORTS: { key: SortBy; label: string }[] = [
  { key: "priority", label: "Priority" },
  { key: "due", label: "Due date" },
  { key: "newest", label: "Newest first" },
];
const VIEWS: { key: ViewMode; label: string }[] = [
  { key: "stack", label: "Stacked cards" },
  { key: "list", label: "List" },
];

function sortTasks(list: TrackerTask[], status: TaskStatus, by: SortBy = "priority"): TrackerTask[] {
  if (by === "due") {
    return [...list].sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999") || b.created_at.localeCompare(a.created_at));
  }
  if (by === "newest") return [...list].sort((a, b) => b.created_at.localeCompare(a.created_at));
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
  const [dueFilter, setDueFilter] = useState<DueFilter>(null);
  const [sortBy, setSortBy] = useState<SortBy>("priority");
  const [view, setView] = useState<ViewMode>("stack");
  const [menu, setMenu] = useState<"sort" | "view" | "filter" | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [navOpen, setNavOpen] = useState(false);
  /** List view: the one row whose milestone checklist is open. */
  const [msOpen, setMsOpen] = useState<string | null>(null);
  /** Buddies: little animal faces in list view (each person can turn them off). */
  const [buddies, setBuddies] = useState(true);
  const [claps, setClaps] = useState<{ id: number; x: number; y: number }[]>([]);
  const [hop, setHop] = useState<string | null>(null);
  /** Phones get a calm Today home; "All" shows the full list. */
  const [isPhone, setIsPhone] = useState(false);
  const [phoneView, setPhoneView] = useState<"today" | "all">("today");
  const [selDay, setSelDay] = useState("");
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
      const v = localStorage.getItem("tk-view");
      if (v === "stack" || v === "list") setView(v);
      if (localStorage.getItem("tk-buddies") === "off") setBuddies(false);
      const so = localStorage.getItem("tk-sort");
      if (so === "priority" || so === "due" || so === "newest") setSortBy(so);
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

  const remember = (key: string, value: string) => {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* ignore */
    }
  };

  const chooseSpace = (s: TaskSpace) => {
    setSpace(s);
    setCatFilter(null);
    setDueFilter(null);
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
        (!dueFilter ||
          (t.status !== "done" &&
            !!t.due_date &&
            (dueFilter === "overdue"
              ? daysFromToday(t.due_date) < 0
              : daysFromToday(t.due_date) >= 0 && daysFromToday(t.due_date) <= 7))) &&
        (!q || t.title.toLowerCase().includes(q) || t.description.toLowerCase().includes(q))
    );
  }, [inSpace, timelineFilter, typeFilter, dueFilter, query]);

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
  /** Sections by timeline (Immediate → Short-term → Long-term), within the picked category if any. */
  const sections = useMemo(() => {
    const inCat = inTab.filter((t) => !catFilter || catOf(t) === catFilter);
    const isLate = (t: TrackerTask) => tab !== "done" && !!t.due_date && daysFromToday(t.due_date) < 0;
    const late = inCat.filter(isLate);
    const rest = inCat.filter((t) => !isLate(t));
    const groups: { id: TaskTimeline | "overdue"; name: string; hint: string; list: TrackerTask[] }[] = [
      { id: "overdue", name: "Overdue", hint: "Past their due date", list: sortTasks(late, tab, "due") },
      ...TIMELINES.map((tl) => ({
        id: tl.key,
        name: tl.label,
        hint: tl.hint,
        list: sortTasks(rest.filter((t) => t.timeline === tl.key), tab, sortBy),
      })),
    ];
    return groups.filter((g) => g.list.length > 0);
  }, [inTab, catFilter, catOf, tab, sortBy]);
  const shownCount = sections.reduce((a, g) => a + g.list.length, 0);
  const catInfo = (id: string) => (id === "none" ? { name: "Uncategorised", color: "#8e8e93" } : spaceCats.find((c) => c.id === id));

  const people = useMemo(() => [...new Set(tasks.map((t) => t.owner_id).concat(me ? [me.id] : []))].sort(), [tasks, me]);
  const colourOf = (id: string) => avatarStyle(people.indexOf(id));

  /** List rows take their category's colour (a chosen card colour still wins), so the list isn't one shade. */
  const rowColours = (t: TrackerTask) => {
    const c = catOf(t);
    const hex = c !== "none" ? spaceCats.find((x) => x.id === c)?.color : null;
    if (t.gradient || !hex) {
      const g = gradientOf(t);
      return { from: g.from, to: g.to };
    }
    return { from: `color-mix(in srgb, ${hex} 50%, #fff)`, to: hex };
  };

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

  /** List view: one frosted row per task, tinted with the card's colour. */
  /** Rabbit pops out of the row's buddy and claps. */
  const clapAt = (row: Element | null) => {
    if (!buddies || !row) return;
    const b = (row.querySelector(".tl-buddy") ?? row).getBoundingClientRect();
    setClaps((c) => [...c, { id: Date.now() + Math.random(), x: b.left + b.width / 2, y: b.top + b.height / 2 }]);
    try {
      navigator.vibrate?.([10, 70, 10, 70, 10]);
    } catch {
      /* not supported */
    }
  };
  const hopBuddy = (id: string) => {
    if (!buddies) return;
    setHop(null);
    requestAnimationFrame(() => setHop(id));
    window.setTimeout(() => setHop((h) => (h === id ? null : h)), 700);
  };
  /** Tick a milestone from the list: hop for a step, clap when it finishes the task. */
  const tickFromRow = (t: TrackerTask, milestoneId: string, row: Element | null) => {
    const ms = t.milestones.map((m) => (m.id === milestoneId ? { ...m, done: !m.done } : m));
    const finishing = t.status !== "done" && statusFromMilestones(ms, t.status) === "done";
    const ticking = !t.milestones.find((m) => m.id === milestoneId)?.done;
    if (finishing) clapAt(row);
    else if (ticking) hopBuddy(t.id);
    toggleMilestone(t, milestoneId);
  };

  const renderRow = (t: TrackerTask, ri: number) => {
    const d = t.due_date ? daysFromToday(t.due_date) : null;
    const overdue = t.status !== "done" && d !== null && d < 0;
    const soon = t.status !== "done" && d !== null && d >= 0 && d <= 1;
    const g = rowColours(t);
    const doneMs = t.milestones?.filter((m) => m.done).length ?? 0;
    const cat = !catFilter ? catInfo(catOf(t)) : null;
    const onToday = todayIds.has(t.id);
    const open = () => setSheet({ mode: "edit", task: t });
    const ms = t.milestones ?? [];
    const next = ms.find((m) => !m.done);
    const expanded = msOpen === t.id && ms.length > 0;
    return (
      <div
        key={t.id}
        className={`tl-row ${t.status === "done" ? "is-done" : ""} ${fresh === t.id ? "is-fresh" : ""} ${expanded ? "is-open" : ""}`}
        style={{ ["--g-from" as string]: g.from, ["--g-to" as string]: g.to, ["--ri" as string]: Math.min(ri, 10) }}
        role="button"
        tabIndex={0}
        aria-label={`${t.title}. Open`}
        onClick={open}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            open();
          }
        }}
      >
        <button
          type="button"
          className={`tk-check ${t.status === "done" ? "is-on" : ""}`}
          aria-label={t.status === "done" ? "Mark not done" : "Mark done"}
          onClick={(e) => {
            e.stopPropagation();
            if (t.status !== "done") clapAt(e.currentTarget.closest(".tl-row"));
            update(t.id, { status: t.status === "done" ? "doing" : "done" }).catch(() => {});
          }}
        >
          <IconCheck size={13} />
        </button>
        {buddies && (
          <span className={`tl-buddy ${hop === t.id ? "is-hop" : ""}`} title={BUDDY_NAME[BUDDY_OF[t.type]]}>
            <BuddyFace kind={BUDDY_OF[t.type]} mood={t.status === "done" ? "sleep" : "awake"} />
          </span>
        )}
        <div className="tl-row__text">
          <b>{t.title}</b>
          {t.description && <small>{t.description}</small>}
          {ms.length > 0 && (
            <div className="tl-track" aria-label={`${doneMs} of ${ms.length} milestones done`}>
              <span className="tl-track__dots" aria-hidden="true">
                {ms.map((m) => (
                  <i key={m.id} className={m.done ? "is-done" : m === next ? "is-next" : ""} />
                ))}
              </span>
              <button
                type="button"
                className="tl-track__count"
                aria-expanded={expanded}
                aria-label={`${doneMs} of ${ms.length} milestones. ${expanded ? "Hide" : "Show"} checklist`}
                onClick={(e) => {
                  e.stopPropagation();
                  setMsOpen((id) => (id === t.id ? null : t.id));
                }}
              >
                {doneMs}/{ms.length}
                <IconChevron size={11} className="tl-track__chev" />
              </button>
              <span className="tl-track__next">
                {next ? (
                  <>
                    Next: <b title={next.title}>{next.title}</b>
                  </>
                ) : (
                  "All milestones done"
                )}
              </span>
              {next && t.status !== "done" && (
                <button
                  type="button"
                  className="tl-track__tick"
                  aria-label={`Mark “${next.title}” done`}
                  title={`Mark “${next.title}” done`}
                  onClick={(e) => {
                    e.stopPropagation();
                    tickFromRow(t, next.id, e.currentTarget.closest(".tl-row"));
                  }}
                >
                  <IconCheck size={12} /> Tick
                </button>
              )}
            </div>
          )}
        </div>
        <div className="tl-row__meta">
          {cat && (
            <span className="tl-tag tl-tag--cat" style={{ ["--cat" as string]: cat.color }}>
              <span className="tl-tag__dot" />
              {cat.name}
            </span>
          )}
          {!buddies && <span className="tl-tag">{typeLabel(t.type)}</span>}
          {t.due_date && (overdue || soon) && (
            <span className={`tl-tag tl-tag--due ${overdue ? "is-overdue" : soon ? "is-soon" : ""}`}>
              {overdue ? <IconAlert size={12} /> : <IconCalendar size={12} />}
              {overdue ? `Overdue · ${-d!} ${-d! === 1 ? "day" : "days"}` : friendlyDate(t.due_date)}
            </span>
          )}
          {t.has_email && (
            <button
              type="button"
              className="tl-icon"
              title={t.email_from ? `Open email from ${t.email_from}` : "Open the original email"}
              aria-label="Open the original email"
              onClick={(e) => {
                e.stopPropagation();
                setMailView({ kind: "task", taskId: t.id, name: t.email_name || "email.eml" });
              }}
            >
              <IconMail size={14} />
            </button>
          )}
          {todayReady && (t.status !== "done" || onToday) && (
            <button
              type="button"
              className={`tf-today tl-today ${onToday ? "is-on" : ""}`}
              aria-pressed={onToday}
              aria-label={onToday ? "Remove from Today" : "Add to Today"}
              title={onToday ? "On your Today list — tap to remove" : "Add to Today"}
              onClick={(e) => {
                e.stopPropagation();
                if (onToday) removeToday(t);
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
        {ms.length > 0 && (
          <div className="tl-ms" inert={!expanded} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            <div className="tl-ms__inner">
              <ol className="tl-ms__list" aria-label={`Milestones for ${t.title}`}>
                {ms.map((m, mi) => (
                  <li key={m.id} className={`tl-ms__item ${m.done ? "is-done" : ""} ${m === next ? "is-next" : ""}`} style={{ ["--mi" as string]: mi }}>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={m.done}
                      className="tl-ms__check"
                      onClick={(e) => tickFromRow(t, m.id, e.currentTarget.closest(".tl-row"))}
                    >
                      <IconCheck size={11} />
                    </button>
                    <span className="tl-ms__title">{m.title}</span>
                    {m.done && m.done_on && <span className="tl-ms__when">Ticked {friendlyDate(m.done_on).replace(/^(Today|Yesterday)$/, (w) => w.toLowerCase())}</span>}
                    {!m.done && m === next && <span className="tl-ms__when tl-ms__when--next">Next</span>}
                  </li>
                ))}
              </ol>
            </div>
          </div>
        )}
      </div>
    );
  };

  /* ── Phone Today home: greeting, week strip, big friendly cards ── */
  const todayHome = () => {
    const now = todayISO();
    const day = selDay || now;
    // Yesterday + today + the next five days, so the strip always looks ahead.
    const week = Array.from({ length: 7 }, (_, i) => addDays(now, i - 1));
    const openHere = inSpace.filter((t) => t.status !== "done");
    const isNow = day === now;
    const late = isNow ? sortTasks(openHere.filter((t) => t.due_date && daysFromToday(t.due_date) < 0), "todo", "due") : [];
    const lateIds = new Set(late.map((t) => t.id));
    const seen = new Set<string>();
    const planned = (isNow
      ? [...todayEntries.map((e) => e.task), ...inSpace.filter((t) => t.due_date === now)]
      : inSpace.filter((t) => t.due_date === day)
    ).filter((t) => !lateIds.has(t.id) && !seen.has(t.id) && !!seen.add(t.id));
    const done = planned.filter((t) => t.status === "done").length;
    const total = planned.length + late.length;
    const dayName = fromISODate(day).toLocaleDateString("en-IN", { weekday: "long" });
    const groups = [
      { key: "late", label: "Overdue", list: late },
      { key: "day", label: isNow ? "Today" : dayName, list: planned },
    ].filter((g) => g.list.length);
    let ci = 0;

    const card = (t: TrackerTask) => {
      const g = rowColours(t);
      const d = t.due_date ? daysFromToday(t.due_date) : null;
      const isDone = t.status === "done";
      const cat = catInfo(catOf(t));
      const ms = t.milestones ?? [];
      const when =
        d === null ? null : d < 0 ? `Overdue · ${-d} ${-d === 1 ? "day" : "days"}` : d === 0 ? "Due today" : d === 1 ? "Tomorrow" : friendlyDate(t.due_date!);
      return (
        <div
          key={t.id}
          className={`th-card ${isDone ? "is-done" : ""} ${d !== null && d < 0 && !isDone ? "is-late" : ""}`}
          style={{ ["--g-from" as string]: g.from, ["--g-to" as string]: g.to, ["--ci" as string]: Math.min(ci++, 10) }}
          role="button"
          tabIndex={0}
          aria-label={`${t.title}. Open`}
          onClick={() => setSheet({ mode: "edit", task: t })}
          onKeyDown={(e) => {
            if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
              e.preventDefault();
              setSheet({ mode: "edit", task: t });
            }
          }}
        >
          <button
            type="button"
            className={`tk-check th-check ${isDone ? "is-on" : ""}`}
            aria-label={isDone ? "Mark not done" : "Mark done"}
            onClick={(e) => {
              e.stopPropagation();
              if (!isDone) clapAt(e.currentTarget.closest(".th-card"));
              update(t.id, { status: isDone ? "doing" : "done" }).catch(() => {});
            }}
          >
            <IconCheck size={14} />
          </button>
          <div className="th-card__text">
            <b>{t.title}</b>
            <span className="th-card__meta">
              {cat && catOf(t) !== "none" && (
                <span className="th-card__cat" style={{ ["--cat" as string]: cat.color }}>
                  {cat.name}
                </span>
              )}
              {when && <span className={d !== null && d < 0 && !isDone ? "is-late" : ""}>{when}</span>}
              {ms.length > 0 && (
                <span>
                  {ms.filter((m) => m.done).length}/{ms.length} steps
                </span>
              )}
            </span>
          </div>
          {buddies ? (
            <span className="tl-buddy th-buddy" aria-hidden="true">
              <BuddyFace kind={BUDDY_OF[t.type]} mood={isDone ? "sleep" : "awake"} size={44} />
            </span>
          ) : (
            <span className="th-buddy th-buddy--plain" aria-hidden="true">
              <IconFolder size={22} />
            </span>
          )}
        </div>
      );
    };

    return (
      <div className="th-home">
        <div className="th-week" role="tablist" aria-label="This week">
          {week.map((iso) => {
            const dt = fromISODate(iso);
            const has = openHere.some((t) => t.due_date === iso) || (iso === now && todayEntries.some((e) => e.task.status !== "done"));
            const on = iso === day;
            return (
              <button
                key={iso}
                type="button"
                role="tab"
                aria-selected={on}
                className={`th-day ${on ? "is-on" : ""} ${iso === now ? "is-today" : ""} ${iso < now ? "is-past" : ""}`}
                onClick={() => setSelDay(iso)}
              >
                <span>{dt.toLocaleDateString("en-IN", { weekday: "short" })}</span>
                <b>{dt.getDate()}</b>
                <i className={has ? "is-dot" : ""} aria-hidden="true" />
              </button>
            );
          })}
        </div>

        <div className="th-summary">
          <h2>{isNow ? "Today" : dayName}</h2>
          <p>
            {total === 0 ? (
              isNow ? "Nothing planned yet" : "Nothing due"
            ) : isNow ? (
              <>
                You completed <b>{done}</b>/{total} {total === 1 ? "task" : "tasks"}
              </>
            ) : (
              `${total} ${total === 1 ? "task" : "tasks"} due`
            )}
          </p>
          {total > 0 && (
            <span className="tk-progress__bar th-summary__bar" aria-hidden="true">
              <i style={{ width: `${(done / total) * 100}%` }} />
            </span>
          )}
        </div>

        {groups.map((g) => (
          <section key={g.key} className={`th-group th-group--${g.key}`} aria-label={g.label}>
            {groups.length > 1 && <p className="th-group__label">{g.label}</p>}
            <div className="th-list">{g.list.map(card)}</div>
          </section>
        ))}

        {total === 0 && (
          <div className="tv-empty th-empty">
            {buddies && (
              <span className="tv-empty__buddy">
                <BuddyFace kind="redpanda" mood="happy" size={72} />
              </span>
            )}
            <h2>{isNow ? "A calm day" : `Nothing due ${dayName}`}</h2>
            <p>{isNow ? "Pick a few tasks to focus on today." : "Enjoy the space — or plan something."}</p>
          </div>
        )}

        {isNow && todayReady && (
          <button type="button" className="th-plan" onClick={() => setTodayOpen(true)}>
            <IconSun size={16} /> {todayEntries.length ? "Edit today's plan" : "Plan my day"}
          </button>
        )}
      </div>
    );
  };

  const statsOf = (list: TrackerTask[]) => {
    const o = list.filter((t) => t.status !== "done");
    return {
      now: o.filter((t) => t.timeline === "immediate").length,
      overdue: o.filter((t) => t.due_date && daysFromToday(t.due_date) < 0).length,
      week: o.filter((t) => t.due_date && daysFromToday(t.due_date) >= 0 && daysFromToday(t.due_date) <= 7).length,
      done: list.length - o.length,
    };
  };
  const open = inSpace.filter((t) => t.status !== "done");
  /** Sidebar counts: the whole space. */
  const stats = statsOf(inSpace);
  /** Summary chips: the picked category, or the whole space. */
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

  useEffect(() => {
    if (!msOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !sheet && setMsOpen(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [msOpen, sheet]);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 640px)");
    const read = () => setIsPhone(mq.matches);
    read();
    mq.addEventListener?.("change", read);
    return () => mq.removeEventListener?.("change", read);
  }, []);

  /* ── keyboard: N = new task, / = search ── */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (sheet) return;
      if ((e.metaKey || e.ctrlKey) && (e.key === "k" || e.key === "K")) {
        e.preventDefault();
        setNavOpen(true);
        document.getElementById("tk-search")?.focus();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement;
      if (el instanceof Element && el.closest("input, textarea, select, [contenteditable]")) return;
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
    if (!appsOpen && !menu) return;
    const close = () => {
      setAppsOpen(false);
      setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [appsOpen, menu]);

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

  /** Sidebar / summary focus: one filter at a time, across all categories. */
  const focusOn = (key: "immediate" | "overdue" | "week" | "all" | "done", keepCategory = false) => {
    if (!keepCategory) setCatFilter(null);
    setShowOlder(false);
    setNavOpen(false);
    setPhoneView("all");
    if (key === "done") {
      setDueFilter(null);
      setTimelineFilter(null);
      setTab("done");
      return;
    }
    setTab((t) => (t === "done" ? "todo" : t));
    setDueFilter(key === "overdue" || key === "week" ? key : null);
    setTimelineFilter(key === "immediate" ? "immediate" : null);
  };
  const pickCategory = (id: string) => {
    setPhoneView("all");
    setCatFilter(id);
    setDueFilter(null);
    setTimelineFilter(null);
    setShowOlder(false);
    setNavOpen(false);
  };
  const greeting = () => {
    const h = new Date().getHours();
    const part = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
    const first = (me?.name || "").split(/[\s._@-]+/)[0];
    return first ? `${part}, ${first.charAt(0).toUpperCase()}${first.slice(1)}` : part;
  };
  const heading = catFilter
    ? catInfo(catFilter)?.name ?? "Category"
    : dueFilter === "overdue"
      ? "Overdue"
      : dueFilter === "week"
        ? "Due in 7 days"
        : timelineFilter === "immediate"
          ? "Need attention now"
          : tab === "done"
            ? "Done"
            : greeting();
  const isHome = !catFilter && !dueFilter && !timelineFilter && tab !== "done";
  const todayDone = todayEntries.length - todayLeft;
  const activeFilters = (timelineFilter ? 1 : 0) + (typeFilter ? 1 : 0);

  return (
    <div
      className="tk-app tk-app--split"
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
      {/* ── Sidebar: spaces, search, focus, categories ── */}
      <div className={`tk-navscrim ${navOpen ? "is-open" : ""}`} onClick={() => setNavOpen(false)} aria-hidden="true" />
      <aside className={`tk-side ${navOpen ? "is-open" : ""}`} aria-label="Tracker navigation">
        <div className="tk-side__brand">
          <Link href="/tracker" className="tk-brand">
            <span className="tk-brand__mark"><IconTracker size={18} /></span>
            <span>Tracker</span>
          </Link>
          <button type="button" className="tk-iconbtn tk-side__close" onClick={() => setNavOpen(false)} aria-label="Close sidebar">
            <IconSidebar />
          </button>
        </div>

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

        <label className="tk-search">
          <IconSearch />
          <input id="tk-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search tasks…" aria-label="Search tasks" />
          <kbd>⌘K</kbd>
        </label>

        <nav className="tk-side__scroll">
          <p className="tk-side__label">Focus</p>
          {todayReady && (
            <button type="button" className="tk-nav" onClick={() => { setTodayOpen(true); setNavOpen(false); }}>
              <span className="tk-nav__ico tk-nav__ico--sun"><IconSun size={16} /></span>
              <span className="tk-nav__name">Today</span>
              <span className="tk-nav__n">{todayEntries.length ? `${todayEntries.length - todayLeft}/${todayEntries.length}` : 0}</span>
            </button>
          )}
          {([
            { key: "all", label: "Up next", icon: <IconUpNext size={16} />, n: open.length, cls: "", on: !catFilter && !dueFilter && !timelineFilter && tab !== "done" },
            { key: "overdue", label: "Overdue", icon: <IconCalendarAlert size={16} />, n: stats.overdue, cls: "tk-nav__ico--late", on: dueFilter === "overdue" && !catFilter },
            { key: "done", label: "Done", icon: <IconDoneCircle size={16} />, n: stats.done, cls: "tk-nav__ico--done", on: tab === "done" && !catFilter && !dueFilter && !timelineFilter },
          ] as const).map((f) => (
            <button
              key={f.key}
              type="button"
              className={`tk-nav ${f.on ? "is-active" : ""}`}
              aria-current={f.on ? "page" : undefined}
              onClick={() => focusOn(f.key)}
            >
              <span className={`tk-nav__ico ${f.cls}`}>{f.icon}</span>
              <span className="tk-nav__name">{f.label}</span>
              <span className={`tk-nav__n ${f.key === "overdue" && f.n ? "is-alert" : ""}`}>{f.n}</span>
            </button>
          ))}

          <p className="tk-side__label">Categories</p>
          {[...spaceCats, ...(inSpace.some((t) => catOf(t) === "none") ? [{ id: "none", name: "Uncategorised", color: "#8e8e93", editable: false } as TrackerCategory] : [])].map((c) => {
            const n = inSpace.filter((t) => t.status !== "done" && catOf(t) === c.id).length;
            const on = catFilter === c.id;
            return (
              <div key={c.id} className={`tk-navrow tk-pop ${on ? "is-active" : ""}`} style={{ ["--cat" as string]: c.color }}>
                <button
                  type="button"
                  className={`tk-nav ${on ? "is-active" : ""}`}
                  aria-current={on ? "page" : undefined}
                  onClick={() => pickCategory(c.id)}
                >
                  <span className="tk-nav__ico tk-nav__ico--cat"><IconFolder size={17} /></span>
                  <span className="tk-nav__name">{c.name}</span>
                  <span className="tk-nav__n">{on ? `${n} ${n === 1 ? "task" : "tasks"}` : n}</span>
                </button>
                {c.editable && (
                  <button
                    type="button"
                    className="tk-nav__edit"
                    aria-label={`Edit ${c.name}`}
                    aria-expanded={catEditor?.id === c.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      setCatEditor((v) => (v?.id === c.id ? null : { id: c.id }));
                    }}
                  >
                    <IconPencil size={13} />
                  </button>
                )}
                {catEditor?.id === c.id && (
                  <CategoryEditor
                    category={c}
                    onSave={(v) => saveCategory(c.id, v)}
                    onDelete={() => deleteCategory(c.id)}
                    onClose={() => setCatEditor(null)}
                  />
                )}
              </div>
            );
          })}
          <div className="tk-pop">
            <button
              type="button"
              className="tk-nav tk-nav--new"
              aria-expanded={catEditor?.id === null}
              onClick={(e) => {
                e.stopPropagation();
                setCatEditor((v) => (v && v.id === null ? null : { id: null }));
              }}
            >
              <span className="tk-nav__ico"><IconPlus size={15} /></span>
              <span className="tk-nav__name">New category</span>
            </button>
            {catEditor && catEditor.id === null && (
              <CategoryEditor onSave={(v) => saveCategory(null, v)} onClose={() => setCatEditor(null)} />
            )}
          </div>
        </nav>

        <footer className="tk-side__foot">
          {me && (
            <span className="tk-avatar" title={me.name} style={colourOf(me.id)}>
              {me.name.slice(0, 1).toUpperCase()}
            </span>
          )}
          <span className="tk-side__me">{me?.name}</span>
          <button
            type="button"
            className={`tk-iconbtn tk-buddytoggle ${buddies ? "is-on" : ""}`}
            aria-pressed={buddies}
            aria-label="Buddies"
            title={buddies ? "Buddies on" : "Buddies off"}
            onClick={() => {
              setBuddies((b) => {
                remember("tk-buddies", b ? "off" : "on");
                return !b;
              });
            }}
          >
            <IconPaw />
          </button>
          <button type="button" className="tk-iconbtn" onClick={toggle} aria-label="Toggle theme" title="Light / dark">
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
                setMenu(null);
                setAppsOpen((v) => !v);
              }}
            >
              <IconApps />
            </button>
            {appsOpen && (
              <div className="tk-menu tk-menu--up" role="menu">
                <Link href="/" role="menuitem">📁 Files</Link>
                <Link href="/board" role="menuitem">🗒️ Notes Board</Link>
                <Link href="/docs" role="menuitem">📄 Docs</Link>
                <Link href="/drive" role="menuitem">☁️ Drive</Link>
                <Link href="/admin" role="menuitem">⚙️ Admin</Link>
              </div>
            )}
          </div>
        </footer>
      </aside>

      <main className="tk-main">
        {/* ── Header ── */}
        <section className="tk-head">
          <button type="button" className="tk-iconbtn tk-head__menu" onClick={() => setNavOpen(true)} aria-label="Open sidebar">
            <IconSidebar />
          </button>
          <div className="tk-head__title" key={heading}>
            <h1 className="tk-h1">
              {catFilter && <span className="tk-h1__cat" style={{ ["--cat" as string]: catInfo(catFilter)?.color }} aria-hidden="true" />}
              {heading}
            </h1>
            {isPhone && phoneView === "today" && isHome ? (
              <p className="tk-sub">
                {new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })} · {space === "shared" ? "Shared" : "Private"}
              </p>
            ) : isHome && todayEntries.length > 0 ? (
              <div className="tk-progress">
                <p className="tk-sub">
                  <b>{todayDone}</b> of {todayEntries.length} done today · {space === "shared" ? "Shared" : "Private"}
                </p>
                <span className="tk-progress__bar" aria-hidden="true">
                  <i style={{ width: `${(todayDone / todayEntries.length) * 100}%` }} />
                </span>
              </div>
            ) : (
              <p className="tk-sub">
                {shownCount} {shownCount === 1 ? "task" : "tasks"}
                {isHome && tab === "todo" ? " to do" : ""}
                {catFilter && dueFilter ? ` · ${dueFilter === "overdue" ? "Overdue" : "Due in 7 days"}` : ""} · {space === "shared" ? "Shared" : "Private"}
              </p>
            )}
          </div>
          <div className="tk-head__actions">
            <button type="button" className="tk-tool" onClick={() => emailInput.current?.click()} title="Import an Outlook email (.eml)" aria-label="Import email">
              <IconMail size={16} />
            </button>
            {!(isPhone && phoneView === "today") && (<>
            {catFilter && (
              <button type="button" className="tk-tool" style={{ ["--cat" as string]: catInfo(catFilter)?.color }} onClick={() => setMapCat(catFilter)}>
                <IconMap /> <span>View map</span>
              </button>
            )}
            <div className="tk-pop">
              <button
                type="button"
                className={`tk-tool ${menu === "filter" ? "is-open" : ""} ${activeFilters ? "is-on" : ""}`}
                aria-haspopup="dialog"
                aria-expanded={menu === "filter"}
                aria-label={activeFilters ? `Filter, ${activeFilters} on` : "Filter"}
                onClick={(e) => {
                  e.stopPropagation();
                  setAppsOpen(false);
                  setMenu((m) => (m === "filter" ? null : "filter"));
                }}
              >
                <IconFilter /> <span>Filter</span>
                {activeFilters > 0 && <b className="tk-tool__badge">{activeFilters}</b>}
              </button>
              {menu === "filter" && (
                <>
                  <div className="tk-filterscrim" onClick={() => setMenu(null)} aria-hidden="true" />
                  <div className="tk-choice tk-filterpop" role="dialog" aria-label="Filter tasks" onClick={(e) => e.stopPropagation()}>
                    <span className="tk-filterpop__grip" aria-hidden="true" />
                    <p className="tk-filterpop__label">When</p>
                    <div className="tk-filterpop__chips">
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
                    </div>
                    <p className="tk-filterpop__label">Type</p>
                    <div className="tk-filterpop__chips">
                      {TYPES.map((t) => (
                        <button
                          key={t.key}
                          type="button"
                          className={`tk-chip ${typeFilter === t.key ? "is-active" : ""}`}
                          aria-pressed={typeFilter === t.key}
                          onClick={() => setTypeFilter((f) => (f === t.key ? null : t.key))}
                        >
                          {buddies && <BuddyFace kind={BUDDY_OF[t.key]} size={18} />}
                          {t.label}
                        </button>
                      ))}
                    </div>
                    <div className="tk-filterpop__foot">
                      <button type="button" className="tk-filterpop__clear" disabled={!activeFilters} onClick={() => { setTimelineFilter(null); setTypeFilter(null); }}>
                        Clear
                      </button>
                      <button type="button" className="tk-btn tk-btn--primary tk-filterpop__done" onClick={() => setMenu(null)}>
                        Done
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
            <div className="tk-pop">
              <button
                type="button"
                className={`tk-tool ${menu === "sort" ? "is-open" : ""}`}
                aria-haspopup="menu"
                aria-expanded={menu === "sort"}
                onClick={(e) => {
                  e.stopPropagation();
                  setAppsOpen(false);
                  setMenu((m) => (m === "sort" ? null : "sort"));
                }}
              >
                <IconSort /> <span>Sort</span>
              </button>
              {menu === "sort" && (
                <div className="tk-choice" role="menu" onClick={(e) => e.stopPropagation()}>
                  {SORTS.map((o) => (
                    <button
                      key={o.key}
                      type="button"
                      role="menuitemradio"
                      aria-checked={sortBy === o.key}
                      onClick={() => {
                        setSortBy(o.key);
                        remember("tk-sort", o.key);
                        setMenu(null);
                      }}
                    >
                      {o.label}
                      {sortBy === o.key && <IconCheck size={14} />}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="tk-pop">
              <button
                type="button"
                className={`tk-tool ${menu === "view" ? "is-open" : ""}`}
                aria-haspopup="menu"
                aria-expanded={menu === "view"}
                onClick={(e) => {
                  e.stopPropagation();
                  setAppsOpen(false);
                  setMenu((m) => (m === "view" ? null : "view"));
                }}
              >
                {view === "stack" ? <IconStack /> : <IconList />}
                <span>View: {view === "stack" ? "Stacked cards" : "List"}</span>
              </button>
              {menu === "view" && (
                <div className="tk-choice" role="menu" onClick={(e) => e.stopPropagation()}>
                  {VIEWS.map((o) => (
                    <button
                      key={o.key}
                      type="button"
                      role="menuitemradio"
                      aria-checked={view === o.key}
                      onClick={() => {
                        setView(o.key);
                        remember("tk-view", o.key);
                        setMenu(null);
                      }}
                    >
                      {o.key === "stack" ? <IconStack /> : <IconList />}
                      {o.label}
                      {view === o.key && <IconCheck size={14} />}
                    </button>
                  ))}
                </div>
              )}
            </div>
            </>)}
            <button type="button" className="tk-btn tk-btn--primary tk-btn--new" onClick={() => setSheet({ mode: "create", draft: blankDraft() })}>
              <IconPlus size={16} /> <span>New task</span>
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

        {/* ── Phone: Today | All ── */}
        {isPhone && (
          <div className="th-switch" role="tablist" aria-label="Show">
            <span className="th-switch__pill" style={{ transform: phoneView === "all" ? "translateX(100%)" : "none" }} aria-hidden="true" />
            <button
              type="button"
              role="tab"
              aria-selected={phoneView === "today"}
              className={phoneView === "today" ? "is-on" : ""}
              onClick={() => {
                setPhoneView("today");
                setCatFilter(null);
                setDueFilter(null);
                setTimelineFilter(null);
                setTab("todo");
              }}
            >
              Today
            </button>
            <button type="button" role="tab" aria-selected={phoneView === "all"} className={phoneView === "all" ? "is-on" : ""} onClick={() => setPhoneView("all")}>
              All tasks
            </button>
          </div>
        )}

        {isPhone && phoneView === "today" && !loading && !loadError ? (
          todayHome()
        ) : (<>
        {/* ── Status: just To do / In progress (Done lives in the sidebar) ── */}
        {tab !== "done" && (
          <div className="tk-controls">
            <StatusTabs keys={["todo", "doing"]} value={tab} counts={tabCounts} onChange={(t) => { setTab(t); setShowOlder(false); }} />
            {(activeFilters > 0 || query) && (
              <button type="button" className="tk-chip tk-chip--clear" onClick={() => { setTimelineFilter(null); setTypeFilter(null); setQuery(""); }}>
                Clear filters
              </button>
            )}
          </div>
        )}

        {/* ── Sections: one per timeline ── */}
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
          <div key={`${tab}-${catFilter}-${space}-${view}-${dueFilter}`} className={`tv-sections tv-sections--${view}`}>
            {sections.map((g, si) => {
              const shut = collapsed[g.id] ?? (g.id === "long" && sections.length > 1);
              return (
                <section key={g.id} className={`tv-tl tk-tl--${g.id} ${shut ? "is-shut" : ""}`} style={{ ["--si" as string]: si }} aria-label={g.name}>
                  <header className="tv-tl__head">
                    <button
                      type="button"
                      className="tv-tl__toggle"
                      aria-expanded={!shut}
                      onClick={() => setCollapsed((c) => ({ ...c, [g.id]: !shut }))}
                    >
                      <IconChevron className="tv-tl__chev" />
                      <span className="tk-dot" />
                      <span className="tv-tl__name">{g.name}</span>
                      <span className="tv-tl__n">{g.list.length}</span>
                      <span className="tv-tl__hint">{g.hint}</span>
                    </button>
                    <span className="tk-grow" />
                    {tab !== "done" && g.id !== "overdue" && (
                      <button
                        type="button"
                        className="tk-iconbtn tv-tl__add"
                        aria-label={`New ${g.name.toLowerCase()} task`}
                        title={`New ${g.name.toLowerCase()} task`}
                        onClick={() =>
                          setSheet({
                            mode: "create",
                            draft: blankDraft({ timeline: g.id as TaskTimeline, status: tab, categoryId: catFilter && catFilter !== "none" ? catFilter : null }),
                          })
                        }
                      >
                        <IconPlus size={15} />
                      </button>
                    )}
                  </header>
                  {!shut &&
                    (view === "list" ? (
                      <div className="tl-list">{g.list.map((t, ri) => renderRow(t, ri))}</div>
                    ) : (
                      <div className={`tf-body ${g.list.length > STACK_MAX ? "has-rail" : ""}`}>
                        <TaskStack items={g.list.slice(0, STACK_MAX)} render={renderCard} focusId={fresh} label={`${g.name} tasks`} />
                        <TaskRail
                          items={g.list.slice(STACK_MAX)}
                          focusId={fresh}
                          onOpen={(t) => setSheet({ mode: "edit", task: t })}
                          today={todayReady ? { ids: todayIds, add: addToday, remove: removeToday } : undefined}
                        />
                      </div>
                    ))}
                </section>
              );
            })}

            {!sections.length && (
              <div className="tv-empty">
                {buddies && (
                  <span className="tv-empty__buddy">
                    <BuddyFace kind="redpanda" mood={tab === "todo" && !filtersOn && !catFilter && !dueFilter ? "happy" : "sleep"} size={72} />
                  </span>
                )}
                <h2>{tab === "done" ? "Nothing finished yet" : tab === "doing" ? "Nothing in progress" : "Nothing to do"}</h2>
                <p>
                  {filtersOn || catFilter || dueFilter
                    ? "Nothing matches here."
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
        </>)}
      </main>

      {isPhone && (
        <button
          type="button"
          className="tk-fab"
          aria-label="New task"
          onClick={() =>
            setSheet({
              mode: "create",
              draft: blankDraft(phoneView === "today" && selDay && selDay !== todayISO() ? { dueDate: selDay } : {}),
            })
          }
        >
          <IconPlus size={24} />
        </button>
      )}

      {claps.map((c) => (
        <ClapRabbit key={c.id} x={c.x} y={c.y} onDone={() => setClaps((l) => l.filter((k) => k.id !== c.id))} />
      ))}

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

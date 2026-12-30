"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { useTheme } from "@/components/ThemeProvider";
import { daysFromToday, friendlyDate, today as todayISO } from "@/lib/tracker/dates";
import { EmailFormatError, parseEml } from "@/lib/tracker/eml";
import { EmailViewer, type EmailRef } from "./EmailViewer";
import { NotifyButton } from "./NotifyButton";
import {
  EMAIL_MAX_BYTES,
  STATUSES,
  TIMELINES,
  TYPES,
  gradientOf,
  type TaskStatus,
  type TaskTimeline,
  type TaskType,
  statusFromMilestones,
  MAX_MILESTONES,
  type TrackerCategory,
  type TrackerMe,
  type TaskReminder,
  type TodayItem,
  type TrackerTask,
} from "@/lib/tracker/types";
import { CategoryEditor, CategoryMap, IconMap, MiniJourney, StatusTabs } from "./Categories";
import { TaskSheet, type EmailSource, type TaskDraft } from "./TaskSheet";
import { STACK_MAX, TaskRail, TaskStack } from "./TaskStack";
import { CategoryCover } from "./Cover";
import { formatShort, ReminderPicker } from "./Reminders";
import { InboxPanel, type InboxItem, type InboxState } from "./InboxPanel";
import { AskPanel, type AskSource } from "@/components/ai/AskPanel";
import { PersonalNotes } from "./PersonalNotes";
import { useTabAction } from "@/lib/app/tabAction";
import { TaskView } from "./TaskView";
import { TodaySheet, type TodayEntry } from "./TodaySheet";
import { SharedBoard } from "./SharedBoard";
import { MyDayView, type DayActions } from "./MyDayView";
import { AiProfile } from "./AiProfile";
import { DueList, DueSheet, SuggestList, type Suggestion } from "./MyDay";
import { ruleScore, SMART_GROUPS, type AiPlan } from "@/lib/tracker/score";
import { IconLock,
  IconApps,
  IconCalendar,
  IconBell,
  IconCheck,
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
  IconDoneCircle,
  IconFilter,
  IconUpNext,
} from "./icons";

const TIMELINE_RANK: Record<TaskTimeline, number> = { immediate: 0, short: 1, long: 2 };
const typeLabel = (t: TaskType) => TYPES.find((x) => x.key === t)?.label ?? t;

/** List cards: a three-tone blend per colour (light partner, base, deep shade), white text on all. */
const MESH: Record<string, { hi: string; mid: string; deep: string }> = {
  sunrise: { hi: "#ffae5c", mid: "#ff8a1f", deep: "#e0402c" },
  ocean: { hi: "#8fd3ff", mid: "#3478f6", deep: "#1d2f9c" },
  meadow: { hi: "#6fcf8f", mid: "#28a95a", deep: "#0f6845" },
  violet: { hi: "#d4b8ff", mid: "#7a5cf0", deep: "#3a2aa8" },
  rose: { hi: "#ffa6cc", mid: "#f43f6e", deep: "#b8143f" },
  peach: { hi: "#ffab85", mid: "#fa7a52", deep: "#cf4634" },
  aqua: { hi: "#5fcfc6", mid: "#14a9b8", deep: "#0b6386" },
  graphite: { hi: "#c3c7d3", mid: "#687084", deep: "#353a4b" },
  done: { hi: "#dcdce3", mid: "#a3a3ad", deep: "#75757f" },
};
const meshOf = (t: TrackerTask) => (t.status === "done" ? MESH.done : MESH[gradientOf(t).key] ?? MESH.ocean);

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

type SortBy = "smart" | "priority" | "due" | "newest";
type ViewMode = "stack" | "list";
type DueFilter = "overdue" | "week" | null;
const SORTS: { key: SortBy; label: string }[] = [
  { key: "smart", label: "Smart order" },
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
  | { mode: "create"; draft: TaskDraft; email?: EmailSource | null; inboxId?: string; planFor?: string; aiDrafted?: string }
  | { mode: "edit"; task: TrackerTask };

export function TrackerApp() {
  const { theme, toggle } = useTheme();
  const [me, setMe] = useState<TrackerMe | null>(null);
  const [tasks, setTasks] = useState<TrackerTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** The shared board: everyone's shared tasks, to add to your own board. */
  const [sharedOpen, setSharedOpen] = useState(false);
  /** Today's order from the AI (or the rules when it's unavailable). */
  const [aiPlan, setAiPlan] = useState<AiPlan | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  /** The due / overdue task whose deadline sheet is open. */
  const [dueSheet, setDueSheet] = useState<string | null>(null);
  const [mailView, setMailView] = useState<EmailRef | null>(null);
  /** Forwarded emails waiting to become tasks. */
  const [inbox, setInbox] = useState<InboxState | null>(null);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [inboxChecking, setInboxChecking] = useState(false);
  const [inboxBusy, setInboxBusy] = useState<string | null>(null);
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
  const [sortBy, setSortBy] = useState<SortBy>("smart");
  const [view, setView] = useState<ViewMode>("list");
  const [menu, setMenu] = useState<"sort" | "view" | "filter" | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [navOpen, setNavOpen] = useState(false);
  /** The task open in the read-only view (tap a card); Edit opens the full sheet. */
  const [peek, setPeek] = useState<{ id: string; x: number; y: number } | null>(null);
  /** Phones get a calm Today home; "All" shows the full list. */
  const [isPhone, setIsPhone] = useState(false);
  const [phoneView, setPhoneView] = useState<"today" | "all">("today");
  /** Personal: private notes-style tasks, a separate space from every other list. */
  const [personal, setPersonal] = useState(false);
  /** Personal note to open (from a reminder notification). */
  const [personalOpen, setPersonalOpen] = useState<string | null>(null);
  /** Your own up/down votes: up moves a task higher in All tasks (and tells the AI), down lower. */
  const [votes, setVotes] = useState<Map<string, number>>(new Map());
  /** Cards whose milestones are expanded. */
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selDay, setSelDay] = useState("");
  /** Your reminders at a chosen time (only you are notified). */
  const [reminders, setReminders] = useState<TaskReminder[]>([]);
  const pillRef = useRef<HTMLButtonElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);

  /* ── data ── */
  const load = useCallback(async (quiet = false) => {
    try {
      const [d, c, td, rm] = await Promise.all([
        api<{ me: TrackerMe; tasks: TrackerTask[] }>("/api/tracker/tasks"),
        api<{ categories: TrackerCategory[] }>("/api/tracker/categories").catch(() => null),
        api<{ today: string; items: TodayItem[] }>("/api/tracker/today").catch(() => null),
        api<{ items: TaskReminder[] }>("/api/tracker/reminders").catch(() => null),
      ]);
      api<InboxState>("/api/tracker/inbox").then(setInbox).catch(() => {});
      if (!quiet) api<AiPlan>("/api/tracker/ai").then(setAiPlan).catch(() => {});
      setMe(d.me);
      setTasks(d.tasks);
      if (c) setCategories(c.categories);
      if (rm) setReminders(rm.items);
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
      const v = localStorage.getItem("tk-view-v2");
      if (v === "stack" || v === "list") setView(v);
      const so = localStorage.getItem("tk-sort");
      if (so === "smart" || so === "priority" || so === "due" || so === "newest") setSortBy(so);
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


  /* ── Today (each person's own list) ── */
  /** Planned for today or carried over (later days are only shown on My day). */
  const currentItems = useMemo(() => todayItems.filter((i) => !todayDate || i.planned_on <= todayDate), [todayItems, todayDate]);
  const todayIds = useMemo(() => new Set(currentItems.map((i) => i.task_id)), [currentItems]);
  const todayEntries = useMemo<TodayEntry[]>(() => {
    const byId = new Map(tasks.map((t) => [t.id, t]));
    return currentItems
      .map((item) => ({ item, task: byId.get(item.task_id) }))
      .filter((e): e is TodayEntry => !!e.task)
      .sort((a, b) => a.item.position - b.item.position);
  }, [currentItems, tasks]);
  const todayLeft = todayEntries.filter((e) => e.task.status !== "done").length;
  const todayCandidates = useMemo(
    () =>
      tasks
        .filter((t) => t.status !== "done" && !todayIds.has(t.id) && t.on_board)
        .sort((a, b) => TIMELINE_RANK[a.timeline] - TIMELINE_RANK[b.timeline]),
    [tasks, todayIds]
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

  const addToday = async (t: TrackerTask, from?: HTMLElement | null, suggested = false) => {
    if (todayIds.has(t.id)) return;
    const temp: TodayItem = { task_id: t.id, planned_on: todayDate || new Date().toISOString().slice(0, 10), position: Number.MAX_SAFE_INTEGER };
    setTodayItems((list) => [...list, temp]);
    flyToPill(from);
    try {
      const { item } = await api<{ item: TodayItem }>("/api/tracker/today", { method: "POST", body: JSON.stringify({ taskId: t.id, suggested }) });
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

  /** A toast with an Undo button. */
  const undoToast = (message: string, undo: () => void) =>
    toast(
      (tt) => (
        <span className="tk-undo">
          {message}
          <button
            type="button"
            onClick={() => {
              toast.dismiss(tt.id);
              undo();
            }}
          >
            Undo
          </button>
        </span>
      ),
      { duration: 5000 }
    );

  /** Plan a task for a day (optionally as the day's main focus). */
  const planTask = async (t: TrackerTask, day: string, opts: { focus?: boolean; quiet?: boolean } = {}) => {
    const before = todayItems;
    const prev = before.find((i) => i.task_id === t.id);
    const minPos = Math.min(0, ...before.map((i) => i.position));
    const temp: TodayItem = { task_id: t.id, planned_on: day, position: opts.focus ? minPos - 1 : prev && prev.planned_on === day ? prev.position : Number.MAX_SAFE_INTEGER };
    setTodayItems((list) => [...list.filter((i) => i.task_id !== t.id), temp]);
    try {
      const { item } = await api<{ item: TodayItem }>("/api/tracker/today", { method: "POST", body: JSON.stringify({ taskId: t.id, day, focus: !!opts.focus }) });
      setTodayItems((list) => list.map((i) => (i.task_id === t.id ? item : i)));
      if (!opts.quiet) {
        const label = opts.focus ? "Focus updated" : `Planned for ${day === todayISO() ? "today" : friendlyDate(day).toLowerCase() === "tomorrow" ? "tomorrow" : friendlyDate(day)}`;
        undoToast(label, async () => {
          // Put everything back as it was: the day, and the order.
          setTodayItems(before);
          try {
            if (!prev) await api(`/api/tracker/today?taskId=${encodeURIComponent(t.id)}`, { method: "DELETE" });
            else {
              if (prev.planned_on !== day && prev.planned_on >= todayISO()) {
                await api("/api/tracker/today", { method: "POST", body: JSON.stringify({ taskId: t.id, day: prev.planned_on }) });
              }
              const order = [...before].sort((a, b) => a.position - b.position).map((i) => i.task_id);
              await api("/api/tracker/today", { method: "PATCH", body: JSON.stringify({ order }) });
            }
          } catch {
            toast.error("Couldn't undo that");
            load(true);
          }
        });
      }
    } catch (err) {
      setTodayItems(before);
      toast.error(err instanceof Error ? err.message : "Couldn't plan it");
    }
  };
  /** Off the plan, back to your list. */
  const unplanTask = async (t: TrackerTask, quiet = false) => {
    const before = todayItems;
    const prev = before.find((i) => i.task_id === t.id);
    setTodayItems((list) => list.filter((i) => i.task_id !== t.id));
    try {
      await api(`/api/tracker/today?taskId=${encodeURIComponent(t.id)}`, { method: "DELETE" });
      if (!quiet && prev) undoToast("Moved back to your list", () => planTask(t, prev.planned_on < todayISO() ? todayISO() : prev.planned_on, { quiet: true }));
    } catch (err) {
      setTodayItems(before);
      toast.error(err instanceof Error ? err.message : "Couldn't move it");
    }
  };

  /* ── My day: what's due, and suggestions ── */
  /** How many open tasks a day should have before we stop suggesting more. */
  const DAY_TARGET = 3;
  const dueNow = useMemo(() => {
    const now = todayISO();
    return tasks
      .filter((t) => t.on_board && t.status !== "done" && !!t.due_date && t.due_date <= now && !todayIds.has(t.id))
      .sort((a, b) => (a.due_date || "").localeCompare(b.due_date || ""));
  }, [tasks, todayIds]);
  const suggestions = useMemo<Suggestion[]>(() => {
    if (!aiPlan) return [];
    const room = DAY_TARGET - todayEntries.filter((e) => e.task.status !== "done").length;
    if (room <= 0) return [];
    const byId = new Map(tasks.map((t) => [t.id, t]));
    const dueIds = new Set(dueNow.map((t) => t.id));
    const out: Suggestion[] = [];
    for (const r of aiPlan.ranking) {
      const t = byId.get(r.id);
      if (!t || !t.on_board || t.status === "done" || todayIds.has(t.id) || dueIds.has(t.id) || aiPlan.dismissed.includes(t.id)) continue;
      if (r.group === "drop" || r.group === "waiting") continue;
      // Changed since the AI looked at it: its old reason may be stale, so use today's rule reason.
      const stale = Date.parse(t.updated_at) > Date.parse(aiPlan.created_at);
      out.push({ task: t, reason: stale ? ruleScore(t, todayISO()).reason : r.reason });
      if (out.length >= room) break;
    }
    return out;
  }, [aiPlan, tasks, todayIds, todayEntries, dueNow]);

  const dismissSuggestion = (t: TrackerTask) => {
    setAiPlan((p) => (p ? { ...p, dismissed: [...p.dismissed, t.id] } : p));
    api("/api/tracker/ai", { method: "POST", body: JSON.stringify({ action: "dismiss", taskId: t.id }) }).catch(() => {});
  };
  const refreshAi = async () => {
    setAiBusy(true);
    try {
      setAiPlan(await api<AiPlan>("/api/tracker/ai", { method: "POST", body: JSON.stringify({ action: "refresh" }) }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't re-sort right now");
    } finally {
      setAiBusy(false);
    }
  };

  /* ── The shared board ── */
  const [boardBusy, setBoardBusy] = useState<string | null>(null);
  const addToBoard = async (t: TrackerTask) => {
    setBoardBusy(t.id);
    try {
      await api("/api/tracker/board", { method: "POST", body: JSON.stringify({ taskId: t.id }) });
      setTasks((list) => list.map((x) => (x.id === t.id ? { ...x, on_board: true, board_count: x.board_count + 1 } : x)));
      toast.success("Added to your board");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't add it");
    } finally {
      setBoardBusy(null);
    }
  };
  const removeFromBoard = async (t: TrackerTask) => {
    await api("/api/tracker/board", { method: "DELETE", body: JSON.stringify({ taskId: t.id }) });
    setTasks((list) => list.map((x) => (x.id === t.id ? { ...x, on_board: false, board_count: Math.max(0, x.board_count - 1) } : x)));
    setTodayItems((list) => list.filter((i) => i.task_id !== t.id));
    setReminders((list) => list.filter((r) => r.task_id !== t.id));
    toast.success("Removed from your board");
  };
  const newShared = tasks.filter((t) => t.space === "shared" && t.status !== "done" && !t.on_board && Date.now() - Date.parse(t.created_at) < 7 * 86_400_000).length;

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

  /* ── Reminders at a chosen time ── */
  const remindersByTask = useMemo(() => {
    const m = new Map<string, TaskReminder[]>();
    const now = Date.now() - 60_000;
    for (const r of reminders) {
      if (Date.parse(r.remind_at) < now) continue;
      const list = m.get(r.task_id) ?? [];
      list.push(r);
      m.set(r.task_id, list);
    }
    for (const list of m.values()) list.sort((a, b) => a.remind_at.localeCompare(b.remind_at));
    return m;
  }, [reminders]);
  const addReminder = async (t: TrackerTask, iso: string) => {
    const { item } = await api<{ item: TaskReminder }>("/api/tracker/reminders", { method: "POST", body: JSON.stringify({ taskId: t.id, remindAt: iso }) });
    setReminders((l) => [...l, item]);
    toast.success("Reminder set.");
  };
  const removeReminder = async (id: string) => {
    const before = reminders;
    setReminders((l) => l.filter((r) => r.id !== id));
    try {
      await api(`/api/tracker/reminders?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    } catch (err) {
      setReminders(before);
      toast.error(err instanceof Error ? err.message : "Could not remove the reminder");
    }
  };
  const reminderPicker = (t: TrackerTask) => (
    <ReminderPicker
      items={remindersByTask.get(t.id) ?? []}
      due={t.due_date}
      done={t.status === "done"}
      onAdd={(iso) => addReminder(t, iso)}
      onRemove={removeReminder}
    />
  );

  const toggleDone = (t: TrackerTask) => update(t.id, { status: t.status === "done" ? "doing" : "done" }).catch(() => {});

  /* ── derived ── */
  const peekTask = peek ? tasks.find((t) => t.id === peek.id) ?? null : null;
  /** Your board: your own tasks, plus shared tasks you added. */
  const inSpace = useMemo(() => tasks.filter((t) => t.on_board), [tasks]);
  /** Where each task sits in today's AI order (lower = sooner). */
  const aiIndex = useMemo(() => new Map((aiPlan?.ranking || []).map((r, i) => [r.id, i])), [aiPlan]);
  const aiInfo = useMemo(() => new Map((aiPlan?.ranking || []).map((r) => [r.id, r])), [aiPlan]);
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

  /** Every category you can see: built-in, shared, and your own. */
  const spaceCats = categories;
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
  /** Up-voted first, down-voted last; otherwise the group's own order is kept. */
  const byVote = (l: TrackerTask[]) => (tab === "done" || !votes.size ? l : [...l].sort((a, b) => (votes.get(b.id) || 0) - (votes.get(a.id) || 0)));
  /** Sections by timeline (Immediate → Short-term → Long-term), within the picked category if any. */
  const sections = useMemo(() => {
    const inCat = inTab.filter((t) => !catFilter || catOf(t) === catFilter);
    const isLate = (t: TrackerTask) => tab !== "done" && !!t.due_date && daysFromToday(t.due_date) < 0;
    const late = inCat.filter(isLate);
    const rest = inCat.filter((t) => !isLate(t));
    if (sortBy === "smart" && tab !== "done") {
      // AI order: overdue first, then the main list, then the smart groups.
      const bySmart = (l: TrackerTask[]) => [...l].sort((a, b) => (aiIndex.get(a.id) ?? 1e6) - (aiIndex.get(b.id) ?? 1e6));
      const grouped = new Map<string, TrackerTask[]>();
      const main: TrackerTask[] = [];
      for (const t of bySmart(rest)) {
        const g = aiInfo.get(t.id)?.group;
        if (g) grouped.set(g, [...(grouped.get(g) || []), t]);
        else main.push(t);
      }
      const smart: { id: string; name: string; hint: string; list: TrackerTask[] }[] = [
        { id: "overdue", name: "Overdue", hint: "Past their due date", list: bySmart(late) },
        { id: "next", name: "Up next", hint: aiPlan?.provider && aiPlan.provider !== "rules" ? "Ordered by AI" : "Ordered by deadline and urgency", list: main },
        ...SMART_GROUPS.map((g) => ({ id: g.key, name: g.label, hint: g.hint, list: grouped.get(g.key) || [] })),
      ];
      return smart.filter((g) => g.list.length > 0).map((g) => ({ ...g, list: byVote(g.list) }));
    }
    const groups: { id: string; name: string; hint: string; list: TrackerTask[] }[] = [
      { id: "overdue", name: "Overdue", hint: "Past their due date", list: sortTasks(late, tab, "due") },
      ...TIMELINES.map((tl) => ({
        id: tl.key,
        name: tl.label,
        hint: tl.hint,
        list: sortTasks(rest.filter((t) => t.timeline === tl.key), tab, sortBy),
      })),
    ];
    return groups.filter((g) => g.list.length > 0).map((g) => ({ ...g, list: byVote(g.list) }));
  }, [inTab, catFilter, catOf, tab, sortBy, aiIndex, aiInfo, aiPlan, votes]); // eslint-disable-line react-hooks/exhaustive-deps
  const shownCount = sections.reduce((a, g) => a + g.list.length, 0);
  const catInfo = (id: string) => (id === "none" ? { name: "Uncategorised", color: "#8e8e93" } : spaceCats.find((c) => c.id === id));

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
            {t.owner_id !== me?.id && t.owner_name && (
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

  /** Done: a quick pulse on the tick and a short tap on phones. */
  const celebrate = (el?: Element | null) => {
    if (el instanceof HTMLElement) {
      el.classList.remove("is-pop");
      void el.offsetWidth;
      el.classList.add("is-pop");
    }
    try {
      navigator.vibrate?.(12);
    } catch {
      /* not supported */
    }
  };
  const markDone = (t: TrackerTask, el?: Element | null) => {
    if (t.status !== "done") celebrate(el);
    toggleDone(t);
  };

  /** What My day can do to a task. */
  const dayActions: DayActions = {
    toggleDone: (t) => {
      const wasDone = t.status === "done";
      if (!wasDone) celebrate(null);
      update(t.id, { status: wasDone ? "doing" : "done" })
        .then(() => undoToast(wasDone ? "Task reopened" : "Task completed", () => update(t.id, { status: t.status }).catch(() => {})))
        .catch(() => {});
    },
    plan: (t, day, opts) => planTask(t, day, opts),
    unplan: (t) => unplanTask(t),
    open: (t) => setPeek({ id: t.id, x: window.innerWidth / 2, y: window.innerHeight / 2 }),
    edit: (t) => setSheet({ mode: "edit", task: t }),
    remove: (t) => {
      if (t.owner_id !== me?.id) {
        removeFromBoard(t).catch((e) => toast.error(e instanceof Error ? e.message : "Couldn't remove it"));
        return;
      }
      if (window.confirm(`Delete “${t.title}” for everyone? This can't be undone.`)) remove(t.id);
    },
    changeDeadline: (t) => setDueSheet(t.id),
    newTask: (day) => setSheet({ mode: "create", draft: blankDraft(), planFor: day }),
    breakDown: async (t) => {
      const { steps } = await api<{ steps: string[] }>("/api/tracker/ai/unstuck", { method: "POST", body: JSON.stringify({ taskId: t.id }) });
      return steps;
    },
    addSteps: async (t, steps) => {
      const room = Math.max(0, MAX_MILESTONES - t.milestones.length);
      const added = steps.slice(0, room).map((title) => ({ id: crypto.randomUUID(), title, done: false, done_on: null }));
      if (!added.length) {
        toast.error(`A task can have up to ${MAX_MILESTONES} steps`);
        return;
      }
      const milestones = [...t.milestones, ...added];
      const patch: Partial<TaskDraft> = { milestones };
      const status = statusFromMilestones(milestones, t.status);
      if (status !== t.status) patch.status = status;
      await update(t.id, patch);
      toast.success(`Added ${added.length} ${added.length === 1 ? "step" : "steps"}`);
    },
  };
  /** Why a task matters now: the AI's line if it's fresh, else the rules'. */
  const reasonOf = (t: TrackerTask) => {
    const r = aiInfo.get(t.id);
    if (r && aiPlan && t.updated_at <= aiPlan.created_at) return r.reason;
    return ruleScore(t, todayISO()).reason || null;
  };

  /** Card colours: the same gradient as the stacked cards (a chosen colour, else the timeline's). */
  const tileColours = (t: TrackerTask): { from: string; to: string; ink: "dark" | "light" } => {
    if (t.status === "done") return { from: "#d8d8de", to: "#9a9aa2", ink: "light" };
    const g = gradientOf(t);
    return { from: g.from, to: g.to, ink: g.ink };
  };

  const dueWords = (t: TrackerTask, long = false) => {
    if (!t.due_date) return null;
    const d = daysFromToday(t.due_date);
    if (t.status === "done") return long ? `Was due ${friendlyDate(t.due_date)}` : friendlyDate(t.due_date);
    if (d < 0) return long ? `Overdue by ${-d} ${-d === 1 ? "day" : "days"} · was due ${friendlyDate(t.due_date)}` : `Overdue ${-d}d`;
    if (d === 0) return "Due today";
    if (d === 1) return long ? "Due tomorrow" : "Tomorrow";
    return long ? `Due ${friendlyDate(t.due_date)} · in ${d} days` : friendlyDate(t.due_date);
  };

  const openPeek = (t: TrackerTask, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setPeek({ id: t.id, x: r.left + r.width / 2, y: r.top + r.height / 2 });
  };

  /** One task card: medium height on desktop (two a row); on phones they overlap into a stack. */
  const renderTile = (t: TrackerTask, i: number, n: number) => {
    const d = t.due_date ? daysFromToday(t.due_date) : null;
    const isDone = t.status === "done";
    const overdue = !isDone && d !== null && d < 0;
    const soon = !isDone && d !== null && d >= 0 && d <= 1;
    const mesh = meshOf(t);
    const cid = catOf(t);
    const cat = cid !== "none" ? catInfo(cid) : null;
    const ms = t.milestones ?? [];
    const doneMs = ms.filter((m) => m.done).length;
    const next = ms.find((m) => !m.done);
    const onToday = todayIds.has(t.id);
    const when = dueWords(t);
    const rem = remindersByTask.get(t.id);
    const myVote = votes.get(t.id) || 0;
    const open_ = expanded.has(t.id) && ms.length > 0;
    const toggleOpen = (e: React.SyntheticEvent) => {
      e.stopPropagation();
      setExpanded((s) => {
        const n = new Set(s);
        if (n.has(t.id)) n.delete(t.id);
        else n.add(t.id);
        return n;
      });
    };
    return (
      <article
        key={t.id}
        className={`tc-card ${isDone ? "is-done" : ""} ${overdue ? "is-late" : ""} ${fresh === t.id ? "is-fresh" : ""} ${!isDone && myVote === 1 ? "is-up" : ""} ${!isDone && myVote === -1 ? "is-down" : ""} ${open_ ? "is-expanded" : ""}`}
        style={{
          ["--g-hi" as string]: mesh.hi,
          ["--g-mid" as string]: mesh.mid,
          ["--g-deep" as string]: mesh.deep,
          ["--tint" as string]: isDone ? "#a1a1aa" : t.gradient ? gradientOf(t).to : cat?.color || gradientOf(t).to,
          ["--ci" as string]: Math.min(i, 10),
          ["--back" as string]: Math.min(n - 1 - i, 6),
        }}
        role="button"
        tabIndex={0}
        aria-label={`${t.title}. ${cat ? `${cat.name}, ` : ""}${typeLabel(t.type)}${when ? `, ${dueWords(t, true)}` : ""}. View task`}
        onClick={(e) => openPeek(t, e.currentTarget)}
        onKeyDown={(e) => {
          if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            openPeek(t, e.currentTarget);
          }
        }}
      >
        <span className="tc-wash" aria-hidden="true" />
        <button
          type="button"
          className={`tc-check ${isDone ? "is-on" : ""}`}
          aria-label={isDone ? "Mark not done" : "Mark done"}
          onClick={(e) => {
            e.stopPropagation();
            markDone(t, e.currentTarget);
          }}
        >
          <IconCheck size={13} />
        </button>
        <div className="tc-body">
          <h3 className="tc-card__title">{t.title}</h3>
          <div className="tc-pills">
            <span className="tc-pill tc-pill--cat">
              <i />
              {cat ? cat.name : "No category"}
            </span>
            {when && <span className={`tc-pill ${overdue ? "is-late" : soon ? "is-soon" : ""}`}>{when}</span>}
            {!isDone && t.timeline === "immediate" && (
              <span className="tc-pill is-now">
                <svg width="9" height="11" viewBox="0 0 10 12" aria-hidden="true"><path d="M6 0 0 7h4l-1 5 6-7H5l1-5Z" fill="currentColor" /></svg>
                Now
              </span>
            )}
            {ms.length > 0 && <span className="tc-pill">{doneMs}/{ms.length} steps</span>}
            {!isDone && rem && (
              <span className="tc-pill" title={`Reminder: ${rem.length > 1 ? `${rem.length} set` : formatShort(rem[0].remind_at)}`}>
                <IconBell size={11} />
                {formatShort(rem[0].remind_at)}
                {rem.length > 1 && ` +${rem.length - 1}`}
              </span>
            )}
            {t.owner_id !== me?.id && t.owner_name && <span className="tc-pill">From {t.owner_name}</span>}
          </div>
          {sortBy === "smart" && !isDone && aiInfo.get(t.id)?.reason && (
            <p className="tc-why">
              <svg width="11" height="11" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5c.6 4.6 2.9 6.9 7.5 7.5-4.6.6-6.9 2.9-7.5 7.5-.6-4.6-2.9-6.9-7.5-7.5 4.6-.6 6.9-2.9 7.5-7.5Z" fill="currentColor" /></svg>
              {aiInfo.get(t.id)!.reason}
            </p>
          )}
          {ms.length > 0 && (
            <button
              type="button"
              className="tc-seg tc-seg--btn"
              aria-expanded={open_}
              aria-label={`${doneMs} of ${ms.length} steps done. ${open_ ? "Hide" : "Show"} steps`}
              title={open_ ? "Hide steps" : "Show steps"}
              onClick={toggleOpen}
              onKeyDown={(e) => e.stopPropagation()}
            >
              {ms.slice(0, 12).map((m) => (
                <i key={m.id} className={m.done ? "is-on" : m === next ? "is-next" : ""} />
              ))}
            </button>
          )}
          {open_ && (
            <ul className="tc-steps" onClick={(e) => e.stopPropagation()}>
              {ms.map((m) => (
                <li key={m.id} className={m.done ? "is-done" : m === next ? "is-next" : ""}>
                  <button
                    type="button"
                    className="tc-step"
                    aria-pressed={m.done}
                    disabled={isDone}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleMilestone(t, m.id);
                    }}
                  >
                    <span className="tc-step__box" aria-hidden="true">{m.done && <IconCheck size={10} />}</span>
                    <span className="tc-step__text">{m.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="tc-side">
          {!isDone && (
            <span className="tc-vote" role="group" aria-label="Priority vote">
              <button
                type="button"
                className={`tc-vote__btn ${myVote === 1 ? "is-on" : ""}`}
                aria-pressed={myVote === 1}
                aria-label={myVote === 1 ? "Remove upvote" : "Upvote: more important"}
                title={myVote === 1 ? "Upvoted — tap to undo" : "Upvote: more important"}
                onClick={(e) => {
                  e.stopPropagation();
                  vote(t, 1);
                }}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" /></svg>
              </button>
              <button
                type="button"
                className={`tc-vote__btn tc-vote__btn--down ${myVote === -1 ? "is-on" : ""}`}
                aria-pressed={myVote === -1}
                aria-label={myVote === -1 ? "Remove downvote" : "Downvote: less important"}
                title={myVote === -1 ? "Downvoted — tap to undo" : "Downvote: less important"}
                onClick={(e) => {
                  e.stopPropagation();
                  vote(t, -1);
                }}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 5v14M5.5 12.5 12 19l6.5-6.5" /></svg>
              </button>
            </span>
          )}
          {t.has_email && (
            <button
              type="button"
              className="tc-icon"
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
          {todayReady && (!isDone || onToday) && (
            <button
              type="button"
              className={`tc-icon tc-today ${onToday ? "is-on" : ""}`}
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
          <svg className="tc-chev" width="8" height="14" viewBox="0 0 8 14" aria-hidden="true"><path d="M1.5 1.5 6.5 7l-5 5.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </div>
      </article>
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
    space: "private",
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

  const create = async (draft: TaskDraft, email?: EmailSource | null, inboxId?: string, planFor?: string) => {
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
      if (planFor) planTask(saved, planFor, { quiet: true });
      if (inboxId) {
        setInbox((b) => (b ? { ...b, items: b.items.filter((x) => x.id !== inboxId) } : b));
        api(`/api/tracker/inbox/${inboxId}`, { method: "PATCH", body: JSON.stringify({ status: "added", taskId: saved.id }) }).catch(() => {});
      }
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

  const importEmail = async (file: File, inboxId?: string, withAi = false) => {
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
      if (withAi) {
        try {
          const ai = await api<{ title: string; summary: string; milestones: string[]; timeline: TaskTimeline; due: string | null; categoryId: string | null; provider: string }>(
            "/api/tracker/ai/draft",
            {
              method: "POST",
              body: JSON.stringify({
                subject: mail.subject,
                text: mail.text,
                date: mail.date,
                categories: categories.map((c) => ({ id: c.id, name: c.name })),
              }),
            }
          );
          setSheet({
            mode: "create",
            draft: blankDraft({
              title: ai.title,
              description: ai.summary || mail.text,
              timeline: ai.timeline,
              dueDate: ai.due,
              categoryId: ai.categoryId ?? (catFilter && catFilter !== "none" ? catFilter : null),
              milestones: ai.milestones.map((title) => ({ id: crypto.randomUUID(), title, done: false, done_on: null })),
            }),
            email: { file: named, from: mail.from, date: mail.date },
            inboxId,
            aiDrafted: `AI (${ai.provider === "groq" ? "Groq" : ai.provider === "openrouter" ? "OpenRouter" : "Gemini"})`,
          });
          return;
        } catch (err) {
          toast.error(`${err instanceof Error ? err.message : "The AI couldn't draft it"} Opened the usual form instead.`, { duration: 6000 });
        }
      }
      setSheet({
        mode: "create",
        draft: blankDraft({
          title: mail.subject || file.name.replace(/\.eml$/i, ""),
          description: mail.text,
        }),
        email: { file: named, from: mail.from, date: mail.date },
        inboxId,
      });
    } catch (err) {
      toast.error(err instanceof EmailFormatError ? err.message : "Couldn't read that email.");
    }
  };

  /* ── Inbox: forwarded emails ── */
  const loadInbox = () => api<InboxState>("/api/tracker/inbox").then(setInbox).catch(() => {});
  const checkMail = async (quiet = false) => {
    setInboxChecking(true);
    try {
      const r = await api<{ added: number; skipped?: string }>("/api/tracker/inbox/check", { method: "POST" });
      await loadInbox();
      if (!quiet && !r.skipped) toast.success(r.added ? `${r.added} new ${r.added === 1 ? "email" : "emails"}` : "No new emails");
    } catch (err) {
      if (!quiet) toast.error(err instanceof Error ? err.message : "Couldn't check the inbox", { duration: 10000 });
    } finally {
      setInboxChecking(false);
    }
  };
  const openInbox = () => {
    setInboxOpen(true);
    if (inbox?.configured !== false) checkMail(true);
  };
  const inboxFile = async (it: InboxItem) => {
    const res = await fetch(`/api/tracker/inbox/${it.id}/eml`);
    if (!res.ok) throw new Error("Couldn't open that email.");
    const name = `${(it.subject || "email").replace(/[\\/:*?"<>|]/g, "_").slice(0, 80)}.eml`;
    return new File([await res.blob()], name, { type: "message/rfc822" });
  };
  const addFromInbox = async (it: InboxItem, withAi = false) => {
    setInboxBusy(it.id);
    try {
      const file = await inboxFile(it);
      if (withAi) await importEmail(file, it.id, true);
      setInboxOpen(false);
      if (!withAi) await importEmail(file, it.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't open that email.");
    } finally {
      setInboxBusy(null);
    }
  };
  const readFromInbox = async (it: InboxItem) => {
    setInboxBusy(it.id);
    try {
      setMailView({ kind: "file", file: await inboxFile(it), inboxId: it.id });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't open that email.");
    } finally {
      setInboxBusy(null);
    }
  };
  const [askAttach, setAskAttach] = useState<AskSource | null>(null);
  const askFromInbox = async (it: InboxItem) => {
    setInboxBusy(it.id);
    try {
      const mail = await parseEml(await inboxFile(it));
      const head = [`From: ${mail.from}`, mail.date ? `Date: ${new Date(mail.date).toLocaleString("en-IN")}` : "", `Subject: ${mail.subject}`].filter(Boolean).join("\n");
      setInboxOpen(false);
      setAskAttach({ kind: "email", name: mail.subject || it.subject || "Email", text: `${head}\n\n${mail.text}` });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't open that email.");
    } finally {
      setInboxBusy(null);
    }
  };
  const dismissFromInbox = (it: InboxItem) => {
    const before = inbox;
    setInbox((b) => (b ? { ...b, items: b.items.filter((x) => x.id !== it.id) } : b));
    api(`/api/tracker/inbox/${it.id}`, { method: "PATCH", body: JSON.stringify({ status: "dismissed" }) })
      .then(() => toast.success("Dismissed"))
      .catch(() => {
        setInbox(before);
        toast.error("Couldn't dismiss that email.");
      });
  };

  // Opened from an inbox notification (/tracker?inbox=1).
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("inbox") !== "1") return;
    url.searchParams.delete("inbox");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    setInboxOpen(true);
  }, []);

  // Opened from a reminder (/tracker?task=…): show that task once the list has loaded.
  const deepLinked = useRef(false);
  useEffect(() => {
    if (loading || deepLinked.current) return;
    deepLinked.current = true;
    const url = new URL(window.location.href);
    const pid = url.searchParams.get("personal");
    if (pid) {
      url.searchParams.delete("personal");
      window.history.replaceState(null, "", url.pathname + url.search);
      setPersonal(true);
      setPersonalOpen(pid);
    }
    const id = url.searchParams.get("task");
    if (!id) return;
    url.searchParams.delete("task");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    const t = tasks.find((x) => x.id === id);
    if (!t) return;
    setPeek({ id: t.id, x: window.innerWidth / 2, y: window.innerHeight / 2 });
  }, [loading, tasks]);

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
  const vote = (t: TrackerTask, v: 1 | -1) => {
    const before = votes.get(t.id) || 0;
    const next = before === v ? 0 : v;
    setVotes((m) => {
      const n = new Map(m);
      if (next) n.set(t.id, next);
      else n.delete(t.id);
      return n;
    });
    if (next === 1) toast.success("Marked as a priority — moved up", { id: `vote-${t.id}` });
    else if (next === -1) toast("Moved down", { id: `vote-${t.id}`, icon: "↓" });
    fetch("/api/tracker/votes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ taskId: t.id, vote: next }) })
      .then((r) => {
        if (!r.ok) throw new Error();
      })
      .catch(() => {
        setVotes((m) => {
          const n = new Map(m);
          if (before) n.set(t.id, before);
          else n.delete(t.id);
          return n;
        });
        toast.error("Couldn't save your vote.");
      });
  };
  useEffect(() => {
    fetch("/api/tracker/votes")
      .then((r) => (r.ok ? r.json() : { votes: {} }))
      .then((j) => setVotes(new Map(Object.entries((j.votes || {}) as Record<string, number>))))
      .catch(() => {});
  }, []);

  const newTask = () =>
    setSheet({
      mode: "create",
      draft: blankDraft(),
      ...(phoneView === "today" ? { planFor: selDay && selDay > todayISO() ? selDay : todayISO() } : {}),
    });
  // The installed app's tab bar + (Personal gives its own while open).
  useTabAction(personal ? null : "New task", newTask);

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
          body: JSON.stringify({ ...v, space: "private" }),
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
    setPersonal(false);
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
    setPersonal(false);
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
      <div className="tk-aurora" aria-hidden="true">
        <i /> <i /> <i /> <i />
      </div>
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


        <label className="tk-search">
          <IconSearch />
          <input id="tk-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search tasks…" aria-label="Search tasks" />
          <kbd>⌘K</kbd>
        </label>

        <nav className="tk-side__scroll">
          {([
            { key: "day", label: "My day", icon: <IconSun size={16} />, n: todayEntries.length ? `${todayEntries.length - todayLeft}/${todayEntries.length}` : 0, cls: "tk-nav__ico--sun", on: !personal && phoneView === "today" },
            { key: "all", label: "All tasks", icon: <IconUpNext size={16} />, n: open.length, cls: "", on: !personal && phoneView === "all" && !catFilter && tab !== "done" },
            { key: "done", label: "Completed", icon: <IconDoneCircle size={16} />, n: stats.done, cls: "tk-nav__ico--done", on: !personal && phoneView === "all" && tab === "done" && !catFilter },
            { key: "personal", label: "Personal", icon: <IconLock size={15} />, n: "", cls: "tk-nav__ico--personal", on: personal },
          ] as const).map((f) => (
            <button
              key={f.key}
              type="button"
              className={`tk-nav ${f.on ? "is-active" : ""}`}
              aria-current={f.on ? "page" : undefined}
              onClick={() => {
                if (f.key === "personal") {
                  setPersonal(true);
                  setNavOpen(false);
                } else if (f.key === "day") {
                  setPersonal(false);
                  setPhoneView("today");
                  setSelDay("");
                  setCatFilter(null);
                  setNavOpen(false);
                } else focusOn(f.key);
              }}
            >
              <span className={`tk-nav__ico ${f.cls}`}>{f.icon}</span>
              <span className="tk-nav__name">{f.label}</span>
              {f.n !== "" && <span className="tk-nav__n">{f.n}</span>}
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
          <NotifyButton />
          <button type="button" className="tk-iconbtn tk-ai-btn" onClick={() => setProfileOpen(true)} aria-label="What the AI knows about how you work" title="AI profile: how you work">
            ✦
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
        {personal ? (
          <PersonalNotes isPhone={isPhone} onMenu={() => setNavOpen(true)} openId={personalOpen} />
        ) : (<>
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
            {phoneView === "today" && isHome ? (
              <p className="tk-sub">
                {new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}
              </p>
            ) : isHome && todayEntries.length > 0 ? (
              <div className="tk-progress">
                <p className="tk-sub">
                  <b>{todayDone}</b> of {todayEntries.length} done today
                </p>
                <span className="tk-progress__bar" aria-hidden="true">
                  <i style={{ width: `${(todayDone / todayEntries.length) * 100}%` }} />
                </span>
              </div>
            ) : (
              <p className="tk-sub">
                {shownCount} {shownCount === 1 ? "task" : "tasks"}
                {isHome && tab === "todo" ? " to do" : ""}
                {catFilter && dueFilter ? ` · ${dueFilter === "overdue" ? "Overdue" : "Due in 7 days"}` : ""}
              </p>
            )}
          </div>
          <div className="tk-head__actions">
            {isPhone && !loading && (
              <button type="button" className="tk-tool tk-tool--inbox tk-tool--shared" onClick={() => setSharedOpen(true)} title="Shared board" aria-label={`Shared board${newShared ? `, ${newShared} new` : ""}`}>
                <IconPeople size={16} />
                {newShared > 0 && <span className="tk-badge">{newShared > 9 ? "9+" : newShared}</span>}
              </button>
            )}
            <button
              type="button"
              className="tk-tool tk-tool--inbox"
              onClick={openInbox}
              title="Inbox: forwarded emails"
              aria-label={`Inbox${inbox?.items.length ? `, ${inbox.items.length} new` : ""}`}
            >
              <IconMail size={16} />
              {!!inbox?.items.length && <span className="tk-badge">{inbox.items.length > 9 ? "9+" : inbox.items.length}</span>}
            </button>
            {phoneView !== "today" && (<>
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
                        remember("tk-view-v2", o.key);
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
            {phoneView !== "today" && (
              <button type="button" className="tk-btn tk-btn--primary tk-btn--new" onClick={() => setSheet({ mode: "create", draft: blankDraft() })}>
                <IconPlus size={16} /> <span>New task</span>
              </button>
            )}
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
              My day
            </button>
            <button type="button" role="tab" aria-selected={phoneView === "all"} className={phoneView === "all" ? "is-on" : ""} onClick={() => setPhoneView("all")}>
              All tasks
            </button>
          </div>
        )}

        {phoneView === "today" && !loading && !loadError ? (
          <MyDayView
            today={todayDate || todayISO()}
            day={selDay || todayDate || todayISO()}
            setDay={setSelDay}
            meId={me?.id ?? null}
            tasks={inSpace}
            items={todayItems}
            categories={categories}
            actions={dayActions}
            reasonOf={reasonOf}
            suggestions={suggestions}
            aiProvider={aiPlan?.provider || "rules"}
            aiBusy={aiBusy}
            onAccept={(t) => addToday(t, null, true)}
            onDismiss={dismissSuggestion}
            onRefresh={refreshAi}
          />
        ) : (<>
        {catFilter && !loading && !loadError && (
          <CategoryCover
            key={`board-${catFilter}`}
            id={catFilter}
            name={catInfo(catFilter)?.name ?? "Category"}
            count={inSpace.filter((t) => t.status !== "done" && catOf(t) === catFilter).length}
          />
        )}
        {/* ── Status: just To do / In progress (Done lives in the sidebar) ── */}
        {tab !== "done" && (() => {
          const controls = (
            <div className="tk-controls">
              <StatusTabs keys={["todo", "doing"]} value={tab} counts={tabCounts} onChange={(t) => { setTab(t); setShowOlder(false); }} />
              {(activeFilters > 0 || query) && (
                <button type="button" className="tk-chip tk-chip--clear" onClick={() => { setTimelineFilter(null); setTypeFilter(null); setQuery(""); }}>
                  Clear filters
                </button>
              )}
            </div>
          );
          return controls;
        })()}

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
          <div key={`${tab}-${catFilter}-${view}-${dueFilter}-${sortBy}`} className={`tv-sections tv-sections--${view}`}>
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
                      <div className="tc-grid">{g.list.map((t, ri) => renderTile(t, ri, g.list.length))}</div>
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
        </>)}
      </main>

      {isPhone && !personal && (
        <button
          type="button"
          className="tk-fab"
          aria-label="New task"
          onClick={() =>
            setSheet({
              mode: "create",
              draft: blankDraft(),
              ...(phoneView === "today" ? { planFor: selDay && selDay > todayISO() ? selDay : todayISO() } : {}),
            })
          }
        >
          <IconPlus size={24} />
        </button>
      )}

      {peekTask && peek && (
        <TaskView
          key={peekTask.id}
          task={peekTask}
          origin={peek}
          colours={tileColours(peekTask)}
          category={catOf(peekTask) !== "none" ? catInfo(catOf(peekTask)) ?? null : null}
          typeName={typeLabel(peekTask.type)}
          timeline={TIMELINES.find((x) => x.key === peekTask.timeline)}
          due={dueWords(peekTask, true)}
          late={peekTask.status !== "done" && !!peekTask.due_date && daysFromToday(peekTask.due_date) < 0}
          owner={peekTask.owner_id !== me?.id ? peekTask.owner_name : null}
          today={todayReady && (peekTask.status !== "done" || todayIds.has(peekTask.id)) ? { on: todayIds.has(peekTask.id), toggle: (el) => (todayIds.has(peekTask.id) ? removeToday(peekTask) : addToday(peekTask, el)) } : null}
          onMail={peekTask.has_email ? () => setMailView({ kind: "task", taskId: peekTask.id, name: peekTask.email_name || "email.eml" }) : undefined}
          onTick={(id) => toggleMilestone(peekTask, id)}
          onDone={(el) => markDone(peekTask, el)}
          onEdit={() => {
            setPeek(null);
            setSheet({ mode: "edit", task: peekTask });
          }}
          onClose={() => setPeek(null)}
          reminders={reminderPicker(peekTask)}
        />
      )}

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

      {todayReady && phoneView !== "today" && !personal && (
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
            due={dueNow.length ? <DueList tasks={dueNow} categories={categories} onTap={(t) => setDueSheet(t.id)} onDone={(t) => markDone(t)} onPlan={(t) => addToday(t)} /> : null}
            suggestions={
              suggestions.length || aiBusy ? (
                <SuggestList
                  items={suggestions}
                  provider={aiPlan?.provider || "rules"}
                  busy={aiBusy}
                  onAccept={(t) => addToday(t, null, true)}
                  onDismiss={dismissSuggestion}
                  onOpen={(t) => setSheet({ mode: "edit", task: t })}
                  onRefresh={refreshAi}
                />
              ) : null
            }
          />
        </>
      )}

      {inboxOpen && (
        <InboxPanel
          state={inbox}
          checking={inboxChecking}
          busyId={inboxBusy}
          onCheck={() => checkMail()}
          onAdd={addFromInbox}
          onAddAi={(it) => addFromInbox(it, true)}
          onAsk={askFromInbox}
          onView={readFromInbox}
          onDismiss={dismissFromInbox}
          onImportFile={() => {
            setInboxOpen(false);
            emailInput.current?.click();
          }}
          onClose={() => setInboxOpen(false)}
        />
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
          aiDrafted={sheet.mode === "create" ? sheet.aiDrafted ?? null : null}
          canChangeSpace={sheet.mode === "create" || sheet.task.owner_id === me?.id}
          categories={categories}
          onClose={() => setSheet(null)}
          onSave={async (draft) => {
            if (sheet.mode === "create") return create(draft, sheet.email, sheet.inboxId, sheet.planFor);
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
          onDelete={sheet.mode === "edit" ? () => (sheet.task.owner_id === me?.id ? remove(sheet.task.id) : removeFromBoard(sheet.task)) : undefined}
          deleteKind={sheet.mode === "edit" && sheet.task.owner_id !== me?.id ? "remove" : "delete"}
          reminders={sheet.mode === "edit" ? reminderPicker(tasks.find((x) => x.id === sheet.task.id) ?? sheet.task) : undefined}
        />
      )}
      {!loading && !personal && !isPhone && (
        <button type="button" className={`sb-fab ${isPhone ? "sb-fab--phone" : ""}`} onClick={() => setSharedOpen(true)} aria-label={`Shared board${newShared ? `, ${newShared} new` : ""}`} title="Shared board">
          <IconPeople size={20} />
          {newShared > 0 && <b>{newShared}</b>}
        </button>
      )}
      <AiProfile open={profileOpen} onClose={() => setProfileOpen(false)} />
      <SharedBoard open={sharedOpen} meId={me?.id ?? null} tasks={tasks} categories={categories} busy={boardBusy} onClose={() => setSharedOpen(false)} onAdd={addToBoard} />
      <DueSheet
        task={dueSheet ? tasks.find((t) => t.id === dueSheet) ?? null : null}
        onClose={() => setDueSheet(null)}
        onDone={(t) => {
          setDueSheet(null);
          markDone(t);
        }}
        onSetDue={(t, due) => {
          setDueSheet(null);
          update(t.id, { dueDate: due })
            .then(() => toast.success(due ? `Deadline moved to ${friendlyDate(due)}` : "Deadline removed"))
            .catch(() => {});
        }}
      />
      {mailView && <EmailViewer source={mailView} onClose={() => setMailView(null)} />}
      <AskPanel open={!!askAttach} attach={askAttach} onClose={() => setAskAttach(null)} onTasksAdded={() => load()} />
    </div>
  );
}

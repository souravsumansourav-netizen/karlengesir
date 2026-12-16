"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { useTheme } from "@/components/ThemeProvider";
import { createClient } from "@/lib/supabase/client";
import { uploadToDrive, type UploadProgress } from "@/lib/drive/uploader";
import type { Crumb, DriveItem, DriveMe, DriveRole, DriveView } from "@/lib/drive/types";
import { formatBytes } from "@/lib/utils";
import { STORAGE_QUOTA_GB } from "@/lib/constants";
import { ConfirmDialog, MoveDialog, NameDialog, PreviewModal, ShareDialog } from "./dialogs";
import {
  IconApps,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconClock,
  IconClose,
  IconDownload,
  IconDrive,
  IconFolderPlus,
  IconFolderUp,
  IconGrid,
  IconLink,
  IconList,
  IconMenu,
  IconMoon,
  IconMore,
  IconMove,
  IconPlus,
  IconRename,
  IconRestore,
  IconSearch,
  IconShare,
  IconStar,
  IconStarFilled,
  IconSun,
  IconTrash,
  IconUpload,
  IconUsers,
  ItemGlyph,
  kindOf,
} from "./icons";

/* ───────────────────────── helpers ───────────────────────── */

async function api<T = Record<string, unknown>>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: init?.body && !(init.body instanceof FormData) ? { "Content-Type": "application/json", ...init.headers } : init?.headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  return data as T;
}

function when(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString([], { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

const VIEW_META: Record<Exclude<DriveView, "search">, { label: string; href: string; icon: React.ReactNode; empty: string }> = {
  my: { label: "My Drive", href: "/drive", icon: <IconDrive />, empty: "Drop files here, or use the New button." },
  shared: { label: "Shared with me", href: "/drive/shared", icon: <IconUsers />, empty: "Files and folders others share with you appear here." },
  recent: { label: "Recent", href: "/drive/recent", icon: <IconClock />, empty: "Files you've recently uploaded or changed appear here." },
  starred: { label: "Starred", href: "/drive/starred", icon: <IconStar />, empty: "Add stars to things you want to find easily later." },
  trash: { label: "Trash", href: "/drive/trash", icon: <IconTrash />, empty: "Nothing in Trash. Items you delete appear here." },
};

type SortKey = "name" | "updated" | "size";

interface UploadEntry {
  id: string;
  name: string;
  size: number;
  loaded: number;
  phase: UploadProgress["phase"] | "queued";
  status: "queued" | "active" | "done" | "error" | "cancelled";
  error?: string;
  controller: AbortController;
}

interface MenuState {
  x: number;
  y: number;
  item: DriveItem | null; // null → background menu
}

function readPref<T extends string>(key: string, fallback: T): T {
  try {
    return (localStorage.getItem(key) as T) || fallback;
  } catch {
    return fallback;
  }
}
function writePref(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

/* ───────────────────────── component ───────────────────────── */

export function DriveApp({ view, folderId, query = "" }: { view: DriveView; folderId?: string; query?: string }) {
  const router = useRouter();
  const { theme, toggle } = useTheme();

  const [me, setMe] = useState<DriveMe | null>(null);
  const [items, setItems] = useState<DriveItem[]>([]);
  const [crumbs, setCrumbs] = useState<Crumb[]>([]);
  const [role, setRole] = useState<DriveRole>("owner");
  const [folder, setFolder] = useState<DriveItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [layout, setLayout] = useState<"list" | "grid">("list");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "name", dir: 1 });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const lastClicked = useRef<string | null>(null);

  const [search, setSearch] = useState(query);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [appsOpen, setAppsOpen] = useState(false);
  const [userOpen, setUserOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [dropActive, setDropActive] = useState(false);
  const [dragOverFolder, setDragOverFolder] = useState<string | null>(null);

  const [dialog, setDialog] = useState<
    | { kind: "newFolder" }
    | { kind: "rename"; item: DriveItem }
    | { kind: "share"; item: DriveItem }
    | { kind: "move"; items: DriveItem[] }
    | { kind: "deleteForever"; items: DriveItem[] }
    | { kind: "emptyTrash" }
    | null
  >(null);
  const [preview, setPreview] = useState<{ list: DriveItem[]; index: number } | null>(null);

  const [uploads, setUploads] = useState<UploadEntry[]>([]);
  const [uploadsCollapsed, setUploadsCollapsed] = useState(false);

  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);

  useEffect(() => {
    setLayout(readPref("dv-layout", "list"));
  }, []);
  useEffect(() => setSearch(query), [query]);

  /* ── data ── */

  const loadMe = useCallback(() => {
    fetch("/api/drive/me")
      .then(async (res) => {
        if (res.status === 401) {
          // Session no longer valid (e.g. signed out elsewhere): clear it and sign in again.
          await createClient().auth.signOut({ scope: "local" }).catch(() => {});
          router.replace(`/login?next=${encodeURIComponent(location.pathname + location.search)}`);
          return;
        }
        if (res.ok) setMe(await res.json());
      })
      .catch(() => {});
  }, [router]);

  const load = useCallback(async () => {
    setLoadError(null);
    const qs = folderId
      ? `parent=${folderId}`
      : view === "search"
        ? `view=search&q=${encodeURIComponent(query)}`
        : `view=${view}`;
    try {
      const d = await api<{ items: DriveItem[]; crumbs: Crumb[]; role: DriveRole; folder: DriveItem | null }>(
        `/api/drive/items?${qs}`
      );
      setItems(d.items);
      setCrumbs(d.crumbs);
      setRole(d.role);
      setFolder(d.folder);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Could not load");
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [folderId, view, query]);

  useEffect(() => {
    setLoading(true);
    setSelected(new Set());
    load();
  }, [load]);
  useEffect(loadMe, [loadMe]);

  const canAdd = folderId ? role === "owner" || role === "editor" : view === "my";
  const uploadParent = folderId && canAdd ? folderId : null;

  /* ── sorting ── */

  const sorted = useMemo(() => {
    const list = [...items];
    list.sort((a, b) => {
      if (view !== "recent" && a.type !== b.type) return a.type === "folder" ? -1 : 1;
      let c = 0;
      if (view === "recent" && sort.key === "name") c = b.updated_at.localeCompare(a.updated_at);
      else if (sort.key === "name") c = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
      else if (sort.key === "updated") c = a.updated_at.localeCompare(b.updated_at);
      else c = a.size_bytes - b.size_bytes;
      return c * (view === "recent" && sort.key === "name" ? 1 : sort.dir);
    });
    return list;
  }, [items, sort, view]);

  const folders = sorted.filter((i) => i.type === "folder");
  const files = sorted.filter((i) => i.type === "file");
  const selectedItems = sorted.filter((i) => selected.has(i.id));

  /* ── actions ── */

  const refresh = useCallback(() => {
    load();
    loadMe();
  }, [load, loadMe]);

  const open = useCallback(
    (item: DriveItem) => {
      if (view === "trash") return;
      if (item.type === "folder") {
        router.push(`/drive/folders/${item.id}`);
        return;
      }
      const list = sorted.filter((i) => i.type === "file");
      setPreview({ list, index: Math.max(0, list.findIndex((i) => i.id === item.id)) });
    },
    [router, sorted, view]
  );

  // Plain navigation: the server's attachment header saves the file without leaving the page,
  // and if today's storage limit is reached the user sees why instead of a failed download.
  const download = (item: DriveItem) => {
    window.location.assign(`/api/drive/download/${item.id}`);
  };
  // Several at once: navigation would cancel all but the last, so use download links.
  const downloadMany = (items: DriveItem[]) => {
    if (items.length === 1) return download(items[0]);
    items.forEach((item, i) =>
      window.setTimeout(() => {
        const a = document.createElement("a");
        a.href = `/api/drive/download/${item.id}`;
        a.download = item.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }, i * 250)
    );
  };

  const patch = async (item: DriveItem, body: Record<string, unknown>) =>
    api(`/api/drive/items/${item.id}`, { method: "PATCH", body: JSON.stringify(body) });

  const toggleStar = async (list: DriveItem[]) => {
    const value = !list.every((i) => i.starred);
    setItems((prev) => prev.map((i) => (list.some((l) => l.id === i.id) ? { ...i, starred: value } : i)));
    try {
      await Promise.all(list.map((i) => patch(i, { starred: value })));
      if (view === "starred") load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update");
      load();
    }
  };

  const trash = async (list: DriveItem[]) => {
    const own = list.filter((i) => i.role === "owner");
    if (own.length === 0) return toast.error("Only the owner can move items to trash.");
    setItems((prev) => prev.filter((i) => !own.some((o) => o.id === i.id)));
    setSelected(new Set());
    try {
      await Promise.all(own.map((i) => patch(i, { trashed: true })));
      toast(
        (t) => (
          <span className="dv-toast">
            {own.length === 1 ? `“${own[0].name}” moved to trash` : `${own.length} items moved to trash`}
            <button
              className="dv-toast__btn"
              onClick={async () => {
                toast.dismiss(t.id);
                await Promise.all(own.map((i) => patch(i, { trashed: false })));
                refresh();
              }}
            >
              Undo
            </button>
          </span>
        ),
        { duration: 6000 }
      );
      loadMe();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not move to trash");
      load();
    }
  };

  const restore = async (list: DriveItem[]) => {
    setItems((prev) => prev.filter((i) => !list.some((o) => o.id === i.id)));
    setSelected(new Set());
    await Promise.all(list.map((i) => patch(i, { trashed: false })));
    toast.success(list.length === 1 ? `Restored “${list[0].name}”` : `Restored ${list.length} items`);
  };

  const deleteForever = async (list: DriveItem[]) => {
    await Promise.all(list.map((i) => api(`/api/drive/items/${i.id}`, { method: "DELETE" })));
    setSelected(new Set());
    toast.success(list.length === 1 ? "Deleted forever" : `${list.length} items deleted forever`);
    refresh();
  };

  const moveTo = async (list: DriveItem[], target: string | null) => {
    await Promise.all(list.map((i) => patch(i, { parentId: target })));
    setSelected(new Set());
    toast.success(list.length === 1 ? `Moved “${list[0].name}”` : `Moved ${list.length} items`);
    load();
  };

  const copyLink = async (item: DriveItem) => {
    try {
      let token = item.link_enabled ? item.link_token : null;
      if (!token) {
        const d = await api<{ link: { token: string } }>(`/api/drive/items/${item.id}/shares`, {
          method: "POST",
          body: JSON.stringify({ link: true }),
        });
        token = d.link.token;
        setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, link_enabled: true, link_token: token } : i)));
      }
      await navigator.clipboard.writeText(`${window.location.origin}/s/${token}`);
      toast.success("Link copied. Anyone with the link can view.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not copy link");
    }
  };

  /* ── uploads ── */

  const runUploads = useCallback(
    async (entries: { file: File; parentId: string | null; entry: UploadEntry }[]) => {
      setUploadsCollapsed(false);
      setUploads((prev) => [...entries.map((e) => e.entry), ...prev]);
      const update = (id: string, p: Partial<UploadEntry>) =>
        setUploads((prev) => prev.map((u) => (u.id === id ? { ...u, ...p } : u)));

      let ok = 0;
      // Two files at a time keeps the UI responsive and the network busy.
      let cursor = 0;
      const worker = async () => {
        while (cursor < entries.length) {
          const { file, parentId, entry } = entries[cursor++];
          if (entry.controller.signal.aborted) continue;
          update(entry.id, { status: "active", phase: "preparing" });
          try {
            await uploadToDrive(
              file,
              parentId,
              (p) => update(entry.id, { loaded: p.loaded, phase: p.phase }),
              entry.controller.signal
            );
            update(entry.id, { status: "done", loaded: file.size });
            ok++;
          } catch (err) {
            const msg = err instanceof Error ? err.message : "Upload failed";
            update(entry.id, entry.controller.signal.aborted ? { status: "cancelled" } : { status: "error", error: msg });
          }
        }
      };
      await Promise.all([worker(), worker()]);
      if (ok) refresh();
    },
    [refresh]
  );

  const queueFiles = (list: File[], parentId: string | null) => {
    if (!list.length) return;
    const entries = list.map((file) => ({
      file,
      parentId,
      entry: {
        id: crypto.randomUUID(),
        name: file.name,
        size: file.size,
        loaded: 0,
        phase: "queued" as const,
        status: "queued" as const,
        controller: new AbortController(),
      },
    }));
    runUploads(entries);
  };

  /** Folder upload: recreate the directory tree, then upload files into it. */
  const queueFolder = async (list: File[], parentId: string | null) => {
    if (!list.length) return;
    const ids = new Map<string, string | null>([["", parentId]]);
    const ensure = async (path: string): Promise<string | null> => {
      if (ids.has(path)) return ids.get(path)!;
      const idx = path.lastIndexOf("/");
      const parentPath = idx === -1 ? "" : path.slice(0, idx);
      const name = idx === -1 ? path : path.slice(idx + 1);
      const pid = await ensure(parentPath);
      const d = await api<{ item: DriveItem }>("/api/drive/items", {
        method: "POST",
        body: JSON.stringify({ name, parentId: pid }),
      });
      ids.set(path, d.item.id);
      return d.item.id;
    };
    try {
      const withDirs: { file: File; dir: string }[] = list.map((f) => {
        const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
        return { file: f, dir: rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "" };
      });
      const dirs = Array.from(new Set(withDirs.map((w) => w.dir))).sort((a, b) => a.split("/").length - b.split("/").length);
      for (const dir of dirs) await ensure(dir);
      load();
      const entries = withDirs.map(({ file, dir }) => ({
        file,
        parentId: ids.get(dir) ?? parentId,
        entry: {
          id: crypto.randomUUID(),
          name: file.name,
          size: file.size,
          loaded: 0,
          phase: "queued" as const,
          status: "queued" as const,
          controller: new AbortController(),
        },
      }));
      runUploads(entries);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Folder upload failed");
    }
  };

  /* ── selection & keyboard ── */

  const onItemClick = (e: React.MouseEvent, item: DriveItem) => {
    e.stopPropagation();
    setMenu(null);
    if (e.metaKey || e.ctrlKey) {
      setSelected((s) => {
        const n = new Set(s);
        if (n.has(item.id)) n.delete(item.id);
        else n.add(item.id);
        return n;
      });
    } else if (e.shiftKey && lastClicked.current) {
      const ids = sorted.map((i) => i.id);
      const a = ids.indexOf(lastClicked.current);
      const b = ids.indexOf(item.id);
      setSelected(new Set(ids.slice(Math.min(a, b), Math.max(a, b) + 1)));
      return;
    } else {
      setSelected(new Set([item.id]));
    }
    lastClicked.current = item.id;
  };

  const onContext = (e: React.MouseEvent, item: DriveItem | null) => {
    e.preventDefault();
    e.stopPropagation();
    if (item && !selected.has(item.id)) setSelected(new Set([item.id]));
    if (!item && (!canAdd || view === "trash")) return;
    setMenu({ x: e.clientX, y: e.clientY, item });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest("input, textarea, select, [contenteditable=true]") || dialog || preview) return;
      if (e.key === "Escape") {
        setSelected(new Set());
        setMenu(null);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setSelected(new Set(sorted.map((i) => i.id)));
      } else if ((e.key === "Delete" || e.key === "Backspace") && selectedItems.length) {
        e.preventDefault();
        if (view === "trash") setDialog({ kind: "deleteForever", items: selectedItems });
        else trash(selectedItems);
      } else if (e.key === "Enter" && selectedItems.length === 1) {
        open(selectedItems[0]);
      } else if (e.key === "F2" && selectedItems.length === 1 && selectedItems[0].role !== "viewer") {
        setDialog({ kind: "rename", item: selectedItems[0] });
      } else if (e.key === "/") {
        e.preventDefault();
        document.getElementById("dv-search")?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sorted, selectedItems, dialog, preview, view]);

  useEffect(() => {
    const close = () => {
      setMenu(null);
      setNewOpen(false);
      setAppsOpen(false);
      setUserOpen(false);
    };
    window.addEventListener("click", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("resize", close);
    };
  }, []);

  /* ── drag & drop ── */

  const isFileDrag = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes("Files");

  const onDragEnter = (e: React.DragEvent) => {
    if (!isFileDrag(e) || !canAdd) return;
    e.preventDefault();
    dragDepth.current++;
    setDropActive(true);
  };
  const onDragLeave = (e: React.DragEvent) => {
    if (!isFileDrag(e)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDropActive(false);
  };
  const onDrop = (e: React.DragEvent) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dragDepth.current = 0;
    setDropActive(false);
    if (!canAdd) return;
    queueFiles(Array.from(e.dataTransfer.files), uploadParent);
  };

  const itemDragProps = (item: DriveItem) =>
    item.role === "owner" && view !== "trash"
      ? {
          draggable: true,
          onDragStart: (e: React.DragEvent) => {
            const ids = selected.has(item.id) ? Array.from(selected) : [item.id];
            if (!selected.has(item.id)) setSelected(new Set([item.id]));
            e.dataTransfer.setData("application/x-drive-items", JSON.stringify(ids));
            e.dataTransfer.effectAllowed = "move";
          },
        }
      : {};

  const folderDropProps = (target: DriveItem | null, key: string) =>
    view === "trash"
      ? {}
      : {
          onDragOver: (e: React.DragEvent) => {
            if (!Array.from(e.dataTransfer.types).includes("application/x-drive-items")) return;
            if (target && target.role !== "owner") return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            setDragOverFolder(key);
          },
          onDragLeave: () => setDragOverFolder((k) => (k === key ? null : k)),
          onDrop: async (e: React.DragEvent) => {
            const raw = e.dataTransfer.getData("application/x-drive-items");
            setDragOverFolder(null);
            if (!raw) return;
            e.preventDefault();
            e.stopPropagation();
            const ids: string[] = JSON.parse(raw);
            const list = items.filter((i) => ids.includes(i.id) && i.id !== target?.id);
            if (!list.length) return;
            try {
              await moveTo(list, target ? target.id : null);
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Move failed");
            }
          },
        };

  /* ── menus ── */

  const itemActions = (list: DriveItem[]) => {
    const one = list.length === 1 ? list[0] : null;
    const allOwner = list.every((i) => i.role === "owner");
    const filesOnly = list.filter((i) => i.type === "file");
    type A = { key: string; label: string; icon: React.ReactNode; run: () => void; danger?: boolean; divider?: boolean };
    const acts: A[] = [];

    if (view === "trash") {
      acts.push({ key: "restore", label: "Restore", icon: <IconRestore size={18} />, run: () => restore(list) });
      acts.push({ key: "del", label: "Delete forever", icon: <IconTrash size={18} />, danger: true, run: () => setDialog({ kind: "deleteForever", items: list }) });
      return acts;
    }
    if (one) acts.push({ key: "open", label: one.type === "folder" ? "Open" : "Preview", icon: one.type === "folder" ? <IconChevronRight size={18} /> : <IconSearch size={18} />, run: () => open(one) });
    if (filesOnly.length) acts.push({ key: "dl", label: filesOnly.length > 1 ? `Download ${filesOnly.length} files` : "Download", icon: <IconDownload size={18} />, run: () => downloadMany(filesOnly) });
    if (one && one.role !== "viewer") acts.push({ key: "rename", label: "Rename", icon: <IconRename size={18} />, run: () => setDialog({ kind: "rename", item: one }) });
    if (one && allOwner) {
      acts.push({ key: "share", label: "Share", icon: <IconShare size={18} />, run: () => setDialog({ kind: "share", item: one }), divider: true });
      acts.push({ key: "link", label: "Copy link", icon: <IconLink size={18} />, run: () => copyLink(one) });
    }
    if (allOwner) {
      acts.push({ key: "move", label: "Move to…", icon: <IconMove size={18} />, run: () => setDialog({ kind: "move", items: list }), divider: true });
      const allStarred = list.every((i) => i.starred);
      acts.push({ key: "star", label: allStarred ? "Remove from Starred" : "Add to Starred", icon: allStarred ? <IconStarFilled size={18} /> : <IconStar size={18} />, run: () => toggleStar(list) });
      acts.push({ key: "trash", label: "Move to trash", icon: <IconTrash size={18} />, danger: true, run: () => trash(list), divider: true });
    }
    return acts;
  };

  const newActions = [
    { key: "folder", label: "New folder", icon: <IconFolderPlus size={18} />, run: () => setDialog({ kind: "newFolder" }) },
    { key: "file", label: "File upload", icon: <IconUpload size={18} />, run: () => fileInput.current?.click(), divider: true },
    { key: "dir", label: "Folder upload", icon: <IconFolderUp size={18} />, run: () => folderInput.current?.click() },
  ];

  const renderMenu = (acts: { key: string; label: string; icon: React.ReactNode; run: () => void; danger?: boolean; divider?: boolean }[]) =>
    acts.map((a) => (
      <div key={a.key}>
        {a.divider && <div className="dv-menu__sep" role="separator" />}
        <button
          type="button"
          role="menuitem"
          className={`dv-menu__item ${a.danger ? "is-danger" : ""}`}
          onClick={(e) => {
            e.stopPropagation();
            setMenu(null);
            setNewOpen(false);
            a.run();
          }}
        >
          {a.icon}
          <span>{a.label}</span>
        </button>
      </div>
    ));

  /* ── UI bits ── */

  const title =
    view === "search"
      ? `Results for “${query}”`
      : folderId
        ? folder?.name || ""
        : VIEW_META[view as Exclude<DriveView, "search">].label;

  const sortHeader = (key: SortKey, label: string, className: string) => (
    <button
      type="button"
      className={`dv-th ${className} ${sort.key === key ? "is-sorted" : ""}`}
      onClick={() => setSort((s) => ({ key, dir: s.key === key ? ((s.dir * -1) as 1 | -1) : 1 }))}
    >
      {label}
      {sort.key === key && <IconChevronDown size={14} className={sort.dir === -1 ? "dv-flip" : ""} />}
    </button>
  );

  const ownerLabel = (i: DriveItem) => (me && i.owner_id === me.id ? "me" : i.owner_name || "—");

  const rowFor = (item: DriveItem) => {
    const isSel = selected.has(item.id);
    const isDrop = dragOverFolder === item.id;
    return (
      <div
        key={item.id}
        role="row"
        aria-selected={isSel}
        tabIndex={0}
        className={`dv-row ${isSel ? "is-selected" : ""} ${isDrop ? "is-drop" : ""}`}
        onClick={(e) => onItemClick(e, item)}
        onDoubleClick={() => open(item)}
        onContextMenu={(e) => onContext(e, item)}
        onKeyDown={(e) => e.key === "Enter" && open(item)}
        {...itemDragProps(item)}
        {...(item.type === "folder" ? folderDropProps(item, item.id) : {})}
      >
        <span className="dv-cell dv-cell--name" role="gridcell">
          <ItemGlyph type={item.type} mime={item.mime_type} name={item.name} size={24} shared={item.link_enabled} />
          <span className="dv-trunc">{item.name}</span>
          {item.starred && <IconStarFilled size={14} className="dv-starmark" />}
          {item.link_enabled && <IconLink size={14} className="dv-linkmark" aria-label="Shared by link" />}
        </span>
        <span className="dv-cell dv-cell--owner" role="gridcell">{ownerLabel(item)}</span>
        <span className="dv-cell dv-cell--date" role="gridcell">{when(view === "trash" && item.trashed_at ? item.trashed_at : item.updated_at)}</span>
        <span className="dv-cell dv-cell--size" role="gridcell">{item.type === "folder" ? "—" : formatBytes(item.size_bytes)}</span>
        <span className="dv-cell dv-cell--more" role="gridcell">
          <button
            type="button"
            className="dv-iconbtn dv-iconbtn--sm"
            aria-label={`More actions for ${item.name}`}
            onClick={(e) => {
              e.stopPropagation();
              if (!selected.has(item.id)) setSelected(new Set([item.id]));
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              setMenu({ x: r.right, y: r.bottom, item });
            }}
          >
            <IconMore size={18} />
          </button>
        </span>
      </div>
    );
  };

  const cardFor = (item: DriveItem) => {
    const isSel = selected.has(item.id);
    const kind = kindOf(item.type, item.mime_type, item.name);
    const showThumb = kind === "image" && item.size_bytes < 15 * 1024 * 1024;
    const common = {
      role: "gridcell" as const,
      "aria-selected": isSel,
      tabIndex: 0,
      onClick: (e: React.MouseEvent) => onItemClick(e, item),
      onDoubleClick: () => open(item),
      onContextMenu: (e: React.MouseEvent) => onContext(e, item),
      onKeyDown: (e: React.KeyboardEvent) => e.key === "Enter" && open(item),
      ...itemDragProps(item),
    };
    if (item.type === "folder") {
      return (
        <div key={item.id} {...common} className={`dv-chip ${isSel ? "is-selected" : ""} ${dragOverFolder === item.id ? "is-drop" : ""}`} {...folderDropProps(item, item.id)}>
          <ItemGlyph type="folder" mime={null} name={item.name} size={24} shared={item.link_enabled} />
          <span className="dv-trunc">{item.name}</span>
          {item.starred && <IconStarFilled size={13} className="dv-starmark" />}
        </div>
      );
    }
    return (
      <div key={item.id} {...common} className={`dv-card ${isSel ? "is-selected" : ""}`}>
        <div className="dv-card__head">
          <ItemGlyph type="file" mime={item.mime_type} name={item.name} size={20} />
          <span className="dv-trunc">{item.name}</span>
        </div>
        <div className="dv-card__thumb">
          {showThumb ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`/api/drive/download/${item.id}?inline=1`} alt="" loading="lazy" />
          ) : (
            <ItemGlyph type="file" mime={item.mime_type} name={item.name} size={64} />
          )}
        </div>
        <div className="dv-card__foot">
          {item.starred && <IconStarFilled size={12} className="dv-starmark" />}
          {item.link_enabled && <IconLink size={12} className="dv-linkmark" />}
          <span>{formatBytes(item.size_bytes)}</span>
          <span>·</span>
          <span>{when(item.updated_at)}</span>
        </div>
      </div>
    );
  };

  const activeUploads = uploads.filter((u) => u.status === "active" || u.status === "queued").length;
  const usedPct = me ? Math.min(100, (me.usedBytes / (STORAGE_QUOTA_GB * 1024 ** 3)) * 100) : 0;

  const navLink = (key: Exclude<DriveView, "search">) => {
    const m = VIEW_META[key];
    const active = !folderId && view === key;
    return (
      <Link
        key={key}
        href={m.href}
        className={`dv-nav__item ${active ? "is-active" : ""}`}
        onClick={() => setNavOpen(false)}
        {...(key === "my" ? folderDropProps(null, "__root") : {})}
        data-drop={key === "my" && dragOverFolder === "__root" ? "1" : undefined}
      >
        {m.icon}
        <span>{m.label}</span>
      </Link>
    );
  };

  /* ───────────────────────── render ───────────────────────── */

  return (
    <div className="dv" onDragEnter={onDragEnter} onDragOver={(e) => isFileDrag(e) && canAdd && e.preventDefault()} onDragLeave={onDragLeave} onDrop={onDrop}>
      <input ref={fileInput} type="file" multiple hidden onChange={(e) => { queueFiles(Array.from(e.target.files || []), uploadParent); e.target.value = ""; }} />
      <input
        ref={folderInput}
        type="file"
        multiple
        hidden
        // @ts-expect-error non-standard but supported by all modern browsers
        webkitdirectory=""
        directory=""
        onChange={(e) => { queueFolder(Array.from(e.target.files || []), uploadParent); e.target.value = ""; }}
      />

      {/* ── Header ── */}
      <header className="dv-top">
        <button type="button" className="dv-iconbtn dv-only-mobile" aria-label="Open navigation" onClick={(e) => { e.stopPropagation(); setNavOpen(true); }}>
          <IconMenu size={22} />
        </button>
        <Link href="/drive" className="dv-brand">
          <span className="dv-brand__mark"><IconDrive size={20} /></span>
          <span>Drive</span>
        </Link>

        <form
          className="dv-search"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            const q = search.trim();
            if (q) router.push(`/drive/search?q=${encodeURIComponent(q)}`);
          }}
        >
          <IconSearch size={18} />
          <input id="dv-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search in Drive" aria-label="Search in Drive" />
          {search && (
            <button type="button" className="dv-iconbtn dv-iconbtn--sm" aria-label="Clear search" onClick={() => { setSearch(""); if (view === "search") router.push("/drive"); }}>
              <IconClose size={16} />
            </button>
          )}
        </form>

        <div className="dv-top__right">
          <button type="button" className="dv-iconbtn" onClick={toggle} aria-label="Toggle theme">
            {theme === "dark" ? <IconSun /> : <IconMoon />}
          </button>
          {me?.fullAccess && (
            <div className="dv-pop-wrap">
              <button type="button" className="dv-iconbtn" aria-label="Apps" aria-expanded={appsOpen} onClick={(e) => { e.stopPropagation(); setAppsOpen((v) => !v); setUserOpen(false); }}>
                <IconApps />
              </button>
              {appsOpen && (
                <div className="dv-menu dv-menu--anchored" role="menu" onClick={(e) => e.stopPropagation()}>
                  <Link className="dv-menu__item" href="/" role="menuitem">📁 <span>Files</span></Link>
                  <Link className="dv-menu__item" href="/board" role="menuitem">🗒️ <span>Notes Board</span></Link>
                  <Link className="dv-menu__item" href="/docs" role="menuitem">📄 <span>Docs</span></Link>
                  <Link className="dv-menu__item" href="/tracker" role="menuitem">✅ <span>Tracker</span></Link>
                  <Link className="dv-menu__item" href="/admin" role="menuitem">⚙️ <span>Admin</span></Link>
                </div>
              )}
            </div>
          )}
          <div className="dv-pop-wrap">
            <button
              type="button"
              className="dv-avatar dv-avatar--btn"
              aria-label="Account"
              aria-expanded={userOpen}
              onClick={(e) => { e.stopPropagation(); setUserOpen((v) => !v); setAppsOpen(false); }}
            >
              {(me?.username || "?")[0].toUpperCase()}
            </button>
            {userOpen && me && (
              <div className="dv-menu dv-menu--anchored dv-account" role="menu" onClick={(e) => e.stopPropagation()}>
                <div className="dv-account__head">
                  <span className="dv-avatar dv-avatar--lg">{me.username[0].toUpperCase()}</span>
                  <strong>@{me.username}</strong>
                  <small>{me.email}</small>
                </div>
                <div className="dv-menu__sep" />
                <button
                  type="button"
                  className="dv-menu__item"
                  role="menuitem"
                  onClick={async () => {
                    await createClient().auth.signOut();
                    router.replace("/login");
                    router.refresh();
                  }}
                >
                  <IconChevronLeft18 /> <span>Sign out</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="dv-body">
        {/* ── Sidebar ── */}
        {navOpen && <div className="dv-navscrim" onClick={() => setNavOpen(false)} />}
        <aside className={`dv-nav ${navOpen ? "is-open" : ""}`} aria-label="Drive navigation">
          <div className="dv-pop-wrap">
            <button
              type="button"
              className="dv-new"
              aria-haspopup="menu"
              aria-expanded={newOpen}
              onClick={(e) => { e.stopPropagation(); setNewOpen((v) => !v); }}
            >
              <IconPlus size={22} />
              <span>New</span>
            </button>
            {newOpen && (
              <div className="dv-menu dv-menu--new" role="menu" onClick={(e) => e.stopPropagation()}>
                {!canAdd && <div className="dv-menu__note">New items go to My Drive</div>}
                {renderMenu(newActions)}
              </div>
            )}
          </div>

          <nav className="dv-nav__list">
            {navLink("my")}
            {navLink("shared")}
            {navLink("recent")}
            {navLink("starred")}
            {navLink("trash")}
          </nav>

          {me && (
            <div className="dv-storage">
              <div className="dv-storage__bar"><span style={{ width: `${Math.max(usedPct, 0.5)}%` }} /></div>
              <span>{formatBytes(me.usedBytes)} used</span>
            </div>
          )}
        </aside>

        {/* ── Main ── */}
        <main
          className={`dv-main ${dropActive ? "is-dropping" : ""}`}
          onClick={() => setSelected(new Set())}
          onContextMenu={(e) => onContext(e, null)}
        >
          <div className="dv-toolbar">
            {folderId ? (
              <nav className="dv-crumbs" aria-label="Breadcrumb">
                <Link href={role === "owner" ? "/drive" : "/drive/shared"} className="dv-crumb" {...(role === "owner" ? folderDropProps(null, "__crumbroot") : {})}>
                  {role === "owner" ? "My Drive" : "Shared with me"}
                </Link>
                {crumbs.map((c, i) => (
                  <span key={c.id} className="dv-crumb-wrap">
                    <IconChevronRight size={16} />
                    {i === crumbs.length - 1 ? (
                      <span className="dv-crumb is-current">{c.name}</span>
                    ) : (
                      <Link href={`/drive/folders/${c.id}`} className="dv-crumb">{c.name}</Link>
                    )}
                  </span>
                ))}
                {role !== "owner" && <span className="dv-rolechip">{role === "editor" ? "Editor" : "Viewer"}</span>}
              </nav>
            ) : (
              <h1 className="dv-title">{title}</h1>
            )}

            <div className="dv-toolbar__right">
              {view === "trash" && items.length > 0 && (
                <button type="button" className="btn btn--ghost btn--sm" onClick={(e) => { e.stopPropagation(); setDialog({ kind: "emptyTrash" }); }}>
                  Empty trash
                </button>
              )}
              <div className="dv-seg" role="group" aria-label="Layout">
                <button type="button" aria-pressed={layout === "list"} className={layout === "list" ? "is-active" : ""} onClick={(e) => { e.stopPropagation(); setLayout("list"); writePref("dv-layout", "list"); }} aria-label="List view">
                  {layout === "list" && <IconCheck size={14} />}<IconList size={18} />
                </button>
                <button type="button" aria-pressed={layout === "grid"} className={layout === "grid" ? "is-active" : ""} onClick={(e) => { e.stopPropagation(); setLayout("grid"); writePref("dv-layout", "grid"); }} aria-label="Grid view">
                  {layout === "grid" && <IconCheck size={14} />}<IconGrid size={18} />
                </button>
              </div>
            </div>
          </div>

          {/* Selection bar */}
          <div className={`dv-selbar ${selectedItems.length ? "is-on" : ""}`} onClick={(e) => e.stopPropagation()} aria-hidden={!selectedItems.length}>
            <button type="button" className="dv-iconbtn dv-iconbtn--sm" onClick={() => setSelected(new Set())} aria-label="Clear selection">
              <IconClose size={18} />
            </button>
            <span className="dv-selbar__count">{selectedItems.length} selected</span>
            <div className="dv-selbar__acts">
              {itemActions(selectedItems)
                .filter((a) => a.key !== "open")
                .slice(0, 6)
                .map((a) => (
                  <button key={a.key} type="button" className={`dv-iconbtn ${a.danger ? "is-danger" : ""}`} title={a.label} aria-label={a.label} onClick={a.run}>
                    {a.icon}
                  </button>
                ))}
            </div>
          </div>

          {/* Content */}
          <div className="dv-content">
            {loading ? (
              <div className="dv-skeleton">{Array.from({ length: 8 }).map((_, i) => <div key={i} className="dv-skeleton__row" />)}</div>
            ) : loadError ? (
              <div className="dv-empty">
                <div className="dv-empty__art">⚠️</div>
                <h2>Couldn&apos;t open this</h2>
                <p>{loadError}</p>
                <Link href="/drive" className="btn btn--primary">Go to My Drive</Link>
              </div>
            ) : sorted.length === 0 ? (
              <div className="dv-empty">
                <div className="dv-empty__art">
                  {view === "trash" ? <IconTrash size={56} /> : view === "starred" ? <IconStar size={56} /> : view === "shared" ? <IconUsers size={56} /> : view === "recent" ? <IconClock size={56} /> : <IconUpload size={56} />}
                </div>
                <h2>{view === "search" ? "No results" : folderId ? "This folder is empty" : view === "my" ? "Welcome to Drive" : VIEW_META[view as Exclude<DriveView, "search">].label}</h2>
                <p>{view === "search" ? "Try a different name." : folderId ? (canAdd ? "Drop files here, or use the New button." : "Nothing here yet.") : VIEW_META[view as Exclude<DriveView, "search">].empty}</p>
                {canAdd && (
                  <button type="button" className="btn btn--primary" onClick={(e) => { e.stopPropagation(); fileInput.current?.click(); }}>
                    <IconUpload size={16} /> Upload files
                  </button>
                )}
              </div>
            ) : layout === "list" ? (
              <div className="dv-table" role="grid" aria-label={title}>
                <div className="dv-thead" role="row">
                  {sortHeader("name", "Name", "dv-cell--name")}
                  <span className="dv-th dv-cell--owner">Owner</span>
                  {sortHeader("updated", view === "trash" ? "Date trashed" : "Last modified", "dv-cell--date")}
                  {sortHeader("size", "File size", "dv-cell--size")}
                  <span className="dv-th dv-cell--more" />
                </div>
                {sorted.map(rowFor)}
              </div>
            ) : (
              <div className="dv-gridwrap" role="grid" aria-label={title}>
                {folders.length > 0 && (
                  <>
                    <h3 className="dv-section">Folders</h3>
                    <div className="dv-chips">{folders.map(cardFor)}</div>
                  </>
                )}
                {files.length > 0 && (
                  <>
                    <h3 className="dv-section">Files</h3>
                    <div className="dv-cards">{files.map(cardFor)}</div>
                  </>
                )}
              </div>
            )}
          </div>

          {dropActive && (
            <div className="dv-dropzone" aria-hidden="true">
              <div className="dv-dropzone__pill">
                <IconUpload size={20} /> Drop files to upload to <strong>{folderId ? folder?.name : "My Drive"}</strong>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Mobile FAB */}
      <button type="button" className="dv-fab dv-only-mobile" aria-label="New" onClick={(e) => { e.stopPropagation(); setNewOpen((v) => !v); }}>
        <IconPlus size={26} />
      </button>
      {newOpen && (
        <div className="dv-menu dv-menu--fab dv-only-mobile" role="menu" onClick={(e) => e.stopPropagation()}>
          {renderMenu(newActions)}
        </div>
      )}

      {/* Context menu */}
      {menu && (
        <div
          className="dv-menu dv-menu--ctx"
          role="menu"
          style={{
            left: Math.min(menu.x, (typeof window !== "undefined" ? window.innerWidth : 1000) - 248),
            top: Math.min(menu.y, (typeof window !== "undefined" ? window.innerHeight : 800) - (menu.item ? 380 : 150)),
          }}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          {renderMenu(menu.item ? itemActions(selectedItems.length > 1 && selected.has(menu.item.id) ? selectedItems : [menu.item]) : newActions)}
        </div>
      )}

      {/* Upload panel */}
      {uploads.length > 0 && (
        <section className="dv-uploads" aria-label="Uploads">
          <header className="dv-uploads__head">
            <strong>
              {(() => {
                if (activeUploads) return `Uploading ${activeUploads} item${activeUploads === 1 ? "" : "s"}`;
                const done = uploads.filter((u) => u.status === "done").length;
                const failed = uploads.filter((u) => u.status === "error").length;
                if (failed && !done) return `${failed} upload${failed === 1 ? "" : "s"} failed`;
                if (failed) return `${done} uploaded, ${failed} failed`;
                return `${done} upload${done === 1 ? "" : "s"} complete`;
              })()}
            </strong>
            <button type="button" className="dv-iconbtn dv-iconbtn--sm dv-iconbtn--light" aria-label={uploadsCollapsed ? "Expand" : "Collapse"} onClick={() => setUploadsCollapsed((v) => !v)}>
              <IconChevronDown size={18} className={uploadsCollapsed ? "dv-flip" : ""} />
            </button>
            <button
              type="button"
              className="dv-iconbtn dv-iconbtn--sm dv-iconbtn--light"
              aria-label="Close uploads"
              onClick={() => {
                uploads.forEach((u) => (u.status === "active" || u.status === "queued") && u.controller.abort());
                setUploads([]);
              }}
            >
              <IconClose size={18} />
            </button>
          </header>
          {!uploadsCollapsed && (
            <ul className="dv-uploads__list">
              {uploads.map((u) => {
                const pct = u.size ? Math.round((u.loaded / u.size) * 100) : u.status === "done" ? 100 : 0;
                const label =
                  u.status === "done" ? "Uploaded"
                  : u.status === "error" ? u.error || "Failed"
                  : u.status === "cancelled" ? "Cancelled"
                  : u.status === "queued" ? "Waiting…"
                  : u.phase === "preparing" ? "Preparing…"
                  : u.phase === "finalizing" ? "Finalizing…"
                  : `${pct}% · ${formatBytes(u.loaded)} of ${formatBytes(u.size)}`;
                return (
                  <li key={u.id} className={`dv-up is-${u.status}`}>
                    <ItemGlyph type="file" mime={null} name={u.name} size={22} />
                    <div className="dv-up__main">
                      <span className="dv-trunc">{u.name}</span>
                      <small title={label}>{label}</small>
                      {u.status === "active" && (
                        <div className={`dv-up__bar ${u.phase !== "uploading" ? "is-indeterminate" : ""}`}>
                          <span style={u.phase === "uploading" ? { width: `${pct}%` } : undefined} />
                        </div>
                      )}
                    </div>
                    {u.status === "done" ? (
                      <span className="dv-up__ok"><IconCheck size={16} /></span>
                    ) : u.status === "active" || u.status === "queued" ? (
                      <button type="button" className="dv-iconbtn dv-iconbtn--sm" aria-label={`Cancel ${u.name}`} onClick={() => u.controller.abort()}>
                        <IconClose size={16} />
                      </button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* Dialogs */}
      {dialog?.kind === "newFolder" && (
        <NameDialog
          title="New folder"
          initial="Untitled folder"
          confirmLabel="Create"
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            await api("/api/drive/items", { method: "POST", body: JSON.stringify({ name, parentId: uploadParent }) });
            load();
          }}
        />
      )}
      {dialog?.kind === "rename" && (
        <NameDialog
          title="Rename"
          initial={dialog.item.name}
          confirmLabel="OK"
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            await patch(dialog.item, { name });
            setItems((prev) => prev.map((i) => (i.id === dialog.item.id ? { ...i, name } : i)));
          }}
        />
      )}
      {dialog?.kind === "share" && <ShareDialog item={dialog.item} onClose={() => setDialog(null)} onChanged={load} />}
      {dialog?.kind === "move" && <MoveDialog items={dialog.items} onClose={() => setDialog(null)} onMove={(t) => moveTo(dialog.items, t)} />}
      {dialog?.kind === "deleteForever" && (
        <ConfirmDialog
          title="Delete forever?"
          body={
            dialog.items.length === 1
              ? <>“{dialog.items[0].name}” will be deleted forever and you won&apos;t be able to restore it.</>
              : <>{dialog.items.length} items will be deleted forever and you won&apos;t be able to restore them.</>
          }
          confirmLabel="Delete forever"
          danger
          onClose={() => setDialog(null)}
          onConfirm={() => deleteForever(dialog.items)}
        />
      )}
      {dialog?.kind === "emptyTrash" && (
        <ConfirmDialog
          title="Empty trash?"
          body={<>All {items.length} items in trash will be deleted forever and you won&apos;t be able to restore them.</>}
          confirmLabel="Empty trash"
          danger
          onClose={() => setDialog(null)}
          onConfirm={() => deleteForever(items)}
        />
      )}
      {preview && (
        <PreviewModal
          items={preview.list}
          index={preview.index}
          onIndex={(index) => setPreview((p) => (p ? { ...p, index } : p))}
          onClose={() => setPreview(null)}
        />
      )}
    </div>
  );
}

function IconChevronLeft18() {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10" />
    </svg>
  );
}

"use client";

import { useEffect, useMemo, useState } from "react";
import type { TaskReminder } from "@/lib/tracker/types";
import { IconBell, IconClose, IconPlus } from "./icons";

/** Reminders go out on the half hour (the server checks every 30 minutes). */
const SLOT_MIN = 30;

/** The first half-hour slot at least `aheadMin` minutes from now. */
function nextSlot(aheadMin: number, from = new Date()): Date {
  const d = new Date(from.getTime() + aheadMin * 60_000);
  d.setSeconds(0, 0);
  const m = d.getMinutes();
  const up = Math.ceil(m / SLOT_MIN) * SLOT_MIN;
  d.setMinutes(up);
  return d;
}

const atTime = (day: Date, h: number, m = 0) => {
  const d = new Date(day);
  d.setHours(h, m, 0, 0);
  return d;
};

const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const timeLabel = (d: Date) => d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true }).replace(":00", "").toUpperCase();

/** "Today 4:30 PM", "Tomorrow 9 AM", "Tue 30 Dec, 9 AM". */
export function formatWhen(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const days = Math.round((atTime(d, 12).getTime() - atTime(now, 12).getTime()) / 86_400_000);
  const t = timeLabel(d);
  if (days === 0) return `Today ${t}`;
  if (days === 1) return `Tomorrow ${t}`;
  const day = d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
  return `${day}, ${t}`;
}

/** Short form for cards: "4:30 PM" today, else "Tue 9 AM". */
export function formatShort(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const days = Math.round((atTime(d, 12).getTime() - atTime(now, 12).getTime()) / 86_400_000);
  const t = timeLabel(d);
  if (days === 0) return t;
  if (days === 1) return `Tmrw ${t}`;
  return `${d.toLocaleDateString("en-IN", { weekday: "short" })} ${t}`;
}

const SLOTS = Array.from({ length: 48 }, (_, i) => {
  const h = Math.floor(i / 2);
  const m = i % 2 ? 30 : 0;
  const label = timeLabel(atTime(new Date(), h, m));
  return { value: `${String(h).padStart(2, "0")}:${m ? "30" : "00"}`, label };
});

interface Props {
  items: TaskReminder[];
  /** The task's due date (YYYY-MM-DD), for the "on the due date" pick. */
  due: string | null;
  done: boolean;
  onAdd: (iso: string) => Promise<void>;
  onRemove: (id: string) => void;
}

/** "Remind me" for one task: quick picks, or any date and half-hour time. Only you are notified. */
export function ReminderPicker({ items, due, done, onAdd, onRemove }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [canNotify, setCanNotify] = useState(true);
  const defaultSlot = useMemo(() => nextSlot(60), []);
  const [day, setDay] = useState(localDay(defaultSlot));
  const [time, setTime] = useState(`${String(defaultSlot.getHours()).padStart(2, "0")}:${defaultSlot.getMinutes() ? "30" : "00"}`);

  useEffect(() => {
    setCanNotify(typeof Notification === "undefined" ? false : Notification.permission === "granted");
  }, []);

  const picks = useMemo(() => {
    const now = new Date();
    const list: { label: string; at: Date }[] = [];
    const inHour = nextSlot(60, now);
    list.push({ label: `In 1 hour · ${timeLabel(inHour)}`, at: inHour });
    const evening = atTime(now, 18);
    if (evening.getTime() - now.getTime() > 30 * 60_000) list.push({ label: "This evening · 6 PM", at: evening });
    const tmrw = atTime(new Date(now.getTime() + 86_400_000), 9);
    list.push({ label: "Tomorrow · 9 AM", at: tmrw });
    if (due) {
      const onDue = atTime(new Date(`${due}T12:00:00`), 9);
      if (onDue.getTime() > now.getTime() + 15 * 60_000 && localDay(onDue) !== localDay(tmrw)) {
        list.push({ label: `Due date · ${onDue.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })}, 9 AM`, at: onDue });
      }
    }
    return list;
    // Recomputed each time the panel opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, due]);

  const add = async (at: Date) => {
    if (at.getTime() <= Date.now()) {
      setErr("Pick a time later than now.");
      return;
    }
    setBusy(true);
    setErr("");
    try {
      await onAdd(at.toISOString());
      setOpen(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't add the reminder.");
    } finally {
      setBusy(false);
    }
  };

  const addCustom = () => {
    const [h, m] = time.split(":").map(Number);
    const at = new Date(`${day}T00:00:00`);
    at.setHours(h, m, 0, 0);
    add(at);
  };

  return (
    <div className="tr-rem">
      <div className="tr-rem__row">
        {items.map((r) => (
          <span key={r.id} className="tr-rem__chip">
            <IconBell size={13} />
            {formatWhen(r.remind_at)}
            <button type="button" aria-label={`Remove reminder for ${formatWhen(r.remind_at)}`} onClick={() => onRemove(r.id)}>
              <IconClose size={11} />
            </button>
          </span>
        ))}
        {!done && items.length < 5 && (
          <button type="button" className={`tr-rem__add ${open ? "is-open" : ""}`} aria-expanded={open} onClick={() => { setOpen((v) => !v); setErr(""); }}>
            <IconPlus size={13} /> Remind me
          </button>
        )}
        {done && !items.length && <span className="tr-rem__none">Finished tasks don&apos;t send reminders.</span>}
      </div>

      {open && (
        <div className="tr-rem__panel">
          <div className="tr-rem__picks">
            {picks.map((p) => (
              <button key={p.label} type="button" disabled={busy} onClick={() => add(p.at)}>
                {p.label}
              </button>
            ))}
          </div>
          <div className="tr-rem__custom">
            <label className="tr-rem__field">
              <span>Day</span>
              <input type="date" value={day} min={localDay(new Date())} onChange={(e) => setDay(e.target.value)} />
            </label>
            <label className="tr-rem__field">
              <span>Time</span>
              <select value={time} onChange={(e) => setTime(e.target.value)}>
                {SLOTS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="tr-rem__set" disabled={busy || !day} onClick={addCustom}>
              {busy ? "Adding…" : "Set"}
            </button>
          </div>
          <p className="tr-rem__hint" aria-live="polite">
            {err ? (
              <span className="is-err">{err}</span>
            ) : canNotify ? (
              "Only you get this reminder. Times are on the half hour."
            ) : (
              "Turn on the bell (bottom of the sidebar) so this device can show it."
            )}
          </p>
        </div>
      )}
    </div>
  );
}

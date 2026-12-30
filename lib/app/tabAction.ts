"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";

/**
 * The installed app's tab bar has one + button. Each page says what it does ("New task", "New note",
 * "Upload"); the most recently mounted page wins, so a nested view (Personal) can take over from its parent.
 */
export interface TabAction {
  label: string;
  run: () => void;
}

let stack: { id: number; action: TabAction }[] = [];
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function currentTabAction(): TabAction | null {
  return stack.length ? stack[stack.length - 1].action : null;
}

export function useCurrentTabAction(): TabAction | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    currentTabAction,
    () => null
  );
}

/** Give the + button this page's action while `enabled` (pass null to give none). */
export function useTabAction(label: string | null, run: () => void) {
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => {
    if (!label) return;
    const id = ++seq;
    stack = [...stack, { id, action: { label, run: () => runRef.current() } }];
    emit();
    return () => {
      stack = stack.filter((s) => s.id !== id);
      emit();
    };
  }, [label]);
}

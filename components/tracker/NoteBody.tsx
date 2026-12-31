"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * The note's body, edited line by line like Notes: a line that starts with "- " is a checklist item
 * (stored as "- text", or "- [x] text" once ticked); every other line is plain text.
 */

const CHECK = /^-(?:\s|\[|$)/;
const PARSE = /^-\s?(?:\[( |x|X)\]\s?)?(.*)$/;

export const isCheckLine = (line: string) => CHECK.test(line);
export function parseCheck(line: string): { done: boolean; text: string } {
  const m = PARSE.exec(line);
  return { done: !!m?.[1] && m[1].toLowerCase() === "x", text: m?.[2] ?? "" };
}
const checkLine = (done: boolean, text: string) => `- ${done ? "[x] " : ""}${text}`;

/** "Ask about biryani" for a list line, the line itself otherwise. */
export const plainLine = (line: string) => (isCheckLine(line) ? parseCheck(line).text : line);
export function checklistCount(body: string): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const l of body.split("\n")) {
    if (!isCheckLine(l)) continue;
    total++;
    if (parseCheck(l).done) done++;
  }
  return { done, total };
}

type Block = { kind: "text"; start: number; end: number } | { kind: "check"; at: number; done: boolean; text: string };

function blocksOf(lines: string[]): Block[] {
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    if (isCheckLine(lines[i])) {
      const { done, text } = parseCheck(lines[i]);
      out.push({ kind: "check", at: i, done, text });
      i++;
    } else {
      const start = i;
      while (i < lines.length && !isCheckLine(lines[i])) i++;
      out.push({ kind: "text", start, end: i });
    }
  }
  if (!out.length) out.push({ kind: "text", start: 0, end: 1 });
  return out;
}

function grow(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
}

export function NoteBody({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const lines = value.split("\n");
  const blocks = blocksOf(lines);
  const root = useRef<HTMLDivElement>(null);
  /** Where the caret goes after the next render: a line, and an offset within it. */
  const [focus, setFocus] = useState<{ line: number; at: number } | null>(null);

  const commit = (next: string[], f?: { line: number; at: number }) => {
    onChange(next.join("\n"));
    if (f) setFocus(f);
  };

  useLayoutEffect(() => {
    root.current?.querySelectorAll<HTMLTextAreaElement>("textarea").forEach(grow);
  });

  useEffect(() => {
    if (!focus || !root.current) return;
    setFocus(null);
    // A check row holds one line; a text block holds a range — find the one with this line.
    const els = Array.from(root.current.querySelectorAll<HTMLElement>("[data-start]"));
    for (const el of els) {
      const s = Number(el.dataset.start);
      const e = Number(el.dataset.end);
      if (focus.line < s || focus.line >= e) continue;
      const field = el as HTMLInputElement | HTMLTextAreaElement;
      let pos = focus.at;
      if (el.tagName === "TEXTAREA") for (let l = s; l < focus.line; l++) pos += lines[l].length + 1;
      field.focus();
      field.setSelectionRange(pos, pos);
      return;
    }
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps

  const editText = (b: Extract<Block, { kind: "text" }>, el: HTMLTextAreaElement) => {
    const mine = el.value.split("\n");
    const next = [...lines.slice(0, b.start), ...mine, ...lines.slice(b.end)];
    // If a line just became a list item, follow the caret into it.
    if (mine.some(isCheckLine)) {
      const before = el.value.slice(0, el.selectionStart).split("\n");
      const line = b.start + before.length - 1;
      const at = isCheckLine(next[line]) ? parseCheck(next[line]).text.length : before[before.length - 1].length;
      commit(next, { line, at });
    } else commit(next);
  };

  const setCheck = (at: number, done: boolean, text: string) => {
    const next = [...lines];
    next[at] = checkLine(done, text);
    commit(next);
  };

  const onCheckKey = (b: Extract<Block, { kind: "check" }>, e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    const caret = el.selectionStart ?? 0;
    if (e.key === "Enter") {
      e.preventDefault();
      const next = [...lines];
      if (!b.text.trim()) {
        // Enter on an empty item ends the list.
        next[b.at] = "";
        commit(next, { line: b.at, at: 0 });
        return;
      }
      next[b.at] = checkLine(b.done, b.text.slice(0, caret));
      next.splice(b.at + 1, 0, checkLine(false, b.text.slice(caret)));
      commit(next, { line: b.at + 1, at: 0 });
    } else if (e.key === "Backspace" && caret === 0 && el.selectionEnd === 0) {
      // Backspace at the start turns the item back into a plain line.
      e.preventDefault();
      const next = [...lines];
      next[b.at] = b.text;
      commit(next, { line: b.at, at: 0 });
    } else if ((e.key === "ArrowUp" && caret === 0) || (e.key === "ArrowDown" && caret === b.text.length)) {
      // A long item wraps, so arrows move within it until the caret reaches its start or end.
      e.preventDefault();
      const to = e.key === "ArrowUp" ? b.at - 1 : b.at + 1;
      if (to >= 0 && to < lines.length) setFocus({ line: to, at: Math.min(caret, plainLine(lines[to]).length) });
    }
  };

  return (
    <div
      ref={root}
      className="pn-body"
      onMouseDown={(e) => {
        // A tap on the empty page below the note puts the caret at the end.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        const last = lines.length - 1;
        if (isCheckLine(lines[last]) && parseCheck(lines[last]).text) commit([...lines, ""], { line: last + 1, at: 0 });
        else setFocus({ line: last, at: plainLine(lines[last]).length });
      }}
    >
      {blocks.map((b) =>
        b.kind === "text" ? (
          <textarea
            key={`t${b.start}`}
            data-start={b.start}
            data-end={b.end}
            className="pn-body__text"
            rows={1}
            value={lines.slice(b.start, b.end).join("\n")}
            placeholder={blocks.length === 1 ? "Notes — start a line with “- ” to make a checklist" : ""}
            disabled={disabled}
            onChange={(e) => editText(b, e.currentTarget)}
            onKeyDown={(e) => {
              const el = e.currentTarget;
              // Arrow out of the block into the list item above or below.
              if (e.key === "ArrowUp" && b.start > 0 && !el.value.slice(0, el.selectionStart).includes("\n")) {
                e.preventDefault();
                setFocus({ line: b.start - 1, at: plainLine(lines[b.start - 1]).length });
              } else if (e.key === "ArrowDown" && b.end < lines.length && !el.value.slice(el.selectionEnd).includes("\n")) {
                e.preventDefault();
                setFocus({ line: b.end, at: 0 });
              } else if (e.key === "Backspace" && b.start > 0 && el.selectionStart === 0 && el.selectionEnd === 0) {
                // Join onto the end of the list item above.
                e.preventDefault();
                const prev = parseCheck(lines[b.start - 1]);
                const mine = el.value.split("\n");
                const next = [...lines];
                next.splice(b.start - 1, 2, checkLine(prev.done, prev.text + mine[0]));
                commit(next, { line: b.start - 1, at: prev.text.length });
              }
            }}
            aria-label="Notes"
          />
        ) : (
          <div key={`c${b.at}`} className={`pn-item ${b.done ? "is-done" : ""}`}>
            <button
              type="button"
              className={`pn-item__box ${b.done ? "is-on" : ""}`}
              aria-pressed={b.done}
              aria-label={b.done ? `Untick ${b.text || "item"}` : `Tick ${b.text || "item"}`}
              disabled={disabled}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setCheck(b.at, !b.done, b.text)}
            >
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
            </button>
            <textarea
              data-start={b.at}
              data-end={b.at + 1}
              className="pn-item__text"
              rows={1}
              value={b.text}
              disabled={disabled}
              placeholder="List item"
              onChange={(e) => setCheck(b.at, b.done, e.target.value.replace(/\n/g, " ").replace(/^\s+/, ""))}
              onKeyDown={(e) => onCheckKey(b, e)}
              aria-label="Checklist item"
            />
          </div>
        )
      )}
    </div>
  );
}

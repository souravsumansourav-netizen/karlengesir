"use client";

import { splitNote } from "@/components/notes/noteLook";
import { excerptOf } from "./text";

/**
 * Turns a note (plain text / markdown with tables and images) into a doc and returns its id.
 * The editor library loads only when this runs, so the Notes board stays light.
 */
export async function makeDocFromNote(content: string, noteId?: string): Promise<string> {
  const { BlockNoteEditor } = await import("@blocknote/core");
  const editor = BlockNoteEditor.create();
  const { title, body, fromText } = splitNote(content, new Date().toISOString());
  const blocks = (await editor.tryParseMarkdownToBlocks(fromText ? body : content)) as unknown[];
  const res = await fetch("/api/docs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      title: fromText ? title : "",
      content: blocks,
      excerpt: excerptOf(blocks),
      sourceNote: noteId,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Could not make the doc");
  return data.doc.id as string;
}

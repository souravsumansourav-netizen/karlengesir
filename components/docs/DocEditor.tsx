"use client";

import "@blocknote/ariakit/style.css";
import { useEffect } from "react";
import type { BlockNoteEditor, PartialBlock } from "@blocknote/core";
import { BlockNoteView } from "@blocknote/ariakit";
import { useCreateBlockNote } from "@blocknote/react";

export interface DocEditorProps {
  initial: unknown[];
  editable: boolean;
  theme: "light" | "dark";
  onChange: (blocks: unknown[]) => void;
  uploadFile?: (file: File) => Promise<string>;
  resolveFileUrl?: (url: string) => Promise<string>;
  /** Gives the page a handle to replace content when a newer version arrives. */
  onReady?: (api: { replace: (blocks: unknown[]) => void; focusStart: () => void }) => void;
}

/**
 * The block editor (BlockNote): "/" menu, drag handles, toggles, to-dos, tables,
 * images, markdown shortcuts and a formatting toolbar on selection.
 * Loaded only on doc pages (dynamic import), so the rest of the app stays light.
 */
export default function DocEditor({ initial, editable, theme, onChange, uploadFile, resolveFileUrl, onReady }: DocEditorProps) {
  const editor = useCreateBlockNote({
    initialContent: initial.length ? (initial as PartialBlock[]) : undefined,
    uploadFile,
    resolveFileUrl,
  });

  useEffect(() => {
    const ed = editor as unknown as BlockNoteEditor;
    onReady?.({
      replace: (blocks) => {
        const next = (blocks.length ? blocks : [{ type: "paragraph" }]) as PartialBlock[];
        ed.replaceBlocks(ed.document, next);
      },
      focusStart: () => {
        const first = ed.document[0];
        if (first) ed.setTextCursorPosition(first, "start");
        ed.focus();
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  return (
    <BlockNoteView
      editor={editor}
      editable={editable}
      theme={theme}
      onChange={() => onChange(editor.document as unknown[])}
    />
  );
}

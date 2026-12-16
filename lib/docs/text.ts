/** Plain text of BlockNote blocks (for the docs list preview and search). */
type InlineLike = { type?: string; text?: string; content?: InlineLike[] | string };
type BlockLike = { type?: string; content?: unknown; children?: BlockLike[]; props?: Record<string, unknown> };

function inlineText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) {
    // tables: { type: "tableContent", rows: [{ cells: [...] }] }
    const rows = (content as { rows?: { cells?: unknown[] }[] } | null)?.rows;
    if (Array.isArray(rows)) {
      return rows
        .map((r) => (r.cells ?? []).map((c) => inlineText((c as { content?: unknown })?.content ?? c)).join(" · "))
        .join(" ");
    }
    return "";
  }
  return (content as InlineLike[]).map((c) => (typeof c?.text === "string" ? c.text : inlineText(c?.content))).join("");
}

export function blocksToText(blocks: unknown[], limit = 2000): string {
  const out: string[] = [];
  let len = 0;
  const walk = (list: BlockLike[]) => {
    for (const b of list) {
      if (len > limit) return;
      const t = inlineText(b.content).trim();
      if (t) {
        out.push(t);
        len += t.length;
      }
      if (b.children?.length) walk(b.children);
    }
  };
  walk((blocks ?? []) as BlockLike[]);
  return out.join(" ").replace(/\s+/g, " ").slice(0, limit);
}

export const excerptOf = (blocks: unknown[]) => blocksToText(blocks, 400).slice(0, 280);

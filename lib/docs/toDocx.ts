/**
 * Turns a doc (BlockNote blocks) into a Word .docx file and downloads it.
 * Built on the MIT-licensed `docx` package; imported lazily on click so doc
 * pages stay light.
 */
import type {
  IParagraphOptions,
  ParagraphChild,
  Paragraph as ParagraphT,
  Table as TableT,
} from "docx";

type Styles = {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  textColor?: string;
  backgroundColor?: string;
};
type TextNode = { type: "text"; text: string; styles?: Styles };
type LinkNode = { type: "link"; href: string; content: TextNode[] | string };
type Inline = TextNode | LinkNode | { type: string; [k: string]: unknown };
type Block = {
  id?: string;
  type: string;
  props?: Record<string, unknown>;
  content?: Inline[] | string | { type: "tableContent"; rows: { cells: unknown[] }[] };
  children?: Block[];
};

/* BlockNote's named colours → hex (text, then background). */
const TEXT: Record<string, string> = {
  gray: "9B9A97", brown: "64473A", red: "E03E3E", orange: "D9730D", yellow: "DFAB01",
  green: "4D6461", blue: "0B6E99", purple: "6940A5", pink: "AD1A72",
};
const BG: Record<string, string> = {
  gray: "EBECED", brown: "E9E5E3", red: "FBE4E4", orange: "F6E9D9", yellow: "FBF3DB",
  green: "DDEDEA", blue: "DDEBF1", purple: "EAE4F2", pink: "F4DFEB",
};
const color = (map: Record<string, string>, v: unknown) =>
  typeof v === "string" && v !== "default" ? map[v] ?? (/^#?[0-9a-f]{6}$/i.test(v) ? v.replace("#", "") : undefined) : undefined;

const MAX_IMG_W = 600; // px, fits an A4/Letter page with margins

export async function downloadDocx(opts: {
  title: string;
  icon?: string | null;
  blocks: unknown[];
  resolveUrl?: (url: string) => Promise<string> | string;
}) {
  const d = await import("docx");
  const {
    AlignmentType, BorderStyle, Document, ExternalHyperlink, HeadingLevel, ImageRun, LevelFormat,
    Packer, Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, WidthType,
  } = d;

  const HEADINGS = [
    HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3,
    HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6,
  ];
  const ALIGN: Record<string, (typeof AlignmentType)[keyof typeof AlignmentType]> = {
    left: AlignmentType.LEFT, center: AlignmentType.CENTER, right: AlignmentType.RIGHT, justify: AlignmentType.JUSTIFIED,
  };

  const textRun = (t: TextNode, extra: { style?: string; font?: string; color?: string } = {}) => {
    const s = t.styles ?? {};
    const bg = color(BG, s.backgroundColor);
    return new TextRun({
      text: t.text,
      bold: s.bold,
      italics: s.italic,
      underline: s.underline ? {} : undefined,
      strike: s.strike,
      font: s.code ? "Consolas" : extra.font,
      color: extra.style ? undefined : color(TEXT, s.textColor) ?? extra.color,
      shading: bg || s.code ? { type: ShadingType.CLEAR, color: "auto", fill: bg ?? "F1F1EF" } : undefined,
      style: extra.style,
    });
  };

  const runs = (content: Block["content"], blockColor?: string): ParagraphChild[] => {
    if (typeof content === "string") return [new TextRun({ text: content, color: blockColor })];
    if (!Array.isArray(content)) return [];
    const out: ParagraphChild[] = [];
    for (const n of content) {
      if (n.type === "text") out.push(textRun(n as TextNode, { color: blockColor }));
      else if (n.type === "link") {
        const l = n as LinkNode;
        const parts = typeof l.content === "string" ? [{ type: "text", text: l.content } as TextNode] : l.content;
        out.push(new ExternalHyperlink({ link: absolute(l.href), children: parts.map((p) => textRun(p, { style: "Hyperlink" })) }));
      }
    }
    return out;
  };

  const absolute = (url: string) => (url.startsWith("/") ? `${window.location.origin}${url}` : url);

  /* Numbered lists restart after anything that isn't a numbered item. */
  let numInstance = 0;
  let lastWasNumbered = false;

  const out: (ParagraphT | TableT)[] = [];

  const para = (o: IParagraphOptions) => new Paragraph({ spacing: { after: 120 }, ...o });

  async function image(b: Block, depth: number) {
    const p = b.props ?? {};
    const url = String(p.url ?? "");
    const caption = typeof p.caption === "string" ? p.caption : "";
    try {
      if (!url) throw new Error("no url");
      const src = opts.resolveUrl ? await opts.resolveUrl(url) : url;
      const res = await fetch(src, { credentials: "include" });
      if (!res.ok) throw new Error(String(res.status));
      const blob = await res.blob();
      const kind = /png/.test(blob.type) ? "png" : /gif/.test(blob.type) ? "gif" : /bmp/.test(blob.type) ? "bmp" : /jpe?g/.test(blob.type) ? "jpg" : null;
      if (!kind) throw new Error("unsupported image");
      const bmp = await createImageBitmap(blob);
      const want = typeof p.previewWidth === "number" ? Math.min(p.previewWidth, MAX_IMG_W) : Math.min(bmp.width, MAX_IMG_W);
      const h = Math.round((bmp.height / bmp.width) * want);
      bmp.close?.();
      out.push(
        para({
          alignment: ALIGN[String(p.textAlignment)] ?? AlignmentType.LEFT,
          indent: depth ? { left: depth * 360 } : undefined,
          children: [new ImageRun({ type: kind, data: await blob.arrayBuffer(), transformation: { width: want, height: h } })],
        })
      );
    } catch {
      out.push(para({ children: [new ExternalHyperlink({ link: absolute(url), children: [new TextRun({ text: p.name ? String(p.name) : "Image", style: "Hyperlink" })] })] }));
    }
    if (caption) out.push(para({ children: [new TextRun({ text: caption, italics: true, color: "787774", size: 20 })] }));
  }

  function table(b: Block) {
    const c = b.content as { rows?: { cells: unknown[] }[] } | undefined;
    const rows = c?.rows ?? [];
    if (!rows.length) return;
    out.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: rows.map(
          (r, ri) =>
            new TableRow({
              children: r.cells.map((cell) => {
                const inline = Array.isArray(cell) ? (cell as Inline[]) : ((cell as { content?: Inline[] })?.content ?? []);
                return new TableCell({
                  shading: ri === 0 ? { type: ShadingType.CLEAR, color: "auto", fill: "F7F7F5" } : undefined,
                  margins: { top: 60, bottom: 60, left: 100, right: 100 },
                  children: [new Paragraph({ children: runs(inline) })],
                });
              }),
            })
        ),
      })
    );
    out.push(para({ children: [] }));
  }

  async function walk(blocks: Block[], depth: number) {
    for (const b of blocks) {
      const p = b.props ?? {};
      const alignment = ALIGN[String(p.textAlignment)];
      const bg = color(BG, p.backgroundColor);
      const shading = bg ? { type: ShadingType.CLEAR, color: "auto", fill: bg } : undefined;
      const indent = depth ? { left: depth * 360 } : undefined;
      const isNumbered = b.type === "numberedListItem";
      if (isNumbered && !lastWasNumbered && depth === 0) numInstance += 1;
      lastWasNumbered = isNumbered || (lastWasNumbered && depth > 0);
      const tc = color(TEXT, p.textColor);

      switch (b.type) {
        case "heading": {
          const lvl = Math.min(6, Math.max(1, Number(p.level) || 1));
          out.push(para({ heading: HEADINGS[lvl - 1], alignment, shading, indent, children: runs(b.content, tc) }));
          break;
        }
        case "bulletListItem":
          out.push(para({ bullet: { level: Math.min(depth, 8) }, alignment, shading, spacing: { after: 60 }, children: runs(b.content, tc) }));
          break;
        case "numberedListItem":
          out.push(
            para({
              numbering: { reference: "doc-num", level: Math.min(depth, 8), instance: numInstance },
              alignment, shading, spacing: { after: 60 }, children: runs(b.content, tc),
            })
          );
          break;
        case "checkListItem":
          out.push(
            para({
              indent, alignment, shading, spacing: { after: 60 },
              children: [new TextRun({ text: p.checked ? "☑  " : "☐  ", font: "Segoe UI Symbol" }), ...runs(b.content, tc)],
            })
          );
          break;
        case "toggleListItem":
          out.push(para({ indent, alignment, shading, children: [new TextRun({ text: "▸  " }), ...runs(b.content, tc)] }));
          break;
        case "quote":
          out.push(
            para({
              alignment, shading,
              indent: { left: depth * 360 + 240 },
              border: { left: { style: BorderStyle.SINGLE, size: 18, color: "37352F", space: 10 } },
              children: runs(b.content, tc),
            })
          );
          break;
        case "codeBlock": {
          const text = typeof b.content === "string" ? b.content : (b.content as TextNode[] | undefined)?.map((t) => ("text" in t ? t.text : "")).join("") ?? "";
          const lines = text.split("\n");
          out.push(
            para({
              indent,
              shading: { type: ShadingType.CLEAR, color: "auto", fill: "F7F6F3" },
              children: lines.flatMap((line, i) => [new TextRun({ text: line, font: "Consolas", size: 20, break: i ? 1 : undefined })]),
            })
          );
          break;
        }
        case "divider":
          out.push(para({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "D9D9D6", space: 1 } }, children: [] }));
          break;
        case "table":
          table(b);
          break;
        case "image":
          await image(b, depth);
          break;
        case "video":
        case "audio":
        case "file": {
          const url = String(p.url ?? "");
          if (url) out.push(para({ indent, children: [new ExternalHyperlink({ link: absolute(url), children: [new TextRun({ text: String(p.name || p.caption || url), style: "Hyperlink" })] })] }));
          break;
        }
        default:
          out.push(para({ indent, alignment, shading, children: runs(b.content, tc) }));
      }

      if (b.children?.length) await walk(b.children, depth + 1);
    }
  }

  await walk((opts.blocks ?? []) as Block[], 0);

  const title = opts.title.trim() || "Untitled";
  const doc = new Document({
    creator: "Docs",
    title,
    styles: {
      default: { document: { run: { font: "Calibri", size: 22 } } },
    },
    numbering: {
      config: [
        {
          reference: "doc-num",
          levels: Array.from({ length: 9 }, (_, i) => ({
            level: i,
            format: [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN][i % 3],
            text: `%${i + 1}.`,
            alignment: AlignmentType.START,
            style: { paragraph: { indent: { left: 360 * (i + 1), hanging: 260 } } },
          })),
        },
      ],
    },
    sections: [
      {
        children: [
          new Paragraph({
            heading: HeadingLevel.TITLE,
            spacing: { after: 240 },
            children: [new TextRun({ text: opts.icon ? `${opts.icon} ${title}` : title })],
          }),
          ...out,
        ],
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const name = `${title.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Untitled"}.docx`;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return name;
}

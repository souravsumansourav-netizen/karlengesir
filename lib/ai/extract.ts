/**
 * Read a file in the browser so the AI can answer questions about it.
 *  - Spreadsheets (xlsx, csv, tsv) become tables. The AI never sees every row: it gets a profile
 *    (columns, types, stats, a few sample rows) and replies with a calculation the app runs on
 *    the full data, so numbers are exact and token use stays small whatever the file size.
 *  - PDF, Word (.docx) and text files become plain text.
 * Nothing here is uploaded or stored.
 */

export type Cell = string | number | null;
export interface Sheet {
  name: string;
  columns: string[];
  rows: Cell[][];
  dateCols: number[];
}
export type Extracted =
  | { kind: "sheet"; name: string; sheets: Sheet[] }
  | { kind: "text"; name: string; text: string };

export const MAX_READ_BYTES = 25 * 1024 * 1024;
const MAX_ROWS = 200_000;

export function askKind(name: string, mime = ""): "sheet" | "text" | null {
  const n = name.toLowerCase();
  if (/\.(xlsx|xlsm|csv|tsv)$/.test(n) || /spreadsheetml|text\/csv/.test(mime)) return "sheet";
  if (/\.(pdf|docx|txt|md|json|log|xml|html?|eml)$/.test(n) || /pdf|wordprocessingml|^text\//.test(mime)) return "text";
  return null;
}

export class ExtractError extends Error {}

export async function extractFile(file: Blob, name: string, mime = file.type): Promise<Extracted> {
  if (file.size > MAX_READ_BYTES) throw new ExtractError("That file is over 25 MB — too big to read here.");
  const n = name.toLowerCase();
  if (/\.(csv|tsv)$/.test(n) || mime === "text/csv") {
    const text = await file.text();
    return { kind: "sheet", name, sheets: [tableFromRows(name.replace(/\.\w+$/, ""), parseCsv(text, /\.tsv$/.test(n) ? "\t" : undefined))] };
  }
  if (/\.(xlsx|xlsm)$/.test(n) || /spreadsheetml/.test(mime)) return { kind: "sheet", name, sheets: await readXlsx(await file.arrayBuffer()) };
  if (/\.docx$/.test(n) || /wordprocessingml/.test(mime)) return { kind: "text", name, text: await readDocx(await file.arrayBuffer()) };
  if (/\.pdf$/.test(n) || /pdf/.test(mime)) return { kind: "text", name, text: await readPdf(await file.arrayBuffer()) };
  if (askKind(name, mime) === "text") return { kind: "text", name, text: (await file.text()).replace(/\r/g, "") };
  throw new ExtractError("This file type can't be read yet. Try a sheet, PDF, Word or text file.");
}

/* ── CSV ── */

export function parseCsv(text: string, sep?: string): string[][] {
  const first = text.slice(0, 2000).split("\n")[0] || "";
  const d = sep || ([",", ";", "\t"].map((c) => [c, first.split(c).length] as const).sort((a, b) => b[1] - a[1])[0][0]);
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === d) { row.push(cur); cur = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cur); cur = "";
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
      if (rows.length > MAX_ROWS) break;
    } else cur += ch;
  }
  if (cur !== "" || row.length) { row.push(cur); if (row.some((c) => c !== "")) rows.push(row); }
  return rows;
}

function toCell(v: string): Cell {
  const t = v.trim();
  if (t === "") return null;
  const num = t.replace(/,/g, "");
  if (/^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(num)) return Number(num);
  return t;
}

function tableFromRows(name: string, raw: (string | Cell)[][], dateCols: number[] = []): Sheet {
  // The header is the first row with at least two filled cells.
  let h = raw.findIndex((r) => r.filter((c) => c !== null && c !== "").length >= 2);
  if (h < 0) h = 0;
  const width = Math.max(0, ...raw.slice(h, h + 50).map((r) => r.length));
  const seen = new Map<string, number>();
  const columns = Array.from({ length: width }, (_, i) => {
    let c = String(raw[h]?.[i] ?? "").trim() || `Column ${i + 1}`;
    const k = seen.get(c) || 0;
    seen.set(c, k + 1);
    if (k) c = `${c} (${k + 1})`;
    return c;
  });
  const rows = raw
    .slice(h + 1)
    .map((r) => Array.from({ length: width }, (_, i) => (typeof r[i] === "string" ? toCell(r[i] as string) : (r[i] as Cell) ?? null)))
    .filter((r) => r.some((c) => c !== null));
  return { name, columns, rows, dateCols };
}

/* ── ZIP (xlsx and docx are zip files) ── */

async function unzip(buf: ArrayBuffer): Promise<Map<string, () => Promise<string>>> {
  const v = new DataView(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 70000); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new ExtractError("This file looks damaged.");
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const out = new Map<string, () => Promise<string>>();
  const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extra = v.getUint16(p + 30, true);
    const comment = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(buf, p + 46, nameLen));
    p += 46 + nameLen + extra + comment;
    out.set(name, async () => {
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const data = new Uint8Array(buf, start, size);
      if (method === 0) return dec.decode(data);
      if (method !== 8) throw new ExtractError("This file uses compression that can't be read here.");
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return await new Response(stream).text();
    });
  }
  return out;
}

const xml = (s: string) => new DOMParser().parseFromString(s, "application/xml");
const byTag = (d: Document | Element, tag: string) => Array.from(d.getElementsByTagNameNS("*", tag));

/* ── XLSX ── */

const BUILTIN_DATE_FMTS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

function colIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, "")) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

async function readXlsx(buf: ArrayBuffer): Promise<Sheet[]> {
  const z = await unzip(buf);
  const get = async (n: string) => (z.has(n) ? await z.get(n)!() : null);
  const strings = await get("xl/sharedStrings.xml");
  const shared = strings ? byTag(xml(strings), "si").map((si) => byTag(si, "t").map((t) => t.textContent || "").join("")) : [];

  // Which cell styles are dates
  const dateStyle = new Set<number>();
  const styles = await get("xl/styles.xml");
  if (styles) {
    const d = xml(styles);
    const custom = new Map(byTag(d, "numFmt").map((f) => [Number(f.getAttribute("numFmtId")), f.getAttribute("formatCode") || ""]));
    const xfs = byTag(d, "cellXfs")[0];
    if (xfs) byTag(xfs, "xf").forEach((xf, i) => {
      const id = Number(xf.getAttribute("numFmtId"));
      const code = custom.get(id);
      if (BUILTIN_DATE_FMTS.has(id) || (code && /[dy]/i.test(code.replace(/\[[^\]]*\]|"[^"]*"/g, "")) && !/^[#0.,%]+$/.test(code))) dateStyle.add(i);
    });
  }

  const wb = xml((await get("xl/workbook.xml")) || "<w/>");
  const rels = xml((await get("xl/_rels/workbook.xml.rels")) || "<r/>");
  const target = new Map(byTag(rels, "Relationship").map((r) => [r.getAttribute("Id"), r.getAttribute("Target") || ""]));
  const sheets: Sheet[] = [];
  for (const s of byTag(wb, "sheet").slice(0, 12)) {
    const rid = s.getAttribute("r:id") || s.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
    let path = target.get(rid) || "";
    if (!path) continue;
    path = path.startsWith("/") ? path.slice(1) : `xl/${path.replace(/^\.\//, "")}`;
    const body = await get(path);
    if (!body) continue;
    const raw: Cell[][] = [];
    const dateCount = new Map<number, number>();
    for (const r of byTag(xml(body), "row")) {
      const idx = Number(r.getAttribute("r") || raw.length + 1) - 1;
      if (idx > MAX_ROWS) break;
      const row: Cell[] = [];
      for (const c of byTag(r, "c")) {
        const ci = colIndex(c.getAttribute("r") || "A1");
        const t = c.getAttribute("t");
        const vEl = byTag(c, "v")[0];
        let val: Cell = null;
        if (t === "s") val = shared[Number(vEl?.textContent)] ?? null;
        else if (t === "inlineStr") val = byTag(c, "t").map((x) => x.textContent || "").join("");
        else if (t === "b") val = vEl?.textContent === "1" ? "TRUE" : "FALSE";
        else if (t === "str" || t === "e") val = vEl?.textContent ?? null;
        else if (vEl?.textContent) {
          val = Number(vEl.textContent);
          if (dateStyle.has(Number(c.getAttribute("s")))) dateCount.set(ci, (dateCount.get(ci) || 0) + 1);
        }
        row[ci] = typeof val === "string" && val.trim() === "" ? null : val;
      }
      raw[idx] = row;
    }
    const dense = raw.filter(Boolean);
    const table = tableFromRows(s.getAttribute("name") || "Sheet", dense);
    // A column is a date column if most of its numbers were date-styled; show them as ISO dates.
    for (const [ci, n] of dateCount) {
      const nums = table.rows.filter((r) => typeof r[ci] === "number").length;
      if (nums && n >= nums * 0.6) {
        table.dateCols.push(ci);
        for (const r of table.rows) if (typeof r[ci] === "number") r[ci] = excelDate(r[ci] as number);
      }
    }
    if (table.rows.length || table.columns.length) sheets.push(table);
  }
  if (!sheets.length) throw new ExtractError("No data found in this workbook.");
  return sheets;
}

function excelDate(n: number): string {
  const d = new Date(Math.round((n - 25569) * 86400000));
  const iso = d.toISOString();
  return n % 1 ? iso.slice(0, 16).replace("T", " ") : iso.slice(0, 10);
}

/* ── DOCX ── */

async function readDocx(buf: ArrayBuffer): Promise<string> {
  const z = await unzip(buf);
  const body = z.get("word/document.xml");
  if (!body) throw new ExtractError("This Word file looks damaged.");
  const d = xml(await body());
  return byTag(d, "p")
    .map((p) => byTag(p, "t").map((t) => t.textContent || "").join(""))
    .filter((t) => t.trim())
    .join("\n");
}

/* ── PDF ── */

async function readPdf(buf: ArrayBuffer): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { text } = await extractText(pdf, { mergePages: false });
  const pages = (Array.isArray(text) ? text : [text]).map((t, i) => `[Page ${i + 1}]\n${t.trim()}`);
  const all = pages.join("\n\n");
  if (all.replace(/\[Page \d+\]/g, "").trim().length < 20) throw new ExtractError("This PDF has no readable text (it may be a scan).");
  return all;
}

/* ── What the AI sees ── */

export interface SheetProfile {
  name: string;
  rows: number;
  columns: { name: string; type: "number" | "date" | "text"; filled: number; distinct: number; min?: Cell; max?: Cell; sum?: number; top?: string[] }[];
  sample: Cell[][];
}

export function profileSheet(s: Sheet): SheetProfile {
  const columns = s.columns.map((name, i) => {
    const vals = s.rows.map((r) => r[i]).filter((v) => v !== null) as (string | number)[];
    const nums = vals.filter((v) => typeof v === "number") as number[];
    const isDate = s.dateCols.includes(i) || (vals.length > 0 && vals.filter((v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)).length >= vals.length * 0.8);
    const type: "number" | "date" | "text" = isDate ? "date" : nums.length >= vals.length * 0.8 && nums.length ? "number" : "text";
    const distinct = new Set(vals.map(String));
    const col: SheetProfile["columns"][number] = { name, type, filled: vals.length, distinct: distinct.size };
    if (type === "number") {
      col.min = Math.min(...nums);
      col.max = Math.max(...nums);
      col.sum = Math.round(nums.reduce((a, b) => a + b, 0) * 100) / 100;
    } else if (type === "date") {
      const sorted = vals.map(String).sort();
      col.min = sorted[0];
      col.max = sorted[sorted.length - 1];
    } else if (distinct.size <= 40) {
      const freq = new Map<string, number>();
      vals.forEach((v) => freq.set(String(v), (freq.get(String(v)) || 0) + 1));
      col.top = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k]) => k.slice(0, 60));
    }
    return col;
  });
  const sample = s.rows.slice(0, 12).map((r) => r.map((c) => (typeof c === "string" ? c.slice(0, 80) : c)));
  return { name: s.name, rows: s.rows.length, columns, sample };
}

/** The parts of a long text most related to the question, up to `max` characters. */
export function relevantText(text: string, question: string, max = 24000): string {
  if (text.length <= max) return text;
  const size = 1800;
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += size) chunks.push(text.slice(i, i + size));
  const words = new Set(question.toLowerCase().match(/[a-z0-9]{3,}/g) || []);
  const score = (c: string) => {
    const lc = c.toLowerCase();
    let n = 0;
    words.forEach((w) => { if (lc.includes(w)) n++; });
    return n;
  };
  const ranked = chunks.map((c, i) => ({ i, s: i === 0 ? 1e6 : score(c) })).sort((a, b) => b.s - a.s);
  const keep = new Set<number>();
  let used = 0;
  for (const r of ranked) {
    if (used + size > max) break;
    keep.add(r.i);
    used += size;
  }
  return [...keep].sort((a, b) => a - b).map((i) => chunks[i]).join("\n…\n");
}

/* ── Running the AI's calculation on the full sheet ── */

export interface SheetQuery {
  sheet?: string;
  filters?: { column: string; op: string; value?: string | number }[];
  groupBy?: string[];
  metrics?: { fn: "count" | "sum" | "avg" | "min" | "max" | "distinct"; column?: string; label?: string }[];
  select?: string[];
  sort?: { by: string; dir?: "asc" | "desc" };
  limit?: number;
}
export interface ResultTable {
  columns: string[];
  rows: Cell[][];
  total: number;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export function runQuery(sheets: Sheet[], q: SheetQuery): ResultTable {
  const s = (q.sheet && sheets.find((x) => norm(x.name) === norm(q.sheet!))) || sheets[0];
  const col = (name?: string) => {
    if (!name) return -1;
    const i = s.columns.findIndex((c) => c === name);
    return i >= 0 ? i : s.columns.findIndex((c) => norm(c) === norm(name));
  };
  let rows = s.rows;
  for (const f of q.filters || []) {
    const i = col(f.column);
    if (i < 0) throw new ExtractError(`There's no column called "${f.column}".`);
    const want = f.value;
    const wn = typeof want === "number" ? want : Number(String(want ?? "").replace(/,/g, ""));
    const ws = String(want ?? "").toLowerCase();
    rows = rows.filter((r) => {
      const v = r[i];
      const vs = String(v ?? "").toLowerCase();
      const vn = typeof v === "number" ? v : Number(vs.replace(/,/g, ""));
      const numeric = !Number.isNaN(vn) && !Number.isNaN(wn) && vs !== "" && ws !== "";
      switch (f.op) {
        case "=": case "==": return numeric ? vn === wn : vs === ws;
        case "!=": return numeric ? vn !== wn : vs !== ws;
        case ">": return numeric ? vn > wn : vs > ws;
        case ">=": return numeric ? vn >= wn : vs >= ws;
        case "<": return numeric ? vn < wn : vs < ws;
        case "<=": return numeric ? vn <= wn : vs <= ws;
        case "contains": return vs.includes(ws);
        case "not_contains": return !vs.includes(ws);
        case "starts_with": return vs.startsWith(ws);
        case "empty": return v === null;
        case "not_empty": return v !== null;
        default: return true;
      }
    });
  }

  const metricName = (m: NonNullable<SheetQuery["metrics"]>[number]) => m.label || (m.fn === "count" && !m.column ? "Count" : `${m.fn[0].toUpperCase()}${m.fn.slice(1)} of ${m.column}`);
  const calc = (group: Cell[][], m: NonNullable<SheetQuery["metrics"]>[number]): Cell => {
    if (m.fn === "count" && !m.column) return group.length;
    const i = col(m.column);
    if (i < 0) throw new ExtractError(`There's no column called "${m.column}".`);
    const vals = group.map((r) => r[i]).filter((v) => v !== null);
    if (m.fn === "count") return vals.length;
    if (m.fn === "distinct") return new Set(vals.map(String)).size;
    const nums = vals.map((v) => (typeof v === "number" ? v : Number(String(v).replace(/,/g, "")))).filter((n) => !Number.isNaN(n));
    if (!nums.length) return m.fn === "min" || m.fn === "max" ? (vals.map(String).sort()[m.fn === "min" ? 0 : vals.length - 1] ?? null) : null;
    const r2 = (n: number) => Math.round(n * 100) / 100;
    if (m.fn === "sum") return r2(nums.reduce((a, b) => a + b, 0));
    if (m.fn === "avg") return r2(nums.reduce((a, b) => a + b, 0) / nums.length);
    if (m.fn === "min") return Math.min(...nums);
    return Math.max(...nums);
  };

  let out: ResultTable;
  const metrics = q.metrics || [];
  if (q.groupBy?.length) {
    const gi = q.groupBy.map((g) => {
      const i = col(g);
      if (i < 0) throw new ExtractError(`There's no column called "${g}".`);
      return i;
    });
    const groups = new Map<string, Cell[][]>();
    for (const r of rows) {
      const k = JSON.stringify(gi.map((i) => r[i]));
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(r);
    }
    const ms = metrics.length ? metrics : [{ fn: "count" as const }];
    out = {
      columns: [...gi.map((i) => s.columns[i]), ...ms.map(metricName)],
      rows: [...groups.entries()].map(([k, g]) => [...(JSON.parse(k) as Cell[]), ...ms.map((m) => calc(g, m))]),
      total: groups.size,
    };
  } else if (metrics.length) {
    out = { columns: metrics.map(metricName), rows: [metrics.map((m) => calc(rows, m))], total: 1 };
  } else {
    const pick = (q.select?.length ? q.select.map(col).filter((i) => i >= 0) : s.columns.map((_, i) => i)).slice(0, 12);
    out = { columns: pick.map((i) => s.columns[i]), rows: rows.map((r) => pick.map((i) => r[i])), total: rows.length };
  }

  if (q.sort?.by) {
    const si = out.columns.findIndex((c) => norm(c) === norm(q.sort!.by));
    if (si >= 0) {
      const dir = q.sort.dir === "asc" ? 1 : -1;
      out.rows = [...out.rows].sort((a, b) => {
        const x = a[si], y = b[si];
        if (x === null) return 1;
        if (y === null) return -1;
        return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * dir;
      });
    }
  }
  const limit = Math.min(Math.max(1, q.limit || 50), 200);
  out.rows = out.rows.slice(0, limit);
  return out;
}

/**
 * Package drawings read by plain code (D0242): the dimension table of a
 * package outline (SYMBOL / MIN / NOM / MAX, under a MILLIMETERS group when
 * inches are printed too) and a recommended land pattern printed as a table
 * (SYMBOL / VALUE). Each number keeps its page and box, as D0135's pin rows
 * do. Drawings whose numbers are only labels on the picture can't be read by
 * plain code: a person or an agent that can see the page enters them
 * (`datasheet.edit` setDim / setLand), labelled as theirs.
 *
 * FITTED to how makers lay these tables out (TI, ADI, Microchip outlines);
 * not from any standard.
 *
 * Portable (D0019).
 */
import { cellsOf, type DsLine, type DsTextCell, linesOf, PACKAGE_RE, type PdfTextItem } from "./datasheet.ts";

export interface ReadDim { symbol: string; min?: string; nom?: string; max?: string; ref: { page: number; x: number; y: number; w: number; h: number } }
export interface ReadLand { symbol: string; value: string; ref: { page: number; x: number; y: number; w: number; h: number } }
export interface ReadDrawing {
  package: string;
  page: number;
  title: string;
  unit: "mm" | "inch";
  dims: ReadDim[];
  land: ReadLand[];
  ref: { page: number; x: number; y: number; w: number; h: number };
}

type Role = "symbol" | "min" | "nom" | "max" | "value" | "description";
function role(text: string): Role | undefined {
  const t = text.toLowerCase().replace(/[.:]/g, "").trim();
  if (/^(symbol|sym|dim|dimension|ref|label)$/.test(t)) return "symbol";
  if (/^min(imum)?$/.test(t)) return "min";
  if (/^(nom|nominal|typ|typical)$/.test(t)) return "nom";
  if (/^max(imum)?$/.test(t)) return "max";
  if (/^(value|mm|dimension \(mm\)|size)$/.test(t)) return "value";
  if (/^(description|note|notes)$/.test(t)) return "description";
  return undefined;
}

const round = (n: number) => Math.round(n * 100) / 100;
const box = (cells: DsTextCell[]) => {
  const x0 = Math.min(...cells.map((c) => c.x)), y0 = Math.min(...cells.map((c) => c.y));
  const x1 = Math.max(...cells.map((c) => c.x + c.w)), y1 = Math.max(...cells.map((c) => c.y + c.h));
  return { page: cells[0]!.page, x: round(x0), y: round(y0), w: round(x1 - x0), h: round(y1 - y0) };
};
/** A dimension symbol: A, A1, b, D2, e, L, θ (one or two letters and a digit). */
const SYMBOL = /^([A-Za-zθ]{1,2}\d?|[A-Za-z]\d[A-Za-z]?)$/;

/** The page's package name and drawing title: the nearest line above the table that names a package. */
function titleAbove(lines: DsLine[], i: number): { pkg?: string; title: string } {
  for (let j = i - 1; j >= 0 && lines[j]!.page === lines[i]!.page; j--) {
    const text = cellsOf(lines[j]!).map((c) => c.text).join(" ");
    const m = text.match(PACKAGE_RE);
    if (m) return { pkg: m[0].toUpperCase(), title: text };
  }
  return { title: "" };
}

/** Dimension tables and land-pattern tables on every page. */
export function readPackageDrawings(items: PdfTextItem[]): ReadDrawing[] {
  const lines = linesOf(items);
  const out: ReadDrawing[] = [];
  for (let i = 0; i < lines.length; i++) {
    const cells = cellsOf(lines[i]!);
    const roles = cells.map((c) => role(c.text));
    const isDims = roles[0] === "symbol" && roles.includes("min") && roles.includes("max");
    const isLand = roles[0] === "symbol" && roles.includes("value") && !roles.includes("min");
    if (!isDims && !isLand) continue;
    // A MILLIMETERS / INCHES group line above picks the columns (mm first).
    const prev = i > 0 && lines[i - 1]!.page === lines[i]!.page ? cellsOf(lines[i - 1]!) : [];
    const mmGroup = prev.find((c) => /^milli?met(er|re)s?$|^mm$/i.test(c.text));
    const inchOnly = !mmGroup && prev.some((c) => /^inch(es)?$/i.test(c.text));
    const cols = cells.map((c, k) => ({ role: roles[k], x: c.x, w: c.w }))
      // With mm and inch groups, the columns under (or right of the start of) MILLIMETERS, up to the inch group.
      .filter((c) => {
        if (!mmGroup || c.role === "symbol") return true;
        const inch = prev.find((p) => /^inch(es)?$/i.test(p.text));
        const lo = mmGroup.x - 40, hi = inch && inch.x > mmGroup.x ? inch.x - 5 : Infinity;
        return c.x >= lo && c.x < hi;
      });
    // Each role once (the first, i.e. the mm set).
    const pick = (r: Role) => cols.find((c) => c.role === r);
    const used = (["symbol", "min", "nom", "max", "value"] as Role[]).flatMap((r) => (pick(r) ? [{ r, c: pick(r)! }] : [])).sort((a, b) => a.c.x - b.c.x);
    const bounds = used.map((u, k) => ({ r: u.r, lo: k === 0 ? -Infinity : (used[k - 1]!.c.x + used[k - 1]!.c.w + u.c.x) / 2, hi: k === used.length - 1 ? (u.c.x + u.c.w + 40) : (u.c.x + u.c.w + used[k + 1]!.c.x) / 2 }));
    const { pkg, title } = titleAbove(lines, i);
    const dims: ReadDim[] = [], land: ReadLand[] = [];
    const all: DsTextCell[] = [];
    let bottom = lines[i]!.y + lines[i]!.h;
    let j = i + 1;
    for (; j < lines.length; j++) {
      const l = lines[j]!;
      if (l.page !== lines[i]!.page || l.y - bottom > Math.max(2.6 * l.h, 14)) break;
      const cs = cellsOf(l);
      if (!cs.length || !SYMBOL.test(cs[0]!.text)) break;
      const row: Partial<Record<Role, string>> = {};
      for (const c of cs) {
        const centre = c.x + c.w / 2;
        const b = bounds.find((x) => centre >= x.lo && centre < x.hi);
        if (b) row[b.r] = row[b.r] ? `${row[b.r]} ${c.text}` : c.text;
      }
      if (!row.symbol) break;
      const kept = cs.filter((c) => bounds.some((x) => c.x + c.w / 2 >= x.lo && c.x + c.w / 2 < x.hi));
      all.push(...kept);
      if (isDims) dims.push({ symbol: row.symbol, ...(row.min ? { min: row.min } : {}), ...(row.nom ? { nom: row.nom } : {}), ...(row.max ? { max: row.max } : {}), ref: box(kept) });
      else if (row.value) land.push({ symbol: row.symbol, value: row.value, ref: box(kept) });
      bottom = l.y + l.h;
    }
    if (dims.length || land.length) {
      const page = lines[i]!.page;
      // A land table belongs to the drawing above it on the same page.
      const same = out.find((d) => d.page === page && isLand && !d.land.length);
      if (same) same.land = land;
      else out.push({ package: pkg ?? "", page, title, unit: inchOnly ? "inch" : "mm", dims, land, ref: box([...cellsOf(lines[i]!), ...all]) });
    }
    i = j - 1;
  }
  return out;
}

/** "0.95 BSC", "0.45", "8°", "—" → a number in mm (inches × 25.4). */
export function dimNumber(text: string | undefined, unit: "mm" | "inch" = "mm"): number | undefined {
  if (!text) return undefined;
  const m = text.replace(",", ".").match(/-?\d+(\.\d+)?/);
  if (!m) return undefined;
  const v = Number(m[0]);
  return unit === "inch" ? Math.round(v * 25.4 * 1e4) / 1e4 : v;
}

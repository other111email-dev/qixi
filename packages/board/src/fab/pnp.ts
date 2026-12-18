/**
 * Pick-and-place / centroid file reader (D0065): KiCad .pos (ASCII and CSV),
 * Altium "Pick Place" (CSV or text), and other tables through a header mapper.
 *
 * There is no standard for these files. The column names are FITTED from
 * what KiCad 9.0.8 writes (pcbnew/exporters/place_file_exporter.cpp,
 * PLACE_FILE_EXPORTER::GenPositionData / GenReportData, read for column
 * meaning) and from the published Altium and common EMS centroid layouts.
 * Coordinates are taken as y up (all of these tools write them that way) and
 * negated into the board frame.
 */
import type { Point, Side } from "../model.ts";

export interface Placement {
  refdes: string;
  value: string;
  footprint: string;
  at: Point;
  rotation: number;
  side: Side;
}

export interface PlacementFile {
  placements: Placement[];
  warnings: string[];
}

type Column = "ref" | "value" | "footprint" | "x" | "y" | "rot" | "side";

/** Header names → column, best first within each column (e.g. Altium's Center-X before Ref-X). */
const COLUMNS: [Column, RegExp][] = [
  ["ref", /^(ref|refdes|ref ?des(ignator)?|designator|reference|part ?designator|component|name|comp ?name)$/],
  ["value", /^(val|value|comment|part ?value|part|description)$/],
  ["footprint", /^(package|footprint|pattern|pcb ?footprint|case|package ?name|footprint ?name)$/],
  ["x", /^(pos ?x|center[- ]?x|mid ?x|x|cx|loc ?x|x ?loc(ation)?|placement ?x|centroid ?x|ref ?x)$/],
  ["y", /^(pos ?y|center[- ]?y|mid ?y|y|cy|loc ?y|y ?loc(ation)?|placement ?y|centroid ?y|ref ?y)$/],
  ["rot", /^(rot|rotation|angle|orientation|theta|rotate)$/],
  ["side", /^(side|layer|tb|top ?\/ ?bottom|mirror|placement ?side|board ?side)$/],
];
const PRIORITY: Record<string, number> = { "center-x": 0, "center x": 0, centerx: 0, "mid x": 1, midx: 1, "ref x": 5, refx: 5 };

function splitRow(line: string, delimiter: string | null): string[] {
  if (!delimiter) return line.trim().split(/\s+/);
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === '"') {
      if (quoted && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === delimiter && !quoted) {
      out.push(cur.trim());
      cur = "";
    } else cur += c;
  }
  out.push(cur.trim());
  return out;
}

/** Unit of a header cell like "Center-X(mm)" or "X (mil)". */
const unitOf = (cell: string): number | undefined => {
  const u = /\((mm|mil|mils|in|inch|thou)\)/i.exec(cell)?.[1]?.toLowerCase();
  if (!u) return undefined;
  return u === "mm" ? 1 : u.startsWith("mil") || u === "thou" ? 0.0254 : 25.4;
};

function mapHeader(cells: string[]): Map<Column, { index: number; unit?: number }> | undefined {
  const map = new Map<Column, { index: number; unit?: number; prio: number }>();
  cells.forEach((cell, index) => {
    const name = cell.replace(/^#\s*/, "").replace(/\s*\(.*\)\s*$/, "").replace(/[_]/g, " ").trim().toLowerCase();
    for (const [col, re] of COLUMNS) {
      if (!re.test(name)) continue;
      const prio = PRIORITY[name] ?? 2;
      const prev = map.get(col);
      if (!prev || prio < prev.prio) map.set(col, { index, unit: unitOf(cell), prio });
      break;
    }
  });
  return map.has("ref") && map.has("x") && map.has("y") ? map : undefined;
}

const numberWithUnit = (s: string, unit: number): number => {
  const m = /^([-+]?[\d.]+(?:e[-+]?\d+)?)\s*(mm|mil|mils|in)?$/i.exec(s.trim());
  if (!m) return NaN;
  const u = m[2]?.toLowerCase();
  return Number(m[1]) * (u === "mm" ? 1 : u?.startsWith("mil") ? 0.0254 : u === "in" ? 25.4 : unit);
};

const sideOf = (s: string | undefined): Side => (s && /^(b|bot|bottom|bottomlayer|bottom layer|back|2|yes|mirrored|y)$/i.test(s.trim()) ? "bottom" : "top");

/** Find the header and read every placement row. Returns undefined if the text doesn't look like a placement table. */
export function parsePlacements(text: string, fileName = "placement"): PlacementFile | undefined {
  const lines = text.split(/\r?\n/);
  let fileUnit = 1;
  for (const l of lines.slice(0, 30)) {
    const u = /unit\s*[=:]\s*(mm|in|inch|mils?)/i.exec(l)?.[1]?.toLowerCase();
    if (u) fileUnit = u === "mm" ? 1 : u.startsWith("mil") ? 0.0254 : 25.4;
  }
  for (let h = 0; h < Math.min(lines.length, 60); h++) {
    const line = lines[h]!;
    if (!line.trim()) continue;
    const delimiter = line.includes("\t") ? "\t" : line.includes(",") ? "," : line.includes(";") && !line.trim().startsWith(";") ? ";" : null;
    const cells = splitRow(delimiter ? line.replace(/^#\s*/, "") : line.replace(/^#+\s*/, ""), delimiter);
    const header = mapHeader(cells);
    if (!header) continue;
    const warnings: string[] = [];
    const placements: Placement[] = [];
    const get = (row: string[], col: Column) => {
      const c = header.get(col);
      return c ? row[c.index] : undefined;
    };
    const ux = header.get("x")!.unit ?? fileUnit;
    const uy = header.get("y")!.unit ?? fileUnit;
    for (const l of lines.slice(h + 1)) {
      if (!l.trim() || l.trim().startsWith("#")) continue;
      const row = splitRow(l, delimiter);
      const refdes = get(row, "ref");
      const x = numberWithUnit(get(row, "x") ?? "", ux);
      const y = numberWithUnit(get(row, "y") ?? "", uy);
      if (!refdes || Number.isNaN(x) || Number.isNaN(y)) {
        if (refdes || row.length > 2) warnings.push(`${fileName}: skipped row "${l.trim().slice(0, 40)}"`);
        continue;
      }
      placements.push({
        refdes,
        value: get(row, "value") ?? "",
        footprint: get(row, "footprint") ?? "",
        at: { x, y: -y || 0 },
        rotation: Number(get(row, "rot") ?? 0) || 0,
        side: sideOf(get(row, "side")),
      });
    }
    if (placements.length === 0) continue;
    return { placements, warnings };
  }
  return undefined;
}

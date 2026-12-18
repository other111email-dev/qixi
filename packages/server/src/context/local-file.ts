/**
 * Adapter (1), local file (D0070): a JSON or CSV export that maps a scanned
 * ID to the unit, its boards, firmware and production step. Read on every
 * scan (it is small and may be re-exported at any time), never written.
 *
 * JSON: an array of records, or an object keyed by ID. A record is either
 * flat ({ "serial": "U-1", "product": "…", "step": "ICT", "board1.serial": … })
 * or shaped like the model ({ "unit": {…}, "boards": [{ "serial", "design",
 * "rev", "variant", "fw" }], "productionStep": { "name", "index", "of" } }).
 *
 * CSV: one row per board, the unit's columns repeated: serial (or id),
 * product, revision, step, station, board_serial, board_design, board_rev,
 * board_variant, firmware, position. Column names are matched loosely
 * (case, spaces, dots and dashes don't matter).
 *
 * A scan matches a record by its unit serial, its "id"/"scan" field, or any
 * of its board serials (so scanning a board's own label finds the unit).
 */
import { readFileSync } from "node:fs";
import { type ContextPatch, patchFromJson } from "@zhinu/core";
import { parseCsv } from "./csv.ts";

const norm = (k: string) => k.trim().toLowerCase().replace(/[\s.-]+/g, "_");
const same = (a: unknown, id: string) => typeof a === "string" || typeof a === "number" ? String(a).trim().toLowerCase() === id.trim().toLowerCase() : false;

type Rec = Record<string, unknown>;

function recordsOf(path: string): Rec[] {
  const text = readFileSync(path, "utf8");
  if (/\.csv$/i.test(path)) return fromCsv(parseCsv(text));
  const data = JSON.parse(text) as unknown;
  if (Array.isArray(data)) return data.filter((r): r is Rec => !!r && typeof r === "object");
  if (data && typeof data === "object") {
    const obj = data as Rec;
    if (Array.isArray(obj.units)) return obj.units as Rec[];
    return Object.entries(obj).filter(([, v]) => v && typeof v === "object").map(([id, v]) => ({ id, ...(v as Rec) }));
  }
  return [];
}

const BOARD_COLS: Record<string, string> = {
  board_serial: "serial", board_sn: "serial", board_design: "design", board: "design", board_name: "design", board_pn: "design",
  board_rev: "rev", board_revision: "rev", board_variant: "variant", variant: "variant", firmware: "fw", fw: "fw", board_fw: "fw", position: "position", slot: "position",
};

/** CSV rows (one per board) grouped into one record per unit. */
function fromCsv(rows: Record<string, string>[]): Rec[] {
  const units = new Map<string, Rec & { boards: Rec[] }>();
  for (const row of rows) {
    const unit: Rec = {}, board: Rec = {};
    for (const [k, v] of Object.entries(row)) {
      if (!v) continue;
      const key = norm(k);
      if (BOARD_COLS[key]) board[BOARD_COLS[key]!] = v;
      else unit[k] = v;
    }
    const id = String(unit.serial ?? unit.sn ?? unit.unit_serial ?? unit.id ?? Object.values(unit)[0] ?? "");
    if (!id) continue;
    const rec = units.get(id) ?? { ...unit, boards: [] };
    if (board.serial) rec.boards.push(board);
    units.set(id, rec);
  }
  return [...units.values()];
}

function matches(rec: Rec, id: string): boolean {
  for (const [k, v] of Object.entries(rec)) {
    const key = norm(k);
    if (["id", "scan", "serial", "sn", "unit_serial", "traveler"].includes(key) && same(v, id)) return true;
    if (key === "unit" && v && typeof v === "object" && same((v as Rec).serial, id)) return true;
    if (key === "boards" && Array.isArray(v) && v.some((b) => b && typeof b === "object" && (same((b as Rec).serial, id) || same((b as Rec).sn, id)))) return true;
  }
  return false;
}

export function lookupLocalFile(path: string, id: string): ContextPatch | null {
  const rec = recordsOf(path).find((r) => matches(r, id));
  if (!rec) return null;
  const { id: _id, scan: _scan, ...fields } = rec;
  const step = fields.productionStep as Rec | undefined;
  const { patch } = patchFromJson(fields, { adapter: "local-file", ref: path, origin: "imported" });
  // Step position from flat columns ("step_index", "step_of") or the nested shape.
  const idx = Number(fields.step_index ?? step?.index), of = Number(fields.step_of ?? step?.of);
  if (patch.productionStep) patch.productionStep = { ...patch.productionStep, ...(idx ? { index: idx } : {}), ...(of ? { of } : {}) };
  delete patch.extra?.step_index;
  delete patch.extra?.step_of;
  return patch;
}

/**
 * The table viewer's model (PLAN §5.9, D0088, D0141): one table shape for
 * every table source (BOM, parts, CSV, distributors, interconnect, FMEA, lab
 * readings, datasheet pins and characteristics, operating point, an agent's
 * table); the sources themselves are in table-sources.ts. The bill of
 * materials, every part's fields, or any CSV, as rows and columns. "Editing a table edits the
 * design": a cell edit on the BOM or the parts table becomes
 * `symbol.setField` commands (one command API, D0004), so it's undoable and
 * carries provenance like any other edit. Other CSVs are read-only.
 * Portable (D0019): no DOM, no Node.
 */
import { type BomOptions, bomRows, refRanges } from "./bom.ts";
import { type NetlistResult, sheetInstances } from "./connectivity.ts";
import type { CommandCall } from "./engine.ts";
import { strNumCmp } from "./erc.ts";
import type { Project } from "./model.ts";
import type { Anchor } from "./overlays.ts";

export interface TableColumn {
  key: string;
  label: string;
  /** Cells in this column can be edited (each edit dispatches commands). */
  editable: boolean;
  /** Sort as numbers / designators rather than plain text. */
  numeric?: boolean;
  /** Sort by this order of values rather than alphabetically (e.g. lifecycle: Active before Obsolete). */
  order?: string[];
  /** Unit of the column's numbers ("V", "A"); with `si`, cells hold plain numbers and the viewer writes them as "2.5 mV". */
  unit?: string;
  si?: boolean;
  /** Cells are "true" / "" and show as a checkbox (an edit sends "true" or ""). */
  bool?: boolean;
  /** Hidden until the person picks it in the column chooser. */
  hidden?: boolean;
  /** Width in px to start with (the person can drag it; remembered per source). */
  width?: number;
  /** One plain line on hover over the header: what the column means (the FMEA terms, batch 3 item 14). */
  title?: string;
}

/** Something a row can do ("Use this part", "Verify", "Dispute this row"); which rows offer it: TableRow.actions. */
export interface TableAction {
  id: string;
  label: string;
  title?: string;
  primary?: boolean;
  /** The role right it needs (role.ts names: "edit_design", "review_verify"); without it the button is off. */
  right?: string;
}

/** One part a row stands for: its symbol and, for Reference edits, which sheet copy. */
export interface TablePart {
  uuid: string;
  ref: string;
  path: string;
}

export interface TableRow {
  id: string;
  cells: Record<string, string>;
  parts?: TablePart[];
  /** Design objects the row is about (nets, pins, parts): selecting the row selects them on the schematic and board. */
  anchors?: Anchor[];
  /** How the row is marked: who wrote it or what state it's in. */
  tone?: "ai" | "human" | "verified" | "disputed" | "bad" | "stale";
  /** Ids of the table's actions this row offers (default: all of them). */
  actions?: string[];
  /** Shown on hover. */
  title?: string;
}

/** Every table source (D0141). */
export type TableSourceId = "bom" | "parts" | "nets" | "csv" | "search" | "interconnect" | "fmea" | "readings" | "datasheet-pins" | "datasheet-chars" | "op" | "data";

export const TABLE_SOURCES: Record<TableSourceId, string> = {
  bom: "BOM & configs", parts: "Parts", nets: "Netlist", csv: "CSV file", search: "Distributors", interconnect: "Netlist", fmea: "FMEA",
  readings: "Lab readings", "datasheet-pins": "Datasheet pins", "datasheet-chars": "Datasheet characteristics", op: "Operating point", data: "Table",
};

export interface DataTable {
  /** The source it came from. "search": part search results at the distributors (parts.ts, D0101), read-only. */
  kind: TableSourceId;
  title?: string;
  columns: TableColumn[];
  rows: TableRow[];
  actions?: TableAction[];
}

/** Every annotated part (power symbols left out), by designator, with its symbol and sheet copy. */
function partsByRef(project: Project): Map<string, TablePart & { fields: Record<string, string> }> {
  const out = new Map<string, TablePart & { fields: Record<string, string> }>();
  for (const inst of sheetInstances(project)) {
    for (const s of project.sheets[inst.file]!.symbols) {
      const ref = s.annotations.find((a) => a.path === inst.path)?.reference;
      if (!ref || ref.startsWith("#") || out.has(ref)) continue;
      out.set(ref, { uuid: s.uuid, ref, path: inst.path, fields: s.fields });
    }
  }
  return out;
}

/** The BOM (D0047's grouping, same as KiCad's): Value and Footprint edit every part in the row. */
/** `excludeDnp`: a cell table row's BOM (Qixi Q0007): its unfitted parts left out, as `kicad-cli … --exclude-dnp`. */
export function bomTable(project: Project, opts: BomOptions = {}): DataTable {
  const parts = partsByRef(project);
  return {
    kind: "bom",
    columns: [
      { key: "Refs", label: "Refs", editable: false, numeric: true },
      { key: "Value", label: "Value", editable: true },
      { key: "Footprint", label: "Footprint", editable: true },
      { key: "Qty", label: "Qty", editable: false, numeric: true },
      { key: "DNP", label: "DNP", editable: false },
    ],
    rows: bomRows(project, opts).map((r) => ({
      id: r.refs[0]!,
      cells: { Refs: refRanges(r.refs), Value: r.value, Footprint: r.footprint, Qty: String(r.qty), DNP: r.dnp ? "DNP" : "" },
      parts: r.refs.flatMap((ref) => {
        const p = parts.get(ref);
        return p ? [{ uuid: p.uuid, ref: p.ref, path: p.path }] : [];
      }),
    })).map((r) => ({ ...r, anchors: r.parts.map((p) => ({ type: "symbol" as const, id: p.uuid, path: p.path })) })),
  };
}

/**
 * The netlist in words (batch 14 item 26, D0338): one row per net with its pins ("R1.2 (~), U1.3 (IN+)"), power nets
 * marked; selecting a row highlights the net. What Items → Outputs → Netlist opens instead of the JSON file.
 */
export function netsTable(netlist: NetlistResult): DataTable {
  const pin = (n: { ref: string; pin: string; pinName: string }) => `${n.ref}.${n.pin}${n.pinName && n.pinName !== "~" && n.pinName !== n.pin ? ` (${n.pinName})` : ""}`;
  return {
    kind: "nets",
    title: "Nets",
    columns: [
      { key: "Net", label: "Net", editable: false, numeric: true, width: 160 },
      { key: "Pins", label: "Pins", editable: false, numeric: true, width: 60 },
      { key: "Connects", label: "Connects", editable: false, width: 520 },
      { key: "Power", label: "Power", editable: false, width: 70 },
    ],
    rows: netlist.nets
      .filter((n) => n.nodes.length)
      .map((n) => ({
        id: n.name,
        cells: { Net: n.name, Pins: String(n.nodes.length), Connects: [...n.nodes].sort((a, b) => strNumCmp(`${a.ref}.${a.pin}`, `${b.ref}.${b.pin}`, true)).map(pin).join(", "), Power: n.power ? "power" : "" },
        anchors: [{ type: "net" as const, name: n.name }],
        ...(n.nodes.length === 1 ? { tone: "bad" as const, title: "Only one pin: this net connects nothing" } : {}),
      })),
  };
}

const FIRST = ["Reference", "Value", "Footprint", "Datasheet"];

/** One row per part with all its fields; every field can be edited (Reference renames that copy). */
export function partsTable(project: Project): DataTable {
  const parts = [...partsByRef(project).values()].sort((a, b) => strNumCmp(a.ref, b.ref, true));
  const extra = new Set<string>();
  for (const p of parts) for (const k of Object.keys(p.fields)) if (!FIRST.includes(k)) extra.add(k);
  const keys = [...FIRST, ...[...extra].sort((a, b) => a.localeCompare(b))];
  return {
    kind: "parts",
    columns: keys.map((k) => ({ key: k, label: k, editable: true, ...(k === "Reference" ? { numeric: true } : {}) })),
    rows: parts.map((p) => ({ id: p.ref, cells: Object.fromEntries(keys.map((k) => [k, k === "Reference" ? p.ref : (p.fields[k] ?? "")])), parts: [{ uuid: p.uuid, ref: p.ref, path: p.path }], anchors: [{ type: "symbol" as const, id: p.uuid, path: p.path }] })),
  };
}

/**
 * The commands for changing one cell. A BOM row covers several parts: each
 * gets the new value, in one dispatch (one undo step). A symbol used in
 * several sheet copies is set once (the field is shared, as in KiCad).
 */
export function tableEditCommands(table: DataTable, rowId: string, column: string, value: string): CommandCall[] {
  if (table.kind === "csv") throw new Error("This table is read-only: it's a file, not the design");
  if (table.kind === "search") throw new Error("Search results are read-only: use Use this part to put one on a symbol");
  if (table.kind !== "bom" && table.kind !== "parts") throw new Error("This table doesn't edit the design's fields");
  const col = table.columns.find((c) => c.key === column);
  if (!col?.editable) throw new Error(`${column} can't be edited here`);
  const row = table.rows.find((r) => r.id === rowId);
  if (!row) throw new Error(`No row ${rowId}`);
  if (row.cells[column] === value) return [];
  const seen = new Set<string>();
  const out: CommandCall[] = [];
  for (const p of row.parts ?? []) {
    if (column !== "Reference" && seen.has(p.uuid)) continue;
    seen.add(p.uuid);
    out.push({ type: "symbol.setField", args: column === "Reference" ? { uuid: p.uuid, name: column, value, path: p.path } : { uuid: p.uuid, name: column, value } } as CommandCall);
  }
  return out;
}

/**
 * RFC 4180 CSV (quotes, doubled quotes, newlines inside quotes); also reads
 * semicolon- or tab-separated files when the first line has more of those
 * than commas.
 */
export function parseCsv(text: string): string[][] {
  const body = text.replace(/^﻿/, "");
  const first = body.slice(0, body.indexOf("\n") >>> 0);
  const count = (c: string) => first.split(c).length - 1;
  const sep = [",", ";", "\t"].reduce((best, c) => (count(c) > count(best) ? c : best), ",");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!;
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') (cell += '"'), i++;
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === sep) row.push(cell), (cell = "");
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && body[i + 1] === "\n") i++;
      row.push(cell), rows.push(row), (row = []), (cell = "");
    } else cell += ch;
  }
  if (cell !== "" || row.length) row.push(cell), rows.push(row);
  return rows.filter((r) => r.length > 1 || r[0] !== "");
}

/** A CSV file as a read-only table; the first line is the header. */
export function csvTable(text: string): DataTable {
  const [head = [], ...body] = parseCsv(text);
  const keys = head.map((h, i) => h || `Column ${i + 1}`);
  const width = Math.max(keys.length, ...body.map((r) => r.length));
  while (keys.length < width) keys.push(`Column ${keys.length + 1}`);
  const numeric = keys.map((_, i) => body.length > 0 && body.every((r) => (r[i] ?? "") === "" || Number.isFinite(Number(r[i]))));
  return {
    kind: "csv",
    columns: keys.map((k, i) => ({ key: k, label: k, editable: false, ...(numeric[i] ? { numeric: true } : {}) })),
    rows: body.map((r, n) => ({ id: String(n), cells: Object.fromEntries(keys.map((k, i) => [k, r[i] ?? ""])) })),
  };
}

/** Rows whose cells contain every word of `filter` (any column, any case). */
export function filterRows(rows: TableRow[], filter: string): TableRow[] {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return rows;
  return rows.filter((r) => {
    const all = Object.values(r.cells).join(" ").toLowerCase();
    return words.every((w) => all.includes(w));
  });
}

/** Sorted by a column: numbers and designators naturally (R2 before R10), text alphabetically. */
export function sortRows(rows: TableRow[], column: TableColumn, dir: "asc" | "desc"): TableRow[] {
  const cmp = (a: string, b: string) => {
    if (column.order) {
      const rank = (v: string) => (column.order!.includes(v) ? column.order!.indexOf(v) : column.order!.length);
      if (rank(a) !== rank(b)) return rank(a) - rank(b);
    }
    if (column.numeric) {
      const x = Number(a), y = Number(b);
      if (a !== "" && b !== "" && Number.isFinite(x) && Number.isFinite(y)) return x - y;
      return strNumCmp(a, b, true);
    }
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
  };
  const out = [...rows].sort((a, b) => cmp(a.cells[column.key] ?? "", b.cells[column.key] ?? ""));
  return dir === "desc" ? out.reverse() : out;
}

// ---------- What the viewer does for every source (D0141) ----------

/** The columns shown: the source's, minus the ones the person hid, plus hidden-by-default ones they picked. */
export function shownColumns(columns: TableColumn[], prefs: { hidden?: string[]; shown?: string[] } = {}): TableColumn[] {
  return columns.filter((c) => (c.hidden ? prefs.shown?.includes(c.key) : !prefs.hidden?.includes(c.key)));
}

const csvCell = (v: string) => (/[",\n\r;]/.test(v) || /^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** Rows as CSV (RFC 4180, header line of labels with units), as shown: filtered, sorted, shown columns only. */
export function tableCsv(columns: TableColumn[], rows: TableRow[]): string {
  const head = columns.map((c) => csvCell(c.unit && !c.label.includes(`(${c.unit})`) ? `${c.label} (${c.unit})` : c.label)).join(",");
  return [head, ...rows.map((r) => columns.map((c) => csvCell(r.cells[c.key] ?? "")).join(","))].join("\r\n") + "\r\n";
}

/** Rows as tab-separated text, for the clipboard (pastes into a spreadsheet as cells). */
export function tableTsv(columns: TableColumn[], rows: TableRow[], header = true): string {
  const clean = (v: string) => v.replace(/[\t\r\n]+/g, " ");
  return [...(header ? [columns.map((c) => clean(c.label)).join("\t")] : []), ...rows.map((r) => columns.map((c) => clean(r.cells[c.key] ?? "")).join("\t"))].join("\n");
}

/** Which rows to draw for a scroll position (virtual scrolling of big tables): fixed row height, a few extra each side. */
export function visibleWindow(count: number, scrollTop: number, viewHeight: number, rowHeight: number, overscan = 10): { start: number; end: number } {
  if (count <= 0) return { start: 0, end: 0 };
  const start = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const end = Math.min(count, Math.ceil((scrollTop + viewHeight) / rowHeight) + overscan);
  return { start, end: Math.max(end, Math.min(count, start + 1)) };
}

/** The design objects of some rows (their anchors, else their parts' symbols), for selecting them on the schematic and board. */
export function anchorsOfRows(rows: TableRow[]): Anchor[] {
  const out: Anchor[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const list = r.anchors ?? r.parts?.map((p) => ({ type: "symbol" as const, id: p.uuid, path: p.path })) ?? [];
    for (const a of list) {
      const k = JSON.stringify(a);
      if (!seen.has(k)) seen.add(k), out.push(a);
    }
  }
  return out;
}

const anchorKey = (a: Anchor) => (a.type === "net" ? `net:${a.name}` : "id" in a ? `${a.type === "pin" ? `pin:${a.id}.${a.pin}` : `id:${a.id}`}` : "");

/** Rows that are about what's selected on the schematic or board: a part matches its rows and its pins' rows, a net its rows. */
export function rowsForSelection(rows: TableRow[], selection: Anchor[]): string[] {
  if (!selection.length) return [];
  const want = new Set<string>();
  for (const a of selection) {
    want.add(anchorKey(a));
    if (a.type === "pin") want.add(`id:${a.id}`);
  }
  want.delete("");
  return rows.filter((r) => anchorsOfRows([r]).some((a) => want.has(anchorKey(a)) || (a.type === "pin" && want.has(`id:${a.id}`) && selection.some((s) => s.type === "symbol" && s.id === a.id)))).map((r) => r.id);
}

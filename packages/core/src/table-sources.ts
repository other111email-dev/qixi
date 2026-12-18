/**
 * Table sources (D0141): each feature's rows as the one table shape
 * (table.ts), so one viewer sorts, filters, chooses columns, copies, exports
 * and links rows to the schematic for all of them. A source only reads what
 * its feature already stores (no format change); edits and row actions stay
 * the feature's own commands and methods, named here and dispatched by the
 * viewer's host. Portable (D0019): no DOM, no Node.
 */
import { sheetInstances } from "./connectivity.ts";
import type { DatasheetDoc, DatasheetOp } from "./datasheet.ts";
import { FMEA_TERMS, type FmeaLine } from "./fault-report.ts";
import { type CableTable, type Connection, connectionText, type IcPin, type InterconnectTable, MATED_TITLE, type RowState } from "./interconnect.ts";
import type { Project } from "./model.ts";
import { blockTitle } from "./system.ts";
import type { Anchor } from "./overlays.ts";
import type { SimRun } from "./sim.ts";
import type { DataTable, TableAction, TableColumn, TableRow } from "./table.ts";

const col = (key: string, label = key, more: Partial<TableColumn> = {}): TableColumn => ({ key, label, editable: false, ...more });

// ---------- Design objects by name ----------

/** Designator → its symbol (first sheet copy), for turning "U3", "U3.7" or "VIN" into anchors. */
export function refIndex(project: Project): Map<string, { uuid: string; path: string }> {
  const out = new Map<string, { uuid: string; path: string }>();
  for (const inst of sheetInstances(project)) {
    for (const s of project.sheets[inst.file]!.symbols) {
      const ref = s.annotations.find((a) => a.path === inst.path)?.reference;
      if (ref && !ref.startsWith("#") && !out.has(ref)) out.set(ref, { uuid: s.uuid, path: inst.path });
    }
  }
  return out;
}

/** "R12" → the part, "U3.7" → its pin, anything else → the net of that name. */
export function targetAnchor(refs: Map<string, { uuid: string; path: string }>, target: string): Anchor | undefined {
  const t = target.trim();
  if (!t) return undefined;
  const part = refs.get(t);
  if (part) return { type: "symbol", id: part.uuid, path: part.path };
  const dot = t.lastIndexOf(".");
  if (dot > 0) {
    const p = refs.get(t.slice(0, dot));
    if (p) return { type: "pin", id: p.uuid, pin: t.slice(dot + 1), path: p.path };
  }
  return { type: "net", name: t };
}

// ---------- Interconnect (D0126) ----------

export const INTERCONNECT_PIN_ACTIONS: TableAction[] = [
  { id: "verify", label: "Verify", title: "Verify this pin row (V)", right: "review_verify" },
  { id: "dispute", label: "Dispute", title: "Dispute this row, with a reason (D)" },
];

/** A board's connections: one row per connector pair (row id = the connection's key). Ref and Board are separate columns (D0154): the block's reference designator and its design's name. */
/** `verify: false` (a cell drawn in Zhinü, D0517): no Verified column. */
export function interconnectBoardTable(t: InterconnectTable, conns: Connection[], states: Record<string, RowState>, boardRef: string, opts: { verify?: boolean } = {}): DataTable {
  const verify = opts.verify ?? true;
  const b = t.boards.find((x) => x.ref === boardRef);
  const cab = new Map(t.cables.map((c) => [c.ref, c]));
  return {
    kind: "interconnect",
    title: `Table: ${blockTitle(boardRef, b?.name ?? "")}`,
    columns: [
      col("Connection"), col("Part number", "Part number", { editable: true }), col("Description", "Description", { editable: true }),
      col("Header", `${boardRef} header`), col("Target ref", "Target ref", { numeric: true }), col("Target board"), col("Target header"), col("Pins", "Pins", { numeric: true }), col("Names"), ...(verify ? [col("Verified", "Verified", { numeric: true })] : []),
    ],
    rows: conns.map((c) => {
      const cables = c.via.map((v) => cab.get(v)).filter((x) => !!x);
      const bad = c.pins.filter((p) => p.match === "different" || p.match === "unnamed").length;
      return {
        id: c.key,
        cells: {
          Connection: connectionText(c),
          "Part number": cables.map((x) => x.partNumber).filter(Boolean).join(" + "),
          Description: cables.map((x) => x.description).filter(Boolean).join(" + "),
          Header: c.near.connector, "Target ref": c.far.ref, "Target board": c.far.board, "Target header": c.far.connector,
          Pins: String(c.pins.length), Names: bad ? `${bad} differ` : "match",
          ...(verify ? { Verified: `${c.pins.filter((p) => states[p.key]?.level === "verified").length}/${c.pins.length}` } : {}),
        },
        ...(bad ? { tone: "bad" as const } : {}),
        ...(c.via.length ? {} : { title: MATED_TITLE }),
      };
    }),
  };
}

/** The cable of a board-table row, when it has exactly one (its part number and description can be edited). */
export function singleCable(t: InterconnectTable, conn: Connection) {
  return conn.via.length === 1 ? t.cables.find((c) => c.ref === conn.via[0]) : undefined;
}

/** A connection's pins, seen from the near board (row id = the pin row's key). */
/** `verify: false` (a cell drawn in Zhinü, D0517): no Verification and Note columns, no Verify / Dispute, no verified tones. */
export function interconnectPinTable(conn: Connection, states: Record<string, RowState>, opts: { verify?: boolean } = {}): DataTable {
  const verify = opts.verify ?? true;
  return {
    kind: "interconnect",
    title: "Pins",
    ...(verify ? { actions: INTERCONNECT_PIN_ACTIONS } : {}),
    columns: [col("Pin"), col("Net"), col("Cable conductor"), col("Far pin"), col("Far net"), col("Name match"), ...(verify ? [col("Verification"), col("Note", "Note", { hidden: true })] : [])],
    rows: conn.pins.map((p: IcPin) => {
      const st = verify ? states[p.key] : undefined;
      const level = st?.level ?? "unverified";
      return {
        id: p.key,
        cells: {
          Pin: `${conn.near.connector}.${p.nearPin}`, Net: p.nearNet || "(unnamed)", "Cable conductor": p.conductor,
          "Far pin": `${conn.far.connector}.${p.farPin}`, "Far net": p.farNet || "(unnamed)", "Name match": p.match,
          ...(verify ? { Verification: `${level}${st?.by ? ` ${st.by}` : ""}${st?.reset ? ` (${st.reset})` : ""}`, Note: st?.note ?? "" } : {}),
        },
        anchors: [...new Set([p.nearNet].filter(Boolean))].map((name) => ({ type: "net" as const, name })),
        ...(level === "verified" ? { tone: "verified" as const } : level === "disputed" ? { tone: "disputed" as const } : p.match === "different" || p.match === "unnamed" ? { tone: "bad" as const } : {}),
        ...(st?.note || st?.reset ? { title: st.note ?? st.reset } : {}),
      };
    }),
  };
}

/** A cable's conductors against the headers at each of its ends: per end, the mating block's Ref and Board (D0154), its header, pin and net. */
export function interconnectCableTable(ct: CableTable): DataTable {
  const columns = [col("Conductor"), ...ct.ends.flatMap((e, i) => [col(`r${i}`, `${e.connector} ref`, { numeric: true }), col(`b${i}`, `${e.connector} board`), col(`h${i}`, `${e.connector} header`), col(`p${i}`, "Pin"), col(`n${i}`, "Net")])];
  return {
    kind: "interconnect",
    title: `Table: ${ct.cable.ref}${ct.cable.partNumber ? ` · ${ct.cable.partNumber}` : ""}${ct.cable.description ? ` · ${ct.cable.description}` : ""}`,
    columns,
    rows: ct.rows.map((r) => ({ id: r.conductor, cells: { Conductor: r.conductor, ...Object.fromEntries(r.cells.flatMap((c, i) => [[`r${i}`, c.refs.join(", ")], [`b${i}`, [...new Set(c.boards)].join(", ")], [`h${i}`, c.headers.join(", ")], [`p${i}`, c.matePins.join(", ")], [`n${i}`, c.nets.join(", ")]])) } })),
  };
}

// ---------- Faults / FMEA (D0117) ----------

export const FMEA_ACTIONS: TableAction[] = [
  // Ask, the main way in (batch 5 item 3, Ben 2026-11-23: "ask the chat is much more useful"), is drawn by the
  // window next to the row's id, where it is always in view (this column is often scrolled off on the right); the
  // circuit a row was solved in is a quiet "ngspice deck ↗" link in the row's details (item 2).
  { id: "verify", label: "Mark verified", title: "You checked this row and it holds (only people can verify, D0016)", right: "review_verify" },
  { id: "dispute", label: "Dispute", title: "This row is wrong: say why" },
  { id: "pairs", label: "Pin pairs", title: "Open or close this part's pin-pair rows (the pairs that matter always show)" },
];

/** FMEA lines (one page of the server's sorted table) as rows; anchors from their parts and nets. */
export function fmeaTableOf(lines: FmeaLine[], refs: Map<string, { uuid: string; path: string }>): DataTable {
  return {
    kind: "fmea",
    title: "FMEA",
    actions: FMEA_ACTIONS,
    columns: [
      col("Row", "Row", { numeric: true }), col("S", "S", { numeric: true }), col("O", "O", { numeric: true }), col("D", "D", { numeric: true }), col("RPN", "RPN", { numeric: true }),
      col("Effect"), col("Caught by"), col("From"), col("Method"), col("Verification"), col("Mode", "Mode", { hidden: true }), col("Origin", "Origin", { hidden: true }), col("System", "System effect", { hidden: true }),
    ].map((c) => (FMEA_TERMS[c.label] ? { ...c, title: FMEA_TERMS[c.label] } : c)),
    rows: lines.map((l) => ({
      id: l.id,
      cells: {
        Row: l.pairs ? `${l.pairs.open ? "▾" : "▸"} ${l.id}` : l.id, S: String(l.severity), O: String(l.occurrence), D: String(l.detection), RPN: String(l.rpn), Effect: l.board || l.local,
        "Caught by": l.detectedBy.join(", ") || "none", From: l.tag, Method: l.method, Verification: l.verification, Mode: l.mode, Origin: l.origin, System: l.system,
      },
      // A pin-pair group line (D0198) opens its pairs (Ask sits by its id, drawn by the window); other rows verify or dispute.
      actions: l.pairs ? ["pairs"] : ["verify", "dispute"],
      anchors: [...l.refs.flatMap((r) => refs.get(r) ? [{ type: "symbol" as const, id: refs.get(r)!.uuid, path: refs.get(r)!.path }] : []), ...l.nets.slice(0, 12).map((name) => ({ type: "net" as const, name }))],
      ...(l.verification === "verified" ? { tone: "verified" as const } : l.verification === "disputed" ? { tone: "disputed" as const } : l.severity >= 8 ? { tone: "bad" as const } : {}),
      title: `${l.origin} · ${l.mode}`,
    })),
  };
}

// ---------- Lab readings (D0116) ----------

/** A recorded reading: on a unit's log or the bench's own readings (lab/readings.jsonl). */
export interface LabReading {
  id: string;
  at: string;
  by: string;
  /** The unit it was taken on, if any. */
  serial?: string;
  /** What it was measured on: "VIN", "U3.7", "R12". */
  target: string;
  value: number;
  unit: string;
  quantity?: string;
  instrument?: string;
  text?: string;
}

export function readingsTable(readings: LabReading[], refs?: Map<string, { uuid: string; path: string }>): DataTable {
  return {
    kind: "readings",
    title: "Lab readings",
    columns: [col("When"), col("Unit"), col("On"), col("Quantity"), col("Value", "Value", { numeric: true }), col("Of", "Unit of value"), col("Instrument"), col("By"), col("Note", "Note", { hidden: true })],
    rows: readings.map((r) => {
      const a = refs ? targetAnchor(refs, r.target) : undefined;
      return {
        id: r.id,
        cells: { When: r.at.replace("T", " ").slice(0, 19), Unit: r.serial ?? "", On: r.target, Quantity: r.quantity ?? "", Value: String(r.value), Of: r.unit, Instrument: r.instrument ?? "", By: r.by, Note: r.text ?? "" },
        ...(a ? { anchors: [a] } : {}),
      };
    }),
  };
}

// ---------- Datasheet tables (D0135) ----------

export const DATASHEET_ACTIONS: TableAction[] = [{ id: "remove", label: "×", title: "Remove this row" }];

const tone = (by: { kind: string }) => (by.kind === "agent" ? { tone: "ai" as const } : by.kind === "human" ? { tone: "human" as const } : {});
const byTitle = (r: { id: string; ref?: { page: number } | undefined; by: { kind: string; id: string } }) => `${r.id}${r.ref ? `, page ${r.ref.page}` : ""} · ${r.by.kind === "extracted" ? "read by plain code" : `${r.by.kind === "agent" ? "AI: " : ""}${r.by.id}`}`;

/** The pin table: name, a number column per package, type, description; every cell edits the reading. */
export function datasheetPinsTable(doc: DatasheetDoc): DataTable {
  return {
    kind: "datasheet-pins",
    title: `${doc.part.mpn} pins`,
    actions: DATASHEET_ACTIONS,
    columns: [col("checked", "✓", { editable: true, bool: true }), col("name", "Name", { editable: true }), ...doc.packages.map((p) => col(`#${p}`, p, { editable: true, numeric: true })), col("type", "Type", { editable: true }), col("description", "Description", { editable: true })],
    rows: doc.pins.map((r) => ({ id: r.id, cells: { checked: r.checked ? "true" : "", name: r.name, type: r.type, description: r.description, ...Object.fromEntries(doc.packages.map((p) => [`#${p}`, r.numbers[p] ?? ""])) }, ...tone(r.by), title: byTitle(r) })),
  };
}

export function datasheetCharsTable(doc: DatasheetDoc): DataTable {
  const e = (k: string, l: string, more: Partial<TableColumn> = {}) => col(k, l, { editable: true, ...more });
  return {
    kind: "datasheet-chars",
    title: `${doc.part.mpn} characteristics`,
    actions: DATASHEET_ACTIONS,
    columns: [e("checked", "✓", { bool: true }), e("parameter", "Parameter"), e("symbol", "Symbol"), e("conditions", "Conditions"), e("min", "Min", { numeric: true }), e("typ", "Typ", { numeric: true }), e("max", "Max", { numeric: true }), e("unit", "Unit")],
    rows: doc.characteristics.map((r) => ({ id: r.id, cells: { checked: r.checked ? "true" : "", parameter: r.parameter, symbol: r.symbol, conditions: r.conditions, min: r.min, typ: r.typ, max: r.max, unit: r.unit }, ...tone(r.by), title: byTitle(r) })),
  };
}

/** The datasheet.edit operation for one cell of the pin or characteristics table. */
export function datasheetEditOps(doc: DatasheetDoc, table: "datasheet-pins" | "datasheet-chars", rowId: string, column: string, value: string): DatasheetOp[] {
  if (column === "checked") return [{ op: "check", id: rowId, on: value === "true" }];
  if (table === "datasheet-pins") {
    const pin = doc.pins.find((x) => x.id === rowId);
    if (!pin) throw new Error(`No pin row ${rowId}`);
    return [{ op: "setPin", id: rowId, set: column.startsWith("#") ? { numbers: { ...pin.numbers, [column.slice(1)]: value } } : { [column]: value } }];
  }
  return [{ op: "setChar", id: rowId, set: { [column]: value } }];
}

// ---------- Operating point (D0097) ----------

/** A run's operating point: every net's voltage and every element's (or pin's) current, as plain numbers (shown with SI prefixes). */
export function opPointTable(run: Pick<SimRun, "op" | "uuid" | "at" | "sim">, refs?: Map<string, { uuid: string; path: string }>): DataTable {
  const rows: TableRow[] = [];
  for (const [net, v] of Object.entries(run.op?.voltages ?? {})) rows.push({ id: `v:${net}`, cells: { What: "voltage", Name: net, Value: String(v), Unit: "V" }, anchors: [{ type: "net", name: net }] });
  for (const [el, a] of Object.entries(run.op?.currents ?? {})) {
    const anchor = refs ? targetAnchor(refs, el) : undefined;
    rows.push({ id: `i:${el}`, cells: { What: "current", Name: el, Value: String(a), Unit: "A" }, ...(anchor && anchor.type !== "net" ? { anchors: [anchor] } : {}) });
  }
  return {
    kind: "op",
    title: `Operating point${run.sim ? `: ${run.sim}` : ""}`,
    columns: [col("What"), col("Name", "Net or part", { numeric: true }), col("Value", "Value", { numeric: true, si: true }), col("Unit")],
    rows,
  };
}

// ---------- An agent's table (open_tab "table" with rows) ----------

export interface AgentTableData {
  title?: string;
  columns: (string | { key: string; label?: string; unit?: string; numeric?: boolean })[];
  rows: (string | number | null)[][];
}

/** Check an agent's table (untrusted): at most 60 columns, 5000 rows, 500 characters a cell. Throws a plain message. */
export function checkAgentTable(raw: unknown): AgentTableData {
  const r = raw as Partial<AgentTableData> | null;
  if (!r || typeof r !== "object" || !Array.isArray(r.columns) || !Array.isArray(r.rows)) throw new Error("A table needs columns (a list) and rows (a list of lists)");
  if (!r.columns.length || r.columns.length > 60) throw new Error("A table has 1 to 60 columns");
  if (r.rows.length > 5000) throw new Error("A table has at most 5000 rows");
  const columns = r.columns.map((c, i) => {
    if (typeof c === "string") return c.slice(0, 80) || `Column ${i + 1}`;
    if (!c || typeof c !== "object") throw new Error(`Column ${i + 1} must be a name or {key, label}`);
    return { key: String(c.key ?? `c${i}`).slice(0, 80), ...(c.label ? { label: String(c.label).slice(0, 80) } : {}), ...(c.unit ? { unit: String(c.unit).slice(0, 20) } : {}), ...(c.numeric ? { numeric: true } : {}) };
  });
  const rows = r.rows.map((row, n) => {
    if (!Array.isArray(row)) throw new Error(`Row ${n + 1} must be a list of cells`);
    return row.slice(0, columns.length).map((v) => (v === null || v === undefined ? "" : String(v).slice(0, 500)));
  });
  return { ...(r.title ? { title: String(r.title).slice(0, 80) } : {}), columns, rows };
}

export function agentTable(d: AgentTableData): DataTable {
  const columns = d.columns.map((c, i) => (typeof c === "string" ? col(`c${i}`, c) : col(`c${i}`, c.label ?? c.key, { ...(c.unit ? { unit: c.unit } : {}), ...(c.numeric ? { numeric: true } : {}) })));
  const numeric = columns.map((_, i) => d.rows.length > 0 && d.rows.every((r) => r[i] === "" || r[i] === null || r[i] === undefined || Number.isFinite(Number(r[i]))));
  return {
    kind: "data",
    ...(d.title ? { title: d.title } : {}),
    columns: columns.map((c, i) => (numeric[i] ? { ...c, numeric: true } : c)),
    rows: d.rows.map((r, n) => ({ id: String(n), cells: Object.fromEntries(columns.map((c, i) => [c.key, r[i] === null || r[i] === undefined ? "" : String(r[i])])) })),
  };
}

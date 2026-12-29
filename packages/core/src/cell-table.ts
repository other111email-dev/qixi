/**
 * A cell's configs (Qixi Q0021, batch 32 g9; was its table, Q0007 / batch 27 e10): the options, SKUs and variants of
 * one cell, now the cell's **config view**, `<cell>/views/config/config.jsonl`, with the view's own knowledge
 * (`views/config/knowledge/`, Q0013) so each config can say why it exists. Ben, 2026-12-10: "let's have table become
 * configs. this way when promoted to a view, inside configs we can have knowledge to keep track and explain things,
 * otherwise easy to get confused and mess up". Before kbSchemaVersion 10 it was `<cell>/table.jsonl` (format v1, still
 * read for one version). Format v2, one JSON object per line:
 *
 *   {"kind":"config","schemaVersion":2,"default":"WS-A","limits":{"A2":{"option":"slot","title":"Card slot","replace":["card-a","card-b",null]}}}
 *   {"config":"WS-A","partNumber":"WS-A-001","title":"Workstation, card A","parts":{"A2":{"replace":"card-a"}}}
 *   {"config":"low-cost","basedOn":"WS-A","parts":{"R7":{"fitted":false},"C3":{"fields":{"Value":"22uF"}},"A2":{"replace":null}}}
 *   {"config":"post-layout","kind":"simulation","models":{"rule":["schematic","electrical","functional"],"mustRunIn":"ngspice"},"parts":{"U1":{"uses":"electrical"}}}
 *   {"config":"short","params":{"length":"40 mm"}}                       (a Niulang configuration, Niulang 0165)
 *
 * Since v3 (2026-12-27, Q0123) a part says what the config's numbers were given for (`givenFor`), and since v4 (Q0115) also what no view holds (bom-lines.ts): the lines added to the cell's BOM by hand, one a
 * line, and in the header whether the cell is bought or made when somebody corrected it (`got`), and that nothing need
 * be bought to power it (`power`). A file with none of these is still written as the version it is; one with them is
 * refused by a Qixi that doesn't know them, so none is dropped.
 *
 *   {"kind":"config","schemaVersion":4,"got":"buy","power":"none"}
 *   {"line":"battery","name":"Battery holder, 4 × AA","qty":1,"kind":"buy","powers":true,"by":"Ben","at":"2026-12-27T…"}
 *
 * The header: the default config (absent: the first), and the **limits**: Q0007's options (slots) as parts whose
 * replacement is limited to a list (Ben: "slots is too specific. it might be a different screw (same dim just
 * different metal) or could be a different resistor value"). Every other line is a **config**, in the order they are
 * listed; each says, **per placed part**, what differs: not fitted (`fitted: false`, or `true` to fit again what its
 * base leaves off), changed fields, a replacement (a cell id, `null` for none, or another library point), the part's
 * own config (nested: "bracket: short") and which model or view it **uses** (an entry id, a level, or `schematic`).
 * A config's **kind** is Build (the default; it may have a part number) or Simulation only (`"simulation"`: Export
 * BOM… and the release check refuse it). A config may be **based on** another: it keeps only its differences and
 * follows its base for everything else; one with no base is based on **As drawn**, the cell as drawn. Its **models**
 * rule is an ordered list of entry levels or ids (and "must run in"), inherited from its base. `params` are the
 * cell's own parameter values (Niulang's configurations: named parameter sets, Niulang 0165).
 *
 * In memory the shape is still Q0007's (`options`, rows with `row`, `choices`, `notFitted`, `changes`) so every reader
 * keeps working; `parseCellTable` reads both formats and `cellTableText` writes v2. `pickRow` gives a config as it
 * builds (its base's changes folded in).
 *
 * Applying a config to a schematic (`applyRow`) is a pure function: the BOM, the netlist, the simulation, the KiCad
 * export, the layout and the release check all take the config by reading the project it returns. KiCad 9.0.8 has no
 * variants (they came after 9.0; eeschema/sch_symbol.h has only `m_DNP`, written as `(dnp yes)` by
 * sch_io_kicad_sexpr.cpp `SCH_IO_KICAD_SEXPR::saveSymbol`), so an unfitted part becomes a DNP part, and a changed
 * value a changed field. With the model entries given (`models`), each part's model is picked by the config's rule
 * (written as the part's `Zhinu.Sim.Model`, which the netlist reads, Q0020).
 *
 * Portable (D0019): no DOM, no Node.
 */
import { type BomLines, checkAddedLine } from "./bom-lines.ts";
import type { PartBinding } from "./library-stack.ts";
import type { Project, SymbolInstance } from "./model.ts";
import { refRanges } from "./bom.ts";
import { type BoughtAs, boughtAs, type BoughtStep, gathered, givesNumber, isBoughtAs, kindOfField, numberOf, type PartIdentity, type PartSaying, sameIdentity } from "./bought-as.ts";
import { ITEM_FIELD, placedCellOf } from "./system.ts";
import { siNumber } from "./sim-standins.ts";
import { entriesForPart, checksPass, type SimModelEntry } from "./sim-models.ts";
import { AUTO_STAND_IN_NOTE, LIBRARY_MODEL_FIELD, STAND_IN_FIELD, STAND_IN_NOTE_FIELD, STAND_IN_PARAMS_FIELD, STAND_IN_PINS_FIELD } from "./spice.ts";

/** v4 (2026-12-27, Q0115): lines added by hand, bought or made, nothing to buy for power. v3 (2026-12-27, Q0123): what a config's numbers were given for (`givenFor`). Written as the oldest that holds what is there. v2 (2026-12-10, Q0021): the config view (`views/config/config.jsonl`). v1 (2026-12-05, Q0007): `table.jsonl`. */
export const CELL_TABLE_SCHEMA_VERSION = 4;
export const CONFIG_SCHEMA_VERSION = CELL_TABLE_SCHEMA_VERSION;
/** The cell as drawn: the base of every config with no other (the root of the config tree). */
export const AS_DRAWN = "As drawn";
/** Build (the default) or Simulation only (Ben: "or simulation only?"). */
export type ConfigKind = "build" | "simulation";
export const CONFIG_KINDS: readonly ConfigKind[] = ["build", "simulation"];
/** Which model each part uses: an ordered list of entry levels or ids (`schematic` = the cell's own drawing), first match wins. */
export interface ConfigModels {
  rule: string[];
  /** Only entries that run in this simulator ("ngspice"). */
  mustRunIn?: string;
}

export interface CellOption {
  /** The option's id, used in rows' `choices` ("slot"). */
  id: string;
  title?: string;
  /** The placed part the option fills: a block designator ("A2") or an assembly instance alias. */
  part?: string;
  /** The cells that may fill it (cell ids); `null` = none (the slot left empty). */
  choices: (string | null)[];
}

export interface CellRowChange {
  /** Fields set on the part for this row ("Value": "22uF", "MPN": …). */
  fields?: Record<string, string>;
  /** Another library point for the part (D0206's binding): which library cell it is in this row. */
  part?: PartBinding;
  /** Another cell in its place (a cell id), or `null`: none (for a part whose replacement isn't limited to a list). */
  replace?: string | null;
  /** `true`: fitted although the config's base leaves it off, or the drawing marks it DNP (`false` is `notFitted`). */
  fitted?: boolean;
  /** The part's own config (a config of its cell: "bracket: short"). */
  config?: string;
  /** Which model or view it uses: an entry id, a level ("electrical"), or `schematic`. */
  uses?: string;
  /**
   * By field of `fields`: what the part was when the config was given that number, maker or datasheet (since v3). Written
   * by `keepGivenFor` (every `cell.setRow`), never by hand; absent: an older file. Compared by `applyRow`.
   */
  givenFor?: Record<string, GivenFor>;
}

/** What a part was when a number was given for it. */
export interface GivenFor {
  /** The cell in its place (the drawn block's own too), or the library part with its choices in words. */
  cell?: string;
  part?: string;
  /** The config of its own cell. */
  config?: string;
  value: string;
  footprint: string;
  /** What it was rated for ("voltage": "50V"), by bought-as.ts `ratingOf`. */
  ratings?: Record<string, string>;
  /** Somebody said the number is right for the part as it is here: a person, or an agent (its model), which the lists say. */
  checked?: Vouched;
  /** Who gave the number, and when: an agent's is said in the lists until a person has checked it. */
  given?: Vouched;
}
/** Who stands for a number: a person by name, an agent by its model. */
export interface Vouched { by: string; kind: "person" | "agent"; at: string }

export interface CellRow {
  /** The config's name, unique in the view ("WS-A", "low-cost"). Called `row` since Q0007. */
  row: string;
  /** What it is sold as (SKU). */
  partNumber?: string;
  title?: string;
  /** Build (absent) or Simulation only. Inherited from the base. */
  kind?: ConfigKind;
  /** The config it is based on (absent: As drawn). */
  basedOn?: string;
  /** Which model each part uses. Inherited from the base. */
  models?: ConfigModels;
  /** The cell's own parameter values (Niulang's configurations). */
  params?: Record<string, string>;
  /** Option id → the cell that fills it (a cell id) or `null` (none). An option the row leaves out: its first choice. */
  choices?: Record<string, string | null>;
  /** Designators not fitted in this row (they stay on the layout, marked DNP). */
  notFitted?: string[];
  /** Designator → what changes in this row. */
  changes?: Record<string, CellRowChange>;
  /** Anything else a row carries (lead time, price, notes); kept as written. */
  [key: string]: unknown;
}

export interface CellRowsTable extends BomLines {
  schemaVersion: number;
  options: CellOption[];
  rows: CellRow[];
  /** The default config's name (absent: the first). */
  default?: string;
}

export const emptyTable = (): CellRowsTable => ({ schemaVersion: CELL_TABLE_SCHEMA_VERSION, options: [], rows: [] });

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const strMap = (v: unknown): Record<string, string> | undefined => (isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x)])) : undefined);
const isBinding = (v: unknown): v is PartBinding => isObj(v) && typeof v.library === "string" && typeof v.cell === "string";

/** A config's own keys (v2), read into the in-memory row; everything else is kept as written. */
const V2_ROW_KEYS = new Set(["config", "row", "partNumber", "title", "kind", "basedOn", "models", "params", "parts", "choices"]);

function readModels(v: unknown): ConfigModels | undefined {
  if (!isObj(v)) return undefined;
  const rule = Array.isArray(v.rule) ? v.rule.map(String).filter((x) => x.trim()) : [];
  return { rule, ...(typeof v.mustRunIn === "string" && v.mustRunIn.trim() ? { mustRunIn: v.mustRunIn.trim() } : {}) };
}

/** Read a cell's configs: the config view (`config.jsonl`, v2) or the old `table.jsonl` (v1). Blank lines are skipped; a line that isn't JSON throws with its line number. */
export function parseCellTable(text: string, file = "config.jsonl"): CellRowsTable {
  const t = emptyTable();
  let header = false;
  let version = 1;
  const limits: Record<string, { option: string; title?: string; replace: (string | null)[] }> = {};
  const raw: Record<string, unknown>[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    let v: unknown;
    try {
      v = JSON.parse(line);
    } catch {
      throw new Error(`${file} line ${i + 1}: not JSON`);
    }
    if (!isObj(v)) throw new Error(`${file} line ${i + 1}: not an object`);
    if (v.line !== undefined && v.row === undefined && v.config === undefined) {
      const { line: id, ...rest } = v, l = checkAddedLine({ ...rest, id }, `${file} line ${i + 1}`);
      if (t.lines?.some((x) => x.id === l.id)) throw new Error(`${file} line ${i + 1}: a second added line ${l.id}`);
      (t.lines ??= []).push(l);
      return;
    }
    if (typeof v.row === "string" || typeof v.row === "number" || typeof v.config === "string" || typeof v.config === "number") {
      raw.push(v);
      return;
    }
    if (header) throw new Error(`${file} line ${i + 1}: a second header (every config needs "config")`);
    header = true;
    version = typeof v.schemaVersion === "number" ? v.schemaVersion : 1;
    if (version > CELL_TABLE_SCHEMA_VERSION) throw new Error(`${file} was written by a newer Qixi (format ${version}; this one reads up to ${CELL_TABLE_SCHEMA_VERSION}): update this one`);
    if (typeof v.default === "string" && v.default) t.default = v.default;
    if (v.got === "buy" || v.got === "make") t.got = v.got;
    else if (v.got !== undefined) throw new Error(`${file}: got is "buy" or "make"`);
    if (v.power === "none") t.power = v.power;
    else if (v.power !== undefined) throw new Error(`${file}: power is "none" or left out`);
    t.options = Array.isArray(v.options)
      ? v.options.filter(isObj).map((o) => ({
          id: String(o.id ?? ""),
          ...(typeof o.title === "string" ? { title: o.title } : {}),
          ...(typeof o.part === "string" ? { part: o.part } : {}),
          choices: Array.isArray(o.choices) ? o.choices.map((c) => (c === null ? null : String(c))) : [],
        }))
      : [];
    if (isObj(v.limits)) {
      for (const [part, l] of Object.entries(v.limits)) {
        if (!isObj(l)) continue;
        const option = typeof l.option === "string" && l.option ? l.option : part;
        limits[part] = { option, ...(typeof l.title === "string" ? { title: l.title } : {}), replace: Array.isArray(l.replace) ? l.replace.map((c) => (c === null ? null : String(c))) : [] };
        t.options.push({ id: option, ...(typeof l.title === "string" ? { title: l.title } : {}), part, choices: limits[part]!.replace });
      }
    }
  });
  for (const v of raw) {
    if (version < 2 && v.config === undefined) {
      t.rows.push({ ...v, row: String(v.row) } as CellRow);
      continue;
    }
    // v2: per-part changes → Q0007's in-memory shape.
    const r: CellRow = { row: String(v.config ?? v.row) };
    for (const [k, x] of Object.entries(v)) if (!V2_ROW_KEYS.has(k)) r[k] = x;
    if (typeof v.partNumber === "string") r.partNumber = v.partNumber;
    if (typeof v.title === "string") r.title = v.title;
    if (v.kind === "simulation" || v.kind === "build") r.kind = v.kind;
    else if (typeof v.kind === "string") r.kind = v.kind as ConfigKind; // kept, so the check can say it isn't one
    if (typeof v.basedOn === "string" && v.basedOn) r.basedOn = v.basedOn;
    const models = readModels(v.models);
    if (models) r.models = models;
    const params = strMap(v.params);
    if (params) r.params = params;
    const choices: Record<string, string | null> = isObj(v.choices) ? Object.fromEntries(Object.entries(v.choices).map(([k, c]) => [k, c === null ? null : String(c)])) : {};
    const notFitted: string[] = [];
    const changes: Record<string, CellRowChange> = {};
    for (const [ref, c] of Object.entries(isObj(v.parts) ? v.parts : {})) {
      if (!isObj(c)) continue;
      const ch: CellRowChange = {};
      if (c.fitted === false) notFitted.push(ref);
      else if (c.fitted === true) ch.fitted = true;
      const fields = strMap(c.fields);
      if (fields) ch.fields = fields;
      const marks = isObj(c.givenFor) ? Object.entries(c.givenFor).flatMap(([k, m]) => (fields?.[k] !== undefined && isObj(m) && typeof m.value === "string" && typeof m.footprint === "string" ? [[k, { ...(typeof m.cell === "string" ? { cell: m.cell } : {}), ...(typeof m.part === "string" ? { part: m.part } : {}), ...(typeof m.config === "string" ? { config: m.config } : {}), value: m.value, footprint: m.footprint, ...(strMap(m.ratings) ? { ratings: strMap(m.ratings)! } : {}), ...vouched("checked", m.checked), ...vouched("given", m.given) }] as const] : [])) : [];
      if (marks.length) ch.givenFor = Object.fromEntries(marks);
      if ("replace" in c) {
        const lim = limits[ref];
        if (c.replace === null || typeof c.replace === "string") {
          if (lim) choices[lim.option] = c.replace;
          else ch.replace = c.replace;
        } else if (isBinding(c.replace)) ch.part = c.replace;
      }
      if (typeof c.config === "string" && c.config) ch.config = c.config;
      if (typeof c.uses === "string" && c.uses) ch.uses = c.uses;
      if (Object.keys(ch).length) changes[ref] = ch;
    }
    if (Object.keys(choices).length) r.choices = choices;
    if (notFitted.length) r.notFitted = notFitted;
    if (Object.keys(changes).length) r.changes = changes;
    t.rows.push(r);
  }
  return t;
}

/** Write the config view (`config.jsonl`; v3 or v4 only when it has what v2 can't hold): the header, then one config per line, in order. */
export function cellTableText(t: CellRowsTable): string {
  const limits: Record<string, { option: string; title?: string; replace: (string | null)[] }> = {};
  const partless: CellOption[] = [];
  for (const o of t.options) {
    if (o.part && !limits[o.part]) limits[o.part] = { option: o.id, ...(o.title !== undefined ? { title: o.title } : {}), replace: o.choices };
    else partless.push(o);
  }
  const header = { kind: "config", schemaVersion: t.lines?.length || t.got || t.power || t.rows.some((r) => Object.values(r.changes ?? {}).some((c) => Object.values(c.givenFor ?? {}).some((m) => m.given))) ? 4 : t.rows.some((r) => Object.values(r.changes ?? {}).some((c) => c.givenFor)) ? 3 : 2, ...(t.default ? { default: t.default } : {}), ...(t.got ? { got: t.got } : {}), ...(t.power ? { power: t.power } : {}), ...(Object.keys(limits).length ? { limits } : {}), ...(partless.length ? { options: partless } : {}) };
  const optPart = new Map(t.options.filter((o) => o.part && limits[o.part]?.option === o.id).map((o) => [o.id, o.part!]));
  const lines = t.rows.map((r) => {
    const { row, partNumber, title, kind, basedOn, models, params, choices, notFitted, changes, ...rest } = r;
    const parts: Record<string, Record<string, unknown>> = {};
    const at = (ref: string) => (parts[ref] ??= {});
    const keepChoices: Record<string, string | null> = {};
    for (const [opt, c] of Object.entries(choices ?? {})) {
      const part = optPart.get(opt);
      if (part) at(part).replace = c;
      else keepChoices[opt] = c;
    }
    for (const ref of notFitted ?? []) at(ref).fitted = false;
    for (const [ref, c] of Object.entries(changes ?? {})) {
      if (c.fitted === true && !(notFitted ?? []).includes(ref)) at(ref).fitted = true;
      if (c.fields && Object.keys(c.fields).length) at(ref).fields = c.fields;
      if (c.givenFor && Object.keys(c.givenFor).length) at(ref).givenFor = c.givenFor;
      if (c.part) at(ref).replace = c.part;
      else if (c.replace !== undefined) at(ref).replace = c.replace;
      if (c.config) at(ref).config = c.config;
      if (c.uses) at(ref).uses = c.uses;
    }
    return JSON.stringify({
      config: row,
      ...(partNumber !== undefined ? { partNumber } : {}),
      ...(title !== undefined ? { title } : {}),
      // Build is the default, so it's left out, except over a Simulation only base: there it is what makes this one Build.
      ...(kind && (kind !== "build" || (basedOn && t.rows.some((x) => x.row === basedOn) && effectiveRow(t, basedOn).kind === "simulation")) ? { kind } : {}),
      ...(basedOn ? { basedOn } : {}),
      ...(models ? { models } : {}),
      ...(params ? { params } : {}), // kept even when empty: a Niulang configuration with no values yet is still one
      ...(Object.keys(parts).length ? { parts } : {}),
      ...(Object.keys(keepChoices).length ? { choices: keepChoices } : {}),
      ...rest,
    });
  });
  const added = (t.lines ?? []).map(({ id, ...l }) => JSON.stringify({ line: id, ...l }));
  return [JSON.stringify(header), ...lines, ...added].join("\n") + "\n";
}

/** A config's own entry (as written, its base not folded in); unknown: an error naming the configs there are. */
function rawRow(t: CellRowsTable, row: string): CellRow {
  const r = t.rows.find((x) => x.row === row);
  if (!r) throw new Error(`No config "${row}" in this cell; configs: ${t.rows.map((x) => x.row).join(", ")}`);
  return r;
}

/** The default config's name: the header's, else the first. */
export const defaultRow = (t: CellRowsTable): string | undefined => (t.default && t.rows.some((r) => r.row === t.default) ? t.default : t.rows[0]?.row);

/** The chain of bases from a config up (itself first); stops at a loop or an unknown base (the check reports both). */
export function baseChain(t: CellRowsTable, row: string): CellRow[] {
  const out: CellRow[] = [];
  const seen = new Set<string>();
  let r: CellRow | undefined = t.rows.find((x) => x.row === row);
  while (r && !seen.has(r.row)) {
    seen.add(r.row);
    out.push(r);
    r = r.basedOn ? t.rows.find((x) => x.row === r!.basedOn) : undefined;
  }
  return out;
}

/** A config as it builds: its base's (and the base's base's) changes, then its own on top. */
export function effectiveRow(t: CellRowsTable, row: string): CellRow {
  const chain = baseChain(t, row).reverse(); // As drawn's child first
  const own = chain[chain.length - 1] ?? rawRow(t, row);
  let notFitted = new Set<string>();
  const changes: Record<string, CellRowChange> = {};
  let choices: Record<string, string | null> = {};
  let params: Record<string, string> = {};
  let kind: ConfigKind | undefined;
  let models: ConfigModels | undefined;
  for (const r of chain) {
    for (const ref of r.notFitted ?? []) {
      notFitted.add(ref);
      if (changes[ref]?.fitted) {
        const { fitted: _was, ...more } = changes[ref]!;
        if (Object.keys(more).length) changes[ref] = more;
        else delete changes[ref];
      }
    }
    for (const [ref, c] of Object.entries(r.changes ?? {})) {
      if (c.fitted === true) notFitted.delete(ref);
      // `fitted: true` stays on the config: it also fits a part the drawing marks DNP.
      const { fitted, ...own } = c;
      const rest = fitted === true ? { ...own, fitted } : own;
      const prev = changes[ref] ?? {};
      const fields = c.fields || prev.fields ? { ...(prev.fields ?? {}), ...(c.fields ?? {}) } : undefined;
      // A replacement by another library point and by another cell are one choice: the later one wins.
      const merged: CellRowChange = { ...prev, ...rest, ...(fields ? { fields } : {}) };
      if (prev.givenFor) {
        const marks = { ...Object.fromEntries(Object.entries(prev.givenFor).filter(([k]) => c.fields?.[k] === undefined)), ...(c.givenFor ?? {}) };
        if (Object.keys(marks).length) merged.givenFor = marks;
        else delete merged.givenFor;
      }
      if (rest.part) delete merged.replace;
      if (rest.replace !== undefined) delete merged.part;
      if (Object.keys(merged).length) changes[ref] = merged;
    }
    choices = { ...choices, ...(r.choices ?? {}) };
    params = { ...params, ...(r.params ?? {}) };
    if (r.kind) kind = r.kind;
    if (r.models) models = r.models;
  }
  notFitted = new Set([...notFitted].filter((x) => x));
  const { notFitted: _n, changes: _c, choices: _ch, params: _p, kind: _k, models: _m, ...rest } = own;
  return {
    ...rest,
    ...(kind ? { kind } : {}),
    ...(models ? { models } : {}),
    ...(Object.keys(params).length ? { params } : {}),
    ...(Object.keys(choices).length ? { choices } : {}),
    ...(notFitted.size ? { notFitted: [...notFitted] } : {}),
    ...(Object.keys(changes).length ? { changes } : {}),
  };
}

/** The config a name picks, as it builds (its base folded in); no name: the default. Unknown: an error naming the configs there are. */
export function pickRow(t: CellRowsTable, row?: string): CellRow | undefined {
  if (!t.rows.length) {
    if (row) throw new Error(`This cell has no configs (asked for "${row}")`);
    return undefined;
  }
  const name = row === undefined || row === "" ? defaultRow(t)! : rawRow(t, row).row;
  return effectiveRow(t, name);
}

/** Each option's choice in a row (an option the row leaves out: its first choice). */
export function rowChoices(t: CellRowsTable, r: CellRow): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const o of t.options) out.set(o.id, r.choices && o.id in r.choices ? (r.choices[o.id] ?? null) : (o.choices[0] ?? null));
  return out;
}

/** Add or replace a config (by `row`); a new one goes last. Returns a new table. */
export function setRow(t: CellRowsTable, r: CellRow): CellRowsTable {
  const i = t.rows.findIndex((x) => x.row === r.row);
  const rows = [...t.rows];
  if (i >= 0) rows[i] = r;
  else rows.push(r);
  return { ...t, rows };
}

/** Of several marks that fit, a person's word first, then an agent's, which is said; last one that names nobody. */
const vouchRank = (m: GivenFor) => ([m.checked?.kind, m.given?.kind].includes("person") ? 0 : m.checked || m.given ? 1 : 2);

const vouched = (as: "checked" | "given", v: unknown) => (isObj(v) && typeof v.by === "string" && typeof v.at === "string" ? { [as]: { by: v.by, kind: v.kind === "person" ? "person" as const : "agent" as const, at: v.at } } : {});

/** Who says that a config's numbers are right for the part as it is now. */
export interface NumbersChecked extends Vouched {
  refs: readonly string[];
}

/**
 * After a config is written (`before` → `after`, its `row`): with each number, maker and datasheet it gives, what the part
 * is that it was given for, so that a later change of the part, by whichever way, shows (`applyRow`).
 *
 * A number the drawing or any config of the table has for this part already brings along what it was given for there, under
 * whichever name it is written again: writing a doubtful number once more doesn't make it sure. Only one that is new, or was
 * given for this very part, is right for the part as it is. `checked`: somebody says so of the numbers listed for these
 * designators, also of those that come from the drawing or a base (they become this config's own).
 *
 * The caller's own `givenFor` is refused where the table doesn't have it: nobody but this function says what a number was
 * given for. `p`: the drawing; without one nothing new is known.
 */
export function keepGivenFor(p: Project | undefined, before: CellRowsTable | undefined, after: CellRowsTable, row: string, opts: { checked?: NumbersChecked; given?: Vouched; cellOf?: ApplyRowOptions["cellOf"] } = {}): CellRowsTable {
  const { checked, cellOf } = opts;
  const r = after.rows.find((x) => x.row === row);
  if (!r) return after;
  const marksOf = (ref: string) => (before?.rows ?? []).flatMap((x) => Object.values(x.changes?.[ref]?.givenFor ?? {})).map((m) => JSON.stringify(m));
  for (const [ref, c] of Object.entries(r.changes ?? {})) for (const [k, m] of Object.entries(c.givenFor ?? {})) if (!marksOf(ref).includes(JSON.stringify(m))) throw new Error(`Not written: ${ref} says itself what its ${k} was given for (givenFor). Qixi keeps that; leave it out`);
  const parts = p ? applyRow(p, after, row, cellOf ? { cellOf } : {}).parts : undefined, changes: Record<string, CellRowChange> = { ...r.changes };
  const old = before?.rows.find((x) => x.row === row);
  for (const ref of checked?.refs ?? []) {
    const is = parts?.get(ref)?.is;
    // What is listed and comes from elsewhere becomes this config's own, or there would be nothing to write the check on.
    if (is && (is.say || is.unmarked || is.agents)) changes[ref] = { ...changes[ref], fields: { ...Object.fromEntries(is.numbers.filter((n) => n.state !== "out").map((n) => [n.field, n.value])), ...changes[ref]?.fields } };
  }
  const alike = (a: GivenFor, b: GivenFor) => sameIdentity(identityOf(a), identityOf(b)) && (a.part ?? "") === (b.part ?? "") && (a.cell === b.cell || (!!a.cell && !!b.cell && sameCell(a.cell, b.cell, cellOf)));
  for (const [ref, c] of Object.entries(changes)) {
    const { givenFor: _sent, ...rest } = c, part = parts?.get(ref), now = part && givenForNow(part), marks: Record<string, GivenFor> = {};
    const own = Object.entries(c.fields ?? {}).filter(([k, v]) => isBoughtAs(k) && v.trim());
    const listed = part?.is.numbers.filter((n) => n.state !== "out") ?? [];
    let first: { mark: GivenFor | undefined } | undefined;
    for (const [k, v] of own) {
      if (!givesNumber(k, v)) continue;
      const kind = kindOfField(k, v), is = (f: string, x: string) => x.trim().toUpperCase() === v.trim().toUpperCase() && kindOfField(f, x) === kind;
      const mine = old?.changes?.[ref];
      let mark: GivenFor | undefined;
      if (mine?.fields?.[k]?.trim() === v.trim()) mark = mine.givenFor?.[k];
      else {
        const there = [...(mine ? [mine] : []), ...(before?.rows ?? []).flatMap((x) => (x !== old && x.changes?.[ref] ? [x.changes[ref]!] : []))].flatMap((x) => Object.entries(x.fields ?? {}).filter(([f, y]) => is(f, y)).map(([f]) => x.givenFor?.[f]));
        if (part && Object.entries(part.drawn).some(([f, x]) => is(f, x))) there.push(givenForDrawn(part));
        const marked = there.filter((m) => m !== undefined);
        mark = !there.length ? now && { ...now, ...(opts.given ? { given: opts.given } : {}) } : (now && marked.filter((m) => alike(m, now)).sort((a, b) => vouchRank(a) - vouchRank(b))[0]) ?? marked[0];
      }
      // Whoever checked it checked what is listed; a number left out only when none of its kind is listed.
      const says = checked?.refs.includes(ref) && (listed.some((n) => is(n.field, n.value)) || !listed.some((n) => n.kind === kind));
      if (says && now && (!mark || !alike(mark, now) || (checked!.kind === "person" ? mark.checked?.kind !== "person" : !mark.checked && mark.given?.kind !== "person"))) mark = { ...now, ...(mark?.given ? { given: mark.given } : {}), checked: { by: checked!.by, kind: checked!.kind, at: checked!.at } };
      if (mark) marks[k] = mark;
      first ??= { mark };
    }
    // A maker or a datasheet goes with the number it is given with.
    for (const [k, v] of own) {
      if (givesNumber(k, v)) continue;
      const mine = old?.changes?.[ref], mark = first ? first.mark : mine?.fields?.[k]?.trim() === v.trim() ? mine.givenFor?.[k] : now;
      if (mark) {
        const { checked: _c, given: _g, ...plain } = mark;
        marks[k] = plain;
      }
    }
    changes[ref] = { ...rest, ...(Object.keys(marks).length ? { givenFor: marks } : {}) };
  }
  const { changes: _c, ...bare } = r, now = { ...bare, ...(Object.keys(changes).length ? { changes } : {}) };
  return { ...after, rows: after.rows.map((x) => (x.row === row ? now : x)) };
}

/** Two marks as `sameIdentity` compares them; their place apart. */
const identityOf = (m: GivenFor): PartIdentity => ({ place: null, ...(m.config ? { own: m.config } : {}), value: m.value, footprint: m.footprint, ...(m.ratings ? { ratings: m.ratings } : {}) });
const givenForDrawn = ({ drawn, drawnAs }: ChangedPart): GivenFor => {
  const { value, footprint, ratings } = boughtAs(drawn, []).identity;
  return { ...drawnAs, value, footprint, ...(ratings ? { ratings } : {}) };
};
const givenForNow = ({ is: { identity: i }, steps, drawnAs }: ChangedPart): GivenFor => {
  const place = [...steps].reverse().find((s) => s.place !== undefined)?.place ?? null;
  return { ...(place === null ? drawnAs : "cell" in place ? { cell: place.cell } : { part: place.part }), ...(i.own ? { config: i.own } : {}), value: i.value, footprint: i.footprint, ...(i.ratings ? { ratings: i.ratings } : {}) };
};

/** Remove a config; one another config is based on is refused (say which). */
export function removeRow(t: CellRowsTable, row: string): CellRowsTable {
  if (!t.rows.some((x) => x.row === row)) throw new Error(`No config "${row}" in this cell`);
  const children = t.rows.filter((x) => x.basedOn === row).map((x) => x.row);
  if (children.length) throw new Error(`${children.join(", ")} ${children.length === 1 ? "is" : "are"} based on "${row}": change ${children.length === 1 ? "its" : "their"} base first`);
  const { default: d, ...rest } = t;
  return { ...rest, ...(d && d !== row ? { default: d } : {}), rows: t.rows.filter((x) => x.row !== row) };
}

/** A short label for the row ("WS-A"), as the cell pill names it ("workstation · WS-A"). */
export const rowLabel = (r: CellRow) => r.row;

// ---------------------------------------------------------------------------------------------------------------------
// Checks (the release check and `zhinu kb check`).

export interface CellRowFinding {
  level: "error" | "warning";
  row?: string;
  message: string;
}

/**
 * What's wrong with a table, against the cell's designators (`refs`, every reference in the schematic) and, when
 * given, the cell ids of the knowledge base (`cellIds`, so a choice naming no cell is caught).
 */
export function checkCellTable(t: CellRowsTable, refs: ReadonlySet<string>, cellIds?: ReadonlySet<string>): CellRowFinding[] {
  const out: CellRowFinding[] = [];
  const seen = new Set<string>();
  const pns = new Map<string, string>();
  const optIds = new Set<string>();
  for (const l of t.lines ?? []) for (const v of l.variants ?? []) if (v !== AS_DRAWN && !t.rows.some((r) => r.row === v)) out.push({ level: "warning", message: `${l.name} is on the BOM of ${v}, which isn't a config of this cell` });
  for (const o of t.options) {
    if (!o.id) out.push({ level: "error", message: "an option has no id" });
    else if (optIds.has(o.id)) out.push({ level: "error", message: `option "${o.id}" is listed twice` });
    optIds.add(o.id);
    if (!o.choices.length) out.push({ level: "error", message: `option "${o.id}" has no choices` });
    if (o.part && refs.size && !refs.has(o.part)) out.push({ level: "warning", message: `option "${o.id}" fills ${o.part}, which isn't placed in the schematic` });
    if (cellIds) for (const c of o.choices) if (c !== null && !cellIds.has(c)) out.push({ level: "error", message: `option "${o.id}" offers ${c}: no cell has that id` });
  }
  if (t.default && !t.rows.some((r) => r.row === t.default)) out.push({ level: "error", message: `the default config "${t.default}" isn't one of the configs` });
  for (const r of t.rows) {
    if (r.row === AS_DRAWN) out.push({ level: "error", row: r.row, message: `"${AS_DRAWN}" is the cell itself, not a config's name` });
    if (r.kind !== undefined && !CONFIG_KINDS.includes(r.kind)) out.push({ level: "error", row: r.row, message: `config "${r.row}" has kind "${String(r.kind)}": Build ("build") or Simulation only ("simulation")` });
    if (r.kind === "simulation" && r.partNumber) out.push({ level: "warning", row: r.row, message: `config "${r.row}" is Simulation only but has a part number ${r.partNumber}: nothing is built as it` });
    if (r.basedOn) {
      const chain = baseChain(t, r.row);
      const last = chain[chain.length - 1]!;
      if (r.basedOn === r.row) out.push({ level: "error", row: r.row, message: `config "${r.row}" is based on itself` });
      else if (!t.rows.some((x) => x.row === r.basedOn)) out.push({ level: "error", row: r.row, message: `config "${r.row}" is based on "${r.basedOn}", which isn't a config` });
      else if (last.basedOn && t.rows.some((x) => x.row === last.basedOn)) out.push({ level: "error", row: r.row, message: `config "${r.row}"'s bases go round in a loop (${chain.map((x) => x.row).join(" → ")} → ${last.basedOn})` });
    }
    if (r.models && (!Array.isArray(r.models.rule) || r.models.rule.some((x) => typeof x !== "string" || !x.trim()))) out.push({ level: "error", row: r.row, message: `config "${r.row}"'s models rule must be a list of entry levels or ids` });
    if (!r.row) out.push({ level: "error", message: "a row has no id" });
    if (seen.has(r.row)) out.push({ level: "error", row: r.row, message: `row "${r.row}" is listed twice` });
    seen.add(r.row);
    if (r.partNumber) {
      const other = pns.get(r.partNumber);
      if (other) out.push({ level: "error", row: r.row, message: `part number ${r.partNumber} is also row "${other}"'s` });
      else pns.set(r.partNumber, r.row);
    }
    for (const [opt, choice] of Object.entries(r.choices ?? {})) {
      const o = t.options.find((x) => x.id === opt);
      if (!o) out.push({ level: "error", row: r.row, message: `row "${r.row}" chooses for "${opt}", which isn't an option` });
      else if (!o.choices.includes(choice)) out.push({ level: "error", row: r.row, message: `row "${r.row}" puts ${choice ?? "none"} in "${opt}", which offers ${o.choices.map((c) => c ?? "none").join(", ")}` });
    }
    for (const ref of r.notFitted ?? []) if (refs.size && !refs.has(ref)) out.push({ level: "error", row: r.row, message: `row "${r.row}" leaves ${ref} unfitted, but there is no ${ref}` });
    for (const [ref, c] of Object.entries(r.changes ?? {})) {
      if (refs.size && !refs.has(ref)) out.push({ level: "error", row: r.row, message: `row "${r.row}" changes ${ref}, but there is no ${ref}` });
      if (cellIds && typeof c.replace === "string" && !cellIds.has(c.replace)) out.push({ level: "error", row: r.row, message: `row "${r.row}" replaces ${ref} with ${c.replace}: no cell has that id` });
      if (r.notFitted?.includes(ref)) out.push({ level: "warning", row: r.row, message: `row "${r.row}" both changes ${ref} and leaves it unfitted` });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Applying a row to a schematic.

export interface ApplyRowOptions {
  /**
   * Leave unfitted parts out entirely (the netlist and the simulation: "an unfitted part is out", e10). Default:
   * keep them, marked DNP (the BOM lists them as DNP or leaves them out, the layout keeps the footprint, the KiCad
   * export writes `(dnp yes)`).
   */
  dropUnfitted?: boolean;
  /**
   * The model entries there are (Q0020): with them, each part's model is picked by the config's rule and its parts'
   * `uses` (written as the part's `Zhinu.Sim.Model`, which the netlist reads). Without them, models are left as drawn.
   */
  models?: Pick<SimModelEntry, "doc" | "text">[];
  /** Which cell a name or a path is (its id), from a host with the knowledge base: see `sameCell`. */
  cellOf?: (name: string) => string | undefined;
}

/** What a part uses in a config (the simulation's model list says the same, Q0020). */
export interface ConfigUse {
  ref: string;
  /** The entry's id (`<cell>/<entry>` or a former id), absent: none of the rule's choices was there. */
  entry?: string;
  level?: string;
  /** The rule's item that matched ("electrical"), or the part's own `uses`. */
  via?: string;
  /** Why none of the rule's choices could be used (the part then uses its default, as without a config). */
  fallback?: string;
}

/** A library part with its choices, in words: "motors/servo (size 9g)". */
const bindingWords = (b: PartBinding) => {
  const more = [...(b.package ? [b.package] : []), ...Object.entries(b.parameters ?? {}).sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, v]) => `${k} ${v}`)];
  return `${b.library}/${b.cell}${more.length ? ` (${more.join(", ")})` : ""}`;
};
/** The same library part, with the same choices. */
const sameBinding = (a: PartBinding, b: PartBinding) =>
  a.library === b.library && a.cell === b.cell && (a.package ?? "") === (b.package ?? "") &&
  JSON.stringify(Object.entries(a.parameters ?? {}).sort()) === JSON.stringify(Object.entries(b.parameters ?? {}).sort());

/**
 * Whether two names mean one cell. A block's link may be a path ("boards/card-a", "projects/x/card-a/hardware") where a
 * config has the id ("card-a"). `cellOf` (a host with the knowledge base) says which cell a name is; without it, or
 * when it knows neither, two paths are compared as they are, and a bare name with the other's folder.
 */
export function sameCell(a: string, b: string, cellOf?: (name: string) => string | undefined): boolean {
  const x = cellOf?.(a), y = cellOf?.(b);
  if (x !== undefined && y !== undefined) return x === y;
  const path = (s: string) => s.trim().replace(/\\/g, "/").replace(/\/+$/, "").replace(/\/views\/schematic$/, "").replace(/\/hardware$/, "");
  const p = path(a), q = path(b);
  if (p === q) return true;
  return p.includes("/") !== q.includes("/") && p.split("/").pop() === q.split("/").pop();
}

/** Every reference a symbol carries (one per sheet instance). */
const refsOf = (s: SymbolInstance) => new Set(s.annotations.map((a) => a.reference).concat(s.fields["Reference"] ? [s.fields["Reference"]] : []));

/** Every designator placed in a schematic (for checks). */
export function schematicRefs(p: Project): Set<string> {
  const out = new Set<string>();
  for (const d of Object.values(p.sheets)) for (const s of d.symbols) for (const r of refsOf(s)) if (r && !r.startsWith("#")) out.add(r);
  return out;
}

/** A part a config changes: as drawn, what each config does to it, and what it is then. */
export interface ChangedPart {
  drawn: Record<string, string>;
  steps: BoughtStep[];
  /** The cell the drawn part links, or the library part it is. */
  drawnAs: { cell?: string; part?: string };
  is: BoughtAs;
}

export interface AppliedRow {
  project: Project;
  row?: CellRow;
  /** What the row did, in words ("R7 not fitted", "C3 Value 22uF", "A2 ← card-b"). */
  applied: string[];
  /** A row's part in a reused sheet changes every copy of it (KiCad 9 keeps DNP and fields per symbol, not per copy). */
  warnings: string[];
  /** The model each part uses by the config's rule (only with `models`; parts with no model entries aren't listed). */
  uses: ConfigUse[];
  /** What to check before ordering: a part whose number may not be the config's part ("R1: Value 10k → 22k, but still ordered as …"). */
  numbers: string[];
  /** `numbers`, with the designators each is about. */
  sayings: PartSaying[];
  /** What matters when the config is ordered or built: `numbers`, and of the sheets used twice what the config doesn't name. */
  checks: string[];
  /** `checks` without `numbers`. */
  otherChecks: string[];
  /** Of the warnings, the changes that aren't made because another copy of the sheet has another one. */
  clashes: string[];
  /** Of `otherChecks`: numbers that are counted though no person has said they are right (an agent has, or an older file has them). */
  standing: string[];
  /** How each part the config changes came to be, and what the one rule says it is (bought-as.ts), by designator (every copy's). For a list with numbers of its own (the board's) to ask the rule again. */
  parts: Map<string, ChangedPart>;
  /** Of the warnings: another part than drawn that would still simulate as the drawn one. */
  modelWarnings: string[];
  /** Parts given their own config (nested): designator → the config of the part's cell; in a reused sheet every copy's. */
  partConfigs: Record<string, string>;
}

const usable = (e: Pick<SimModelEntry, "doc" | "text">) => !!e.doc.default && checksPass(e);
/** The best of several entries that match one rule item: the default whose checks pass, then the default, then one whose checks pass, then the first. */
const best = <E extends Pick<SimModelEntry, "doc" | "text">>(es: E[]) => es.find(usable) ?? es.find((e) => e.doc.default) ?? es.find(checksPass) ?? es[0];
/** Whether an entry answers a rule item: its entry id, its full id, its level, or `schematic` for a structural one. */
const answers = (e: Pick<SimModelEntry, "doc">, item: string) =>
  e.doc.entry === item || e.doc.id === item || (e.doc.formerIds ?? []).includes(item) || e.doc.level === item || (item === "schematic" && e.doc.level === "structural");

/**
 * The entry a part uses by a rule (Q0021): the first rule item some entry of the part answers. `mustRunIn`: only
 * entries that run there (an entry that doesn't say which simulators it runs in is taken to run anywhere).
 */
export function pickByRule<E extends Pick<SimModelEntry, "doc" | "text">>(entries: E[], rule: readonly string[], mustRunIn?: string): { entry?: E; via?: string } {
  const ok = mustRunIn ? entries.filter((e) => !e.doc.sims?.length || e.doc.sims.includes(mustRunIn)) : entries;
  for (const item of rule) {
    const hit = best(ok.filter((e) => answers(e, item)));
    if (hit) return { entry: hit, via: item };
  }
  return {};
}

/** What a cell a config names is in a part's place: the drawn one (null) or another. One named two ways (its id, its path) is still one. */
function placesOf(drawnCell: string | undefined, cellOf?: (name: string) => string | undefined): (c: string) => { cell: string } | null {
  const named: string[] = [];
  return (c) => {
    if (drawnCell && sameCell(c, drawnCell, cellOf)) return null;
    const had = named.find((x) => sameCell(x, c, cellOf));
    if (!had) named.push(c);
    return { cell: had ?? c };
  };
}

/**
 * The config of its own cell a part of an assembly is built as (`is`: whether a config's name for a part means it), by
 * the same rule as a drawn part's (`boughtAs`): what a base gave the cell that was there isn't one of the cell there now.
 */
export function ownConfig(t: CellRowsTable, row: string, is: (name: string) => boolean, drawnCell?: string, cellOf?: (name: string) => string | undefined): string | undefined {
  const placeOf = placesOf(drawnCell, cellOf), option = t.options.find((o) => o.part && is(o.part));
  const chain = baseChain(t, row).reverse().map((x) => ({ c: Object.entries(x.changes ?? {}).find(([k]) => is(k))?.[1], choice: option && x.choices?.[option.id] }));
  if (!chain.some((x) => x.c?.config)) return undefined;
  const byChange = chain.some((x) => typeof x.c?.replace === "string"), first = option && !byChange ? option.choices[0] : undefined;
  return boughtAs({}, [...(first ? [{ place: placeOf(first) }] : []), ...chain.map(({ c, choice }): BoughtStep => {
    const cell = c?.replace ?? (byChange ? undefined : choice);
    return { ...(cell ? { place: placeOf(cell) } : {}), ...(c?.config ? { own: c.config } : {}) };
  })]).identity.own;
}

/**
 * The schematic as the row builds it: unfitted parts DNP (or out, `dropUnfitted`), changed fields and bindings, each
 * option's block given the chosen cell (its `Zhinu_Item` set to the cell id) or removed (none). No row (a cell
 * without a table): the project unchanged.
 */
export function applyRow(p: Project, t: CellRowsTable | undefined, row?: string, opts: ApplyRowOptions = {}): AppliedRow {
  const r = t ? pickRow(t, row) : undefined;
  if (!t || !r) return { project: p, applied: [], warnings: [], numbers: [], sayings: [], checks: [], otherChecks: [], clashes: [], standing: [], parts: new Map(), modelWarnings: [], uses: [], partConfigs: {} };
  const applied: string[] = [];
  const warnings: string[] = [], modelWarnings: string[] = [];
  const uses: ConfigUse[] = [];
  const said: PartSaying[] = [], clashes: string[] = [], copies: string[] = [], unnamed: string[] = [], unmarked: string[] = [], agents: PartSaying[] = [], parts: AppliedRow["parts"] = new Map();
  // The config and its bases, the first base first: what a part is bought as is worked out one after the other.
  const chain = baseChain(t, r.row).reverse(), named = new Set(chain.flatMap((x) => [...(x.notFitted ?? []), ...Object.keys(x.changes ?? {})]));
  const partConfigs: Record<string, string> = {};
  const unfitted = new Set(r.notFitted ?? []);
  const changes = r.changes ?? {};
  const rule = r.models?.rule ?? [];
  const byRule = !!opts.models && (rule.length > 0 || Object.values(changes).some((c) => c.uses));
  const choices = rowChoices(t, r);
  const changed = new Set(Object.keys(changes));
  const optionOf = new Map(t.options.filter((o) => o.part).map((o) => [o.part!, o]));
  let bindings = p.libraries?.bindings;
  const sheets: Project["sheets"] = {};
  for (const [file, doc] of Object.entries(p.sheets)) {
    let touched = false;
    const symbols: SymbolInstance[] = [];
    for (const s of doc.symbols) {
      const refs = refsOf(s);
      // The first of the row's names for it; only a part in a reused sheet can have two.
      const hit = (set: { has(x: string): boolean; keys(): Iterable<string> }) => {
        const names = [...refs].filter((x) => set.has(x));
        return names.length < 2 ? names[0] : [...set.keys()].find((x) => refs.has(x));
      };
      const off = hit(unfitted);
      const ch = hit(changed);
      const opt = hit(optionOf);
      if (!off && !ch && !opt && !byRule) {
        symbols.push(s);
        continue;
      }
      if (off || ch || opt) touched = true;
      if ((off || ch || opt) && refs.size > 1 && s.annotations.length > 1) {
        copies.push([...refs].join("/"));
        if ([...refs].some((x) => !named.has(x) && x !== opt)) unnamed.push([...refs].join("/"));
      }
      let next: SymbolInstance = s;
      const names = [...new Set(s.annotations.map((a) => a.reference))].filter((x) => x && !x.startsWith("#"));
      const change = ch ? changes[ch]! : undefined;
      // Two copies of one symbol changed in two ways: only the first counts, for all of them.
      for (const x of ch ? names : []) if (x !== ch && changes[x] && changeWords(changes[x]!) !== changeWords(change!)) clashes.push(`${x} is ${ch} on another copy of the sheet: the config's change to ${ch} is used for both, and its change to ${x} isn't`);
      // What is in its place, when that isn't the drawn part (an option that picks the drawn cell replaces nothing).
      const bound = p.libraries?.bindings?.[s.uuid], byChange = !!change?.part || typeof change?.replace === "string", option = opt ? optionOf.get(opt)! : undefined;
      // The drawn cell: the block's link, or without one its Design field, or the cell its Value names.
      const linked = placedCellOf(s.fields), drawnCell = linked ?? s.fields["Value"];
      const placeOf = placesOf(drawnCell, opts.cellOf);
      const partOf = (b: PartBinding) => (bound ? sameBinding(bound, b) : s.libId === `${b.library}:${b.cell}` && !b.package && !Object.keys(b.parameters ?? {}).length) ? null : { part: bindingWords(b), value: b.parameters?.["value"] ?? b.cell };
      const drawnAs = linked ? { cell: linked } : bound ? { part: bindingWords(bound) } : {};
      // What a number was given for, in this drawing's terms: the drawn part is `null` whatever it is called.
      const givenFor = (m: GivenFor): PartIdentity => {
        const place = m.cell !== undefined ? placeOf(m.cell) : m.part !== undefined && m.part !== drawnAs.part ? { part: m.part } : null;
        const cell = place && "cell" in place ? place.cell : undefined;
        return { place: cell ?? (place as { part: string } | null)?.part ?? null, ...(m.config ? { own: m.config } : {}), value: cell ?? (place === null && s.fields["Value"] && linked && placeOf(m.value) === null ? s.fields["Value"] : m.value), footprint: m.footprint, ...(m.ratings ? { ratings: m.ratings } : {}) };
      };
      const steps: BoughtStep[] = !ch && !opt ? [] : [
        ...(option && !byChange && option.choices[0] ? [{ place: placeOf(option.choices[0]) } satisfies BoughtStep] : []),
        ...chain.map((x): BoughtStep => {
          const c = ch ? x.changes?.[ch] : undefined, choice = option && !byChange ? x.choices?.[option.id] : undefined;
          const place = c?.part ? partOf(c.part) : typeof c?.replace === "string" ? placeOf(c.replace) : choice ? placeOf(choice) : undefined;
          return { config: x.row, ...(c?.fields ? { fields: c.fields } : {}), ...(place !== undefined ? { place } : {}), ...(c?.config ? { own: c.config } : {}), ...(c?.givenFor ? { givenFor: Object.fromEntries(Object.entries(c.givenFor).map(([k, m]) => [k, givenFor(m)])), checkedBy: Object.fromEntries(Object.entries(c.givenFor).flatMap(([k, m]) => { const v = m.checked ?? m.given; return v?.kind === "agent" ? [[k, `${m.checked ? "checked" : "given"} by an agent (${v.by})`] as const] : []; })) } : {}) };
        }),
      ];
      const is = steps.some((x) => x.fields || x.place || x.own) ? boughtAs(s.fields, steps) : undefined;
      const inPlace = is?.identity.place ?? null;
      if (is) {
        next = { ...next, fields: is.fields };
        for (const x of names) parts.set(x, { drawn: s.fields, steps, drawnAs, is });
      }
      if (opt) {
        const o = optionOf.get(opt)!;
        const cell = choices.get(o.id) ?? null;
        if (cell === null) {
          applied.push(`${opt} (${o.id}) empty`);
          continue;
        }
        // The block names the chosen cell: its link (by id, Q0007) and its value (what the BOM lists).
        if (!byChange) next = { ...next, fields: { ...next.fields, [ITEM_FIELD]: cell, Value: cell } };
        applied.push(`${opt} (${o.id}) ← ${cell}`);
      }
      if (ch) {
        const c = changes[ch]!;
        if (c.fields) {
          // A base's number that this config's other part has left behind isn't one of its changes.
          for (const [k, v] of Object.entries(c.fields)) if (next.fields[k] === v || !isBoughtAs(k)) applied.push(`${ch} ${k} ${v}`);
        }
        if (c.part) {
          if (inPlace !== null) {
            // It isn't the drawn cell any more, so it doesn't link it.
            const { [ITEM_FIELD]: _i, Design: _d, ...more } = next.fields;
            next = { ...next, fields: more };
          }
          bindings = { ...(bindings ?? {}), [s.uuid]: c.part };
          applied.push(`${ch} is ${c.part.library}/${c.part.cell}`);
        } else if (c.replace !== undefined) {
          if (c.replace === null) {
            applied.push(`${ch} empty`);
            continue;
          }
          next = { ...next, fields: { ...next.fields, [ITEM_FIELD]: c.replace, Value: c.replace } };
          applied.push(`${ch} ← ${c.replace}`);
        }
        // As the rule has it: a base's config of the cell that was there isn't one of the cell that is there now.
        const own = is?.identity.own;
        if (own) {
          for (const x of new Set([ch, ...names])) partConfigs[x] = own;
          applied.push(`${ch} config ${own}`);
        }
      }
      if (off) {
        applied.push(`${off} not fitted`);
        if (opts.dropUnfitted) continue;
        next = { ...next, dnp: true };
      } else if (change?.fitted && next.dnp) {
        applied.push(`${ch} fitted`);
        next = { ...next, dnp: false };
      }
      if (byRule) {
        const ref = [...refs].find((x) => x && !x.startsWith("#"));
        const own = ref ? changes[ref]?.uses : undefined;
        const entries = ref ? entriesForPart(opts.models!, next.libId, next.fields["Value"] ?? "", next.fields) : [];
        // With no rule, only parts with their own `uses` are picked; the others keep their models, unremarked.
        if (ref && (own || (rule.length && entries.length))) {
          const want = own ? [own] : rule;
          const { entry, via } = pickByRule(entries, want, r.models?.mustRunIn);
          if (entry) {
            uses.push({ ref, entry: entry.doc.id, ...(entry.doc.level ? { level: entry.doc.level } : {}), ...(via ? { via } : {}) });
            // A KiCad entry is the part's own Sim.* fields (they win anyway); any other is picked by id. Zhinü's own
            // automatic stand-in steps aside for it (a person's or agent's stand-in doesn't).
            if (entry.doc.form !== "kicad" && next.fields[LIBRARY_MODEL_FIELD] !== entry.doc.id) {
              const f: Record<string, string> = { ...next.fields, [LIBRARY_MODEL_FIELD]: entry.doc.id };
              if (f[STAND_IN_NOTE_FIELD] === AUTO_STAND_IN_NOTE) for (const k of [STAND_IN_FIELD, STAND_IN_PARAMS_FIELD, STAND_IN_PINS_FIELD, STAND_IN_NOTE_FIELD]) delete f[k];
              next = { ...next, fields: f };
              touched = true;
            }
            if (via && via !== want[0]) applied.push(`${ref} uses ${entry.doc.level ?? entry.doc.id} (no ${want.slice(0, want.indexOf(via)).join(" or ")} entry)`);
            if (!usable(entry) && !checksPass(entry)) warnings.push(`${ref}: its ${entry.doc.level ?? ""} entry ${entry.doc.id} hasn't passed its checks`.replace("  ", " "));
          } else {
            const why = `no ${want.join(" or ")} entry${r.models?.mustRunIn ? ` that runs in ${r.models.mustRunIn}` : ""}`;
            uses.push({ ref, fallback: why });
            warnings.push(`${ref}: ${why}; it uses its default model`);
          }
        }
      }
      if (is?.say && !next.dnp) said.push({ refs: names.length ? names : [ch ?? opt!], text: is.say });
      if (is?.unmarked && !next.dnp) unmarked.push(...(names.length ? names : [ch ?? opt!]));
      if (is?.agents && !next.dnp) agents.push({ refs: names.length ? names : [ch ?? opt!], text: `its number was ${is.agents.join(" and ")}, and no person has checked it yet` });
      const mpn = is && numberOf(next.fields, "mpn"), was = numberOf(s.fields, "mpn"), otherNumber = !!mpn && !!was && mpn !== was;
      if (inPlace !== null && !next.dnp && change?.part && isPassive(s) && siNumber(s.fields["Value"] ?? "") !== undefined && siNumber(next.fields["Value"] ?? "") === undefined)
        modelWarnings.push(`${ch}: ${inPlace} is in its place, and its value isn't given, so it can't be simulated: give the config its Value (as "10k"), or the library part its \`value\``);
      if ((inPlace !== null || otherNumber) && !next.dnp && !change?.uses) {
        const old = oldModel(s, next, opts.models);
        if (old) modelWarnings.push(`${ch ?? opt}: ${inPlace !== null ? `${inPlace} is in its place` : `it is ${mpn} here`}, but ${old}: choose a model for it, or it simulates as the drawn part`);
      }
      symbols.push(next);
    }
    sheets[file] = touched ? { ...doc, symbols } : doc;
  }
  const project: Project = { ...p, sheets, ...(p.libraries && bindings !== p.libraries.bindings ? { libraries: { ...p.libraries, bindings: bindings! } } : {}) };
  const sayings = gathered(said), numbers = sayings.map((x) => `${refRanges(x.refs)}: ${x.text}`);
  const everyCopy = (list: string[]) => (list.length ? [`${list.slice(0, 6).join(", ")}${list.length > 6 ? ` and ${list.length - 6} more` : ""}: in a sheet used more than once; the config changes every copy`] : []);
  const older = [...new Set(unmarked)].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const standing = [...gathered(agents).map((x) => `${refRanges(x.refs)}: ${x.text}`), ...(older.length ? [`${refRanges(older)}: the config doesn't say which part ${older.length > 1 ? "their numbers were" : "its number was"} given for (an older config, or written into the file by hand), so whether ${older.length > 1 ? "they still fit" : "it still fits"} can't be told: check ${older.length > 1 ? "them" : "it"} once`] : [])];
  const otherChecks = [...clashes, ...everyCopy(unnamed), ...standing];
  return {
    project, row: r, applied, warnings: [...everyCopy(copies), ...clashes, ...warnings, ...modelWarnings], modelWarnings, numbers, sayings, checks: [...numbers, ...otherChecks], otherChecks, clashes, standing,
    parts, uses, partConfigs,
  };
}

/** A change without what its numbers were given for: two copies of a part with the same change have one change. */
const changeWords = ({ givenFor: _g, ...c }: CellRowChange) => JSON.stringify(c);

/** A resistor, coil or capacitor that is simulated by its value alone. */
const isPassive = (s: SymbolInstance) => /^[RLC]$/i.test(s.fields["Sim.Device"]?.trim() || (/^Device:([RLC])(?:_|$)/.exec(s.libId)?.[1] ?? ""));

/** How a part that is another one in a config still gets the drawn part's simulation model, in words; undefined when it doesn't. */
function oldModel(drawn: SymbolInstance, now: SymbolInstance, models?: Pick<SimModelEntry, "doc" | "text">[]): string | undefined {
  const picked = now.fields[LIBRARY_MODEL_FIELD]?.trim();
  if (picked) return picked === drawn.fields[LIBRARY_MODEL_FIELD]?.trim() ? `the model picked for the drawn part (${picked}) is still picked` : undefined;
  if (!models) return undefined;
  const of = (s: SymbolInstance) => entriesForPart(models, s.libId, s.fields["Value"] ?? "", s.fields);
  const before = new Set(of(drawn)), kept = of(now).find((m) => before.has(m));
  return kept ? `its value or symbol still finds the drawn part's model ${kept.doc.id}` : undefined;
}

/** Designators a row leaves unfitted, as a set (the layout marks their footprints). */
export const unfittedRefs = (t: CellRowsTable | undefined, row?: string): Set<string> => new Set((t ? pickRow(t, row)?.notFitted : undefined) ?? []);

/** A table in words: options, then one line per row. */
export function cellTableSummary(cell: string, t: CellRowsTable | null): string {
  if (!t || (!t.rows.length && !t.options.length)) return `${cell} has no configs (no options, SKUs or variants): it is built one way, as drawn.`;
  const lines = [`${cell}: ${t.rows.length} config${t.rows.length === 1 ? "" : "s"} in its config view (BOM & configs; the default is ${defaultRow(t) ?? "none"}).`];
  for (const o of t.options) lines.push(`Option ${o.id}${o.title ? ` "${o.title}"` : ""}${o.part ? ` fills ${o.part}` : ""}: ${o.choices.map((c) => c ?? "none").join(" | ")}`);
  for (const r of t.rows) {
    const bits = [
      r.kind === "simulation" ? "Simulation only" : "",
      r.basedOn ? `based on ${r.basedOn}` : "",
      r.partNumber ? `part number ${r.partNumber}` : "",
      r.title ? `"${r.title}"` : "",
      r.models ? `models ${r.models.rule.join(" › ")}${r.models.mustRunIn ? `, must run in ${r.models.mustRunIn}` : ""}` : "",
      ...Object.entries(r.params ?? {}).map(([k, v]) => `${k} = ${v}`),
      ...Object.entries(r.choices ?? {}).map(([k, v]) => `${k} = ${v ?? "none"}`),
      r.notFitted?.length ? `not fitted ${refRanges([...r.notFitted].sort())}` : "",
      ...Object.entries(r.changes ?? {}).map(([ref, c]) => `${ref} ${[c.fitted ? "fitted" : "", ...Object.entries(c.fields ?? {}).map(([k, v]) => `${k}=${v}`), c.part ? `is ${c.part.library}/${c.part.cell}` : "", c.replace !== undefined ? `← ${c.replace ?? "none"}` : "", c.config ? `config ${c.config}` : "", c.uses ? `uses ${c.uses}` : ""].filter(Boolean).join(", ")}`),
    ].filter(Boolean);
    lines.push(`- ${r.row}${bits.length ? `: ${bits.join("; ")}` : ""}`);
  }
  return lines.join("\n");
}

/**
 * Inputs that know about each other (batch 18 item 3, Zhinü D0382; Ben, 2026-11-28: "using the top two
 * selections for size and length, it is possible to get invalid input / maybe better to have a matrix table").
 *
 * - **Order leads.** The pickable inputs (table columns in the table's column order, then choices in the
 *   cell's order) are read left to right: an input's options are greyed only by the inputs **before** it
 *   (a size greys the lengths it doesn't come in; a length never greys a size). That way a click on an earlier
 *   input always does what it says, and only later inputs move.
 * - **Settle.** After a change, the changed input, if greyed, moves to its nearest valid option, and each later
 *   input that is no longer valid moves to its nearest valid one; each move is said in words ("M6 comes from 8
 *   to 60: length moved to 8"). Nothing is left on a combination that doesn't exist.
 * - **Ranges follow the others.** A range's bounds given the other inputs and the constraints (`rangeGiven`),
 *   found by sampling the range on a log scale and narrowing each edge.
 * - **Matrix.** A table with exactly two input columns as a grid (`tableMatrix`): one axis per column, a cell
 *   per combination, the row (and its MPN) where one exists.
 *
 * Portable (D0019); the library view (packages/workbench CellFunction.tsx) draws these, in both apps.
 */
import { evalConstraint } from "./cell-domain.ts";
import { parseValue } from "./debug-sim.ts";
import { type CellTableRow, type LibraryCell, parameterType } from "./library.ts";

type Cell = Pick<LibraryCell, "parameters" | "constraints" | "table">;

export interface InputOption {
  value: string;
  /** Possible with the inputs before this one. */
  ok: boolean;
  /** Why not, in words ("M6 comes from 8 to 60"). */
  why?: string;
}

const plain = (v: string) => /^[-+]?\d*\.?\d+$/.test(v.trim().replace(/\s*mm$/, "")) ? Number(v.trim().replace(/\s*mm$/, "")) : undefined;
const sameText = (a: string | undefined, b: string | undefined) => a !== undefined && b !== undefined && (a.trim().toLowerCase() === b.trim().toLowerCase() || (parseValue(a) !== undefined && parseValue(a) === parseValue(b)));

/** The inputs a person picks from a list, in the order they lead: table columns (table order), then choices. */
export function pickOrder(cell: Cell): string[] {
  const p = cell.parameters;
  const table = (cell.table?.columns ?? []).filter((k) => p[k] && !p[k]!.fixed && parameterType(p[k]!) === "table");
  const choices = Object.keys(p).filter((k) => !p[k]!.fixed && parameterType(p[k]!) === "choice" && !table.includes(k));
  return [...table, ...choices];
}

/** Every value an input can take, in the cell's order (choices as written; a table column by first row, numbers sorted). */
export function optionValues(cell: Cell, name: string): string[] {
  const def = cell.parameters[name];
  if (!def) return [];
  if (parameterType(def) === "choice") return def.choices ?? [];
  const col = [...new Set((cell.table?.rows ?? []).map((r) => r.values[name]).filter((x): x is string => x !== undefined))];
  return col.every((v) => plain(v) !== undefined) ? col.sort((a, b) => plain(a)! - plain(b)!) : col;
}

/** The constraints that hold (or can't be told yet) for these values; names not given make a constraint unknown, not failed. */
const constraintsHold = (cell: Cell, values: Record<string, string>) => (cell.constraints ?? []).every((c) => evalConstraint(c.expr, values).ok !== false);

/** Whether `name = value` is possible with only the given earlier inputs. */
function possible(cell: Cell, name: string, value: string, earlier: Record<string, string>): boolean {
  const def = cell.parameters[name]!;
  if (parameterType(def) === "table") {
    const keys = Object.keys(earlier).filter((k) => cell.table?.columns.includes(k));
    if (!(cell.table?.rows ?? []).some((r) => sameText(r.values[name], value) && keys.every((k) => sameText(r.values[k], earlier[k])))) return false;
  }
  return constraintsHold(cell, { ...earlier, [name]: value });
}

/** "M6 comes from 8 to 60" / "M6 comes in 8, 10, 12": what the earlier inputs allow for this one. */
function allowedWords(cell: Cell, name: string, earlier: Record<string, string>): string {
  const all = optionValues(cell, name);
  const okWith = (e: Record<string, string>) => all.filter((v) => possible(cell, name, v, e)).join("\u0000");
  const ok = all.filter((v) => possible(cell, name, v, earlier));
  // Name only the earlier inputs that make a difference ("stainless A2 comes in A2-70", not "M3 10 stainless A2 …").
  const here = okWith(earlier);
  const matters = Object.keys(earlier).filter((k) => { const e = { ...earlier }; delete e[k]; return okWith(e) !== here; });
  const lead = (matters.length ? matters : Object.keys(earlier)).map((k) => earlier[k]).join(" ") || "This part";
  if (!ok.length) return `${lead} has no ${label(cell, name)}`;
  const nums = ok.map(plain);
  if (ok.length > 3 && nums.every((n) => n !== undefined)) return `${lead} comes from ${ok[0]} to ${ok.at(-1)}`;
  return `${lead} comes in ${ok.join(", ")}`;
}

const label = (cell: Cell, name: string) => (cell.parameters[name]?.description ?? name).toLowerCase();

/** The earlier inputs of `name` in pick order, with their values. */
function earlierOf(cell: Cell, name: string, values: Record<string, string>): Record<string, string> {
  const order = pickOrder(cell);
  const out: Record<string, string> = {};
  for (const k of order.slice(0, Math.max(0, order.indexOf(name)))) if (values[k] !== undefined) out[k] = values[k]!;
  return out;
}

/** Each pickable input's options, each possible or not given the inputs before it. */
export function inputOptions(cell: Cell, values: Record<string, string>): Record<string, InputOption[]> {
  const out: Record<string, InputOption[]> = {};
  for (const name of pickOrder(cell)) {
    const earlier = earlierOf(cell, name, values);
    let why: string | undefined;
    out[name] = optionValues(cell, name).map((v) => {
      if (possible(cell, name, v, earlier)) return { value: v, ok: true };
      why ??= allowedWords(cell, name, earlier);
      return { value: v, ok: false, why };
    });
  }
  return out;
}

/** The nearest possible option to `want`: by number when both are numbers, else by place in the list. */
function nearest(options: string[], ok: (v: string) => boolean, want: string | undefined): string | undefined {
  const good = options.filter(ok);
  if (!good.length || want === undefined) return good[0];
  const w = plain(want);
  if (w !== undefined && good.every((g) => plain(g) !== undefined)) return good.reduce((a, b) => (Math.abs(plain(b)! - w) < Math.abs(plain(a)! - w) ? b : a));
  const at = Math.max(0, options.findIndex((o) => sameText(o, want)));
  return good.reduce((a, b) => (Math.abs(options.indexOf(b) - at) < Math.abs(options.indexOf(a) - at) ? b : a));
}

export interface Settled {
  values: Record<string, string>;
  /** What moved and why, in words, one line each ("M6 comes from 8 to 60: length moved to 8"). */
  moved: { name: string; from: string; to: string; why: string }[];
}

/**
 * After `changed` was set (in `values`), move the inputs that make a combination that doesn't exist: the
 * changed one itself if the earlier ones don't allow it, then each later one that is no longer possible.
 */
export function settleInputs(cell: Cell, values: Record<string, string>, changed: string): Settled {
  const order = pickOrder(cell);
  const v = { ...values };
  const moved: Settled["moved"] = [];
  const start = order.indexOf(changed);
  if (start < 0) return { values: v, moved };
  for (const name of order.slice(start)) {
    const cur = v[name];
    if (cur === undefined) continue;
    const earlier = earlierOf(cell, name, v);
    if (possible(cell, name, cur, earlier)) continue;
    const to = nearest(optionValues(cell, name), (x) => possible(cell, name, x, earlier), cur);
    if (to === undefined || sameText(to, cur)) continue;
    moved.push({ name, from: cur, to, why: `${allowedWords(cell, name, earlier)}: ${label(cell, name)} moved to ${to}` });
    v[name] = to;
  }
  return { values: v, moved };
}

/**
 * A range input's bounds given the other inputs and the constraints (numbers; undefined = no constraint names
 * it, so the parameter's own min / max stand). Sampled on a log scale (positive ranges) or linearly, then each
 * edge narrowed by bisection. FITTED: a constraint that allows two separate spans reads as one from the lowest
 * to the highest allowed value.
 */
export function rangeGiven(cell: Cell, name: string, values: Record<string, string>): { min: number; max: number } | { none: true } | undefined {
  const def = cell.parameters[name];
  if (!def || parameterType(def) !== "range") return undefined;
  const cons = (cell.constraints ?? []).filter((c) => new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(c.expr));
  if (!cons.length) return undefined;
  const lo = def.min !== undefined ? parseValue(def.min) : undefined, hi = def.max !== undefined ? parseValue(def.max) : undefined;
  if (lo === undefined || hi === undefined || !(hi > lo)) return undefined;
  const others = { ...values };
  delete others[name];
  const ok = (x: number) => cons.every((c) => evalConstraint(c.expr, { ...others, [name]: String(x) }, { anySeries: true }).ok !== false);
  const log = lo > 0;
  const at = (t: number) => (log ? lo * Math.pow(hi / lo, t) : lo + (hi - lo) * t);
  const N = 240;
  let first = -1, last = -1;
  for (let i = 0; i <= N; i++) if (ok(at(i / N))) { if (first < 0) first = i; last = i; }
  if (first < 0) return { none: true };
  const edge = (inside: number, outside: number) => {
    let a = inside, b = outside;
    for (let k = 0; k < 40; k++) { const m = (a + b) / 2; if (ok(at(m))) a = m; else b = m; }
    return at(a);
  };
  const min = first === 0 ? lo : edge(first / N, (first - 1) / N);
  const max = last === N ? hi : edge(last / N, (last + 1) / N);
  return { min, max };
}

export interface TableMatrix {
  /** The two input columns: `rows` down the side, `cols` across the top (the table's column order). */
  rows: string;
  cols: string;
  rowValues: string[];
  colValues: string[];
  /** The table row for a combination, or undefined (a hole: that combination doesn't exist). */
  at(r: string, c: string): CellTableRow | undefined;
}

/** A table with exactly two input columns as a grid; undefined for any other table. */
export function tableMatrix(cell: Cell): TableMatrix | undefined {
  const cols = (cell.table?.columns ?? []).filter((k) => cell.parameters[k] && parameterType(cell.parameters[k]!) === "table" && !cell.parameters[k]!.fixed);
  if (cols.length !== 2 || !cell.table?.rows.length) return undefined;
  const [a, b] = cols as [string, string];
  const map = new Map<string, CellTableRow>();
  for (const r of cell.table.rows) if (r.values[a] !== undefined && r.values[b] !== undefined) map.set(`${r.values[a]}\u0000${r.values[b]}`, r);
  return { rows: a, cols: b, rowValues: optionValues(cell, a), colValues: optionValues(cell, b), at: (r, c) => map.get(`${r}\u0000${c}`) };
}

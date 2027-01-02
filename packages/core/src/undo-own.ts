/**
 * Undo your own changes (D0362): reverting one transaction out of order, by object, not by patch.
 *
 * immer's patches address arrays by index (`sheets.x.symbols.3`, `length`), so a transaction's
 * undo patches are only right while nothing came after it. Here a transaction is reverted by
 * comparing the design just before and just after it (rebuilt from the log), keyed by object:
 * arrays of objects are keyed by `uuid` (or, with none, by their content: junctions, no-connects),
 * records by key, anything else is a value. Each place the transaction changed goes back to its
 * before-value if it still holds the after-value; if someone changed it since, that's a conflict
 * and the later transaction that changed it is named.
 *
 * Provenance follows its object quietly: it never makes a conflict (two people both touching R1's
 * provenance is not a reason to refuse).
 *
 * One more dependency the values can't see: a later wire or label by someone else that ends on a
 * pin of a part this undo removes or moves ("Claude has since wired R3").
 *
 * Portable (D0019).
 */
import { applyPatches, type Draft } from "immer";
import type { Transaction } from "./engine.ts";
import type { Point, Project, SheetDoc, SymbolInstance } from "./model.ts";
import { pinPoints } from "./junctions.ts";
import { defaultLibraries } from "./library-stack.ts";

/** One step of a path: a property name, or the element of a keyed array with this key. */
export type Seg = string | { key: string };
export interface Unit {
  path: Seg[];
  before: unknown;
  after: unknown;
  /** For an element of a keyed array: the keys of its neighbours before (to put it back in place). */
  prev?: string[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return a.length === bb.length && a.every((x, i) => equal(x, bb[i]));
  }
  const ao = a as Record<string, unknown>, bo = b as Record<string, unknown>;
  const ak = Object.keys(ao).filter((k) => ao[k] !== undefined), bk = Object.keys(bo).filter((k) => bo[k] !== undefined);
  return ak.length === bk.length && ak.every((k) => equal(ao[k], bo[k]));
}

const keyOf = (x: unknown): string => (isObj(x) && typeof x.uuid === "string" ? `u:${x.uuid}` : `j:${JSON.stringify(x)}`);

/** Keys of an array of objects, or null when it isn't one (or two elements share a key). */
function keys(arr: unknown[]): string[] | null {
  if (!arr.every(isObj)) return null;
  const ks = arr.map(keyOf);
  return new Set(ks).size === ks.length ? ks : null;
}

/** The places that differ between two versions of the design, by object. */
export function diff(before: unknown, after: unknown, path: Seg[] = [], out: Unit[] = []): Unit[] {
  if (before === after || equal(before, after)) return out;
  if (isObj(before) && isObj(after)) {
    for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) diff(before[k], after[k], [...path, k], out);
    return out;
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    const kb = keys(before), ka = keys(after);
    if (kb && ka) {
      // A reorder (the library stack's Move up): keys alone can't see it, so the whole array is the place that
      // changed (batch-16 merge fix: undoing a reorder did nothing).
      const common = new Set(kb.filter((k) => ka.includes(k)));
      const ob = kb.filter((k) => common.has(k)), oa = ka.filter((k) => common.has(k));
      if (ob.some((k, i) => k !== oa[i])) { out.push({ path, before, after }); return out; }
      const bm = new Map(kb.map((k, i) => [k, before[i]])), am = new Map(ka.map((k, i) => [k, after[i]]));
      for (const k of new Set([...kb, ...ka])) {
        const b = bm.get(k), a = am.get(k), p = [...path, { key: k }];
        if (b !== undefined && a !== undefined) diff(b, a, p, out);
        else if (b !== undefined) out.push({ path: p, before: b, after: undefined, prev: kb.slice(0, kb.indexOf(k)).reverse() });
        else out.push({ path: p, before: undefined, after: a });
      }
      return out;
    }
  }
  out.push({ path, before, after });
  return out;
}

function step(v: unknown, s: Seg): unknown {
  if (typeof s === "string") return isObj(v) ? v[s] : undefined;
  return Array.isArray(v) ? v.find((x) => keyOf(x) === s.key) : undefined;
}

export function get(root: unknown, path: Seg[]): unknown {
  let v = root;
  for (const s of path) v = step(v, s);
  return v;
}

const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

/** Put `value` at `path` (undefined removes it). False when the place it belongs to is gone. */
export function put(root: unknown, path: Seg[], value: unknown, prev?: string[]): boolean {
  const parent = get(root, path.slice(0, -1));
  const last = path[path.length - 1]!;
  if (typeof last === "string") {
    if (!isObj(parent)) return value === undefined;
    if (value === undefined) delete parent[last];
    else parent[last] = clone(value);
    return true;
  }
  if (!Array.isArray(parent)) return value === undefined;
  const at = parent.findIndex((x) => keyOf(x) === last.key);
  if (value === undefined) {
    if (at >= 0) parent.splice(at, 1);
    return true;
  }
  if (at >= 0) parent[at] = clone(value);
  else {
    // Back after the nearest neighbour that is still there (else first).
    const after = (prev ?? []).map((k) => parent.findIndex((x) => keyOf(x) === k)).find((i) => i >= 0);
    parent.splice(after === undefined ? 0 : after + 1, 0, clone(value));
  }
  return true;
}

const segText = (s: Seg) => (typeof s === "string" ? s : s.key);
/** True when one path is the other or inside it. */
export const overlaps = (a: Seg[], b: Seg[]) => {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (segText(a[i]!) !== segText(b[i]!)) return false;
  return true;
};

/**
 * The design after each transaction from `from - 1` on, rebuilt backwards from `current` with the
 * log's undo patches (each transaction's patches are exact for the state right before it).
 * `at(k)`: the design after transaction k (k = from - 1 … last).
 */
export function snapshots(log: readonly Transaction[], current: Project, from: number): (k: number) => Project {
  const last = log.length;
  const states = new Map<number, Project>([[last, current]]);
  let s = current;
  for (let k = last; k >= from; k--) {
    s = applyPatches(s, log[k - 1]!.inversePatches);
    states.set(k - 1, s);
  }
  return (k) => {
    const v = states.get(k);
    if (!v) throw new Error(`no snapshot ${k}`);
    return v;
  };
}

/** A part whose place this transaction set (created, removed or moved). */
function movedSymbols(units: Unit[]): { sheet: string; key: string }[] {
  const out: { sheet: string; key: string }[] = [];
  for (const u of units) {
    const [a, sheet, list, el, field] = u.path;
    if (a !== "sheets" || typeof sheet !== "string" || list !== "symbols" || typeof el !== "object") continue;
    if (field === undefined || ["at", "rotation", "mirror", "libId", "unit", "bodyStyle"].includes(field as string)) out.push({ sheet, key: el.key });
  }
  return out;
}

const near = (p: Point, q: Point) => Math.abs(p.x - q.x) < 1e-6 && Math.abs(p.y - q.y) < 1e-6;

/** Pin points of these parts in one version of the design. */
function pinsOf(state: Project, parts: { sheet: string; key: string }[]): Map<string, Point[]> {
  const out = new Map<string, Point[]>();
  for (const p of parts) {
    const doc = state.sheets[p.sheet];
    const sym = doc?.symbols.find((s) => keyOf(s) === p.key);
    if (!doc || !sym) continue;
    out.set(p.sheet, [...(out.get(p.sheet) ?? []), ...pinPoints({ ...doc, symbols: [sym], sheets: [] } as SheetDoc)]);
  }
  return out;
}

/** Ends of wires and labels a transaction added or moved, by sheet. */
function endsAdded(units: Unit[]): { sheet: string; at: Point; unit: Unit }[] {
  const out: { sheet: string; at: Point; unit: Unit }[] = [];
  for (const u of units) {
    const [a, sheet, list, el] = u.path;
    if (a !== "sheets" || typeof sheet !== "string" || typeof el !== "object") continue;
    const now = u.path.length === 4 ? u.after : undefined;
    if (list === "wires" || list === "buses") {
      const w = (now ?? null) as { a?: Point; b?: Point } | null;
      if (w?.a) out.push({ sheet, at: w.a, unit: u });
      if (w?.b) out.push({ sheet, at: w.b, unit: u });
    } else if (list === "labels") {
      const l = (now ?? null) as { at?: Point } | null;
      if (l?.at) out.push({ sheet, at: l.at, unit: u });
    }
  }
  return out;
}

export interface Revert {
  /** The transaction reverted. */
  seq: number;
  units: Unit[];
}

export interface Blame {
  /** Later transactions whose changes this revert would break, newest first. */
  seqs: number[];
}

/** The table as a part's first line made it: the default one, with that line, its footprint or its numbers to check. */
function broughtTable(v: unknown): v is Record<string, unknown> {
  return isObj(v) && [v.bindings, v.footprints, v.orderFor].some((x) => isObj(x) && Object.keys(x).length > 0) && equal({ ...v, bindings: {}, footprints: undefined, orderFor: undefined }, { ...defaultLibraries(), footprints: undefined, orderFor: undefined });
}

/**
 * What a first placement brings along and later ones use too (Qixi Q0210): the cell's library table goes back as this
 * part's line in it, once others have theirs there (a table whose stack or style was chosen is that choice, and goes back
 * whole or is refused), and a symbol stays in the sheet while another part is drawn with it.
 */
function shared(units: Unit[], current: Project): Unit[] {
  return units.flatMap((u) => {
    const [a, sheet] = u.path;
    if (a === "libraries" && u.path.length === 1 && u.before === undefined && broughtTable(u.after) && current.libraries && !equal(current.libraries, u.after)) return diff({ ...u.after, bindings: {}, ...(u.after.orderFor ? { orderFor: {} } : {}) }, u.after, u.path);
    // The first number to check brought the list along; others may have theirs in it by now.
    if (a === "libraries" && sheet === "orderFor" && u.path.length === 2 && u.before === undefined && isObj(u.after)) return diff({}, u.after, u.path);
    // A footprint the placing brought stays: another part may have it by now, and one nobody uses does nothing (D0556).
    if (a === "libraries" && sheet === "footprints" && u.before === undefined) return [];
    if (a !== "sheets" || typeof sheet !== "string" || u.before !== undefined || u.path.at(-2) !== "libSymbols") return [u];
    const id = u.path.at(-1), going = new Set(units.flatMap((x) => (x.path.length === 4 && x.path[1] === sheet && x.path[2] === "symbols" && x.after !== undefined && x.before === undefined ? [segText(x.path[3]!)] : [])));
    return current.sheets[sheet]?.symbols.some((s) => s.libId === id && !going.has(keyOf(s))) ? [] : [u];
  });
}

/**
 * A power symbol's net name steps aside by itself when somebody's wire covers it (D0584): nobody's work, so it never
 * stands in the way of an undo. With the symbol back where it stood, its texts go back as they were with it; when
 * somebody else has moved it, they stay by it.
 */
function steppedAside(units: Unit[], at: (k: number) => Project, seq: number, current: Project): Unit[] {
  const pose = (s: SymbolInstance) => `${s.at.x},${s.at.y},${s.rotation},${s.mirror}`;
  const symbol = (p: Project, u: Unit): SymbolInstance | undefined => {
    const [, sheet, , el] = u.path, doc = p.sheets[sheet as string], s = doc?.symbols.find((x) => keyOf(x) === segText(el!));
    return s && doc?.libSymbols[s.libId]?.power !== "none" && s.fieldsAutoplaced ? s : undefined;
  };
  const done = new Set<string>();
  return units.flatMap((u) => {
    if (u.path[0] !== "sheets" || u.path[2] !== "symbols" || typeof u.path[3] !== "object" || u.after === undefined) return [u];
    const whole = u.path.length === 4;
    if (!whole && u.path[4] !== "fieldStyles") return [u];
    const now = symbol(current, u), then = symbol(at(seq), u);
    if (!now || !then || equal(now.fieldStyles, then.fieldStyles)) return [u];
    if (whole) return equal({ ...now, fieldStyles: then.fieldStyles }, then) ? [{ ...u, after: now }] : [u];
    const was = symbol(at(seq - 1), u), key = u.path[3].key;
    if (!was) return [u];
    const moves = pose(was) !== pose(then);
    if (moves && pose(now) !== pose(then)) return [u]; // moved by both: the move itself is in the way
    if (done.has(key)) return [];
    done.add(key);
    return !moves && pose(now) !== pose(was) ? [] : [{ path: u.path.slice(0, 5), before: was.fieldStyles, after: now.fieldStyles }];
  });
}

/**
 * What reverting transaction `seq` needs: its units, and the later transactions it collides with
 * (their changes sit on places it changed, or their wires end on pins it moves).
 */
export function plan(log: readonly Transaction[], at: (k: number) => Project, seq: number, current: Project): { units: Unit[]; blame: number[] } {
  const units = steppedAside(shared(diff(at(seq - 1), at(seq)), current), at, seq, current);
  const blame = new Set<number>();
  const later = (k: number) => diff(at(k - 1), at(k));
  const laterUnits = new Map<number, Unit[]>();
  const unitsOf = (k: number) => {
    let u = laterUnits.get(k);
    if (!u) laterUnits.set(k, (u = later(k)));
    return u;
  };
  for (const u of units) {
    if (u.path[0] === "provenance") continue;
    if (equal(get(current, u.path), u.after)) continue;
    // Changed since: the newest later transaction that touched this place.
    for (let k = log.length; k > seq; k--) {
      if (unitsOf(k).some((v) => v.path[0] !== "provenance" && overlaps(v.path, u.path))) { blame.add(k); break; }
    }
  }
  const moved = movedSymbols(units);
  if (moved.length) {
    const pins = pinsOf(at(seq), moved);
    for (let k = seq + 1; k <= log.length; k++) {
      if (log[k - 1]!.kind === "import") continue;
      // A wire or label that ends on one of those pins, and is still there as it was.
      const hit = endsAdded(unitsOf(k)).some((e) => (pins.get(e.sheet) ?? []).some((p) => near(p, e.at)) && equal(get(current, e.unit.path), e.unit.after));
      if (hit) blame.add(k);
    }
  }
  return { units, blame: [...blame].sort((a, b) => b - a) };
}

/**
 * Put the units' before-values into the draft. Provenance goes back only where it is still as the
 * transaction left it (or the object it describes is going away); with `force`, everything goes back.
 */
export function applyRevert(draft: Draft<Project>, units: Unit[], force: boolean): void {
  for (const u of units) {
    const still = equal(get(draft, u.path), u.after);
    if (u.path[0] === "provenance" && !still && !force && u.before !== undefined) continue;
    put(draft, u.path, u.before, u.prev);
  }
}

/**
 * What a cell needs that no view of it holds (Qixi Q0115): lines added to its BOM by hand (a battery, jumper wires, glue,
 * the phone app that controls it), whether it is bought or made when that was corrected, and that nothing need be bought
 * to power it. They are part of what the product is, so they are in the design: in the cell's config view, which says
 * what each variant is made of (`views/config/config.jsonl`, v3; the format is told in cell-table.ts).
 *
 * Portable (D0019): no DOM, no Node.
 */
export type AddedKind = "buy" | "make" | "program";
export const ADDED_KINDS: readonly AddedKind[] = ["buy", "make", "program"];

/** A line of a cell's BOM that a person or an agent added. */
export interface AddedLine {
  /** In the file `line`: the same as long as the line is there. */
  id: string;
  name: string;
  /** How many in each of this cell. */
  qty: number;
  kind: AddedKind;
  maker?: string;
  /** The maker's number. */
  mpn?: string;
  version?: string;
  /** A web page: http or https. */
  link?: string;
  note?: string;
  /** The variants that have it, by name; absent: all of them. */
  variants?: string[];
  /** It powers the cell: what a source of the simulation stands for. */
  powers?: true;
  /** Who wrote it last, with which model, and when: set by the server. */
  by?: string;
  model?: string;
  at?: string;
}

/** A change of these: only what is named. A line without an `id` is a new one. */
export interface BomLinesChange {
  set?: (Omit<AddedLine, "id" | "by" | "model" | "at"> & { id?: string })[];
  remove?: string[];
  /** Whether the cell is bought or made; null: worked out again. */
  got?: "buy" | "make" | null;
  /** "none": nothing need be bought to power it; null: ask again. */
  power?: "none" | null;
  /** By line: its `at` when it was read. A line that was changed since isn't changed or removed. */
  was?: Record<string, string>;
}
export interface BomLines {
  lines?: AddedLine[];
  got?: "buy" | "make";
  power?: "none";
}

const TEXTS = { name: 200, maker: 200, mpn: 200, version: 100, link: 2000, note: 2000, by: 200, model: 200, at: 40 } as const;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A line as it may be kept; throws in words about anything that isn't understood, so that nothing is dropped unseen. */
export function checkAddedLine(v: unknown, where = "A line"): AddedLine {
  if (!isObj(v)) throw new Error(`${where} isn't one`);
  const bad = (why: string) => new Error(`${where}${typeof v.name === "string" && v.name ? ` (${v.name.slice(0, 60)})` : ""}: ${why}`);
  const known = new Set(["id", "qty", "kind", "variants", "powers", ...Object.keys(TEXTS)]);
  const other = Object.keys(v).find((k) => !known.has(k));
  if (other) throw bad(`"${other.slice(0, 40)}" isn't understood`);
  if (typeof v.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(v.id)) throw bad("it needs an id of small letters, digits and -");
  const out: Record<string, unknown> = { id: v.id };
  for (const [k, max] of Object.entries(TEXTS)) {
    if (v[k] === undefined) continue;
    if (typeof v[k] !== "string") throw bad(`${k} must be text`);
    const t = (v[k] as string).trim();
    if (t.length > max) throw bad(`${k} is longer than ${max} letters`);
    if (t) out[k] = t;
  }
  if (!out.name) throw bad("it needs a name");
  if (typeof v.qty !== "number" || !Number.isInteger(v.qty) || v.qty < 1 || v.qty > 1e6) throw bad("how many must be a whole number from 1");
  if (!ADDED_KINDS.includes(v.kind as AddedKind)) throw bad(`kind must be one of ${ADDED_KINDS.join(", ")}`);
  if (out.link && !/^https?:\/\/[^\s/]+/i.test(out.link as string)) throw bad("the link must start with http:// or https://");
  if (v.variants !== undefined && (!Array.isArray(v.variants) || !v.variants.length || v.variants.some((x) => typeof x !== "string" || !x))) throw bad("variants must name at least one, or be left out for all");
  if (v.powers !== undefined && v.powers !== true) throw bad("powers is true or left out");
  return { ...out, qty: v.qty, kind: v.kind, ...(v.variants ? { variants: [...new Set(v.variants as string[])] } : {}), ...(v.powers ? { powers: true } : {}) } as unknown as AddedLine;
}

const newId = (name: string, taken: (id: string) => boolean) => {
  const base = name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "line";
  for (let i = 1; ; i++) {
    const id = i === 1 ? base : `${base}-${i}`;
    if (!taken(id)) return id;
  }
};

/** A cell's lines with a change made, and the change that takes it back. `variants`: the names a line may name. */
export function changeBomLines<T extends BomLines>(had: T, change: BomLinesChange, by: { by: string; model?: string; at: string }, variants: readonly string[]): { now: T; undo: BomLinesChange; ids: string[] } {
  const other = Object.keys(change).find((k) => !["set", "remove", "got", "power", "was"].includes(k));
  if (other) throw new Error(`"${other.slice(0, 40)}" isn't something that can be changed here`);
  if ((change.set !== undefined && !Array.isArray(change.set)) || (change.remove !== undefined && !Array.isArray(change.remove))) throw new Error("set and remove are lists");
  if (change.got !== undefined && ![null, "buy", "make"].includes(change.got)) throw new Error(`got is "buy", "make" or null`);
  if (change.power !== undefined && ![null, "none"].includes(change.power)) throw new Error(`power is "none" or null`);
  const lines = new Map((had.lines ?? []).map((l) => [l.id, l])), undo: BomLinesChange = {}, back: AddedLine[] = [], away: string[] = [], ids: string[] = [];
  if (change.was !== undefined && !isObj(change.was)) throw new Error("was names lines and times");
  for (const [id, at] of Object.entries(change.was ?? {})) {
    const l = lines.get(id);
    if (l?.at !== at) throw new Error(l ? `${l.name} was changed by ${l.by ?? "somebody"} since: look at it again first` : `The line ${id} was removed since`);
  }
  for (const id of new Set(change.remove ?? [])) {
    const was = lines.get(id);
    if (!was) throw new Error(`There is no added line ${id}`);
    back.push(was);
    lines.delete(id);
  }
  for (const s of change.set ?? []) {
    if (!isObj(s)) throw new Error("A line isn't one");
    const id = s.id ?? newId(typeof s.name === "string" ? s.name : "", (x) => lines.has(x) || back.some((b) => b.id === x));
    const l = checkAddedLine({ ...s, id, ...by }), was = lines.get(id);
    const gone = l.variants?.find((v) => !variants.includes(v));
    if (gone !== undefined) throw new Error(`${l.name}: there is no variant ${gone} (${variants.join(", ") || "this cell has none: leave variants out"})`);
    if (was) back.push(was);
    else away.push(id);
    lines.set(id, l);
    ids.push(id);
  }
  if (back.length) undo.set = back.map(({ by: _by, model: _model, at: _at, ...l }) => l);
  if (away.length) undo.remove = away;
  // Taken back only while nobody changed them again.
  if (ids.length) undo.was = Object.fromEntries(ids.map((id) => [id, by.at]));
  const { lines: _l, got: _g, power: _p, ...rest } = had, got = change.got === undefined ? had.got : change.got, power = change.power === undefined ? had.power : change.power;
  if (change.got !== undefined) undo.got = had.got ?? null;
  if (change.power !== undefined) undo.power = had.power ?? null;
  return { now: { ...rest, ...(lines.size ? { lines: [...lines.values()] } : {}), ...(got ? { got } : {}), ...(power ? { power } : {}) } as T, undo, ids };
}

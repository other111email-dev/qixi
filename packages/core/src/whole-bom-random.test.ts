/**
 * The whole BOM against a second count (Qixi Q0115): made-up products, written down here as what is really built, and
 * from that both the cells as Qixi keeps them and a simple tally, which goes through every single thing one by one. The
 * tally uses nothing of whole-bom.ts, buy-list.ts or cell-table.ts.
 *
 * The rule is "right, or said": where nothing is unclear every number must be the tally's and the list complete; where
 * something was made unclear on purpose, the list must say that it isn't complete.
 */
import { expect, it } from "vitest";
import { buyCsv, buyList, type BuyPlan, emptyPlan, stillToGet } from "./buy-list.ts";
import { type CellRow, type CellRowsTable, emptyTable, keepGivenFor, setRow } from "./cell-table.ts";
import type { Project } from "./model.ts";
import { type BomCell, wholeBom } from "./whole-bom.ts";

// ---------- a product as it is really built ----------
interface Leaf { id: string; how: "number" | "value" | "blank" | "make"; mpn?: string; value?: string; volts?: string; variants?: string[] }
/** What stands in one place, in one variant: `null`, nothing; `fitted: false`, an empty place. */
interface There { cell: string; variant?: string; fitted: boolean; rated?: Rated }
/**
 * The same part for another voltage, in one variant, and the number that variant gives: none; one of its own; the drawn
 * one, written again; the drawn one, checked by an agent; one it was given for 25V, before it was made 50V;
 * or the drawn one, written again after an agent checked it for this very part in another variant: that check comes along.
 */
interface Rated { how: "none" | "own" | "copied" | "checked" | "stale" | "follows"; mpn: string }
const VOLTS = "50V";
interface Place { name: string; side: "drawing" | "assembly" | "both"; in: Record<string, There | null>; link?: Link }
/** How a drawn part says what it is: by its number, by the cell it links (Zhinu_Item, or a Design field), or by both. */
type Link = "number" | "item" | "design" | "both"
interface Holder { id: string; board: boolean; variants: string[]; base: Record<string, string | undefined>; written?: string; places: Place[]; shapes: boolean; added: Added[] }
/** Added by hand: so many in each, always got apart. */
interface Added { id: string; qty: number; mpn?: string; variants?: string[] }
interface Product { leaves: Map<string, Leaf>; holders: Map<string, Holder>; top: string; unclear: string[] }

function random(seed: number) {
  let s = seed >>> 0;
  const next = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { chance: (p: number) => next() < p, below: (n: number) => Math.floor(next() * n), of: <T,>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)]! };
}
type Random = ReturnType<typeof random>;

function makeProduct(r: Random): Product {
  const leaves = new Map<string, Leaf>(), holders = new Map<string, Holder>();
  for (let i = 0; i < 6; i++) leaves.set(`n${i}`, { id: `n${i}`, how: "number", mpn: `N-${i % 5}` }); // two cells have one number
  for (let i = 0; i < 4; i++) leaves.set(`v${i}`, { id: `v${i}`, how: "value", value: i === 3 ? "2k" : "1k", ...(i && i < 3 ? { volts: ["", "10V", "50V"][i]! } : {}) });
  for (let i = 0; i < 2; i++) leaves.set(`b${i}`, { id: `b${i}`, how: "blank" });
  for (let i = 0; i < 3; i++) leaves.set(`m${i}`, { id: `m${i}`, how: "make" });
  leaves.set("s", { id: "s", how: "make", variants: ["steel", "brass"] });
  const levels: string[][] = [[...leaves.keys()]];
  const thing = (below: string[]): There => {
    const cell = r.of(below), vs = holders.get(cell)?.variants ?? leaves.get(cell)?.variants ?? [];
    // Not said which: the written default; without one, the test must say it.
    return { cell, fitted: true, ...(vs.length ? { variant: r.of(vs) } : {}) };
  };
  const depth = 1 + r.below(3);
  for (let level = 0; level <= depth; level++) {
    const made: string[] = [], below = levels.flat();
    for (let k = 0; k < (level === depth ? 1 : 1 + r.below(3)); k++) {
      const id = level === depth ? "top" : `h${level}-${k}`, board = r.chance(0.4);
      const variants = r.chance(0.6) || level === depth ? Array.from({ length: 1 + r.below(3) }, (_, i) => `V${i}`) : [];
      const h: Holder = { id, board, variants, base: {}, places: [], added: [], shapes: !board && r.chance(0.25), ...(variants.length ? { written: variants[0]! } : {}) };
      variants.forEach((v, i) => { h.base[v] = i && r.chance(0.6) ? variants[r.below(i)] : undefined; });
      const drawn = board || r.chance(0.4);
      for (let i = 0, n = 1 + r.below(5); i < n; i++) {
        const as = thing(below), leaf = leaves.get(as.cell);
        // A value stands only in a drawing; the rest anywhere.
        const side = leaf?.how === "value" || leaf?.how === "blank" ? "drawing" : !drawn ? "assembly" : r.of(["drawing", "assembly", "both"] as const);
        if (side === "drawing" && !drawn) continue;
        if (side === "drawing" && r.chance(0.2)) as.fitted = false; // marked so in the drawing itself
        const p: Place = { name: `P${i + 1}`, side, in: { "": as } };
        for (const v of variants) {
          const base = p.in[h.base[v] ?? ""]!;
          const roll = r.below(10);
          if (!base || roll < 5) p.in[v] = base;
          else if (roll < 7) p.in[v] = { ...base, fitted: !base.fitted };
          else if (roll === 7) p.in[v] = null;
          else {
            const other = thing(below.filter((x) => !["value", "blank"].includes(leaves.get(x)?.how ?? "")));
            p.in[v] = { ...other, fitted: base.fitted };
          }
        }
        h.places.push(p);
      }
      if (!h.places.length) h.places.push({ name: "P0", side: drawn ? "drawing" : "assembly", in: Object.fromEntries(["", ...variants].map((v) => [v, { cell: "m0", fitted: true }])) });
      holders.set(id, h);
      made.push(id);
    }
    levels.push(made);
  }
  return { leaves, holders, top: "top", unclear: [] };
}

// ---------- the simple count: one thing after the other ----------
type Boards = Record<string, "bare" | "assembled">;
/** `stock`: boards one has with their parts on. */
function tally(p: Product, build: Record<string, number>, boards: Boards, stock: Record<string, number> = {}): Map<string, number> {
  const left = { ...stock };
  const out = new Map<string, number>(), one = (k: string) => out.set(k, (out.get(k) ?? 0) + 1);
  /** `comes`: it is on a board that is ordered with its parts. */
  const take = (t: There, comes: boolean) => {
    const leaf = p.leaves.get(t.cell), h = p.holders.get(t.cell);
    if (leaf) {
      // A number counts for the part it was given for, or when somebody checked it.
      const number = !t.rated ? leaf.mpn : ["own", "checked", "follows"].includes(t.rated.how) ? t.rated.mpn : undefined, volts = t.rated ? VOLTS : leaf.volts;
      if (!comes) one(number ?? (t.rated ? `${leaf.id} ${volts}` : undefined) ?? (leaf.how === "number" ? leaf.mpn! : `${leaf.value ?? leaf.id}${volts ? ` ${volts}` : ""}${t.variant ? `/${t.variant}` : ""}`));
      return;
    }
    const variant = t.variant ?? "";
    let on = comes;
    if (h!.board) {
      const how = boards[t.cell] ?? "assembled", mine = `${t.cell}@${variant}`;
      if (how === "bare" && left[mine]) {
        left[mine]--;
        on = true;
      } else {
        on = how === "assembled";
        one(how === "bare" ? `bare ${t.cell}` : `board ${t.cell}/${variant}`);
      }
    }
    if (h!.shapes) one(`shapes ${t.cell}/${variant}`);
    for (const a of h!.added) if (!a.variants || a.variants.includes(variant)) for (let i = 0; i < a.qty; i++) one(a.mpn ?? `added ${t.cell}/${a.id}`);
    for (const place of h!.places) {
      const x = place.in[variant];
      // Put on afterwards when it is only in the assembly, or is a board.
      if (x?.fitted) take(x, on && place.side !== "assembly" && !p.holders.get(x.cell)?.board);
    }
  };
  for (const [v, n] of Object.entries(build)) for (let i = 0; i < n; i++) take({ cell: p.top, variant: v, fitted: true }, false);
  return out;
}

// ---------- the same product as Qixi keeps it ----------
const symbol = (ref: string, lib: string, fields: Record<string, string>, dnp: boolean) => ({ uuid: `u-${ref}`, libId: lib, at: { x: 0, y: 0 }, angle: 0, unit: 1, inBom: true, onBoard: true, dnp, fields, pins: {}, annotations: [{ path: "/root", reference: ref, unit: 1 }] });
export const drawing = (symbols: unknown[]) => ({ name: "p", rootFile: "r", libraries: { bindings: {} }, sheets: { r: { uuid: "root", file: "r", symbols, sheets: [], libSymbols: {}, wires: [], labels: [], junctions: [] } } }) as unknown as Project;

function cellsOf(p: Product): Map<string, BomCell> {
  const out = new Map<string, BomCell>();
  const table = (rows: CellRow[], def?: string): CellRowsTable => ({ ...emptyTable(), rows, ...(def ? { default: def } : {}) });
  for (const l of p.leaves.values()) if (l.how !== "value") out.set(l.id, { id: l.id, title: l.id, ...(l.mpn ? { sourcing: { approved: [{ maker: "M", mpn: l.mpn }] } } : { modelled: true }), ...(l.variants ? { configs: table(l.variants.map((row) => ({ row }))) } : {}) });
  for (const h of p.holders.values()) {
    const symbols: unknown[] = [], instances: BomCell["instances"] = [], ties: Record<string, string> = {};
    const rows: CellRow[] = h.variants.map((row) => ({ row, ...(h.base[row] ? { basedOn: h.base[row]! } : {}) }));
    // Nothing names a part in a cell without variants: some have no designator there, and two may have one name.
    const nameless = !h.variants.length && h.id.length % 2 === 0;
    for (const place of h.places) {
      const as = place.in[""]!, leaf = p.leaves.get(as.cell), ref = nameless && place.side === "drawing" ? "X?" : place.name;
      if (place.side !== "assembly") symbols.push(leaf?.how === "value" ? { ...symbol(ref, "Device:R", { Value: leaf.value!, ...(leaf.volts ? (place.name === "P2" ? { "Voltage Rating": leaf.volts.replace("V", " V") } : { Voltage: leaf.volts }) : {}) }, !as.fitted), uuid: `u-${place.name}` } : leaf?.how === "blank" ? { ...symbol(ref, `x:${leaf.id}`, { Value: place.name === "P1" ? "~" : "" }, !as.fitted), uuid: `u-${place.name}` } : symbol(ref, "x:Block", leaf?.mpn ? { Value: leaf.id, ...(place.link === "item" || place.link === "design" ? {} : { MPN: leaf.mpn }), ...(place.link === "design" ? { Design: leaf.id } : place.link === "item" || place.link === "both" ? { Zhinu_Item: leaf.id } : {}) } : { Value: as.cell, [place.link === "design" ? "Design" : "Zhinu_Item"]: as.cell }, !as.fitted));
      if (place.side !== "drawing") instances.push({ id: `i-${ref}`, name: nameless ? "Thing" : ref, cell: as.cell });
      if (place.side === "both") ties[ref] = `i-${ref}`;
      // A config says what differs from its base; the drawn cell's own variant is said where it has one.
      for (const row of rows) {
        const base = row.basedOn === undefined ? undefined : place.in[row.basedOn], now = place.in[row.row];
        const was = row.basedOn === undefined ? { ...as, variant: undefined } : base;
        const c: NonNullable<CellRow["changes"]>[string] = {};
        if (now === null) { if (was !== null) c.replace = null; }
        else {
          if (now!.cell !== was!.cell) c.replace = now!.cell;
          if ((now!.variant !== was!.variant || c.replace) && now!.variant !== undefined) c.config = now!.variant;
          if (now!.fitted !== (was as There).fitted) { if (now!.fitted) c.fitted = true; else row.notFitted = [...(row.notFitted ?? []), ref]; }
        }
        if (Object.keys(c).length) row.changes = { ...row.changes, [ref]: c };
      }
    }
    let t = table(rows, h.written);
    // As a person or an agent writes them, one after the other: what each number was given for is kept (Q0123).
    for (const place of h.places) for (const v of h.variants) {
      const x = place.in[v]?.rated;
      if (!x) continue;
      const write = (fields: Record<string, string>, checked = false) => {
        const before = t, row = t.rows.find((y) => y.row === v)!, { givenFor: _g, ...c } = row.changes?.[place.name] ?? {};
        t = keepGivenFor(drawing(symbols), before, setRow(before, { ...row, changes: { ...row.changes, [place.name]: { ...c, fields } } }), v, checked ? { checked: { refs: [place.name], by: "some-model", kind: "agent", at: "2026-12-27T21:00:00Z" } } : {});
      };
      if (x.how === "stale") write({ Voltage: "25V", MPN: x.mpn });
      write({ Voltage: VOLTS, ...(x.how === "none" ? {} : { [x.how === "copied" || x.how === "follows" ? "Manufacturer Part Number" : "MPN"]: x.mpn }) }, x.how === "checked");
    }
    out.set(h.id, { id: h.id, title: h.id, ...(h.board ? { board: true } : {}), ...(symbols.length ? { drawing: drawing(symbols) } : {}), ...(instances.length ? { instances } : {}), ...(Object.keys(ties).length ? { ties } : {}), ...(h.shapes ? { modelled: true } : {}), ...(rows.length || h.added.length ? { configs: { ...t, ...(h.added.length ? { lines: h.added.map((a) => ({ name: a.id, kind: "buy" as const, ...a })) } : {}) } } : {}) });
  }
  return out;
}

/** What Qixi says, with the tally's names. */
function counted(p: Product, cells: Map<string, BomCell>, build: Record<string, number>, boards: Boards, stock: Record<string, number> = {}) {
  const w = wholeBom(p.top, (id) => cells.get(id));
  // Boards in hand that are in no variant of this product would only be said.
  const have = Object.fromEntries(Object.entries(stock).map(([k, n]) => [`cell:${k}`, n] as const).filter(([k]) => w.parts[k]));
  const l = buyList(w, { ...emptyPlan(), boards, have }, build), out = new Map<string, number>();
  for (const x of l.lines) {
    const q = w.parts[x.part]!, variant = q.config ?? "";
    const name = x.part.startsWith("bare:") ? `bare ${q.cell}` : x.part.startsWith("added:") ? `added ${x.part.slice(6)}` : x.part.startsWith("own:") ? `shapes ${q.cell}/${variant}` : q.kind === "board" ? `board ${q.cell}/${variant}` : q.approved[0]?.mpn ?? `${p.leaves.has(q.cell ?? "") ? `${q.cell}${/ \d+V$/.exec(q.value ?? "")?.[0] ?? ""}` : /\((b\d)\)/.exec(q.id)?.[1] ?? q.value?.replace(" V", "V")}${variant ? `/${variant}` : ""}`;
    if (x.need) out.set(name, (out.get(name) ?? 0) + x.need);
  }
  return { out, list: l, w, plan: { ...emptyPlan(), boards, have } };
}
const sorted = (m: Map<string, number>) => Object.fromEntries([...m].sort(([a], [b]) => (a < b ? -1 : 1)));

/** The same part, or the same cell, once only in the drawing and once only in the assembly: that is unclear (below), so not in a clear product. */
function clear(p: Product): Product {
  for (const h of p.holders.values()) {
    const side = new Map<string, Place["side"]>();
    for (const pl of h.places) {
      if (pl.side === "both") continue;
      const cell = p.leaves.get(pl.in[""]!.cell)?.mpn ?? pl.in[""]!.cell, had = side.get(cell);
      if (had) pl.side = had;
      else side.set(cell, pl.side);
      // Only a drawing can say that a place stays empty.
      if (pl.side !== "drawing") pl.in[""] = { ...pl.in[""]!, fitted: true };
    }
  }
  return p;
}

/** Whether a config that isn't said would be needed: a drawn place whose cell has variants, in a holder built as drawn. */
const said = (p: Product) => {
  // A cell without variants is built as drawn, where nothing can say which variant of a part stands in it.
  for (const h of p.holders.values()) if (!h.variants.length) for (const pl of h.places) { const t = pl.in[""]!; const written = p.holders.get(t.cell)?.written; if (t.variant !== undefined) { if (written) t.variant = written; else { t.cell = "m0"; delete t.variant; } } }
  // The variant is always said for a part that has variants.
  for (const h of p.holders.values()) for (const v of h.variants) for (const pl of h.places) { const t = pl.in[v], b = pl.in[h.base[v] ?? ""]; if (t && b && t.cell !== b.cell && t.variant === undefined && b.variant !== undefined && h.base[v]) pl.in[v] = { ...b, fitted: t.fitted }; }
  return p;
};

/** Some variants have a drawn part for another voltage. Only where nothing is based on the variant, nor it on another. */
function rate(p: Product, r: Random) {
  for (const h of p.holders.values()) for (const v of h.variants) for (const pl of h.places) {
    const t = pl.in[v], leaf = p.leaves.get(pl.in[""]!.cell);
    if (pl.side !== "drawing" || !t || t.cell !== leaf?.id || leaf.how !== "number" || h.base[v] || Object.values(h.base).includes(v) || !r.chance(0.9)) continue;
    const got = r.of(["none", "own", "copied", "checked", "stale"] as const);
    const checked = h.variants.slice(0, h.variants.indexOf(v)).some((x) => ["checked", "follows"].includes(pl.in[x]?.rated?.how ?? "")), how = checked && (got === "copied" || r.chance(0.5)) ? "follows" : got;
    // The linked cell's number, written into the config for this voltage: the config's own.
    if (how === "copied" && (pl.link === "item" || pl.link === "design")) {
      pl.in[v] = { ...t, rated: { how: "own", mpn: leaf.mpn! } };
      continue;
    }
    pl.in[v] = { ...t, rated: { how, mpn: how === "own" || how === "stale" ? `W-${h.id}-${"abcdefg"[h.places.indexOf(pl)]}-${v}` : leaf.mpn! } };
  }
}

/** A made-up product, what is built of it, and how its boards come. */
function made(seed: number) {
  const r = random(seed), p = clear(said(makeProduct(r))), top = p.holders.get("top")!, boardsOf = [...p.holders.values()].filter((h) => h.board);
  const build = Object.fromEntries(top.variants.map((v) => [v, r.below(4)]));
  const boards: Boards = Object.fromEntries(boardsOf.filter(() => r.chance(0.7)).map((h) => [h.id, r.chance(0.5) ? "bare" : "assembled"]));
  const stock = Object.fromEntries(boardsOf.filter((h) => boards[h.id] === "bare" && r.chance(0.3)).map((h) => [`${h.id}@${h.variants.length ? r.of(h.variants) : ""}`, 1 + r.below(4)]));
  for (const h of p.holders.values()) for (let i = 0; i < 2; i++) if (r.chance(0.2)) h.added.push({ id: `a${i}`, qty: 1 + r.below(9), ...(r.chance(0.3) ? { mpn: `N-${r.below(6)}` } : {}), ...(h.variants.length && r.chance(0.5) ? { variants: [r.of(h.variants)] } : {}) });
  const other = random(seed + 55_555);
  for (const h of p.holders.values()) for (const pl of h.places) if (pl.side === "drawing") pl.link = other.of(["number", "item", "design", "both"] as const);
  // One part is drawn in every variant of the product, so that its ratings often change.
  p.leaves.set("q", { id: "q", how: "number", mpn: "N-q" });
  top.places.push({ name: "Q1", side: "drawing", link: other.of(["number", "item", "design", "both"] as const), in: Object.fromEntries(["", ...top.variants].map((v) => [v, { cell: "q", fitted: true }])) });
  rate(p, random(seed + 77_777));
  return { r, p, build, boards, stock };
}

/** The copied list beside the window's: every line with what is said of it, and what is said of the whole. */
function sameAsShown({ list, w, plan }: { list: ReturnType<typeof buyList>; w: ReturnType<typeof wholeBom>; plan: BuyPlan }, seed: number, noBoards: boolean) {
  const rows = buyCsv(w, plan, list).trimEnd().split("\r\n").map((r) => [...r.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^",]*))/g)].map((m) => (m[1] ?? m[2] ?? "").replaceAll('""', '"')));
  const shown = list.lines.filter((l) => w.parts[l.part]!.kind !== "program" && (stillToGet(l, plan) || l.unsure.length));
  expect(rows.slice(1, 1 + shown.length).map((r) => [r[0], r[4]]), `seed ${seed}`).toEqual(shown.map((l) => [w.parts[l.part]!.name, String(stillToGet(l, plan) || "?")]));
  const open = (p: ReturnType<typeof wholeBom>["parts"][string]) => p.kind === "board" && !plan.boards[p.cell!] && w.nodes[p.node!]!.lines.some((x) => !x.loose && !x.dnp && w.parts[x.part]!.kind !== "board");
  const boards = list.lines.map((l) => w.parts[l.part]!).filter(open);
  shown.forEach((l, i) => {
    const p = w.parts[l.part]!, undecided = open(p);
    for (const x of [...l.unsure, ...l.check, ...(p.missing ?? []), ...(p.problem ? [p.problem] : []), ...(undecided ? ["assembled or bare"] : []), ...(p.kind === "part" && !p.approved.length && !p.problem ? ["No maker's number"] : [])]) expect(rows[1 + i]![5], `seed ${seed} ${l.part}`).toContain(x);
  });
  expect(rows.slice(1 + shown.length).map((r) => r[0])).toEqual([...list.missing.map((x) => `NOT COMPLETE: ${x}`), ...boards.map((p) => expect.stringContaining(`TO CHECK: ${p.name}: Nobody has said`) as string), ...list.said.map((x) => `TO CHECK: ${x}`)]);
  expect(list.sure).toBe(!boards.length && !list.missing.length && !list.said.length && list.lines.every((l) => !l.check.length && !l.unsure.length));
  // What is said of a part by its designator is on its line too (on a board that comes assembled it isn't bought).
  if (noBoards) for (const x of list.said) if (/^[PQ]\d in V\d: /.test(x)) expect(list.lines.some((l) => l.check.some((y) => x === y)), `seed ${seed}: ${x}`).toBe(true);
}

/** The parts for another voltage in the top cell's variants that are built. */
function* ratedInTop(p: Product, build: Record<string, number>) {
  for (const [v, n] of Object.entries(build)) for (const pl of p.holders.get("top")!.places) { const t = pl.in[v]; if (n && t?.fitted && t.rated) yield { place: `${pl.name} in ${v}`, rated: t.rated }; }
}

it("made-up products: every number is the simple count's, and the list says it is complete", { timeout: 60_000 }, () => {
  let checked = 0;
  const met = { none: 0, own: 0, copied: 0, checked: 0, stale: 0, follows: 0 };
  for (let seed = 1; seed <= 2000; seed++) {
    const { p, build, boards, stock } = made(seed);
    const want = tally(p, build, boards, stock), got = counted(p, cellsOf(p), build, boards, stock);
    expect({ seed, missing: got.list.missing, count: sorted(got.out) }).toEqual({ seed, missing: [], count: sorted(want) });
    checked += want.size;
    // Nothing doubtful is passed over: each is said, and an agent's check is one a person hasn't given.
    sameAsShown(got, seed, ![...p.holders.values()].some((h) => h.board));
    const built = [...ratedInTop(p, build)];
    for (const { place, rated } of built) {
      met[rated.how]++;
      const all = got.list.said.join("\n");
      if (rated.how === "checked" || rated.how === "follows") expect(all, `seed ${seed} ${place}`).toContain("checked by an agent (some-model)");
      else if (rated.how !== "own") expect(all, `seed ${seed} ${place}`).toContain(rated.how === "stale" ? "Voltage 25V → 50V" : "Voltage (not given) → 50V");
    }
  }
  expect(checked).toBeGreaterThan(4000);
  for (const [k, n] of Object.entries(met)) expect(n, k).toBeGreaterThan(20);
});

/** One thing made unclear in the files of a clear product, somewhere; what it was, or undefined when there was no place for it. */
function spoil(p: Product, cells: Map<string, BomCell>, r: Random): string | undefined {
  const h = r.of([...p.holders.values()]), c = { ...cells.get(h.id)! }, place = r.of(h.places), row = c.configs?.rows.length ? r.of(c.configs.rows) : undefined;
  const put = (x: BomCell, what: string) => (cells.set(x.id, x), `${what} in ${h.id}`);
  switch (r.below(7)) {
    case 0: return h.id !== "top" ? put({ id: h.id, title: h.id, ...(h.board ? { board: true } : {}), unread: true, problems: ["It can't be read"] }, "a cell that can't be read") : undefined;
    case 1: return c.instances ? put({ ...c, instances: [...c.instances, { id: "x", name: "Again", cell: h.id }] }, "a loop") : undefined;
    case 2: return c.instances ? put({ ...c, instances: [...c.instances, { id: "x", name: "Gone", cell: "never-made" }] }, "a cell that isn't there") : undefined;
    // Changed in the assembly only: `is` goes by the instance's id there, and the drawing knows only P1.
    case 3: return place.side === "both" && row ? put({ ...c, configs: { ...c.configs!, rows: c.configs!.rows.map((x) => (x === row ? { ...x, changes: { ...x.changes, [`i-${place.name}`]: { replace: null } } } : x)) } }, "one side left out") : undefined;
    case 4: return c.configs?.default && h.id !== "top" ? put({ ...c, configs: { ...c.configs, default: undefined as never, rows: c.configs.rows } }, "no variant chosen") : undefined;
    case 5: return c.ties && Object.keys(c.ties).length > 1 ? put({ ...c, ties: Object.fromEntries(Object.keys(c.ties).map((k) => [k, Object.values(c.ties!)[0]!])) }, "several parts tied to one") : undefined;
    default: {
      const leaf = cells.get(r.of(["n0", "n1", "m0"]))!;
      return put({ ...leaf, problems: ["Its README can't be read"] }, "a part that can't be read");
    }
  }
}

it("made-up products with something unclear in them: right, or said; and never more than there are", { timeout: 60_000 }, () => {
  const seen = new Map<string, number>();
  for (let seed = 1; seed <= 3000; seed++) {
    const { r, p, build, boards } = made(seed), cells = cellsOf(p), what = spoil(p, cells, r);
    if (!what) continue;
    const want = tally(p, build, boards), got = counted(p, cells, build, boards);
    if (!got.list.complete) {
      seen.set(what.split(" in ")[0]!, (seen.get(what.split(" in ")[0]!) ?? 0) + 1);
      // (A loop does hold one more of itself, in the variant that isn't the loop; and what isn't tied any more looks loose.)
      if (!/^(a loop|several)/.test(what)) for (const [k, n] of got.out) if (want.has(k)) expect({ seed, what, k, over: Math.max(0, n - want.get(k)!) }).toEqual({ seed, what, k, over: 0 });
    } else expect({ seed, what, count: sorted(got.out) }).toEqual({ seed, what, count: sorted(want) });
  }
  expect(seen.size).toBeGreaterThanOrEqual(6); // every way of making it unclear was met
});

it("the order the files are written in, and which part has which designator, change nothing in the list or its words", { timeout: 60_000 }, () => {
  let spoiled = 0;
  for (let seed = 1; seed <= 1200; seed++) {
    const { r, p, build, boards } = made(seed), cells = cellsOf(p);
    if (seed % 2 && spoil(p, cells, r)) spoiled++;
    const plain = new Map([...cells].map(([k, c]) => [k, JSON.parse(JSON.stringify(c)) as BomCell]));
    const mixed = (x: BomCell): BomCell => {
      const mix = <T,>(xs: T[]) => xs.map((v) => [r.below(1e6), v] as const).sort((a, b) => a[0] - b[0]).map(([, v]) => v);
      const sheet = x.drawing?.sheets["r"];
      return { ...x, ...(sheet ? { drawing: { ...x.drawing!, sheets: { r: { ...sheet, symbols: mix(sheet.symbols) } } } } : {}), ...(x.instances ? { instances: mix(x.instances) } : {}), ...(x.ties ? { ties: Object.fromEntries(mix(Object.entries(x.ties))) } : {}) };
    };
    const answer = (cs: Map<string, BomCell>) => { const { list, w, plan } = counted(p, cs, build, boards); return { list, csv: buyCsv(w, plan, list), parts: w.parts, nodes: w.nodes, alike: w.alike }; };
    const was = answer(plain);
    expect(answer(new Map([...plain].map(([k, c]) => [k, mixed(c)]))), `seed ${seed}`).toEqual(was);
    // P1 is called P8, P2 is P7…: the same things, met in another order.
    const now = answer(new Map([...plain].map(([k, c]) => [k, JSON.parse(JSON.stringify(c).replace(/\bP(\d)\b/g, (_, d) => `P${9 - Number(d)}`)) as BomCell])));
    const words = (xs: string[]) => [...new Set(xs.map((x) => x.replace(/(Thing|X\?) \(\d+\)/g, "$1").replace(/P\d(?: \([^)]*\))?(?:(?:-|, ?| and )P\d(?: \([^)]*\))?)*/g, "P").replace(/P (?:and \d+ more )?(?:has|have)|\b(?:is|are) (?:both|all)/g, "P")))].sort();
    const short = (a: typeof was) => ({ lines: a.list.lines.map((l) => [l.part, a.parts[l.part], l.need, l.covered, words(l.check), words(l.unsure)]), missing: words(a.list.missing), said: words(a.list.said), alike: a.alike });
    if (!/tied|loop/.test(JSON.stringify(was.list.missing))) expect(short(now), `seed ${seed}, other names`).toEqual(short(was));
  }
  expect(spoiled).toBeGreaterThan(300);
});

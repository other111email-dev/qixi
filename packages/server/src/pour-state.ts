/**
 * How each pour's copper stands to the layout (batch 47, item 4): worked out for the layout as it is (`current`), older
 * than a change to it (`old`), one the filler couldn't do (`failed`), or not known (absent: KiCad's fills just read
 * in, or a layout last saved before this was kept). Kept per zone while the session runs, and beside the fills on disk
 * (layout-store.ts, `derived/fills.json`), so it survives a restart and the CLI reads the same thing.
 *
 * A zone's copper follows from the copper, holes, edges, zones and rules of the layout, so that is what is compared
 * (`geometryPrint`); silkscreen, texts, 3D models and part fields don't count. Undo back to a layout the pour was filled
 * for makes it current again.
 *
 * The fab files (`poursForFab`) are refused with old or missing copper, everywhere they are written: the app, the
 * agent's tools and the CLI all come through here.
 */
import { createHash } from "node:crypto";
import { type Layout, layerMatches, type LayoutZone, topCell, zoneLayers } from "@zhinu/board";

export type PourState = "current" | "old" | "failed";
/** By zone id (`#<index>` without one); a zone not in it isn't known. */
export type PourStates = Record<string, PourState>;

export const zoneKey = (z: LayoutZone | undefined, index: number): string => z?.id ?? `#${index}`;

// ---------------------------------------------------------------------------------------------------------------------
// What a pour's copper follows from.

const sha1 = (s: string) => createHash("sha1").update(s).digest("hex");
const sorted = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => [k, sorted((v as Record<string, unknown>)[k])])) : v;
/** Layers no pour looks at. */
const NOT_COPPER = new Set(["silk", "paste", "mask", "fab", "courtyard", "marker"]);

/** One object's part of the print, kept with the object: an edit replaces what it changes and leaves the rest. */
const objects = new WeakMap<object, string>();
const once = <T extends object>(o: T, f: (o: T) => unknown): string => {
  let p = objects.get(o);
  if (p === undefined) objects.set(o, (p = sha1(JSON.stringify(f(o)))));
  return p;
};
const prints = new WeakMap<Layout, string>();
function geometryPrint(db: Layout): string {
  let p = prints.get(db);
  if (p !== undefined) return p;
  const off = new Set([db.technology, ...(db.technologies ?? [])].flatMap((t) => t.layers.filter((l) => NOT_COPPER.has(l.role)).map((l) => l.id)));
  const top = topCell(db);
  const shapes = (l: Layout["cells"][number]["shapes"] | undefined) => (l ?? []).filter((s) => !off.has(s.layer)).map((s) => once(s, ({ id: _i, ord: _o, ...x }) => x));
  const zone = (z: LayoutZone) => once(z, ({ fills: _f, filled: _d, ord: _o, name: _n, ...x }) => sorted(x));
  const used = new Set(top.instances.map((i) => i.cell));
  const h = createHash("sha1");
  h.update(JSON.stringify([
    once(db.technology, (t) => [t.id, t.kind, t.arcTolerance, t.pcb, t.layers.map((l) => [l.id, l.role, l.order]), t.rules.map(({ cite: _c, reviews: _r, ...r }) => r)]),
    shapes(top.shapes),
    top.instances.map((i) => [once(i, ({ name, cell, at, rotation, mirror, mag, array, pcb }) => [name, cell, at, rotation, mirror, mag, array, pcb?.side, pcb?.nets]), shapes(i.pcb?.labels)]),
    (top.vias ?? []).map((v) => once(v, ({ id: _i, ord: _o, tented: _t, ...x }) => x)),
    (top.zones ?? []).map(zone),
    top.pads?.map((x) => once(x, ({ id: _i, ord: _o, ...q }) => q)),
    db.cells.filter((c) => c !== top && (used.has(c.name) || db.technology.kind === "ic")).map((c) => [c.name, once(c, ({ id: _i, shapes: _s, zones: _z, ...x }: typeof c & { id?: string }) => x), shapes(c.shapes), (c.zones ?? []).map(zone)]),
  ]));
  prints.set(db, (p = h.digest("hex")));
  return p;
}
/** The layout's copper and one zone's own fill in it. */
const zonePrint = (db: Layout, z: LayoutZone): string => `${geometryPrint(db)}:${z.fills.length ? once(z.fills, (f) => f.map((x) => [x.layer, x.points.map((p) => [p.x, p.y])])) : ""}`;

/** The zones that get copper: with an outline or a fill, on a conductor layer, not a keep-out. */
const pours = (db: Layout): { z: LayoutZone; index: number; key: string; layers: string[] }[] =>
  (topCell(db).zones ?? []).flatMap((z, index) => {
    if (z.keepout || (!z.fills.length && (z.outline?.length ?? 0) < 3)) return [];
    const layers = zoneLayers(db, z);
    return layers.length ? [{ z, index, key: zoneKey(z, index), layers }] : [];
  });

// ---------------------------------------------------------------------------------------------------------------------
// Kept while the session runs, per cell.

interface Kept {
  /** Per zone, the prints it was filled for (several: Undo and Redo go between them). */
  made: Map<string, Set<string>>;
  /** The zones the last refill couldn't do. */
  failed: Set<string>;
  /** Per zone, the prints it came with and nothing was known about. */
  unknown: Map<string, Set<string>>;
}
const kept = new Map<string, Kept>();
const keptOf = (id: string): Kept => kept.get(id) ?? kept.set(id, { made: new Map(), failed: new Set(), unknown: new Map() }).get(id)!;
const add = (m: Map<string, Set<string>>, key: string, print: string) => {
  const s = m.get(key) ?? m.set(key, new Set()).get(key)!;
  s.delete(print);
  s.add(print);
  if (s.size > 100) s.delete(s.values().next().value!);
};

/** A layout read from disk (`states` as kept there), or started from a board (nothing known). `fresh`: forget what was known of this cell. */
export function poursRead(designId: string, db: Layout, states: PourStates = {}, fresh = false): void {
  if (fresh) kept.delete(designId);
  const k = keptOf(designId);
  for (const { z, key } of pours(db)) {
    const s = states[key];
    if (s === "current") add(k.made, key, zonePrint(db, z));
    else if (s === "failed") k.failed.add(key);
    else if (!s) add(k.unknown, key, zonePrint(db, z));
  }
}

/** These zones' copper in `db` was just worked out for `db`; `failed`: these couldn't be. */
export function poursFilled(designId: string, db: Layout, filled: Iterable<number>, failed: Iterable<number> = []): void {
  const k = keptOf(designId), zones = topCell(db).zones ?? [];
  for (const i of filled) {
    if (!zones[i]) continue;
    add(k.made, zoneKey(zones[i], i), zonePrint(db, zones[i]!));
    k.failed.delete(zoneKey(zones[i], i));
  }
  for (const i of failed) if (zones[i]) k.failed.add(zoneKey(zones[i], i));
}

/** How the open cell's pours stand. */
export function pourStates(db: Layout, designId: string): PourStates {
  const k = kept.get(designId), out: PourStates = {};
  for (const { z, key } of k ? pours(db) : []) {
    const p = zonePrint(db, z);
    if (k!.made.get(key)?.has(p)) out[key] = "current";
    else if (k!.failed.has(key)) out[key] = "failed";
    else if (!k!.unknown.get(key)?.has(p)) out[key] = "old";
  }
  return out;
}

/** Whether the fills are older than the layout; undefined when it isn't known, or there are none. */
export function poursStale(db: Layout | undefined, designId: string | undefined): boolean | undefined {
  if (!db || !designId) return undefined;
  const filled = pours(db).filter(({ z }) => z.fills.length);
  if (!filled.length) return undefined;
  const s = pourStates(db, designId);
  if (filled.some(({ key }) => s[key] === "old" || s[key] === "failed")) return true;
  return filled.every(({ key }) => s[key] === "current") ? false : undefined;
}

// ---------------------------------------------------------------------------------------------------------------------
// In words, and for the fab files.

export interface PourProblems {
  /** Pours whose copper is old or missing, a sentence each. */
  bad: string[];
  /** What can't be told, or is worth knowing. */
  notes: string[];
}

/** `layers`: only the pours on one of these (ids or names). */
export function pourProblems(db: Layout, states: PourStates, layers?: readonly string[]): PourProblems {
  const bad: string[] = [], notes: string[] = [];
  const name = (id: string) => db.technology.layers.find((l) => l.id === id)?.name;
  for (const { z, index, key, layers: on } of pours(db)) {
    if (layers && !on.some((l) => layers.some((w) => w === l || w === name(l) || layerMatches(w, l)))) continue;
    const who = `Zone ${index + 1}${z.name ? ` "${z.name}"` : ""} (${z.net ?? "no net"}) on ${on.join(", ")}`, s = states[key], none = !z.fills.length;
    if (s === "failed") bad.push(`${who} couldn't be filled${none ? " and has no copper" : ", so its copper is older than the layout"}; moving its outline or the shapes at it a little can help.`);
    // FITTED (from KiCad's files, not its source): `(fill yes …)` with no filled polygon was filled there, and nothing of it fits.
    else if (none && s !== "current" && !(s === undefined && z.filled)) bad.push(`${who} has no copper: it hasn't been filled.`);
    else if (s === "old") bad.push(`${who} is older than the layout: something changed since it was filled.`);
    else if (none) notes.push(`${who} was filled and got no copper: nothing of it fits.`);
    else if (!s) notes.push(`${who}: it can't be told whether it was filled after the last change to the layout.`);
  }
  return { bad, notes };
}

const REFILL = "Refill the pours (Shift+B in the layout window; refill_pours in the chat)";

/** What to say when the layout opens; undefined when every pour is as it should be. */
export function poursText(db: Layout, states: PourStates): string | undefined {
  const { bad, notes } = pourProblems(db, states);
  if (!bad.length && !notes.some((n) => n.includes("can't be told"))) return undefined;
  return [...bad, ...notes, `${REFILL}${bad.length ? ": fab files aren't written until then" : " to be sure"}.`].join(" ");
}

/**
 * Before any fab file is written: throws when a pour's copper is old or missing, else gives the notes for the files.
 * `kicad`: the board is a `.kicad_pcb`, which KiCad fills and which doesn't say when it was filled.
 */
export function poursForFab(db: Layout, states: PourStates = {}, opts: { layers?: readonly string[]; kicad?: boolean } = {}): string[] {
  const { bad, notes } = pourProblems(db, states, opts.layers);
  const refill = opts.kicad ? "Fill the zones in KiCad (B there) and save the board" : REFILL;
  if (bad.length) throw new Error(`No fab files written, a pour's copper would be wrong. ${bad.join(" ")} ${refill}, then write them again.`);
  return notes.map((n) => (n.includes("can't be told") ? `${n} ${refill} to be sure.` : n));
}

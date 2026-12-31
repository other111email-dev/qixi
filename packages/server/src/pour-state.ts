/**
 * How each pour's copper stands to the layout (batch 47, item 4): worked out for the layout as it is (`current`), older
 * than a change to it (`old`), one the filler couldn't do (`failed`), filled while the layout was read, which knows only
 * the technology's rules (`read`), or not known (absent: KiCad's fills just read in, or a layout last saved before this
 * was kept). Kept per zone while the session runs, and beside the fills on disk
 * (layout-store.ts, `derived/fills.json`), so it survives a restart and the CLI reads the same thing.
 *
 * A zone's copper follows from the copper, holes, edges, zones and rules of the layout, so that is what is compared
 * (`geometryPrint`), with the copper of the pours it keeps clear of or joins; silkscreen, texts, 3D models and part fields don't count. Undo back to a layout the pour was filled
 * for makes it current again.
 *
 * The fab files (`poursForFab`) are refused with old or missing copper, everywhere they are written: the app, the
 * agent's tools and the CLI all come through here.
 */
import { createHash } from "node:crypto";
import { blocksIn, expandBlocks, type Layout, layerMatches, type LayoutZone, pourHigher, topCell, zoneLayers } from "@zhinu/board";

export type PourState = "current" | "old" | "failed" | "read";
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
  // The copper of cells' layouts placed here (D0541) counts where it lies; a pour there is copper already filled.
  const all = expandBlocks(db), top = topCell(all), own = topCell(db).zones?.length ?? 0;
  const shapes = (l: Layout["cells"][number]["shapes"] | undefined) => (l ?? []).filter((s) => !off.has(s.layer)).map((s) => once(s, ({ id: _i, ord: _o, ...x }) => x));
  // A teardrop's id says nothing: it gets one when it is saved, after its pours were filled (D0551).
  const zone = (z: LayoutZone) => once(z, ({ fills: _f, filled: _d, ord: _o, name: _n, id, ...x }) => sorted(x.teardrop ? x : { ...x, id }));
  const used = new Set(top.instances.map((i) => i.cell));
  const h = createHash("sha1");
  h.update(JSON.stringify([
    once(db.technology, (t) => [t.id, t.kind, t.arcTolerance, t.pcb, t.layers.map((l) => [l.id, l.role, l.order]), t.rules.map(({ cite: _c, reviews: _r, ...r }) => r)]),
    shapes(top.shapes),
    top.instances.map((i) => [once(i, ({ name, cell, at, rotation, mirror, mag, array, pcb }) => [name, cell, at, rotation, mirror, mag, array, pcb?.side, pcb?.nets]), shapes(i.pcb?.labels)]),
    (top.vias ?? []).map((v) => once(v, ({ id: _i, ord: _o, tented: _t, ...x }) => x)),
    (top.zones ?? []).map((z, i) => (i < own ? zone(z) : [zone(z), fillPrint(z)])),
    top.pads?.map((x) => once(x, ({ id: _i, ord: _o, ...q }) => q)),
    all.cells.filter((c) => c !== top && (used.has(c.name) || db.technology.kind === "ic")).map((c) => [c.name, once(c, ({ id: _i, shapes: _s, zones: _z, ...x }: typeof c & { id?: string }) => x), shapes(c.shapes), (c.zones ?? []).map(zone)]),
  ]));
  prints.set(db, (p = h.digest("hex")));
  return p;
}
/** Whether the filler looks at `o`'s fill when it fills `z`. */
function looksAt(db: Layout, z: LayoutZone, index: number, o: LayoutZone, i: number): boolean {
  if (i === index || o.keepout) return false;
  const on = zoneLayers(db, z);
  return zoneLayers(db, o).some((l) => on.includes(l)) && ((o.net ?? null) === (z.net ?? null) || pourHigher(o, i, z, index));
}
const fillPrint = (z: LayoutZone): string => (z.fills.length ? once(z.fills, (f) => f.map((x) => [x.layer, x.points.map((p) => [p.x, p.y])])) : "");
/**
 * The layout's copper, one zone's own fill, and the fills the filler looked at for it (pour.ts): pours above it of other
 * nets, which it keeps clear of, and those of its own net, through which a piece may be joined. So when one of these is
 * filled again and comes out different, this one is old.
 */
function zonePrint(db: Layout, z: LayoutZone, index: number): string {
  const others = (topCell(db).zones ?? []).flatMap((o, i) => (looksAt(db, z, index, o, i) ? [`${o.teardrop ? "teardrop" : zoneKey(o, i)}=${fillPrint(o)}`] : []));
  return `${geometryPrint(db)}:${fillPrint(z)}${others.length ? `:${sha1(others.sort().join("\n"))}` : ""}`;
}

/** Copper that came without its outline (from Gerbers, or an old layout): it stays as it was read, nothing can fill it again. */
const fixed = (z: LayoutZone) => (z.outline?.length ?? 0) < 3;
/** The zones that get copper: on a conductor layer, not a keep-out. Not teardrops: every edit keeps theirs right (teardrops.ts, D0551). */
const pours = (db: Layout): { z: LayoutZone; index: number; key: string; layers: string[] }[] =>
  (topCell(db).zones ?? []).flatMap((z, index) => {
    if (z.keepout || z.teardrop) return [];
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
  /** Per zone, the prints it was filled for while the layout was read. */
  read: Map<string, Set<string>>;
}
const kept = new Map<string, Kept>();
const keptOf = (id: string): Kept => kept.get(id) ?? kept.set(id, { made: new Map(), failed: new Set(), unknown: new Map(), read: new Map() }).get(id)!;
/** The cell got its id (Qixi Q0084): what was kept under its old name goes on under the new one. */
export function renamePours(from: string, to: string): void {
  const had = kept.get(from);
  if (had && kept.delete(from)) kept.set(to, had);
}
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
  for (const { z, index, key } of pours(db)) {
    const s = states[key];
    if (s === "current") add(k.made, key, zonePrint(db, z, index));
    else if (s === "read") add(k.read, key, zonePrint(db, z, index));
    else if (s === "failed") k.failed.add(key);
    else if (!s) add(k.unknown, key, zonePrint(db, z, index));
  }
}

/** These zones' copper in `db` was just worked out for `db`; `failed`: these couldn't be. */
export function poursFilled(designId: string, db: Layout, filled: Iterable<number>, failed: Iterable<number> = []): void {
  const k = keptOf(designId), zones = topCell(db).zones ?? [];
  for (const i of filled) {
    if (!zones[i]) continue;
    add(k.made, zoneKey(zones[i], i), zonePrint(db, zones[i]!, i));
    k.failed.delete(zoneKey(zones[i], i));
  }
  for (const i of failed) if (zones[i]) k.failed.add(zoneKey(zones[i], i));
}

/**
 * How the pours stand after some of them were filled while the layout was read: these are `read`, and one that looks at
 * them is old, as its kept copper was made without theirs (a higher pour that couldn't be filled before, say).
 */
export function poursAfterReading(db: Layout, states: PourStates, filled: ReadonlySet<number>, failed: ReadonlySet<number>): PourStates {
  const zones = topCell(db).zones ?? [], out = { ...states };
  zones.forEach((z, i) => {
    const key = zoneKey(z, i);
    if (failed.has(i)) out[key] = "failed";
    else if (filled.has(i)) out[key] = "read";
    else if ((out[key] === "current" || out[key] === "read") && [...filled].some((f) => looksAt(db, z, i, zones[f]!, f))) out[key] = "old";
  });
  return out;
}

/** How the open cell's pours stand. */
export function pourStates(db: Layout, designId: string): PourStates {
  const k = kept.get(designId), out: PourStates = {};
  for (const { z, index, key } of k ? pours(db) : []) {
    const p = zonePrint(db, z, index);
    if (k!.made.get(key)?.has(p)) out[key] = "current";
    else if (k!.failed.has(key)) out[key] = "failed";
    else if (k!.read.get(key)?.has(p)) out[key] = "read";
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
  /** Pours that may be wrong: it can't be told, or not all rules were known when they were filled. */
  unsure: string[];
  /** Copper that can't be filled again, with a change since it was read in. */
  changed: string[];
  /** Cells' layouts placed here (D0541) whose pours are older than a correction of the parts in them, and what to do. */
  placed: string[];
  /** What else is worth knowing. */
  notes: string[];
}

/** Placed cells marked so (`Cell.poursOld`): their copper can't be filled here, only taken again from the original. */
function placedOld(db: Layout, wanted: (z: LayoutZone) => boolean): string[] {
  const top = topCell(db), byName = new Map(db.cells.map((c) => [c.name, c]));
  return blocksIn(db.cells, top).flatMap(({ at, block, cell }) => {
    const c = byName.get(cell);
    if (!c?.poursOld || !c.zones?.some((z) => !z.keepout && wanted(z))) return [];
    const above = at.includes("/") ? `, then update it in the cell it is placed in, and so on up to ${at.split("/")[0]} here` : `, then update ${at} here`;
    const path = at.split("/"), inner = path.pop()!, holder = blocksIn(db.cells, top).find((b) => b.at === path.join("/"))?.block.name;
    const gone = holder ? `open ${holder}, take ${inner} off its board, then update ${path.join("/")}${path.length > 1 ? " in the cell it is placed in, and so on up," : ""} here` : `take ${at} off the board`;
    return [`The pours inside ${at} (${block.name}) are older than its parts: pads in it were corrected, so its copper may touch them. They can't be refilled here. Open ${block.name}, refill its pours there and check its pads${above} (Update the layouts of cells in the layout window's commands; place_cell_layout with update in the chat). If ${block.name} isn't there any more, ${gone}.`];
  });
}

/** `layers`: only the pours on one of these (ids or names). */
export function pourProblems(db: Layout, states: PourStates, layers?: readonly string[]): PourProblems {
  const bad: string[] = [], unsure: string[] = [], changed: string[] = [], notes: string[] = [];
  const wanted = (on: readonly string[]) => !layers || on.some((l) => layers.some((w) => w === l || w === name(l) || layerMatches(w, l)));
  const name = (id: string) => db.technology.layers.find((l) => l.id === id)?.name;
  for (const { z, index, key, layers: on } of pours(db)) {
    if (!wanted(on)) continue;
    const who = `Zone ${index + 1}${z.name ? ` "${z.name}"` : ""} (${z.net ?? "no net"}) on ${on.join(", ")}`, s = states[key], none = !z.fills.length;
    if (fixed(z)) {
      if (none) bad.push(`${who} has no copper and no outline to fill: its copper came with the board that was read in, and isn't here any more. Start the layout from that board again, or draw the pour anew.`);
      else if (s === "old") changed.push(`${who} came without its outline, so it can't be filled again, and something changed since it was read in: run the design check, or draw it anew.`);
      else notes.push(`${who} came without its outline: its copper is written as it was read in.`);
    } else if (s === "failed") bad.push(`${who} couldn't be filled${none ? " and has no copper" : ", so its copper is older than the layout"}; moving its outline or the shapes at it a little can help.`);
    // FITTED (from KiCad's files, not its source): `(fill yes …)` with no filled polygon was filled there, and nothing of it fits.
    else if (none && s !== "current" && s !== "read" && !(s === undefined && z.filled)) bad.push(`${who} has no copper: it hasn't been filled.`);
    else if (s === "old") bad.push(`${who} is older than the layout: something changed since it was filled.`);
    else if (none) notes.push(`${who} was filled and got no copper: nothing of it fits.`);
    else if (s === "read") unsure.push(`${who} was filled while the layout was read, with the technology's rules only: clearances from the knowledge or a KiCad project aren't in it.`);
    else if (!s) unsure.push(`${who}: it can't be told whether it was filled after the last change to the layout.`);
  }
  return { bad, unsure, changed, placed: placedOld(db, (z) => wanted(zoneLayers(db, z))), notes };
}

const REFILL = "Refill the pours (Shift+B in the layout window; refill_pours in the chat)";

/** What to say when the layout opens; undefined when every pour is as it should be. */
export function poursText(db: Layout, states: PourStates): string | undefined {
  const { bad, unsure, changed, placed } = pourProblems(db, states);
  const inside = placed.length ? [...placed, "Fab files aren't written until then."] : [];
  if (!bad.length && !unsure.length) return [...changed, ...inside].join(" ") || undefined;
  const until = bad.length && db.technology.kind !== "ic" ? ": fab files aren't written until then" : bad.length ? "" : " to be sure";
  return [...bad, ...unsure, ...changed, `${REFILL}${until}.`, ...inside].join(" ");
}

/**
 * Before any fab file is written: throws when a pour's copper is old or missing, else gives the notes for the files.
 * GDS holds no pours (gds.ts says so in its warnings), so an IC cell's aren't looked at.
 * `kicad`: the board is a `.kicad_pcb`, which KiCad fills and which doesn't say when it was filled.
 */
export function poursForFab(db: Layout, states: PourStates = {}, opts: { layers?: readonly string[]; kicad?: boolean } = {}): string[] {
  if (db.technology.kind === "ic") return [];
  const { bad, unsure, changed, placed, notes } = pourProblems(db, states, opts.layers);
  const refill = opts.kicad ? "Fill the zones in KiCad (B there) and save the board" : REFILL;
  if (bad.length || placed.length) throw new Error(`No fab files written, a pour's copper would be wrong. ${[...bad, ...(bad.length ? [`${refill}, then write them again.`] : []), ...placed].join(" ")}`);
  return [...unsure.map((n) => `${n} ${refill} to be sure.`), ...changed, ...notes];
}

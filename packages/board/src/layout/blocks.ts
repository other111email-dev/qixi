/**
 * A cell's layout inside another cell's layout (D0541), as Virtuoso places a layout view in the layout above: the
 * cell's tracks, vias, pours and parts are one **block**, an instance (`Instance.block`) of a copy of its board cell.
 *
 * One rule keeps it honest: whatever reads the board's copper reads `expandBlocks(db)`, the same layout with every block
 * taken apart into plain tracks, vias, zones and footprints at their place, on the parent's nets. So the checks, the
 * pours, the ratsnest, the router, the fab files, the KiCad file and the 3D view need no notion of a block. What edits
 * the layout keeps working on `db`, where the block is one thing. The blocks' objects come after the board's own in each
 * list, so an index into the board's own shapes, vias or zones means the same in both.
 *
 * Portable (D0019).
 */
import { instanceXform, kiround, transformGeom, type Xform } from "./geometry.ts";
import { layoutHash, sameCell } from "./layout-jsonl.ts";
import type { Cell, Instance, Layout, LayoutShape, LayoutZone, NmPoint, Technology } from "./model.ts";

/** A block's part or net in the parent's names: "A1/R1". */
export const inBlock = (block: string, name: string): string => `${block}/${name.replace(/^\//, "")}`;
/** The name of a block's cell: the original's name and what it held ("sensor@1a2b3c4d5e6f7a8b"). */
export const BLOCK_CELL = /@[0-9a-f]{8,16}$/;

const topOf = (db: Layout): Cell | undefined => db.cells.find((c) => c.name === db.top);
export const blocksOf = (db: Layout): Instance[] => topOf(db)?.instances.filter((i) => i.block) ?? [];
/** The block a part belongs to ("A1/R1" → "A1"), if it is one's. */
export const blockOf = (db: Layout, part: string): Instance | undefined => (part.includes("/") ? blocksOf(db).find((b) => part.startsWith(`${b.name}/`)) : undefined);

/** Every net in a board cell: its copper's and its footprints' pads'. */
export function cellNets(c: Cell): string[] {
  const out = new Set<string>();
  const add = (n: string | null | undefined) => void (n && out.add(n));
  for (const s of c.shapes) add(s.net);
  for (const v of c.vias ?? []) add(v.net);
  for (const z of c.zones ?? []) add(z.net);
  for (const i of c.instances) for (const n of i.pcb?.nets ?? []) add(n);
  return [...out].sort();
}

/**
 * The parent's name of each of a block's nets: what its pins give (`block.nets`), else a name of its own ("A1/SENSE").
 * An own name never equals another net's, inside or out: two nets that only share a name must not read as one.
 */
export function blockNetNames(db: Layout, b: Instance): Map<string, string> {
  const cell = db.cells.find((c) => c.name === b.cell), given = b.block?.nets ?? {};
  const taken = new Set([...cellNets(topOf(db)!), ...blocksOf(db).flatMap((x) => Object.values(x.block!.nets))]);
  const out = new Map<string, string>();
  for (const n of cell ? cellNets(cell) : []) {
    if (Object.hasOwn(given, n)) {
      out.set(n, given[n]!);
      continue;
    }
    const base = inBlock(b.name, n);
    let name = base;
    for (let k = 2; taken.has(name); k++) name = `${base}~${k}`;
    taken.add(name);
    out.set(n, name);
  }
  return out;
}

const turn = (v: number): number => {
  const a = ((v % 360) + 360) % 360;
  return Math.round((a > 180 ? a - 360 : a) * 1e6) / 1e6;
};
/** A shape through a block's place. A text of a part keeps upright, as KiCad's do when a footprint turns (commands.ts keepUpright). */
function placeShape(s: LayoutShape, t: Xform, rot: number): LayoutShape {
  const g = transformGeom(s.geom, t, rot);
  return { ...s, geom: g.type === "text" ? { ...g, rotation: turn(g.rotation) } : g };
}
const placeZone = (z: LayoutZone, t: Xform, rot: number): LayoutZone => ({
  ...z,
  ...(z.outline ? { outline: z.outline.map(t) } : {}),
  ...(z.holes ? { holes: z.holes.map((h) => h.map(t)) } : {}),
  ...(z.hatch ? { hatch: { ...z.hatch, orientation: turn(z.hatch.orientation + rot) } } : {}),
  fills: z.fills.map((f) => ({ ...f, points: f.points.map(t) })),
});

/** Why this layout's blocks can't be taken apart, in words (none: they can). `validateLayout` refuses such a layout. */
export function blockProblems(db: Layout): string[] {
  const out: string[] = [];
  for (const c of db.cells) for (const b of c.instances) {
    if (!b.block) continue;
    const what = `${b.name} (the layout of ${b.block.name})`;
    const cell = db.cells.find((x) => x.name === b.cell);
    if (!cell) out.push(`${what}: its copy isn't in this layout`);
    if (c.name !== db.top || cell?.instances.some((i) => i.block)) out.push(`${what}: a cell's layout inside one that is itself inside another isn't possible yet (one level only)`);
    if (b.mirror || (b.mag ?? 1) !== 1 || b.array) out.push(`${what} can be moved and turned, not flipped to the other side, mirrored, scaled or repeated yet`);
    if (db.technology.kind !== "pcb") out.push(`${what}: only on a board`);
  }
  return out;
}

const expanded = new WeakMap<Layout, Layout>();
/**
 * The layout with its blocks taken apart (see the top of this file); the same object when it has none. Throws when a
 * block can't be: copper that is only sometimes there would be worse than none of the answer.
 */
export function expandBlocks(db: Layout): Layout {
  const top = topOf(db);
  if (!top?.instances.some((i) => i.block)) return db;
  const have = expanded.get(db);
  if (have) return have;
  const bad = blockProblems(db);
  if (bad.length) throw new Error(bad.join("; "));
  const cells = new Map(db.cells.map((c) => [c.name, c]));
  const out: Cell = { ...top, shapes: [...top.shapes], instances: top.instances.filter((i) => !i.block), vias: [...(top.vias ?? [])], zones: [...(top.zones ?? [])] };
  // A block's pours are copied as they were filled, so the board's own keep clear of them: they rank above, here and in the KiCad file.
  const above = Math.max(-1, ...(top.zones ?? []).filter((z) => !z.keepout).map((z) => z.priority ?? 0)) + 1;
  for (const b of top.instances) {
    if (!b.block) continue;
    const c = cells.get(b.cell)!, t = instanceXform(b), rot = b.rotation ?? 0;
    const zero = t({ x: 0, y: 0 }), turned = (v: NmPoint): NmPoint => ({ x: t(v).x - zero.x, y: t(v).y - zero.y });
    const names = blockNetNames(db, b);
    const net = (n: string) => names.get(n) ?? inBlock(b.name, n);
    const netOf = (n: string | null | undefined) => (n ? net(n) : n);
    const id = (kind: string, o: { id?: string | undefined }, k: number) => `${b.id ?? b.name}/${o.id ?? `${kind}${k}`}`;
    c.shapes.forEach((s, k) => out.shapes.push({ ...placeShape(s, t, rot), id: id("s", s, k), ...(s.net !== undefined ? { net: netOf(s.net) ?? null } : {}) }));
    (c.vias ?? []).forEach((v, k) => out.vias!.push({ ...v, id: id("v", v, k), at: t(v.at), net: netOf(v.net) ?? null }));
    (c.zones ?? []).forEach((z, k) => out.zones!.push({ ...placeZone(z, t, rot), id: id("z", z, k), net: netOf(z.net) ?? null, ...(z.name ? { name: inBlock(b.name, z.name) } : {}), ...(z.keepout ? {} : { priority: above + (z.priority ?? 0) }) }));
    c.instances.forEach((i, k) => {
      const name = inBlock(b.name, i.name);
      const { sourceId: _s, ...rest } = i;
      const next: Instance = { ...rest, id: id("i", i, k), name, at: t(i.at), rotation: turn((i.rotation ?? 0) + rot) };
      // An array's steps turn with the block.
      if (i.array) next.array = { ...i.array, col: turned(i.array.col), row: turned(i.array.row) };
      if (i.pcb) next.pcb = {
        ...i.pcb,
        nets: i.pcb.nets.map((n) => netOf(n) ?? null),
        // Its reference reads as the part is called here ("A1/R1"): the board may have an R1 of its own.
        labels: i.pcb.labels.map((s) => {
          const p = placeShape(s, t, rot);
          return p.geom.type === "text" ? { ...p, geom: { ...upright(p.geom), ...(p.geom.text === i.name ? { text: name } : {}) } } : p;
        }),
      };
      out.instances.push(next);
    });
  }
  const r: Layout = { ...db, cells: db.cells.map((c) => (c === top ? out : c)) };
  expanded.set(db, r);
  return r;
}

/** pcb_text.cpp PCB_TEXT::KeepUpright as commands.ts has it (not imported: commands.ts reads this file). */
function upright(g: Extract<LayoutShape["geom"], { type: "text" }>): typeof g {
  const a = ((g.rotation % 360) + 360) % 360;
  if (g.unlocked || a < 180) return g;
  const swap: Record<string, string> = { left: "right", right: "left", top: "bottom", bottom: "top" };
  return { ...g, rotation: turn(a - 180), ...(g.justify ? { justify: g.justify.map((j) => swap[j] ?? j) } : {}) };
}

/**
 * The parent's schematic with each block's parts in place of the part they are the layout of: a net on its pin has the
 * pads on that net inside instead, and its own nets are nets too. So the comparison sees a wrong or missing connection
 * at a block as at any part. What is inside is taken from its layout: whether that matches its own schematic is that
 * cell's check. What the layout can't answer for stays as the part's own pin, so it shows as missing: a connected pin
 * with nothing behind it inside, or whose net has no copper there, and a pin on another net than the one that has its
 * inside net. A pin the schematic leaves unconnected asks for nothing.
 */
export function schematicWithBlocks<N extends { name: string; nodes: { ref: string; pin: string }[] }>(db: Layout, schematic: N[], opts: { schematicParts?: string[] } = {}): { schematic: N[]; opts: { schematicParts?: string[] } } {
  const blocks = blocksOf(db);
  if (!blocks.length) return { schematic, opts };
  const of = new Map(blocks.map((b) => {
    const pads = new Map<string, { ref: string; pin: string }[]>(), parts: string[] = [];
    for (const i of db.cells.find((c) => c.name === b.cell)?.instances ?? []) {
      if (!i.pcb) continue;
      parts.push(inBlock(b.name, i.name));
      (db.cells.find((c) => c.name === i.cell)?.pads ?? []).forEach((p, k) => {
        const n = i.pcb!.nets[k];
        if (n && p.number) (pads.get(n) ?? pads.set(n, []).get(n)!).push({ ref: inBlock(b.name, i.name), pin: p.number });
      });
    }
    return [b.name, { b, pads, parts, names: blockNetNames(db, b), done: new Set<string>() }] as const;
  }));
  const loose = (net: string) => net.startsWith("unconnected-");
  // The schematic's net that has each inside net, whatever the order of the list: the one it was placed on, else a
  // connected one, else the unconnected pin's.
  const owner = new Map<string, string>(), key = (ref: string, net: string) => `${ref}\n${net}`;
  for (const n of schematic) for (const x of n.nodes) {
    const k = of.get(x.ref), net = k?.b.block!.pins[x.pin];
    if (!k || net === undefined) continue;
    const at = key(x.ref, net), was = owner.get(at);
    if (was === undefined || n.name === k.b.block!.nets[net] || (loose(was) && !loose(n.name))) owner.set(at, n.name);
  }
  const out = schematic.map((n) => ({
    ...n,
    nodes: n.nodes.flatMap((x) => {
      const k = of.get(x.ref);
      if (!k) return [x];
      const net = k.b.block!.pins[x.pin];
      const pads = net === undefined ? undefined : k.pads.get(net);
      if (net === undefined || !pads || owner.get(key(x.ref, net)) !== n.name) return loose(n.name) ? [] : [x];
      if (k.done.has(net)) return [];
      k.done.add(net);
      return pads;
    }),
  }));
  const own = [...of.values()].flatMap((k) => [...k.pads].filter(([n]) => !k.done.has(n)).map(([n, nodes]) => ({ name: k.names.get(n)!, nodes }) as N));
  // The parts are named here, the block itself only where one of its pins has no copper.
  const left = new Set(out.flatMap((n) => n.nodes.map((x) => x.ref)));
  return { schematic: [...out, ...own], opts: { ...opts, ...(opts.schematicParts || of.size ? { schematicParts: [...(opts.schematicParts ?? []).filter((r) => !of.has(r) || left.has(r)), ...[...of.values()].flatMap((k) => k.parts)] } : {}) } };
}

// ---------------------------------------------------------------------------------------------------------------------
// Making a block of a cell's layout.

const conductors = (t: Technology): string[] => t.layers.filter((l) => l.role === "conductor").sort((a, b) => a.order - b.order).map((l) => l.id);

export interface BlockCopy {
  /** The original's board cell, its origin at the middle of its outline (else of its copper), without its board edge. */
  cell: Cell;
  /** The footprint cells it places, by the original's names. */
  cells: Cell[];
  /** What the original held: another hash means it has changed since. */
  hash: string;
  notes: string[];
}

const plain = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(plain) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k, x]) => k !== "id" && k !== "ord" && k !== "sourceId" && x !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, x]) => [k, plain(x)])) : v;
const hashOf = (v: unknown): string => {
  const s = JSON.stringify(plain(v));
  return layoutHash(s) + layoutHash([...s].reverse().join(""));
};

/** Copy a cell's layout for placing it elsewhere. Throws, saying why, when it can't be one block. */
export function blockCopy(db: Layout, name: string): BlockCopy {
  const top = topOf(db);
  if (!top) throw new Error(`${name}'s layout has no board cell`);
  if (db.technology.kind !== "pcb") throw new Error(`${name}'s layout is a chip's (${db.technology.name}): only a board's layout can be placed in a board's`);
  if (top.instances.some((i) => i.block)) throw new Error(`${name}'s layout holds another cell's layout itself: one level only for now`);
  const outlineLayers = new Set(db.technology.layers.filter((l) => l.role === "outline").map((l) => l.id));
  const edge = top.shapes.filter((s) => s.purpose === "outline" || outlineLayers.has(s.layer));
  const rest = top.shapes.filter((s) => !edge.includes(s));
  if (!rest.length && !top.instances.length && !top.vias?.length && !top.zones?.length) throw new Error(`${name}'s layout is empty: lay it out first`);
  const used = new Set(top.instances.map((i) => i.cell));
  const cells = db.cells.filter((c) => c !== top && used.has(c.name));
  // The origin in its middle: it turns about itself, and where the original was drawn doesn't matter.
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const see = (p: NmPoint) => { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); };
  const seeShape = (s: LayoutShape) => {
    const g = s.geom;
    if (g.type === "circle") (see({ x: g.center.x - g.radius, y: g.center.y - g.radius }), see({ x: g.center.x + g.radius, y: g.center.y + g.radius }));
    else if (g.type === "text") see(g.at);
    else (g.type === "arc" ? [g.start, g.mid, g.end] : g.points).forEach(see);
  };
  edge.forEach(seeShape);
  if (!Number.isFinite(x0)) {
    rest.forEach(seeShape);
    for (const v of top.vias ?? []) see(v.at);
    for (const i of top.instances) see(i.at);
    for (const z of top.zones ?? []) z.outline?.forEach(see);
  }
  if (!Number.isFinite(x0)) (x0 = y0 = x1 = y1 = 0);
  const mid = { x: kiround((x0 + x1) / 2), y: kiround((y0 + y1) / 2) };
  const t: Xform = (p) => ({ x: p.x - mid.x, y: p.y - mid.y });
  const cell: Cell = {
    name,
    shapes: rest.map((s) => ({ ...s, geom: transformGeom(s.geom, t) })),
    instances: top.instances.map((i) => ({ ...i, at: t(i.at), ...(i.pcb ? { pcb: { ...i.pcb, labels: i.pcb.labels.map((s) => ({ ...s, geom: transformGeom(s.geom, t) })) } } : {}) })),
    vias: (top.vias ?? []).map((v) => ({ ...v, at: t(v.at) })),
    zones: (top.zones ?? []).map((z) => placeZone(z, t, 0)),
  };
  const notes = edge.length ? [`${name}'s board edge isn't copied${edge.length > 1 && edge.some((s) => s.geom.type !== "path" && s.geom.type !== "arc") ? ", nor any cut-out in it: draw those on this board" : ""}.`] : [];
  return { cell, cells, hash: hashOf([cell, cells]), notes };
}

/** Whether a block of this technology fits the board: the same one, with the same copper layers. In words when it doesn't. */
export function blockFits(board: Technology, block: Technology, name: string): string | undefined {
  const a = conductors(board), b = conductors(block);
  if (a.join() !== b.join()) return `${name}'s layout has ${b.length} copper layers and this board has ${a.length}: they must be the same`;
  if (board.id !== block.id) return `${name}'s layout is made for ${block.name} and this board for ${board.name}: they must be the same technology`;
  return undefined;
}

/**
 * The cells to add to `db` for a copy, renamed where the board has another cell of that name (its own, older version of a
 * footprint), and the name of the block's cell.
 */
export function blockCells(db: Layout, copy: BlockCopy): { add: Cell[]; cell: string } {
  const add: Cell[] = [], names = new Map<string, string>();
  for (const c of copy.cells) {
    const mine = db.cells.find((x) => x.name === c.name);
    let name = c.name;
    if (mine && !sameCell(mine, c)) name = `${c.name}@${hashOf(c)}`;
    names.set(c.name, name);
    if (!db.cells.some((x) => x.name === name)) add.push(name === c.name ? c : { ...c, name });
  }
  const cell = `${copy.cell.name}@${copy.hash}`;
  if (!db.cells.some((x) => x.name === cell)) add.push({ ...copy.cell, name: cell, instances: copy.cell.instances.map((i) => ({ ...i, cell: names.get(i.cell) ?? i.cell })) });
  return { add, cell };
}

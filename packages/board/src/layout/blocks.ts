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
 * A block's cell may hold blocks of its own, to any depth: each is taken apart in the cell it is placed in, from the inside
 * out, so its names there ("B1/SENSE") are the ones the next one up sees ("A1/B1/SENSE"). A block with `mirror` is on the
 * other side of the board: its cell, already taken apart, is flipped whole (flip.ts, as KiCad's PCB_GROUP::Flip).
 *
 * Portable (D0019).
 */
import { instanceXform, kiround, transformGeom, type Xform } from "./geometry.ts";
import { cannotFlip, flippedBoardCell, flippedFootprint } from "./flip.ts";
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

/** Every net in a board cell with no blocks (`flatCell`): its copper's and its footprints' pads'. */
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
 * `parent`: the cell it is placed in (default the board).
 */
export function blockNetNames(db: Layout, b: Instance, parent: Cell = topOf(db)!): Map<string, string> {
  const cell = db.cells.some((c) => c.name === b.cell) ? flatCell(db, b.cell) : undefined, given = b.block?.nets ?? {};
  const taken = new Set([...cellNets(parent), ...parent.instances.flatMap((x) => (x.block ? Object.values(x.block.nets) : []))]);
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

/** Why a block's cell, or one inside it, can't go on the other side of the board; undefined when it can. */
export function blockCannotFlip(db: Layout, b: Instance): string | undefined {
  const seen = new Set<string>();
  const walk = (name: string): string | undefined => {
    const c = db.cells.find((x) => x.name === name);
    if (!c || seen.has(name)) return undefined;
    seen.add(name);
    return cannotFlip(c) ?? c.instances.filter((i) => i.block).map((i) => walk(i.cell)).find(Boolean);
  };
  return walk(b.cell);
}

/** Why this layout's blocks can't be taken apart, in words (none: they can). `validateLayout` refuses such a layout. */
export function blockProblems(db: Layout): string[] {
  const out: string[] = [];
  if (!db.cells.some((c) => c.instances.some((i) => i.block))) return out;
  const cells = new Map(db.cells.map((c) => [c.name, c]));
  const held = new Set([db.top, ...db.cells.flatMap((c) => c.instances.filter((i) => i.block).map((i) => i.cell))]);
  for (const c of db.cells) for (const b of c.instances) {
    if (!b.block) continue;
    const what = `${b.name} (the layout of ${b.block.name})`;
    if (!cells.has(b.cell)) out.push(`${what}: its copy isn't in this layout`);
    if (!held.has(c.name)) out.push(`${what} is inside ${c.name}, which is a footprint: a cell's layout goes on a board, or in another cell's layout`);
    if ((b.mag ?? 1) !== 1 || b.array) out.push(`${what} can be moved, turned and flipped to the other side, not scaled or repeated`);
    if (b.mirror) {
      const why = blockCannotFlip(db, b);
      if (why) out.push(`${what} can't be on the other side: ${why}`);
    }
    if (db.technology.kind !== "pcb") out.push(`${what}: only on a board`);
  }
  // A cell inside itself would never end.
  const done = new Set<string>(), open = new Set<string>();
  const walk = (name: string): boolean => {
    if (open.has(name)) return true;
    if (done.has(name)) return false;
    open.add(name);
    const loop = (cells.get(name)?.instances ?? []).some((i) => i.block && walk(i.cell));
    open.delete(name);
    done.add(name);
    return loop;
  };
  for (const c of db.cells) if (walk(c.name)) {
    out.push(`${c.name} holds its own layout: a cell can't be inside itself`);
    break;
  }
  return out;
}

/** What `db` holds taken apart, kept as long as `db` is: each cell once, and the mirrored footprints it needed. */
interface Taken { flat: Map<string, Cell>; flipped: Map<string, Cell>; extra: Cell[]; mirrored: Map<string, string> }
const taken = new WeakMap<Layout, Taken>();
const takenOf = (db: Layout): Taken => {
  let t = taken.get(db);
  if (!t) {
    const bad = blockProblems(db);
    if (bad.length) throw new Error(bad.join("; "));
    taken.set(db, (t = { flat: new Map(), flipped: new Map(), extra: [], mirrored: new Map() }));
  }
  return t;
};

/** One cell of the layout with the blocks in it taken apart; the cell itself when it has none. Its nets are in its own names. */
export function flatCell(db: Layout, name: string): Cell {
  const cell = db.cells.find((c) => c.name === name);
  if (!cell) throw new Error(`No cell "${name}" in the layout`);
  if (!cell.instances.some((i) => i.block)) return cell;
  const t = takenOf(db);
  let out = t.flat.get(name);
  if (!out) t.flat.set(name, (out = takeApart(db, cell)));
  return out;
}
/** `flatCell` as it is on the other side of the board. */
function flippedFlat(db: Layout, name: string): Cell {
  const t = takenOf(db);
  let out = t.flipped.get(name);
  if (!out) t.flipped.set(name, (out = flippedBoardCell(db.technology, flatCell(db, name), (n) => {
    let m = t.mirrored.get(n);
    if (m === undefined) {
      const cells = [...db.cells, ...t.extra], src = cells.find((c) => c.name === n);
      if (!src) return n;
      const r = flippedFootprint(db.technology, cells, src);
      if (r.add) t.extra.push(r.cell);
      t.mirrored.set(n, (m = r.cell.name));
    }
    return m;
  })));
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
  const out = flatCell(db, db.top);
  const r: Layout = { ...db, cells: [...db.cells.map((c) => (c === top ? out : c)), ...takenOf(db).extra] };
  expanded.set(db, r);
  return r;
}

function takeApart(db: Layout, parent: Cell): Cell {
  const out: Cell = { ...parent, shapes: [...parent.shapes], instances: parent.instances.filter((i) => !i.block), vias: [...(parent.vias ?? [])], zones: [...(parent.zones ?? [])] };
  // A block's pours are copied as they were filled, so the board's own keep clear of them: they rank above, here and in the KiCad file.
  const above = Math.max(-1, ...(parent.zones ?? []).filter((z) => !z.keepout && !z.teardrop).map((z) => z.priority ?? 0)) + 1;
  for (const b of parent.instances) {
    if (!b.block) continue;
    // Flipped first (y → −y in its own frame), then turned and moved: `instanceXform`'s order.
    const c = b.mirror ? flippedFlat(db, b.cell) : flatCell(db, b.cell);
    const t = instanceXform({ ...b, mirror: false }), rot = b.rotation ?? 0;
    const zero = t({ x: 0, y: 0 }), turned = (v: NmPoint): NmPoint => ({ x: t(v).x - zero.x, y: t(v).y - zero.y });
    const names = blockNetNames(db, b, parent);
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
        // Not fitted: none of what is in it.
        ...(b.block!.dnp ? { dnp: true } : {}),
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
  return out;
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
  // The expanded layout's cells: a footprint of a cell on the other side is only there.
  const cells = new Map(expandBlocks(db).cells.map((c) => [c.name, c]));
  const of = new Map(blocks.map((b) => {
    const pads = new Map<string, { ref: string; pin: string }[]>(), parts: string[] = [];
    // The parts of the cells inside it too, by their names in it ("B1/R1").
    for (const i of db.cells.some((c) => c.name === b.cell) ? flatCell(db, b.cell).instances : []) {
      if (!i.pcb) continue;
      parts.push(inBlock(b.name, i.name));
      (cells.get(i.cell)?.pads ?? []).forEach((p, k) => {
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
  /** The cells it places, by the original's names, each after those it places itself: footprints, and the copies of the cells' layouts in it. */
  cells: Cell[];
  /** Every net in it, those of the cells' layouts inside too, and how many parts. */
  nets: string[];
  parts: number;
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
  const outlineLayers = new Set(db.technology.layers.filter((l) => l.role === "outline").map((l) => l.id));
  const edge = top.shapes.filter((s) => s.purpose === "outline" || outlineLayers.has(s.layer));
  const rest = top.shapes.filter((s) => !edge.includes(s));
  if (!rest.length && !top.instances.length && !top.vias?.length && !top.zones?.length) throw new Error(`${name}'s layout is empty: lay it out first`);
  const used = new Set<string>();
  const use = (c: Cell): Cell[] => c.instances.flatMap((i) => {
    const x = used.has(i.cell) ? undefined : db.cells.find((y) => y.name === i.cell);
    if (!x) return [];
    used.add(i.cell);
    return [...use(x), x];
  });
  const inside = use(top);
  // In the layout's own order while nothing in it is nested: what was hashed before blocks could be.
  const cells = inside.some((c) => c.instances.length) ? inside : db.cells.filter((c) => inside.includes(c));
  const flat = flatCell(db, top.name);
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
  return { cell, cells, nets: cellNets(flat), parts: flat.instances.length, hash: hashOf([cell, cells]), notes };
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
  const placed = (c: Cell): Cell => (c.instances.some((i) => (names.get(i.cell) ?? i.cell) !== i.cell) ? { ...c, instances: c.instances.map((i) => ({ ...i, cell: names.get(i.cell) ?? i.cell })) } : c);
  const layouts = new Set([copy.cell, ...copy.cells].flatMap((c) => c.instances.filter((i) => i.block).map((i) => i.cell)));
  for (const c of copy.cells) {
    const mine = db.cells.find((x) => x.name === c.name);
    let name = c.name;
    // A cell's layout is named by what it holds: the same name is the same layout.
    if (mine && !layouts.has(c.name) && !sameCell(mine, c)) name = `${c.name}@${hashOf(c)}`;
    names.set(c.name, name);
    if (!db.cells.some((x) => x.name === name)) add.push({ ...placed(c), name });
  }
  const cell = `${copy.cell.name}@${copy.hash}`;
  if (!db.cells.some((x) => x.name === cell)) add.push({ ...placed(copy.cell), name: cell });
  return { add, cell };
}

/** The cells whose layouts are inside this copy, at any depth: what each block says of its original, and where it is ("B1", "B1/C2"). */
export function blocksIn(cells: readonly Cell[], cell: Cell, path = ""): { at: string; block: NonNullable<Instance["block"]>; cell: string }[] {
  return cell.instances.flatMap((i) => {
    if (!i.block) return [];
    const at = `${path}${i.name}`, c = cells.find((x) => x.name === i.cell);
    return [{ at, block: i.block, cell: i.cell }, ...(c ? blocksIn(cells, c, `${at}/`) : [])];
  });
}

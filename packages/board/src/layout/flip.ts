/**
 * The other side of the board: a layer's pair, and a footprint, a drawing or a whole board cell mirrored onto it.
 *
 * KiCad 9.0.8, read, not copied (D0023): with FLIP_DIRECTION::TOP_BOTTOM only y is mirrored. pad.cpp PAD::Flip (offset,
 * trapezoid delta, chamfered corners, padstack, layers, custom primitives), zone.cpp ZONE::Flip (outline, fills, layers),
 * pcb_track.cpp PCB_TRACK / PCB_ARC / PCB_VIA::Flip (a through via keeps its layers, another's go to their pairs),
 * pcb_text.cpp PCB_TEXT::Flip (180° − θ, mirrored when its layer has a side), footprint.cpp FOOTPRINT::Flip (−θ),
 * padstack.cpp PADSTACK::FlipLayers. pcb_group.cpp PCB_GROUP::Flip flips each item about the group's one centre, as
 * `flippedBoardCell` does.
 *
 * Here the copy is the mirror image throughout. KiCad leaves some of it as it was (tests/kicad-oracle/blocks.test.ts has
 * the first four side by side with 9.0.9):
 * - inner copper stays on its layer. Here In1 and In2 of a 4-layer board change places, so what was next to the parts still
 *   is. (layer_id.cpp FlipLayer is meant to; its arithmetic is for the layer numbers of before version 9.)
 * - a via's sizes per layer stay on their layers (PCB_VIA::Flip has no FlipLayers, PAD::Flip has).
 * - a footprint's text keeps its justification: read the right way up, it lands on the other side of its anchor.
 * - a pad's thermal spokes keep their angle.
 * - which end of a via is covered by mask, and the turn of a pour's hatch.
 *
 * Portable (D0019).
 */
import { sameCell, sameFootprint } from "./layout-jsonl.ts";
import type { Cell, CellPad, Geom, Instance, Layout, LayoutShape, LayoutVia, LayoutZone, NmPoint, TechLayer, Technology } from "./model.ts";

/** A layer's pair on the other side (LSET::FlipStandardLayers); unchanged when it has none. */
export function flipLayer(tech: Technology, id: string): string {
  const has = (x: string) => tech.layers.some((l) => l.id === x);
  const fb = /^([FB])\.(.+)$/.exec(id);
  if (fb) {
    const other = `${fb[1] === "F" ? "B" : "F"}.${fb[2]}`;
    if (has(other)) return other;
  }
  const inner = /^In(\d+)\.Cu$/.exec(id);
  if (inner) {
    const n = tech.layers.filter((l) => /^In\d+\.Cu$/.test(l.id)).length;
    // FlipStandardLayers reverses the inner layers only with ≥ 4 copper layers (≥ 2 inner).
    if (n >= 2) return `In${n + 1 - Number(inner[1])}.Cu`;
    return id;
  }
  // Other naming: the layer of the same role on the other side, if there is exactly one.
  const l = tech.layers.find((x) => x.id === id);
  if (l?.side) {
    const pair = tech.layers.filter((x: TechLayer) => x.role === l.role && x.side && x.side !== l.side);
    if (pair.length === 1) return pair[0]!.id;
  }
  return id;
}

const half = (deg: number): number => {
  const a = ((deg % 360) + 360) % 360;
  return Math.round((a > 180 ? a - 360 : a) * 1e6) / 1e6 + 0;
};
const flipY = (p: NmPoint): NmPoint => ({ x: p.x, y: -p.y + 0 });
const OPPOSITE: Record<string, string> = { left: "right", right: "left", top: "bottom", bottom: "top" };

/** BOARD_ITEM::IsSideSpecific: a text on a layer with a side reads mirrored on the other one. */
const sided = (tech: Technology, layer: string): boolean => /^[FB]\./.test(layer) || !!tech.layers.find((l) => l.id === layer)?.side;

/** Whether a text on `layer` is written mirrored so that it reads right from the side it is on: a layer of the bottom. */
export const readsMirrored = (tech: Technology, layer: string): boolean => /^B\./.test(layer) || tech.layers.find((l) => l.id === layer)?.side === "bottom";

/**
 * A drawing mirrored about y = 0. A text goes to 180° − θ; one that is kept upright (a footprint's, unless `unlocked`) is
 * written the way it is then read, −θ, with its justification swapped so that it stays where it was. (KiCad stores 180° − θ and
 * keeps the justification; drawn upright, such a text lands on the other side of its anchor.)
 */
export function flipGeom(g: Geom, opts: { sided?: boolean; upright?: boolean } = {}): Geom {
  switch (g.type) {
    case "path":
      return { ...g, points: g.points.map(flipY) };
    case "arc":
      return { ...g, start: flipY(g.start), mid: flipY(g.mid), end: flipY(g.end) };
    case "circle":
      return { ...g, center: flipY(g.center) };
    case "polygon":
      return { ...g, points: g.points.map(flipY), ...(g.holes ? { holes: g.holes.map((h) => h.map(flipY)) } : {}) };
    case "text": {
      const upright = (opts.upright ?? true) && !g.unlocked;
      return {
        ...g, at: flipY(g.at), mirrored: opts.sided === false ? g.mirrored : !g.mirrored,
        rotation: half((upright ? 0 : 180) - (g.rotation ?? 0)),
        ...(upright && g.justify ? { justify: g.justify.map((j) => OPPOSITE[j] ?? j) } : {}),
      };
    }
  }
}
const flipShape = (tech: Technology, s: LayoutShape, upright: boolean): LayoutShape => ({ ...s, layer: flipLayer(tech, s.layer), geom: flipGeom(s.geom, { sided: sided(tech, s.layer), upright }) });

type Details = NonNullable<CellPad["details"]>;
/** The spokes' turn, in the pad's own frame: mirrored it turns the other way. A cross at a multiple of 45° is its own mirror image. */
const flipSpokes = (d: { thermalAngle?: number | undefined }): { thermalAngle?: number } => (d.thermalAngle === undefined || d.thermalAngle % 45 === 0 ? {} : { thermalAngle: -d.thermalAngle });
type Corners = Pick<Details, "offset" | "delta" | "chamfer">;
const MIRRORED = { top_left: "bottom_left", bottom_left: "top_left", top_right: "bottom_right", bottom_right: "top_right" } as const;
const flipCorners = (d: Corners): Corners => ({
  ...(d.offset ? { offset: flipY(d.offset) } : {}),
  ...(d.delta ? { delta: flipY(d.delta) } : {}),
  ...(d.chamfer ? { chamfer: { ...d.chamfer, corners: d.chamfer.corners.map((c) => MIRRORED[c]) } } : {}),
});
const flipUnused = <T extends { removeUnused?: Details["removeUnused"] }>(tech: Technology, d: T): Pick<T, "removeUnused"> =>
  d.removeUnused?.flashed ? { removeUnused: { ...d.removeUnused, flashed: d.removeUnused.flashed.map((l) => flipLayer(tech, l)) } } : {};

const flipPad = (tech: Technology, p: CellPad): CellPad => ({
  ...p,
  at: flipY(p.at),
  rotation: half(-(p.rotation ?? 0)),
  layers: p.layers.map((l) => flipLayer(tech, l)),
  ...(p.otherLayers ? { otherLayers: p.otherLayers.map((l) => flipLayer(tech, l)) } : {}),
  ...(p.outline ? { outline: p.outline.map(flipY) } : {}),
  ...(p.primitives ? { primitives: p.primitives.map((g) => flipGeom(g)) } : {}),
  ...(p.details ? {
    details: {
      ...p.details, ...flipCorners(p.details), ...flipSpokes(p.details), ...flipUnused(tech, p.details),
      ...(p.details.stack ? { stack: { ...p.details.stack, layers: p.details.stack.layers.map((l) => ({ ...l, ...flipCorners(l), ...flipSpokes(l), layer: flipLayer(tech, l.layer) })) } } : {}),
    },
  } : {}),
});

const flipZone = (tech: Technology, z: LayoutZone): LayoutZone => ({
  ...z,
  layers: z.layers.map((l) => flipLayer(tech, l)),
  ...(z.outline ? { outline: z.outline.map(flipY) } : {}),
  ...(z.holes ? { holes: z.holes.map((h) => h.map(flipY)) } : {}),
  ...(z.hatch ? { hatch: { ...z.hatch, orientation: half(-z.hatch.orientation) } } : {}),
  fills: z.fills.map((f) => ({ ...f, layer: flipLayer(tech, f.layer), points: f.points.map(flipY) })),
});

function flipVia(tech: Technology, v: LayoutVia): LayoutVia {
  const order = (id: string) => tech.layers.find((l) => l.id === id)?.order ?? 0;
  const [from, to] = [flipLayer(tech, v.from), flipLayer(tech, v.to)].sort((a, b) => order(a) - order(b)) as [string, string];
  return {
    ...v, at: flipY(v.at), from, to,
    tented: v.tented.map((t) => (t === "top" ? "bottom" : "top")),
    ...(v.details ? {
      details: {
        ...v.details, ...flipUnused(tech, v.details),
        ...(v.details.stack ? { stack: { ...v.details.stack, layers: v.details.stack.layers.map((l) => ({ ...l, layer: flipLayer(tech, l.layer) })) } } : {}),
      },
    } : {}),
  };
}

/** A cell mirrored about its x axis (y → −y) with every layer on its pair: the same footprint on the other side. */
export function flippedCell(tech: Technology, cell: Cell, name: string): Cell {
  return {
    ...cell,
    name,
    shapes: cell.shapes.map((s) => flipShape(tech, s, true)),
    instances: cell.instances.map((i) => ({ ...i, at: flipY(i.at), rotation: half(-(i.rotation ?? 0)), mirror: !i.mirror })),
    ...(cell.pads ? { pads: cell.pads.map((p) => flipPad(tech, p)) } : {}),
    ...(cell.zones ? { zones: cell.zones.map((z) => flipZone(tech, z)) } : {}),
  };
}

const FLIP = "~flip";
/**
 * The mirrored cell of a footprint among `cells`: the original if this one is a flip of it, else "<cell>~flip" (made once,
 * shared). `add` when it has to be added. A flip as it was made before layout schema 10 finds its original too.
 */
export function flippedFootprint(tech: Technology, cells: readonly Cell[], src: Cell): { cell: Cell; add: boolean } {
  const original = originalsOf(src.name, cells).find((c) => sameFootprint(oldFlippedCell(tech, c, c.name), src));
  if (original) return { cell: original, add: false };
  let name = src.name.endsWith(FLIP) ? src.name.slice(0, -FLIP.length) : `${src.name}${FLIP}`;
  const made = flippedCell(tech, src, name);
  const taken = (n: string) => { const c = cells.find((x) => x.name === n); return !!c && !sameCell(c, made); };
  if (taken(name)) {
    let k = 2;
    while (taken(`${name}${k}`)) k++;
    name = `${name}${k}`;
  }
  const have = cells.find((c) => c.name === name);
  return have ? { cell: have, add: false } : { cell: { ...made, name }, add: true };
}

// ---------------------------------------------------------------------------------------------------------------------
// Flips made before schema 10.

/**
 * The flip as layout schemas 1 to 9 made it: a pad's place, turn, layers and outline were mirrored; its offset, trapezoid,
 * cut corners, sizes per layer, custom primitives and spokes, and the footprint's own zones, were left as on the other
 * side, and so was a text's justification. Only to know such a copy when it is read.
 */
export function oldFlippedCell(tech: Technology, cell: Cell, name: string): Cell {
  return {
    ...cell,
    name,
    shapes: cell.shapes.map((s) => ({
      ...s, layer: flipLayer(tech, s.layer),
      geom: s.geom.type === "text" ? { ...s.geom, at: flipY(s.geom.at), rotation: half(-(s.geom.rotation ?? 0)), mirrored: !s.geom.mirrored } : flipGeom(s.geom),
    })),
    instances: cell.instances.map((i) => ({ ...i, at: flipY(i.at), rotation: half(-(i.rotation ?? 0)), mirror: !i.mirror })),
    ...(cell.pads ? {
      pads: cell.pads.map((p) => ({
        ...p, at: flipY(p.at), rotation: half(-(p.rotation ?? 0)), layers: p.layers.map((l) => flipLayer(tech, l)),
        ...(p.otherLayers ? { otherLayers: p.otherLayers.map((l) => flipLayer(tech, l)) } : {}),
        ...(p.outline ? { outline: p.outline.map(flipY) } : {}),
      })),
    } : {}),
  };
}

/** A flipped footprint's name: its original's, "~flip", a number when that was taken, and the hash a block's copy adds. */
const FLIPPED = /^(.+)~flip\d*(?:@[0-9a-f]{8,16})?$/, HASHED = /@[0-9a-f]{8,16}$/;
/** The name of the footprint a flipped one was made from ("X~flip" → "X"); undefined when it isn't a flipped one's name. */
export const flippedFrom = (name: string): string | undefined => FLIPPED.exec(name)?.[1]?.replace(HASHED, "");
const originalsOf = (name: string, cells: readonly Cell[]): Cell[] => {
  const from = flippedFrom(name);
  return from === undefined ? [] : cells.filter((c) => c.name.replace(HASHED, "") === from);
};

/** What bringing a layout's flipped footprints up to date did, in words, and whether copper changed with it. */
export interface FlipsRepaired {
  db: Layout;
  /** One sentence or two each, with the parts' names. Empty: nothing to say, `db` is as it was. */
  said: string[];
  /** Pads were corrected: what was worked out from them (pours) is old. In a placed cell its copy says so (`Cell.poursOld`). */
  copper: boolean;
}

/** Every part that is one of these footprints, by its name on the board ("R1", "A1/R1"). */
function partsOf(db: Layout, footprints: ReadonlySet<string>): Map<string, string[]> {
  const out = new Map<string, string[]>(), byName = new Map(db.cells.map((c) => [c.name, c]));
  const walk = (cell: Cell | undefined, path: string, within: ReadonlySet<string>) => {
    for (const i of cell?.instances ?? []) {
      if (footprints.has(i.cell)) out.set(i.cell, [...(out.get(i.cell) ?? []), `${path}${i.name}`]);
      else if (i.block && !within.has(i.cell)) walk(byName.get(i.cell), `${path}${i.name}/`, new Set([...within, i.cell]));
    }
  };
  walk(byName.get(db.top), "", new Set());
  return out;
}

/**
 * The footprint a part on the bottom was made from, when its cell has no flip's name: moving to layout.jsonl (kb-host
 * layout-v7.ts) gave a footprint that differs from its library's the name of a cell of its own, a flipped one too. Its
 * library id, or "" when it has none; undefined for any other cell.
 */
function renamedFrom(c: Cell, bottom: ReadonlySet<string>): string | undefined {
  if (!bottom.has(c.name) || c.instances.length || c.name.includes(":") || flippedFrom(c.name) !== undefined) return undefined;
  return c.libId === undefined ? "" : flippedFrom(c.libId) ?? c.libId;
}
/** The cells of the parts on the bottom, those in placed cells too. */
const onBottom = (db: Layout): Set<string> => new Set(db.cells.flatMap((c) => c.instances.filter((i) => i.pcb?.side === "bottom").map((i) => i.cell)));
/** The names of the footprints `repairFlips` wants to compare with, for a host that can look them up. */
export const flipOriginals = (db: Layout): string[] => {
  const bottom = onBottom(db);
  return [...new Set(db.cells.flatMap((c) => (flippedFrom(c.name) ?? renamedFrom(c, bottom)) || []))];
};

/**
 * Correct the flipped footprints of a layout saved before schema 10 (`oldFlippedCell`). One that is exactly the old flip
 * of its original (among the layout's cells or `originals`, which the host looks up) becomes the right one. Any other is
 * left alone, whoever changed it, and said when a flip as they were made then would have got it wrong.
 */
export function repairFlips(db: Layout, originals: readonly Cell[] = []): FlipsRepaired {
  const all = [...db.cells, ...originals], right = new Map<string, Cell>();
  const fixed = { pads: new Set<string>(), texts: new Set<string>() }, unsure = { pads: new Set<string>(), texts: new Set<string>() }, maybe = new Set<string>();
  const bottom = onBottom(db);
  const copperOf = (c: Cell): Cell => ({ ...c, shapes: c.shapes.filter((s) => s.geom.type !== "text") });
  for (const c of db.cells) {
    const library = renamedFrom(c, bottom);
    if (library === undefined && flippedFrom(c.name) === undefined) continue;
    const tech = (c.technology && db.technologies?.find((t) => t.id === c.technology)) || db.technology;
    // Compared as the same footprint: a renamed one has its library's id, which the library's own may not say.
    const from = library === undefined ? originalsOf(c.name, all) : all.filter((o) => library && o !== c && o.name.replace(HASHED, "") === library).map(({ libId: _l, ...o }) => ({ ...o, ...(c.libId !== undefined ? { libId: c.libId } : {}) }));
    const kind = (a: Cell, b: Cell) => (sameFootprint(copperOf(a), copperOf(b)) ? "texts" : "pads") as "pads" | "texts";
    // A flip of it now is what was made then, or it is already what a flip of its original is now: nothing was wrong.
    if (from.some((o) => sameFootprint(flippedCell(tech, o, c.name), c))) continue;
    const original = from.find((o) => sameFootprint(oldFlippedCell(tech, o, c.name), c));
    if (original) {
      const now = flippedCell(tech, original, c.name);
      right.set(c.name, now);
      fixed[kind(now, c)].add(c.name);
    } else {
      const then = oldFlippedCell(tech, c, c.name), now = flippedCell(tech, c, c.name);
      // A renamed one may never have been flipped here: read from KiCad on the bottom, say, or changed by a person since.
      if (!sameFootprint(then, now)) (library !== undefined && kind(then, now) === "pads" ? maybe : unsure[kind(then, now)]).add(c.name);
    }
  }
  if (!right.size && !unsure.pads.size && !unsure.texts.size && !maybe.size) return { db, said: [], copper: false };
  const parts = partsOf(db, new Set([...fixed.pads, ...fixed.texts, ...unsure.pads, ...unsure.texts, ...maybe]));
  const names = (of: Set<string>) => [...of].flatMap((n) => parts.get(n) ?? []);
  const said: string[] = [];
  const say = (list: string[], f: (who: string, one: boolean) => string) => void (list.length && said.push(f(list.join(", "), list.length === 1)));
  say(names(fixed.pads), (who, one) => `Corrected ${who}: ${one ? "this part was" : "these parts were"} flipped to the other side by an older Qixi, which put some of ${one ? "its" : "their"} pads' copper in the wrong place. Boards already made from this layout have the old pads: check them there. Refill the pours and run the design check.`);
  say(names(fixed.texts), (who, one) => `Moved texts in the footprint${one ? "" : "s"} of ${who}: an older Qixi put them on the wrong side of their anchor when it flipped the part${one ? "" : "s"}.`);
  say(names(unsure.pads), (who, one) => `Check the pads of ${who}: ${one ? "this part was" : "these parts were"} flipped to the other side by an older Qixi, which put some pads' copper in the wrong place. ${one ? "Its footprint has" : "Their footprints have"} changed since or the original isn't here, so nothing was corrected. To put ${one ? "it" : "them"} right, delete ${one ? "it" : "them"} and place ${one ? "it" : "them"} again from the schematic.`);
  say(names(maybe), (who, one) => `Compare the pads of ${who} with the datasheet: ${one ? "this part" : "each of these parts"} may have been flipped to the other side by an older Qixi, which put some pads' copper in the wrong place. ${one ? "Its footprint isn't" : "Their footprints aren't"} as the library has ${one ? "it" : "them"}, or the library isn't here, so it can't be told, and nothing was changed.`);
  say(names(unsure.texts), (who) => `Look at the texts in the footprints of ${who}: an older Qixi may have put them on the wrong side of their anchor when it flipped them. Nothing was changed.`);
  // A placed cell's pours kept clear of the old pads, and only its original can fill them again.
  const byName = new Map(db.cells.map((c) => [c.name, c]));
  const holds = (c: Cell, within: readonly string[] = []): boolean => c.instances.some((i) => {
    const inner = byName.get(i.cell);
    return fixed.pads.has(i.cell) || (!!i.block && !!inner && !within.includes(i.cell) && holds(inner, [...within, i.cell]));
  });
  const old = (c: Cell): Cell => (c.name !== db.top && c.zones?.some((z) => !z.keepout) && holds(c) ? { ...c, poursOld: true } : c);
  return { db: right.size ? { ...db, cells: db.cells.map((c) => right.get(c.name) ?? (fixed.pads.size ? old(c) : c)) } : db, said, copper: fixed.pads.size > 0 };
}

/** A placed footprint's own data on the other side; its texts are where they are drawn, mirrored about y = 0. */
export const flipPlaced = (tech: Technology, pcb: NonNullable<Instance["pcb"]>): NonNullable<Instance["pcb"]> => ({
  ...pcb,
  side: pcb.side === "top" ? "bottom" : "top",
  labels: pcb.labels.map((s) => flipShape(tech, s, true)),
});

/**
 * A board cell (its parts are footprints) mirrored about its x axis onto the other side, as PCB_GROUP::Flip does with
 * everything in it. `footprint` gives the mirrored cell of a footprint by name.
 */
export function flippedBoardCell(tech: Technology, cell: Cell, footprint: (name: string) => string): Cell {
  return {
    ...cell,
    shapes: cell.shapes.map((s) => flipShape(tech, s, false)),
    vias: (cell.vias ?? []).map((v) => flipVia(tech, v)),
    zones: (cell.zones ?? []).map((z) => flipZone(tech, z)),
    instances: cell.instances.map((i) => ({
      ...i, cell: footprint(i.cell), at: flipY(i.at), rotation: half(-(i.rotation ?? 0)),
      ...(i.array ? { array: { ...i.array, col: flipY(i.array.col), row: flipY(i.array.row) } } : {}),
      ...(i.pcb ? { pcb: flipPlaced(tech, i.pcb) } : {}),
    })),
  };
}

/** Whether a board's cell can be flipped: a part in it that is neither a footprint nor another cell's layout can't. */
export const cannotFlip = (cell: Cell): string | undefined => {
  const odd = cell.instances.find((i) => !i.pcb && !i.block);
  return odd ? `${odd.name} in it isn't a footprint` : undefined;
};

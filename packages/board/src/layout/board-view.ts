/**
 * The board model (D0063, a viewer's model in mm with absolute pads) ↔ the layout database (D0247).
 *
 * `layoutFromBoard` is how an imported board (today's `.kicad_pcb` importer, a fab package) enters the
 * database; `boardFromLayout` is what the board view, probes and fab outputs read, so they keep working
 * unchanged while the database is the master copy (D0236 §1).
 *
 * Footprints become cells: the pads and drawings in the footprint's own frame, shared by every
 * footprint with the same library id and the same contents (hierarchy, D0236 §2). What differs per
 * placed part (nets, texts like the reference, fields, 3D models) stays on the instance.
 * Bottom-side footprints are stored as placed (their cell is already on the bottom layers), not as a
 * mirrored top-side cell: see apps/zhinu/docs/design/layout-database-limits.md.
 *
 * Exactness: lengths are integer nm (the importer already rounds to 1 nm). Positions inside a footprint
 * rotated by an angle that isn't a multiple of 90° may come back 1 nm off, the same rounding KiCad does
 * when it moves a footprint (RotatePoint + KiROUND).
 */
import type { Board, Footprint, Layer, LayerShape, Pad, Shape as BoardShape, Track, Via as BoardVia, Zone as BoardZone } from "../model.ts";
import { BOARD_SCHEMA_VERSION } from "../model.ts";
import { scaleLengths } from "../pcb-extras.ts";
import { expandBlocks } from "./blocks.ts";
import { instanceXform, inverseXform, mmToNm, nmToMm, transformGeom, type Xform } from "./geometry.ts";
import {
  type Cell,
  type CellPad,
  type Geom,
  type Instance,
  LAYOUT_SCHEMA_VERSION,
  type Layout,
  type LayerRole,
  type NmPoint,
  type LayoutShape as Shape,
  type LayoutZone,
  type Technology,
  type TechLayer,
  topCell,
} from "./model.ts";

const KIND_ROLE: Record<Layer["kind"], LayerRole> = {
  copper: "conductor",
  silkscreen: "silk",
  soldermask: "mask",
  paste: "paste",
  fab: "fab",
  courtyard: "courtyard",
  edge: "outline",
  drawing: "marker",
  other: "other",
};
const ROLE_KIND: Partial<Record<LayerRole, Layer["kind"]>> = Object.fromEntries(Object.entries(KIND_ROLE).map(([k, r]) => [r, k]));

/** KiCad's ARC_HIGH_DEF (pcbnew/board_design_settings.h, 0.005 mm): its default error for arcs made into segments. */
export const KICAD_ARC_TOLERANCE = 5000;

const P = (p: { x: number; y: number }): NmPoint => ({ x: mmToNm(p.x), y: mmToNm(p.y) });
const M = (p: NmPoint) => ({ x: nmToMm(p.x), y: nmToMm(p.y) });
/** Degrees to 1e-6°: what a file with up to six decimals had. */
const deg = (d: number) => Math.round(d * 1e6) / 1e6 + 0;

function geomFromShape(s: BoardShape, t: Xform = (p) => p): Geom {
  switch (s.type) {
    case "segment":
      return { type: "path", points: [t(P(s.a)), t(P(s.b))], width: mmToNm(s.width), ends: "round" };
    case "arc":
      return { type: "arc", start: t(P(s.start)), mid: t(P(s.mid)), end: t(P(s.end)), width: mmToNm(s.width) };
    case "circle":
      return { type: "circle", center: t(P(s.center)), radius: mmToNm(s.radius), width: mmToNm(s.width), filled: s.filled };
    case "polygon":
      return { type: "polygon", points: s.points.map((p) => t(P(p))), width: mmToNm(s.width), filled: s.filled };
    case "text": {
      const g: Geom = { type: "text", at: t(P(s.at)), text: s.text, size: mmToNm(s.size), rotation: s.rotation, mirrored: s.mirrored };
      if (s.width !== undefined) g.width = mmToNm(s.width);
      if (s.thickness !== undefined) g.thickness = mmToNm(s.thickness);
      if (s.bold) g.bold = true;
      if (s.italic) g.italic = true;
      if (s.justify) g.justify = [...s.justify];
      if (s.template !== undefined) g.template = s.template;
      if (s.unlocked) g.unlocked = true;
      if (s.knockout) g.knockout = true;
      return g;
    }
  }
}

/** A database geometry as board-model shapes (a multi-point path becomes its segments). */
function shapesFromGeom(g: Geom): BoardShape[] {
  switch (g.type) {
    case "path":
      return g.points.slice(1).map((b, i) => ({ type: "segment" as const, a: M(g.points[i]!), b: M(b), width: nmToMm(g.width) }));
    case "arc":
      return [{ type: "arc", start: M(g.start), mid: M(g.mid), end: M(g.end), width: nmToMm(g.width) }];
    case "circle":
      return [{ type: "circle", center: M(g.center), radius: nmToMm(g.radius), width: nmToMm(g.width), filled: g.filled }];
    case "polygon":
      return [{ type: "polygon", points: g.points.map(M), width: nmToMm(g.width), filled: g.filled }];
    case "text": {
      const t: BoardShape = { type: "text", at: M(g.at), text: g.text, size: nmToMm(g.size), rotation: deg(g.rotation), mirrored: g.mirrored };
      if (g.width !== undefined) t.width = nmToMm(g.width);
      if (g.thickness !== undefined) t.thickness = nmToMm(g.thickness);
      if (g.bold) t.bold = true;
      if (g.italic) t.italic = true;
      if (g.justify) t.justify = [...g.justify];
      if (g.template !== undefined) t.template = g.template;
      if (g.unlocked) t.unlocked = true;
      if (g.knockout) t.knockout = true;
      return [t];
    }
  }
}

/** mm records → nm (pcb-extras.ts lengths and areas). */
const toNm = <T>(v: T) => scaleLengths(v, 1e6, true);
/** nm records → mm. */
const toMm = <T>(v: T) => scaleLengths(v, 1e-6, false);

/**
 * The board model's per-layer zones → database zones (D0271): the entries of one source zone (same
 * `settings.id`) become one zone on all its layers; entries without settings (fab packages, v1) stay one per layer.
 */
function zonesFromBoard(zones: BoardZone[], t: Xform = (p) => p): LayoutZone[] {
  const out: LayoutZone[] = [];
  const byId = new Map<string, LayoutZone>();
  for (const z of zones) {
    const fills = z.polygons.map((poly, i) => ({ layer: z.layer, points: poly.map((p) => t(P(p))), ...(z.islands?.includes(i) ? { island: true } : {}) }));
    const id = z.settings?.id;
    const have = id !== undefined ? byId.get(id) : undefined;
    if (have) {
      if (!have.layers.includes(z.layer)) have.layers.push(z.layer);
      have.fills.push(...fills);
      continue;
    }
    const { layers, outline, holes, ...rest } = z.settings ?? {};
    const zone: LayoutZone = { ...toNm(rest), net: z.net, layers: layers?.length ? [...layers] : [z.layer], fills };
    if (!zone.layers.includes(z.layer)) zone.layers.push(z.layer);
    if (outline) zone.outline = outline.map((p) => t(P(p)));
    if (holes) zone.holes = holes.map((h) => h.map((p) => t(P(p))));
    out.push(zone);
    if (id !== undefined) byId.set(id, zone);
  }
  return out;
}

/** Database zones → the board model's, one entry per layer (the viewer's model); `t` back to board coordinates. */
function zonesToBoard(zones: LayoutZone[], t: Xform = (p) => p): BoardZone[] {
  const out: BoardZone[] = [];
  for (const z of zones) {
    const { net, layers, fills, outline, holes, ...rest } = z;
    const kept = Object.keys(rest).length > 0 || outline !== undefined;
    const settings = kept
      ? { ...toMm(rest), layers: [...layers], ...(outline ? { outline: outline.map((p) => M(t(p))) } : {}), ...(holes ? { holes: holes.map((h) => h.map((p) => M(t(p)))) } : {}) }
      : undefined;
    for (const layer of layers) {
      const mine = fills.filter((f) => f.layer === layer);
      if (!kept && !mine.length) continue;
      const bz: BoardZone = { layer, net, polygons: mine.map((f) => f.points.map((p) => M(t(p)))) };
      const islands = mine.flatMap((f, i) => (f.island ? [i] : []));
      if (islands.length) bz.islands = islands;
      if (settings) bz.settings = settings;
      out.push(bz);
    }
    // Fills on a layer the zone doesn't list (shouldn't happen): kept, not dropped.
    for (const f of fills) if (!layers.includes(f.layer)) out.push({ layer: f.layer, net, polygons: [f.points.map((p) => M(t(p)))] });
  }
  return out;
}

/** A technology made from an imported board's own layers (no rules: the file's rules aren't read yet). */
export function technologyFromBoard(board: Board): Technology {
  return {
    id: `board:${board.source.files[0] ?? "board"}`,
    name: `Layers of ${board.source.files[0] ?? "the board"}`,
    kind: "pcb",
    layers: board.layers.map((l): TechLayer => ({
      id: l.id,
      name: l.name,
      role: KIND_ROLE[l.kind],
      order: l.order,
      ...(l.side ? { side: l.side } : {}),
      ...(l.thickness !== undefined ? { thickness: mmToNm(l.thickness) } : {}),
    })),
    rules: [],
    arcTolerance: KICAD_ARC_TOLERANCE,
    grid: 1,
    thickness: mmToNm(board.thickness),
    source: `Read from ${board.source.files.join(", ") || "the board"}`,
    ...(board.setup ? { pcb: toNm(board.setup) } : {}),
  };
}

const isText = (g: LayerShape) => g.shape.type === "text";

/** The board model → the layout database. */
export function layoutFromBoard(board: Board, opts: { technology?: Technology; top?: string } = {}): Layout {
  const top: Cell = { name: opts.top ?? "board", shapes: [], instances: [], vias: [], zones: [] };
  const edge = board.layers.find((l) => l.kind === "edge")?.id ?? "Edge.Cuts";
  for (const s of board.outline) top.shapes.push({ layer: edge, purpose: "outline", geom: geomFromShape(s) });
  for (const g of board.graphics) top.shapes.push({ layer: g.layer, ...(g.net ? { net: g.net } : {}), purpose: "drawing", geom: geomFromShape(g.shape) });
  for (const t of board.tracks) {
    const geom: Geom = t.mid
      ? { type: "arc", start: P(t.a), mid: P(t.mid), end: P(t.b), width: mmToNm(t.width) }
      : { type: "path", points: [P(t.a), P(t.b)], width: mmToNm(t.width), ends: "round" };
    top.shapes.push({ layer: t.layer, net: t.net, purpose: "track", geom });
  }
  top.vias = board.vias.map((v) => ({ at: P(v.at), net: v.net, diameter: mmToNm(v.diameter), drill: mmToNm(v.drill), from: v.from, to: v.to, tented: [...v.tented], ...(v.details ? { details: toNm(v.details) } : {}) }));
  top.zones = zonesFromBoard(board.zones);

  const cells: Cell[] = [];
  const byKey = new Map<string, string>();
  const names = new Set<string>([top.name]);
  for (const fp of board.footprints) {
    const at = P(fp.at);
    const place = { at, rotation: fp.rotation, mirror: false, mag: 1 };
    const local = inverseXform(place);
    const pads: CellPad[] = fp.pads.map((p) => {
      const pad: CellPad = {
        number: p.number,
        kind: p.kind,
        shape: p.shape,
        at: local(P(p.at)),
        rotation: deg(p.rotation - fp.rotation),
        size: { w: mmToNm(p.size.w), h: mmToNm(p.size.h) },
        layers: [...p.layers],
      };
      if (p.otherLayers) pad.otherLayers = [...p.otherLayers];
      if (p.outline) pad.outline = p.outline.map((q) => local(P(q)));
      if (p.drill) pad.drill = { w: mmToNm(p.drill.w), h: mmToNm(p.drill.h) };
      if (p.pinFunction !== undefined) pad.pinFunction = p.pinFunction;
      if (p.pinType !== undefined) pad.pinType = p.pinType;
      if (p.details) pad.details = toNm(p.details);
      if (p.primitives) pad.primitives = p.primitives.map((s) => geomFromShape(s, local));
      return pad;
    });
    const shapes: Shape[] = fp.graphics.filter((g) => !isText(g)).map((g) => ({ layer: g.layer, purpose: "drawing", geom: geomFromShape(g.shape, local) }));
    const fpSettings = fp.settings ? toNm(fp.settings) : undefined;
    const fpZones = fp.zones?.length ? zonesFromBoard(fp.zones, local) : undefined;
    const content = { libId: fp.libId, pads, shapes, fpSettings, fpZones };
    const key = JSON.stringify(content);
    let name = byKey.get(key);
    if (!name) {
      const base = fp.libId || `footprint:${fp.refdes || fp.id}`;
      name = base;
      for (let k = 2; names.has(name); k++) name = `${base}~${k}`;
      names.add(name);
      byKey.set(key, name);
      const cell: Cell = { name, shapes, instances: [], pads };
      if (fp.libId) cell.libId = fp.libId;
      if (fpSettings) cell.fp = fpSettings;
      if (fpZones) cell.zones = fpZones;
      cells.push(cell);
    }
    const pcb: NonNullable<Instance["pcb"]> = {
      side: fp.side,
      value: fp.value,
      nets: fp.pads.map((p) => p.net),
      labels: fp.graphics.filter(isText).map((g) => ({ layer: g.layer, purpose: "label", geom: geomFromShape(g.shape) })),
      labelOrder: fp.graphics.flatMap((g, i) => (isText(g) ? [i] : [])),
      models: fp.models.map((m) => ({ path: m.path, offset: { x: mmToNm(m.offset.x), y: mmToNm(m.offset.y), z: mmToNm(m.offset.z) }, rotation: { ...m.rotation }, scale: { ...m.scale } })),
      dnp: fp.dnp,
      testPoint: fp.testPoint,
    };
    if (fp.height !== undefined) pcb.height = mmToNm(fp.height);
    if (fp.mount) pcb.mount = fp.mount;
    if (fp.excludeFromPos !== undefined) pcb.excludeFromPos = fp.excludeFromPos;
    if (fp.excludeFromBom !== undefined) pcb.excludeFromBom = fp.excludeFromBom;
    if (fp.fields) pcb.fields = { ...fp.fields };
    top.instances.push({ name: fp.refdes, cell: name, ...place, sourceId: fp.id, pcb });
  }
  const layout: Layout = {
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
    technology: opts.technology ?? technologyFromBoard(board),
    top: top.name,
    cells: [top, ...cells],
    source: { ...board.source, files: [...board.source.files] },
    warnings: [...board.warnings],
  };
  if (board.step) layout.step = board.step;
  return layout;
}

/** Shapes of a cell and everything under it, in the parent's frame (for instances that aren't footprints). */
function flatten(db: Layout, cell: Cell, t: Xform, rot: number, mirror: boolean, out: LayerShape[], depth = 0) {
  if (depth > 64) throw new Error(`Layout cell hierarchy deeper than 64 at "${cell.name}" (a cell placing itself?)`);
  for (const s of cell.shapes) for (const shape of shapesFromGeom(transformGeom(s.geom, t, rot, mirror))) out.push({ layer: s.layer, shape });
  for (const inst of cell.instances) {
    const child = db.cells.find((c) => c.name === inst.cell);
    if (!child) continue;
    const a = inst.array ?? { cols: 1, rows: 1, col: { x: 0, y: 0 }, row: { x: 0, y: 0 } };
    for (let c = 0; c < a.cols; c++) {
      for (let r = 0; r < a.rows; r++) {
        const local = instanceXform(inst, { x: c * a.col.x + r * a.row.x, y: c * a.col.y + r * a.row.y });
        flatten(db, child, (p) => t(local(p)), rot + (inst.rotation ?? 0), mirror !== (inst.mirror ?? false), out, depth + 1);
      }
    }
  }
}

/** The layout database → the board model that the board view, probes and fab outputs read. */
export function boardFromLayout(dbIn: Layout): Board {
  // Blocks as plain footprints, tracks, vias and zones (D0541): the views, 3D and fab files read this.
  const db = expandBlocks(dbIn);
  const top = topCell(db);
  const tech = db.technology;
  const layers: Layer[] = tech.layers.map((l) => ({
    id: l.id,
    name: l.name,
    // IC roles (cut, active, well, implant) and drill have no board-model kind.
    kind: ROLE_KIND[l.role] ?? "other",
    order: l.order,
    ...(l.side ? { side: l.side } : {}),
    ...(l.thickness !== undefined ? { thickness: nmToMm(l.thickness) } : {}),
  }));
  const outline: BoardShape[] = [];
  const graphics: LayerShape[] = [];
  const tracks: Track[] = [];
  for (const s of top.shapes) {
    if (s.purpose === "outline") outline.push(...shapesFromGeom(s.geom));
    else if (s.purpose === "track" && (s.geom.type === "path" || s.geom.type === "arc")) {
      const g = s.geom;
      const net = s.net ?? null;
      if (g.type === "arc") tracks.push({ layer: s.layer, net, width: nmToMm(g.width), a: M(g.start), b: M(g.end), mid: M(g.mid) });
      else g.points.slice(1).forEach((b, i) => tracks.push({ layer: s.layer, net, width: nmToMm(g.width), a: M(g.points[i]!), b: M(b) }));
    } else for (const shape of shapesFromGeom(s.geom)) graphics.push({ layer: s.layer, shape, ...(s.net ? { net: s.net } : {}) });
  }
  const footprints: Footprint[] = [];
  for (const inst of top.instances) {
    const cell = db.cells.find((c) => c.name === inst.cell);
    if (!cell) continue;
    if (!inst.pcb) {
      // Not a footprint (a GDS cell, a logo): drawn as board graphics.
      flatten(db, { name: `${inst.name}#`, shapes: [], instances: [inst] }, (p) => p, 0, false, graphics);
      continue;
    }
    const t = instanceXform(inst);
    const pcb = inst.pcb;
    const pads: Pad[] = (cell.pads ?? []).map((p, i) => {
      const pad: Pad = {
        number: p.number,
        net: pcb.nets[i] ?? null,
        kind: p.kind,
        shape: p.shape,
        at: M(t(p.at)),
        rotation: deg(p.rotation + inst.rotation),
        size: { w: nmToMm(p.size.w), h: nmToMm(p.size.h) },
        layers: [...p.layers],
      };
      if (p.otherLayers) pad.otherLayers = [...p.otherLayers];
      if (p.outline) pad.outline = p.outline.map((q) => M(t(q)));
      if (p.drill) pad.drill = { w: nmToMm(p.drill.w), h: nmToMm(p.drill.h) };
      if (p.pinFunction !== undefined) pad.pinFunction = p.pinFunction;
      if (p.pinType !== undefined) pad.pinType = p.pinType;
      if (p.details) pad.details = toMm(p.details);
      if (p.primitives) pad.primitives = p.primitives.flatMap((g) => shapesFromGeom(transformGeom(g, t)));
      return pad;
    });
    const fpGraphics: LayerShape[] = [];
    for (const s of cell.shapes) for (const shape of shapesFromGeom(transformGeom(s.geom, t))) {
      if (s.layer === "Edge.Cuts" || tech.layers.find((l) => l.id === s.layer)?.role === "outline") outline.push(shape);
      else fpGraphics.push({ layer: s.layer, shape });
    }
    // Labels back in their places among the drawings (labelOrder, ascending).
    pcb.labels.forEach((s, k) => {
      const at = pcb.labelOrder?.[k];
      const items = shapesFromGeom(s.geom).map((shape) => ({ layer: s.layer, shape }));
      if (at === undefined || at > fpGraphics.length) fpGraphics.push(...items);
      else fpGraphics.splice(at, 0, ...items);
    });
    const fp: Footprint = {
      id: inst.sourceId ?? inst.name,
      refdes: inst.name,
      value: pcb.value,
      at: M(inst.at),
      rotation: inst.rotation,
      side: pcb.side,
      pads,
      graphics: fpGraphics,
      models: pcb.models.map((m) => ({ path: m.path, offset: { x: nmToMm(m.offset.x), y: nmToMm(m.offset.y), z: nmToMm(m.offset.z) }, rotation: { ...m.rotation }, scale: { ...m.scale } })),
      dnp: pcb.dnp,
      testPoint: pcb.testPoint,
    };
    if (cell.libId) fp.libId = cell.libId;
    if (pcb.height !== undefined) fp.height = nmToMm(pcb.height);
    if (pcb.mount) fp.mount = pcb.mount;
    if (pcb.excludeFromPos !== undefined) fp.excludeFromPos = pcb.excludeFromPos;
    if (pcb.excludeFromBom !== undefined) fp.excludeFromBom = pcb.excludeFromBom;
    if (pcb.fields) fp.fields = { ...pcb.fields };
    if (cell.fp) fp.settings = toMm(cell.fp);
    if (cell.zones?.length) fp.zones = zonesToBoard(cell.zones, t);
    footprints.push(fp);
  }
  const vias: BoardVia[] = (top.vias ?? []).map((v) => ({ at: M(v.at), net: v.net, diameter: nmToMm(v.diameter), drill: nmToMm(v.drill), from: v.from, to: v.to, tented: [...v.tented], ...(v.details ? { details: toMm(v.details) } : {}) }));
  const zones: BoardZone[] = zonesToBoard(top.zones ?? []);
  const format = db.source.format === "gds" || db.source.format === "zhinu" ? "other" : db.source.format;
  const board: Board = {
    boardSchemaVersion: BOARD_SCHEMA_VERSION,
    source: { format, files: [...db.source.files], ...(db.source.generator ? { generator: db.source.generator } : {}) },
    outline,
    thickness: tech.thickness !== undefined ? nmToMm(tech.thickness) : 1.6,
    layers,
    footprints,
    tracks,
    vias,
    zones,
    graphics,
    warnings: [...db.warnings],
  };
  if (db.step) board.step = db.step;
  if (tech.pcb) board.setup = toMm(tech.pcb);
  return board;
}

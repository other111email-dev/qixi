/**
 * Layout database commands (D0004, D0247): the only way the database changes. People, the UI and agents
 * call the same commands; each carries provenance (D0016) and returns the command that undoes it.
 * Pure functions on an immutable database (portable, D0019); the session wiring (methods, agent tools,
 * proposals for agents' changes, D0041) comes with the placement editor (D0236 step 2).
 *
 * Step 1's set: cells, shapes, instances. Every command names what it changes by cell name, shape id or
 * instance name; ambiguous or missing names are errors, never a guess.
 */
import { z } from "zod";
import { instanceXform, inverseXform } from "./geometry.ts";
import { blockProblems, blocksOf } from "./blocks.ts";
import { Cell, cellTechnology, Geom, Instance, type Layout, Layout as LayoutSchema, LayoutVia, LayoutZone, NmPoint, LayoutShape as Shape, Technology, ViaStitch } from "./model.ts";

export const LayoutProvenance = z.object({
  /** A person's handle or an agent's model id. */
  by: z.string(),
  origin: z.enum(["human", "ai"]),
  /** ISO time. */
  at: z.string(),
  why: z.string().optional(),
});
export type LayoutProvenance = z.infer<typeof LayoutProvenance>;

export const LayoutCommand = z.discriminatedUnion("op", [
  z.object({ op: z.literal("add_cell"), cell: Cell }),
  z.object({ op: z.literal("remove_cell"), name: z.string() }),
  z.object({ op: z.literal("add_shape"), cell: z.string(), shape: Shape, /** Where in the cell's list (default: the end); undo puts a shape back where it was. */ index: z.number().int().min(0).optional() }),
  z.object({ op: z.literal("remove_shape"), cell: z.string(), id: z.string() }),
  /** Remove a shape by its place in the cell's list (imported shapes may have no id; routing's unroute, D0281). */
  z.object({ op: z.literal("remove_shape_at"), cell: z.string(), index: z.number().int().min(0) }),
  z.object({ op: z.literal("set_shape"), cell: z.string(), id: z.string(), layer: z.string().optional(), net: z.string().nullable().optional(), geom: Geom.optional() }),
  z.object({ op: z.literal("place_instance"), cell: z.string(), instance: Instance, index: z.number().int().min(0).optional() }),
  z.object({ op: z.literal("move_instance"), cell: z.string(), name: z.string(), at: NmPoint, rotation: z.number().optional(), mirror: z.boolean().optional() }),
  z.object({ op: z.literal("remove_instance"), cell: z.string(), name: z.string() }),
  /** Replace one instance whole (D0260: a flip swaps its cell and side, lock sets `locked`); the name stays. */
  z.object({ op: z.literal("set_instance"), cell: z.string(), name: z.string(), instance: Instance }),
  /** PCB vias on a cell (D0260), named by their index in the cell's list. */
  z.object({ op: z.literal("add_via"), cell: z.string(), via: LayoutVia, index: z.number().int().min(0).optional() }),
  z.object({ op: z.literal("remove_via"), cell: z.string(), index: z.number().int().min(0) }),
  /**
   * Many vias in one step (D0551), so thousands cost one copy of the list: `at`: their places in the list as it is
   * afterwards, rising (default: at its end). `set`: what a set of stitching vias was made with, kept with the cell.
   */
  z.object({ op: z.literal("add_vias"), cell: z.string(), vias: z.array(LayoutVia), at: z.array(z.number().int().min(0)).optional(), set: ViaStitch.optional() }),
  /** Many vias off, by their places in the list, rising; `set`: that set's record goes too. */
  z.object({ op: z.literal("remove_vias"), cell: z.string(), indices: z.array(z.number().int().min(0)), set: z.string().optional() }),
  /** Zones and keep-outs (D0287), named by their index in the cell's list; `set_zone` replaces one whole (settings, outline, fill). */
  z.object({ op: z.literal("add_zone"), cell: z.string(), zone: LayoutZone, index: z.number().int().min(0).optional() }),
  z.object({ op: z.literal("remove_zone"), cell: z.string(), index: z.number().int().min(0) }),
  z.object({ op: z.literal("set_zone"), cell: z.string(), index: z.number().int().min(0), zone: LayoutZone }),
  /**
   * Change the layout's technology (D0322): a board's stackup (2 → 4 layers adds In1.Cu and In2.Cu, empty). Refused
   * while anything is on a layer the new technology doesn't have. Through-hole pads that reach every copper layer
   * (KiCad's "*.Cu") reach every copper layer of the new one.
   */
  z.object({ op: z.literal("set_technology"), technology: Technology }),
]);
export type LayoutCommand = z.infer<typeof LayoutCommand>;

export interface LayoutCommandResult {
  db: Layout;
  /** Applying this to `db` gives back the database before the command. */
  inverse: LayoutCommand;
  /** The id of a shape the command added (new ids are `s1`, `s2`, … unique in the cell). */
  shapeId?: string;
  provenance: LayoutProvenance;
}

function cellIndex(db: Layout, name: string): number {
  const i = db.cells.findIndex((c) => c.name === name);
  if (i < 0) throw new Error(`No cell "${name}" in the layout`);
  return i;
}

function withCell(db: Layout, name: string, f: (c: Cell) => Cell): Layout {
  const i = cellIndex(db, name);
  const cells = db.cells.slice();
  cells[i] = f(db.cells[i]!);
  return { ...db, cells };
}

function shapeIndex(cell: Cell, id: string): number {
  const i = cell.shapes.findIndex((s) => s.id === id);
  if (i < 0) throw new Error(`No shape "${id}" in cell "${cell.name}"`);
  return i;
}

function instanceIndex(cell: Cell, name: string): number {
  const found = cell.instances.flatMap((x, i) => (x.name === name ? [i] : []));
  if (!found.length) throw new Error(`No instance "${name}" in cell "${cell.name}"`);
  if (found.length > 1) throw new Error(`${found.length} instances are called "${name}" in cell "${cell.name}": rename them first`);
  return found[0]!;
}

/** A cell may not place itself, directly or further down. */
function placesItself(db: Layout, parent: string, child: string): boolean {
  const seen = new Set<string>();
  const walk = (name: string): boolean => {
    if (name === parent) return true;
    if (seen.has(name)) return false;
    seen.add(name);
    const c = db.cells.find((x) => x.name === name);
    return !!c && c.instances.some((i) => walk(i.cell));
  };
  return walk(child);
}

const insert = <T>(list: T[], item: T, index?: number): T[] => {
  const out = list.slice();
  out.splice(index === undefined ? out.length : Math.min(index, out.length), 0, item);
  return out;
};

const nextShapeId = (cell: Cell): string => {
  let n = cell.shapes.length + 1;
  const ids = new Set(cell.shapes.map((s) => s.id));
  while (ids.has(`s${n}`)) n++;
  return `s${n}`;
};

const conductorIds = (t: Technology): string[] => t.layers.filter((l) => l.role === "conductor").sort((a, b) => a.order - b.order).map((l) => l.id);

/**
 * What is on each of `layers` in the layout (D0322): "In1.Cu: 1 zone (GND), 3 tracks; In2.Cu: 2 vias end there".
 * Through-hole pads spanning every copper layer don't count (they follow the stackup).
 */
export function layerContents(db: Layout, layers: string[]): Map<string, string[]> {
  const want = new Set(layers);
  const out = new Map<string, Map<string, number>>();
  const add = (layer: string, what: string) => {
    if (!want.has(layer)) return;
    const m = out.get(layer) ?? out.set(layer, new Map()).get(layer)!;
    m.set(what, (m.get(what) ?? 0) + 1);
  };
  const all = conductorIds(db.technology);
  for (const c of db.cells) {
    if (c.technology && c.technology !== db.technology.id) continue;
    for (const s of c.shapes) add(s.layer, s.purpose === "track" || s.geom.type === "path" ? "track" : "drawing");
    for (const z of c.zones ?? []) for (const l of z.layers) add(l, z.keepout ? "keep-out" : `zone${z.net ? ` (${z.net})` : ""}`);
    for (const v of c.vias ?? []) for (const l of [v.from, v.to]) add(l, "via ending");
    for (const p of c.pads ?? []) {
      const through = all.every((l) => p.layers.includes(l));
      if (!through) for (const l of p.layers) add(l, `pad of ${c.name}`);
    }
    for (const p of c.pins ?? []) add(p.layer, "pin");
  }
  const res = new Map<string, string[]>();
  for (const l of layers) {
    const m = out.get(l);
    if (m) res.set(l, [...m].map(([w, n]) => `${n} ${w}${n > 1 && !w.includes("(") && !w.startsWith("pad") ? "s" : ""}`));
  }
  return res;
}

/** Apply one command; throws (leaving `db` as it was) when the command doesn't fit the database. */
export function applyLayoutCommand(db: Layout, command: LayoutCommand, provenance: LayoutProvenance): LayoutCommandResult {
  const cmd = LayoutCommand.parse(command);
  const prov = LayoutProvenance.parse(provenance);
  const done = (next: Layout, inverse: LayoutCommand, shapeId?: string): LayoutCommandResult => ({ db: next, inverse, provenance: prov, ...(shapeId ? { shapeId } : {}) });
  switch (cmd.op) {
    case "add_cell": {
      if (db.cells.some((c) => c.name === cmd.cell.name)) throw new Error(`A cell "${cmd.cell.name}" exists already`);
      for (const i of cmd.cell.instances) if (!db.cells.some((c) => c.name === i.cell)) throw new Error(`Cell "${cmd.cell.name}" places "${i.cell}", which isn't in the layout`);
      return done({ ...db, cells: [...db.cells, cmd.cell] }, { op: "remove_cell", name: cmd.cell.name });
    }
    case "remove_cell": {
      const i = cellIndex(db, cmd.name);
      if (cmd.name === db.top) throw new Error(`"${cmd.name}" is the top cell`);
      const users = db.cells.filter((c) => c.instances.some((x) => x.cell === cmd.name)).map((c) => c.name);
      if (users.length) throw new Error(`Cell "${cmd.name}" is placed in ${users.join(", ")}`);
      return done({ ...db, cells: db.cells.filter((_, k) => k !== i) }, { op: "add_cell", cell: db.cells[i]! });
    }
    case "add_shape": {
      const cell = db.cells[cellIndex(db, cmd.cell)]!;
      const tech = cellTechnology(db, cell);
      if (!tech.layers.some((l) => l.id === cmd.shape.layer)) throw new Error(`Layer "${cmd.shape.layer}" isn't in the technology ${tech.id}`);
      if (cmd.shape.id && cell.shapes.some((s) => s.id === cmd.shape.id)) throw new Error(`Shape "${cmd.shape.id}" exists already in "${cmd.cell}"`);
      const id = cmd.shape.id ?? nextShapeId(cell);
      return done(withCell(db, cmd.cell, (c) => ({ ...c, shapes: insert(c.shapes, { ...cmd.shape, id }, cmd.index) })), { op: "remove_shape", cell: cmd.cell, id }, id);
    }
    case "remove_shape": {
      const cell = db.cells[cellIndex(db, cmd.cell)]!;
      const i = shapeIndex(cell, cmd.id);
      return done(withCell(db, cmd.cell, (c) => ({ ...c, shapes: c.shapes.filter((_, k) => k !== i) })), { op: "add_shape", cell: cmd.cell, shape: cell.shapes[i]!, index: i });
    }
    case "remove_shape_at": {
      const cell = db.cells[cellIndex(db, cmd.cell)]!;
      const old = cell.shapes[cmd.index];
      if (!old) throw new Error(`No shape ${cmd.index} in cell "${cmd.cell}" (it has ${cell.shapes.length})`);
      return done(withCell(db, cmd.cell, (c) => ({ ...c, shapes: c.shapes.filter((_, k) => k !== cmd.index) })), { op: "add_shape", cell: cmd.cell, shape: old, index: cmd.index });
    }
    case "set_shape": {
      const cell = db.cells[cellIndex(db, cmd.cell)]!;
      const i = shapeIndex(cell, cmd.id);
      const old = cell.shapes[i]!;
      const tech = cellTechnology(db, cell);
      if (cmd.layer !== undefined && !tech.layers.some((l) => l.id === cmd.layer)) throw new Error(`Layer "${cmd.layer}" isn't in the technology ${tech.id}`);
      const next: Shape = { ...old, ...(cmd.layer !== undefined ? { layer: cmd.layer } : {}), ...(cmd.net !== undefined ? { net: cmd.net } : {}), ...(cmd.geom ? { geom: cmd.geom } : {}) };
      // net: null takes the shape off its net (no key, as a shape that never had one).
      if (next.net === null) delete next.net;
      const inverse: LayoutCommand = { op: "set_shape", cell: cmd.cell, id: cmd.id, layer: old.layer, net: old.net ?? null, geom: old.geom };
      return done(withCell(db, cmd.cell, (c) => ({ ...c, shapes: c.shapes.map((s, k) => (k === i ? next : s)) })), inverse);
    }
    case "place_instance": {
      cellIndex(db, cmd.cell);
      if (!db.cells.some((c) => c.name === cmd.instance.cell)) throw new Error(`No cell "${cmd.instance.cell}" to place`);
      if (placesItself(db, cmd.cell, cmd.instance.cell)) throw new Error(`Placing "${cmd.instance.cell}" in "${cmd.cell}" would make the cell contain itself`);
      if (db.cells[cellIndex(db, cmd.cell)]!.instances.some((x) => x.name === cmd.instance.name)) throw new Error(`An instance "${cmd.instance.name}" exists already in "${cmd.cell}"`);
      return done(withCell(db, cmd.cell, (c) => ({ ...c, instances: insert(c.instances, cmd.instance, cmd.index) })), { op: "remove_instance", cell: cmd.cell, name: cmd.instance.name });
    }
    case "move_instance": {
      const cell = db.cells[cellIndex(db, cmd.cell)]!;
      const i = instanceIndex(cell, cmd.name);
      const old = cell.instances[i]!;
      const next: Instance = carryLabels(old, { ...old, at: cmd.at, ...(cmd.rotation !== undefined ? { rotation: cmd.rotation } : {}), ...(cmd.mirror !== undefined ? { mirror: cmd.mirror } : {}) });
      // Undo puts the instance back whole (its texts too, to the nm: carrying them back would round twice).
      return done(withCell(db, cmd.cell, (c) => ({ ...c, instances: c.instances.map((x, k) => (k === i ? next : x)) })), { op: "set_instance", cell: cmd.cell, name: cmd.name, instance: old });
    }
    case "remove_instance": {
      const cell = db.cells[cellIndex(db, cmd.cell)]!;
      const i = instanceIndex(cell, cmd.name);
      return done(withCell(db, cmd.cell, (c) => ({ ...c, instances: c.instances.filter((_, k) => k !== i) })), { op: "place_instance", cell: cmd.cell, instance: cell.instances[i]!, index: i });
    }
    case "set_instance": {
      const cell = db.cells[cellIndex(db, cmd.cell)]!;
      const i = instanceIndex(cell, cmd.name);
      if (cmd.instance.name !== cmd.name) throw new Error(`set_instance keeps the name: "${cmd.name}" can't become "${cmd.instance.name}"`);
      if (!db.cells.some((c) => c.name === cmd.instance.cell)) throw new Error(`No cell "${cmd.instance.cell}" to place`);
      if (placesItself(db, cmd.cell, cmd.instance.cell)) throw new Error(`Placing "${cmd.instance.cell}" in "${cmd.cell}" would make the cell contain itself`);
      const old = cell.instances[i]!;
      return done(withCell(db, cmd.cell, (c) => ({ ...c, instances: c.instances.map((x, k) => (k === i ? cmd.instance : x)) })), { op: "set_instance", cell: cmd.cell, name: cmd.name, instance: old });
    }
    case "add_via": {
      cellIndex(db, cmd.cell);
      for (const l of [cmd.via.from, cmd.via.to]) if (!db.technology.layers.some((x) => x.id === l)) throw new Error(`Layer "${l}" isn't in the technology ${db.technology.id}`);
      const list = db.cells[cellIndex(db, cmd.cell)]!.vias ?? [];
      const index = cmd.index === undefined ? list.length : Math.min(cmd.index, list.length);
      return done(withCell(db, cmd.cell, (c) => ({ ...c, vias: insert(c.vias ?? [], cmd.via, index) })), { op: "remove_via", cell: cmd.cell, index });
    }
    case "remove_via": {
      const cell = db.cells[cellIndex(db, cmd.cell)]!;
      const via = cell.vias?.[cmd.index];
      if (!via) throw new Error(`No via ${cmd.index} in cell "${cmd.cell}" (it has ${cell.vias?.length ?? 0})`);
      return done(withCell(db, cmd.cell, (c) => ({ ...c, vias: (c.vias ?? []).filter((_, k) => k !== cmd.index) })), { op: "add_via", cell: cmd.cell, via, index: cmd.index });
    }
    case "add_vias": {
      const cell = db.cells[cellIndex(db, cmd.cell)]!, list = cell.vias ?? [];
      let set = cmd.set, put = cmd.vias;
      // A set that was planned before other vias came (two proposals, kept one after the other): none on top of one that is there now.
      if (set && !cmd.at) put = put.filter((v) => !list.some((o) => Math.hypot(o.at.x - v.at.x, o.at.y - v.at.y) < (o.diameter + v.diameter) / 2));
      const had = set && cell.stitching?.find((s) => s.set === set!.set);
      if (set && had && JSON.stringify(had) !== JSON.stringify(set)) {
        // Another set took the name meanwhile (two proposals for one net): this one takes the next that is free.
        const names = new Set([...(cell.stitching ?? []).map((s) => s.set), ...list.map((v) => v.stitch)]), base = set.set.replace(/ \d+$/, "");
        let k = 1;
        while (names.has(`${base} ${k}`)) k++;
        const name = `${base} ${k}`;
        put = put.map((v) => (v.stitch === set!.set ? { ...v, stitch: name } : v));
        set = { ...set, set: name };
      }
      if (set && !had && !put.length) set = undefined;
      const n = list.length + put.length;
      const layers = new Set(db.technology.layers.map((l) => l.id));
      for (const v of put) for (const l of [v.from, v.to]) if (!layers.has(l)) throw new Error(`Layer "${l}" isn't in the technology ${db.technology.id}`);
      const at = cmd.at ?? put.map((_, k) => list.length + k);
      if (at.length !== put.length || at.some((i, k) => i >= n || (k > 0 && i <= at[k - 1]!))) throw new Error("add_vias: the places must be one per via, rising, within the list");
      const vias: LayoutVia[] = [];
      for (let i = 0, a = 0, o = 0; i < n; i++) vias.push(at[a] === i ? put[a++]! : list[o++]!);
      const known = set && cell.stitching?.some((s) => s.set === set!.set);
      const stitching = set && !known ? [...(cell.stitching ?? []), set].sort((x, y) => (x.set < y.set ? -1 : 1)) : undefined;
      return done(withCell(db, cmd.cell, (c) => ({ ...c, vias, ...(stitching ? { stitching } : {}) })), { op: "remove_vias", cell: cmd.cell, indices: at, ...(stitching ? { set: set!.set } : {}) });
    }
    case "remove_vias": {
      const cell = db.cells[cellIndex(db, cmd.cell)]!, list = cell.vias ?? [];
      const bad = cmd.indices.find((i, k) => i >= list.length || (k > 0 && i <= cmd.indices[k - 1]!));
      if (bad !== undefined) throw new Error(`remove_vias: no via ${bad} in cell "${cmd.cell}" (it has ${list.length}), or the places don't rise`);
      const off = new Set(cmd.indices), next: Cell = { ...cell, vias: list.filter((_, k) => !off.has(k)) };
      // Its record stays while a via still names it.
      const record = cmd.set === undefined || next.vias!.some((v) => v.stitch === cmd.set) ? undefined : cell.stitching?.find((s) => s.set === cmd.set);
      if (record) {
        next.stitching = cell.stitching!.filter((s) => s !== record);
        if (!next.stitching.length) delete next.stitching;
      }
      return done(withCell(db, cmd.cell, () => next), { op: "add_vias", cell: cmd.cell, vias: cmd.indices.map((i) => list[i]!), at: cmd.indices, ...(record ? { set: record } : {}) });
    }
    case "add_zone": {
      const cell = db.cells[cellIndex(db, cmd.cell)]!;
      const layers = new Set(cellTechnology(db, cell).layers.map((l) => l.id));
      for (const l of cmd.zone.layers) if (!layers.has(l) && !/[*&]/.test(l)) throw new Error(`Layer "${l}" isn't in the technology ${cellTechnology(db, cell).id}`);
      const list = cell.zones ?? [];
      const index = cmd.index === undefined ? list.length : Math.min(cmd.index, list.length);
      return done(withCell(db, cmd.cell, (c) => ({ ...c, zones: insert(c.zones ?? [], cmd.zone, index) })), { op: "remove_zone", cell: cmd.cell, index });
    }
    case "remove_zone": {
      const cell = db.cells[cellIndex(db, cmd.cell)]!;
      const zone = cell.zones?.[cmd.index];
      if (!zone) throw new Error(`No zone ${cmd.index} in cell "${cmd.cell}" (it has ${cell.zones?.length ?? 0})`);
      return done(withCell(db, cmd.cell, (c) => ({ ...c, zones: (c.zones ?? []).toSpliced(cmd.index, 1) })), { op: "add_zone", cell: cmd.cell, zone, index: cmd.index });
    }
    case "set_zone": {
      const cell = db.cells[cellIndex(db, cmd.cell)]!;
      const old = cell.zones?.[cmd.index];
      if (!old) throw new Error(`No zone ${cmd.index} in cell "${cmd.cell}" (it has ${cell.zones?.length ?? 0})`);
      return done(withCell(db, cmd.cell, (c) => ({ ...c, zones: (c.zones ?? []).with(cmd.index, cmd.zone) })), { op: "set_zone", cell: cmd.cell, index: cmd.index, zone: old });
    }
    case "set_technology": {
      const old = db.technology, next = cmd.technology;
      if (old.kind !== next.kind) throw new Error(`A ${old.kind} layout can't take the ${next.kind} technology ${next.id}`);
      const blocks = blocksOf(db).map((b) => b.name);
      if (blocks.length && conductorIds(old).join() !== conductorIds(next).join()) throw new Error(`This board holds other cells' layouts (${blocks.join(", ")}), made for its ${conductorIds(old).length} copper layers: take them off, change the layers of each, and place them again`);
      const keep = new Set(next.layers.map((l) => l.id));
      const gone = old.layers.map((l) => l.id).filter((l) => !keep.has(l));
      const used = layerContents(db, gone);
      if (used.size) throw new Error(`${next.name} has no ${[...used.keys()].join(", ")}, and there is copper on ${used.size === 1 ? "it" : "them"}: ${[...used].map(([l, w]) => `${l}: ${w.join(", ")}`).join("; ")}. Move or delete it first`);
      const oldCu = conductorIds(old), newCu = conductorIds(next);
      // KiCad's "*.Cu" pads (PTH) reach every copper layer of the stackup; vias keep their ends (through F.Cu–B.Cu).
      const cells = db.cells.map((c) => {
        if ((c.technology && c.technology !== old.id) || !c.pads?.some((p) => p.drill && oldCu.every((l) => p.layers.includes(l)))) return c;
        return { ...c, pads: c.pads.map((p) => (p.drill && oldCu.every((l) => p.layers.includes(l)) ? { ...p, layers: [...newCu, ...p.layers.filter((l) => !oldCu.includes(l))] } : p)) };
      });
      return done({ ...db, technology: next, cells }, { op: "set_technology", technology: old });
    }
  }
}

/** Check a whole database (after a load or a batch of commands): schema, references, no cell placing itself. */
export function validateLayout(db: Layout): string[] {
  const problems: string[] = [];
  const parsed = LayoutSchema.safeParse(db);
  if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  const names = new Set<string>();
  for (const c of db.cells) {
    if (names.has(c.name)) problems.push(`Two cells are called "${c.name}"`);
    names.add(c.name);
  }
  if (!names.has(db.top)) problems.push(`No top cell "${db.top}"`);
  problems.push(...blockProblems(db));
  for (const c of db.cells) {
    // Each cell against its own technology (D0274: a die cell is GF180, the package or board around it isn't).
    let tech;
    try {
      tech = cellTechnology(db, c);
    } catch (e) {
      problems.push((e as Error).message);
      continue;
    }
    const layers = new Set(tech.layers.map((l) => l.id));
    for (const s of c.shapes) if (!layers.has(s.layer)) problems.push(`Cell "${c.name}": shape on layer "${s.layer}", which the technology doesn't have`);
    for (const z of c.zones ?? []) for (const l of z.layers) if (!layers.has(l)) problems.push(`Cell "${c.name}": zone on layer "${l}", which the technology doesn't have`);
    for (const p of c.pins ?? []) if (!layers.has(p.layer)) problems.push(`Cell "${c.name}": pin "${p.name}" on layer "${p.layer}", which the technology doesn't have`);
    for (const i of c.instances) {
      if (!names.has(i.cell)) problems.push(`Cell "${c.name}" places "${i.cell}", which isn't in the layout`);
      else if (placesItself(db, c.name, i.cell)) problems.push(`Cell "${c.name}" contains itself through "${i.cell}"`);
      if (i.join) {
        // A pin map names the child's pins (Cell.pins) and the parent's pins or pads.
        const child = db.cells.find((x) => x.name === i.cell);
        const childPins = new Set((child?.pins ?? []).map((p) => p.name));
        const parentPins = new Set([...(c.pins ?? []).map((p) => p.name), ...c.instances.flatMap((x) => db.cells.find((y) => y.name === x.cell)?.pads?.map((p) => `${x.name}.${p.number}`) ?? [])]);
        for (const j of i.join.pins) {
          if (!childPins.has(j.child)) problems.push(`Instance "${i.name}": joins pin "${j.child}", which cell "${i.cell}" doesn't have`);
          if (!parentPins.has(j.parent)) problems.push(`Instance "${i.name}": joins to "${j.parent}", which isn't a pin or pad of "${c.name}"`);
        }
      }
      if (i.pcb && i.pcb.nets.length !== (db.cells.find((x) => x.name === i.cell)?.pads?.length ?? 0)) problems.push(`Instance "${i.name}": ${i.pcb.nets.length} pad nets for a cell with ${db.cells.find((x) => x.name === i.cell)?.pads?.length ?? 0} pads`);
    }
  }
  return [...new Set(problems)];
}

type TextGeom = Extract<Geom, { type: "text" }>;

/**
 * A footprint's texts (reference, value, …: `pcb.labels`, kept in board coordinates) carried with it when it
 * moves or turns (D0326), as KiCad does: pcbnew/footprint.cpp FOOTPRINT::SetPosition shifts every field and
 * drawing by the footprint's delta, FOOTPRINT::Rotate turns them about the anchor (PCB_TEXT::Rotate: position
 * about the centre, the angle grows by the same amount) and then calls KeepUpright on each field and text
 * (pcb_text.cpp PCB_TEXT::KeepUpright: an angle of 180° or more, normalised to [0, 360), turns by 180° and
 * swaps its justification, so it never reads upside down). Reimplemented, not copied. A text keeps its place
 * relative to the footprint: board point → the old footprint's frame → the new one's.
 */
export function carryLabels(old: Instance, next: Instance): Instance {
  if (!old.pcb?.labels.length) return next;
  const dRot = (next.rotation ?? 0) - (old.rotation ?? 0);
  const same = old.at.x === next.at.x && old.at.y === next.at.y && !dRot && !!old.mirror === !!next.mirror && (old.mag ?? 1) === (next.mag ?? 1);
  if (same) return next;
  const back = inverseXform(old), there = instanceXform(next);
  const t = (p: NmPoint): NmPoint => there(back(p));
  const map = (g: Geom): Geom => {
    switch (g.type) {
      case "path": return { ...g, points: g.points.map(t) };
      case "arc": return { ...g, start: t(g.start), mid: t(g.mid), end: t(g.end) };
      case "circle": return { ...g, center: t(g.center) };
      case "polygon": return { ...g, points: g.points.map(t), ...(g.holes ? { holes: g.holes.map((h) => h.map(t)) } : {}) };
      case "text": return dRot ? keepUpright({ ...g, at: t(g.at), rotation: (g.rotation ?? 0) + dRot }) : { ...g, at: t(g.at) };
    }
  };
  return { ...next, pcb: { ...old.pcb, ...next.pcb!, labels: old.pcb.labels.map((s) => ({ ...s, geom: map(s.geom) })) } };
}

/** pcb_text.cpp PCB_TEXT::KeepUpright, reimplemented: angles in [180°, 360°) turn by 180° and swap their justification. */
export function keepUpright(g: TextGeom): TextGeom {
  // PCB_TEXT::KeepUpright: nothing for a text that isn't kept upright (`unlocked`, D0418).
  // Its angle still goes back to (−180, 180] (review b22-review-zhinu: KiCad's EDA_ANGLE normalises it; 340 was exported).
  if (g.unlocked) {
    const u = (((g.rotation ?? 0) % 360) + 360) % 360;
    return { ...g, rotation: Math.round((u > 180 ? u - 360 : u) * 1e6) / 1e6 };
  }
  let a = ((g.rotation ?? 0) % 360 + 360) % 360;
  const flip = a >= 180;
  if (flip) a -= 180;
  // Back to (−180, 180] as the rest of the model keeps angles.
  const rotation = Math.round((a > 180 ? a - 360 : a) * 1e6) / 1e6;
  if (!flip) return { ...g, rotation };
  const swap: Record<string, string> = { left: "right", right: "left", top: "bottom", bottom: "top" };
  return { ...g, rotation, ...(g.justify ? { justify: g.justify.map((j) => swap[j] ?? j) } : {}) };
}

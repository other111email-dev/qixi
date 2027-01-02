/**
 * Specctra DSN / SES, the hand-off to an outside autorouter (Freerouting) (D0236 step 4, D0284).
 *
 * Behaviour read from KiCad 9.0.8, pcbnew/specctra_import_export/ (D0023: read, cited, reimplemented; no code copied):
 * - specctra_export.cpp `FromBOARD`: `(resolution um 10)` and `(unit um)` ("tenths of micrometers"), lengths
 *   written in µm (`scale()`: nm / 1000), y negated (`mapY`: "since it is increasing going down"); one
 *   `(layer … (type signal) (property (index n)))` per copper layer; the outline as `(boundary (path pcb 0 …))`
 *   (`fillBOUNDARY`, closed by repeating the first point); structure rules `(width w)`, `(clearance c)` and
 *   `(clearance c/4 (type smd_smd))`; one `(component image (place ref x y front|back rot (PN value)))` per
 *   footprint; nets as `(net name (pins REF-PAD …))`; per net class `(class name nets… (circuit (use_via id))
 *   (rule (width) (clearance)))` (`exportNETCLASS`); existing tracks as `(wire (path layer width x y …) (net n)
 *   (type route|fix))` (locked → fix, "not returned in .ses files") and vias as `(via id x y (net n) (type …))`.
 * - `makeVia`: via padstacks are named `Via[top-bottom]_<diameter>:<drill>_um`, the drill "encoded in the
 *   padstack name … for later import".
 * - specctra_import.cpp `scale()` / `mapPt()`: SES lengths are `factor × value / resolution` with the
 *   `(routes (resolution unit value))` of the session (nm per inch / mil / cm / mm / µm), y negated back;
 *   `FromSESSION`: every `(network_out (net n (wire (path layer width x y …)) (via padstack x y)))` becomes
 *   tracks (one per segment) and vias; `makeVIA` takes the via diameter from the padstack's circle and the
 *   drill from its name; unlocked tracks are replaced (we: the result is a proposal over the unrouted board).
 *
 * Differences from KiCad's writer, on purpose (said in D0284): every footprint gets its own image (named
 * `REF@lib`) with its pins at their board offsets and rotation 0, padstacks are the pad's copper as we
 * flatten it for the DRC (polygons per layer, circles, stroked paths), front side. KiCad flips back-side
 * footprints to the front and writes shared images (`FlipFOOTPRINTs`, `makeIMAGE`): the same pins land in
 * the same places either way, and it keeps our writer independent of how a cell was flipped.
 *
 * Portable (D0019).
 */
import { collectDrcItems, type DrcItem } from "./drc.ts";
import type { Layout, LayoutVia, NmPoint } from "./model.ts";
import { boardTenting } from "./via-mask.ts";
import { topCell } from "./model.ts";
import { blocksOf } from "./blocks.ts";
import type { PlaceOp } from "./placement.ts";
import { featureBox } from "./poly.ts";
import type { RuleSet } from "./rules.ts";
import { netRouteRules } from "./route.ts";

// ------------------------------------------------------------------------------------------------- s-expressions

export type SExp = string | SExp[];

/** Specctra's s-expressions: words, "quoted" words (the parser's string_quote), lists. */
export function parseSexp(text: string): SExp {
  let i = 0;
  let quote = '"';
  const stack: SExp[][] = [[]];
  const n = text.length;
  while (i < n) {
    const c = text[i]!;
    if (c === "(") {
      stack.push([]);
      i++;
    } else if (c === ")") {
      const done = stack.pop()!;
      if (!stack.length) throw new Error("Unbalanced ) in the Specctra file");
      stack[stack.length - 1]!.push(done);
      // (string_quote ") changes the quote character (specctra.cpp doPARSER).
      if (done[0] === "string_quote" && typeof done[1] === "string") quote = done[1];
      i++;
    } else if (c === " " || c === "\t" || c === "\n" || c === "\r") i++;
    else if (c === quote && !(stack.at(-1)![0] === "string_quote")) {
      let j = i + 1;
      while (j < n && text[j] !== quote) j++;
      stack[stack.length - 1]!.push(text.slice(i + 1, j));
      i = j + 1;
    } else {
      let j = i;
      while (j < n && !" \t\n\r()".includes(text[j]!)) j++;
      stack[stack.length - 1]!.push(text.slice(i, j));
      i = j;
    }
  }
  if (stack.length !== 1) throw new Error("Unbalanced ( in the Specctra file");
  const top = stack[0]!;
  return top.length === 1 ? top[0]! : top;
}

const isList = (x: SExp | undefined): x is SExp[] => Array.isArray(x);
const head = (x: SExp | undefined) => (isList(x) ? x[0] : undefined);
export const child = (x: SExp, name: string): SExp[] | undefined => (isList(x) ? (x.find((c) => head(c) === name) as SExp[] | undefined) : undefined);
export const children = (x: SExp, name: string): SExp[][] => (isList(x) ? (x.filter((c) => head(c) === name) as SExp[][]) : []);

const SIMPLE = /^[A-Za-z0-9_.\-/+:[\]#$%&*!@^~]+$/;
const q = (s: string) => (SIMPLE.test(s) && !/^\d/.test(s) ? s : `"${s.replace(/"/g, "'")}"`);
const um = (nm: number) => `${+(nm / 1000).toFixed(4)}`;

// ------------------------------------------------------------------------------------------------- DSN writer

export interface DsnOptions {
  /** File name written into `(pcb …)`. */
  name?: string;
  /** Write the existing tracks and vias as wiring (default true; Freerouting keeps them as fixed when locked). */
  wiring?: boolean;
}

const viaId = (v: { diameter: number; drill: number }, last: number) => `Via[0-${last}]_${um(v.diameter)}:${um(v.drill)}_um`;

/** The layout as a Specctra DSN design (KiCad's `ExportBoardToSpecctraFile` layout, see the file comment). */
export function writeDsn(db: Layout, rs: RuleSet, opts: DsnOptions = {}): { text: string; warnings: string[] } {
  // Its answer would bring a block's own tracks back as this board's (D0541).
  const blocks = blocksOf(db).map((b) => b.name);
  if (blocks.length) throw new Error(`This layout holds other cells' layouts (${blocks.join(", ")}), and Freerouting or a Specctra file can't keep them as they are yet. Autoroute here instead.`);
  if (db.technology.kind === "ic") throw new Error("Specctra DSN is for boards and package substrates; an IC cell isn't one");
  const warnings: string[] = [];
  const tech = db.technology;
  const top = topCell(db);
  const conductors = tech.layers.filter((l) => l.role === "conductor").sort((a, b) => a.order - b.order).map((l) => l.id);
  const lastLayer = conductors.length - 1;
  const items = collectDrcItems(db);
  const X = (p: NmPoint) => `${um(p.x)} ${um(-p.y)}`;
  const out: string[] = [];
  out.push(`(pcb ${q(opts.name ?? "board.dsn")}`);
  out.push(`  (parser (string_quote ") (space_in_quoted_tokens on) (host_cad "Zhinü") (host_version "layout ${db.layoutSchemaVersion}"))`);
  out.push("  (resolution um 10)", "  (unit um)", "  (structure");
  conductors.forEach((l, i) => out.push(`    (layer ${q(l)} (type signal) (property (index ${i})))`));
  // Boundary: the outline's rings (edge items are segments; chain them into one closed path per ring).
  const edges = items.filter((i) => i.kind === "edge");
  const rings = chainRings(edges.flatMap((e) => e.feature.segs ?? []));
  if (!rings.length) warnings.push("No board outline (Edge.Cuts): Freerouting needs one");
  rings.forEach((r, k) => {
    if (k === 0) out.push(`    (boundary (path pcb 0 ${[...r, r[0]!].map(X).join(" ")}))`);
    else out.push(`    (keepout (polygon signal 0 ${[...r, r[0]!].map(X).join(" ")}))`);
  });
  if (rings.length > 1) warnings.push(`${rings.length - 1} more outline ring${rings.length > 2 ? "s" : ""} written as keep-outs (FITTED: the biggest is taken as the board; KiCad writes holes in the outline the same way)`);
  const def = netRouteRules(rs, null);
  out.push(`    (via ${q(viaId(def.via, lastLayer))})`);
  out.push(`    (rule (width ${um(def.width)}) (clearance ${um(def.clearance)}) (clearance ${um(def.clearance / 4)} (type smd_smd)))`);
  // Keep-out zones.
  for (const z of top.zones ?? []) {
    if (!z.keepout || !z.outline?.length) continue;
    const ko = z.keepout as { tracks?: boolean; vias?: boolean };
    for (const l of z.layers.filter((x) => conductors.includes(x))) {
      if (ko.tracks !== false) out.push(`    (keepout (polygon ${q(l)} 0 ${[...z.outline, z.outline[0]!].map(X).join(" ")}))`);
      if (ko.vias !== false) out.push(`    (via_keepout (polygon ${q(l)} 0 ${[...z.outline, z.outline[0]!].map(X).join(" ")}))`);
    }
  }
  out.push("  )");
  // Pads by part and number.
  const pads = new Map<string, Map<string, DrcItem[]>>();
  for (const it of items) {
    if (it.kind !== "pad" || !it.owner || !it.pad) continue;
    const byNum = pads.get(it.owner) ?? pads.set(it.owner, new Map()).get(it.owner)!;
    (byNum.get(it.pad.number) ?? byNum.set(it.pad.number, []).get(it.pad.number)!).push(it);
  }
  const images: string[] = [], padstacks = new Map<string, string>(), comps: string[] = [];
  const pinsOfNet = new Map<string, string[]>();
  for (const inst of top.instances) {
    const byNum = pads.get(inst.name);
    if (!byNum) continue;
    const lib = db.cells.find((c) => c.name === inst.cell)?.libId ?? inst.cell;
    const image = `${inst.name}@${lib}`;
    const pins: string[] = [];
    const seen = new Map<string, number>();
    for (const [number, list] of byNum) {
      const b = featureBox(list[0]!.feature);
      const centre = { x: Math.round((b.x0 + b.x1) / 2), y: Math.round((b.y0 + b.y1) / 2) };
      const shapes = list.filter((x) => conductors.includes(x.layer)).map((x) => padShape(x, centre)).filter((s): s is string => !!s);
      if (!shapes.length) continue;
      const body = shapes.join(" ");
      let id = [...padstacks].find(([, v]) => v === body)?.[0];
      if (!id) {
        id = `Pad_${padstacks.size + 1}_${list[0]!.pad!.shape}`;
        padstacks.set(id, body);
      }
      // Duplicate pad numbers: "@1", "@2" (makeIMAGE).
      const dup = seen.get(number) ?? 0;
      seen.set(number, dup + 1);
      const pinId = dup ? `${number}@${dup}` : number;
      pins.push(`      (pin ${q(id)} ${q(pinId)} ${um(centre.x - inst.at.x)} ${um(-(centre.y - inst.at.y))})`);
      const net = list[0]!.net;
      if (net) (pinsOfNet.get(net) ?? pinsOfNet.set(net, []).get(net)!).push(`${inst.name}-${pinId}`);
    }
    images.push(`    (image ${q(image)}\n${pins.join("\n")}\n    )`);
    comps.push(`    (component ${q(image)} (place ${q(inst.name)} ${X(inst.at)} front 0${inst.pcb?.value ? ` (PN ${q(inst.pcb.value)})` : ""}))`);
  }
  out.push("  (placement", ...comps, "  )");
  out.push("  (library", ...images);
  for (const [id, body] of padstacks) out.push(`    (padstack ${q(id)} ${body} (attach off))`);
  const viaSizes = new Map<string, { diameter: number; drill: number }>();
  viaSizes.set(viaId(def.via, lastLayer), def.via);
  for (const c of rs.classes) {
    const r = netRouteRules(rs, null);
    const v = { diameter: c.viaDiameter ?? r.via.diameter, drill: c.viaDrill ?? r.via.drill };
    viaSizes.set(viaId(v, lastLayer), v);
  }
  for (const v of top.vias ?? []) viaSizes.set(viaId(v, lastLayer), v);
  for (const [id, v] of viaSizes) out.push(`    (padstack ${q(id)} ${conductors.map((l) => `(shape (circle ${q(l)} ${um(v.diameter)}))`).join(" ")} (attach off))`);
  out.push("  )");
  out.push("  (network");
  for (const [net, pins] of [...pinsOfNet].sort(([a], [b]) => a.localeCompare(b))) out.push(`    (net ${q(net)} (pins ${pins.map(q).join(" ")}))`);
  // Net classes (exportNETCLASS): the class's nets, its via and its width and clearance.
  const byClass = new Map<string, string[]>();
  for (const net of pinsOfNet.keys()) {
    const c = rs.netClassOf(net);
    (byClass.get(c) ?? byClass.set(c, []).get(c)!).push(net);
  }
  for (const [cls, nets] of byClass) {
    const r = netRouteRules(rs, nets[0]!);
    out.push(`    (class ${q(cls === "Default" ? "kicad_default" : cls)} "" ${nets.map(q).join(" ")} (circuit (use_via ${q(viaId(r.via, lastLayer))})) (rule (width ${um(r.width)}) (clearance ${um(r.clearance)})))`);
  }
  out.push("  )");
  if (opts.wiring !== false) {
    out.push("  (wiring");
    for (const s of top.shapes) {
      if (s.purpose !== "track" || !s.net || !conductors.includes(s.layer)) continue;
      if (s.geom.type === "path") out.push(`    (wire (path ${q(s.layer)} ${um(s.geom.width)} ${s.geom.points.map(X).join(" ")}) (net ${q(s.net)}) (type route))`);
      else if (s.geom.type === "arc") out.push(`    (wire (path ${q(s.layer)} ${um(s.geom.width)} ${[s.geom.start, s.geom.mid, s.geom.end].map(X).join(" ")}) (net ${q(s.net)}) (type route))`);
    }
    for (const v of top.vias ?? []) if (v.net) out.push(`    (via ${q(viaId(v, lastLayer))} ${X(v.at)} (net ${q(v.net)}) (type ${v.details && (v.details as { locked?: boolean }).locked ? "fix" : "route"}))`);
    out.push("  )");
  }
  out.push(")");
  return { text: `${out.join("\n")}\n`, warnings };
}

/** One pad layer's copper as a padstack shape, relative to the pin's position. */
function padShape(it: DrcItem, c: NmPoint): string | undefined {
  const f = it.feature;
  const R = (p: NmPoint) => `${um(p.x - c.x)} ${um(-(p.y - c.y))}`;
  const L = q(it.layer);
  if (f.rings?.length) {
    const ring = f.rings.reduce((a, b) => (b.length > a.length ? b : a));
    return `(shape (polygon ${L} ${um(2 * f.r)} ${[...ring, ring[0]!].map(R).join(" ")}))`;
  }
  const s = f.segs?.[0];
  if (!s) return undefined;
  if (s[0].x === s[1].x && s[0].y === s[1].y) return `(shape (circle ${L} ${um(2 * f.r)}${s[0].x !== c.x || s[0].y !== c.y ? ` ${R(s[0])}` : ""}))`;
  return `(shape (path ${L} ${um(2 * f.r)} ${R(s[0])} ${R(s[1])}))`;
}

/** Join outline segments into closed rings (endpoints equal within 1 µm), biggest first. */
function chainRings(segs: [NmPoint, NmPoint][]): NmPoint[][] {
  const left = segs.slice();
  const rings: NmPoint[][] = [];
  const same = (a: NmPoint, b: NmPoint) => Math.abs(a.x - b.x) <= 1000 && Math.abs(a.y - b.y) <= 1000;
  while (left.length) {
    const [a, b] = left.shift()!;
    const ring = [a, b];
    for (let guard = 0; guard < 100_000 && !same(ring[0]!, ring.at(-1)!); guard++) {
      const end = ring.at(-1)!;
      const k = left.findIndex(([p, r]) => same(p, end) || same(r, end));
      if (k < 0) break;
      const [p, r] = left.splice(k, 1)[0]!;
      ring.push(same(p, end) ? r : p);
    }
    if (same(ring[0]!, ring.at(-1)!)) ring.pop();
    if (ring.length >= 3) rings.push(ring);
  }
  const area = (r: NmPoint[]) => Math.abs(r.reduce((s, p, i) => s + p.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * p.y, 0));
  return rings.sort((x, y) => area(y) - area(x));
}

// ------------------------------------------------------------------------------------------------- readers

/** nm per unit (specctra_import.cpp `scale`). */
const NM_PER: Record<string, number> = { inch: 25.4e6, mil: 25.4e3, cm: 1e7, mm: 1e6, um: 1e3 };

function resolution(x: SExp | undefined): { factor: number; value: number } {
  const r = isList(x) ? x : undefined;
  const unit = typeof r?.[1] === "string" ? r[1] : "inch";
  const value = typeof r?.[2] === "string" ? Number(r[2]) : 1;
  return { factor: NM_PER[unit] ?? NM_PER.inch!, value: value || 1 };
}

export interface DsnDesign {
  /** Pin board positions (nm, y down), by "REF-PIN". */
  pins: Map<string, NmPoint>;
  nets: Map<string, string[]>;
  layers: string[];
  components: { ref: string; image: string; at: NmPoint; side: "front" | "back"; rotation: number }[];
  wires: { net: string; layer: string; width: number; points: NmPoint[] }[];
  vias: { net: string; padstack: string; at: NmPoint }[];
  boundary: NmPoint[];
}

/** Read a DSN design (ours or KiCad's): where every pin is, the nets, the wiring. For checking a hand-off. */
export function readDsn(text: string): DsnDesign {
  const root = parseSexp(text);
  if (head(root) !== "pcb") throw new Error("Not a Specctra DSN design (no (pcb …))");
  // Coordinates are in (unit …), default the resolution's unit (specctra.h UNIT_RES; KiCad writes um).
  const unitList = child(root, "unit");
  const res = resolution(child(root, "resolution"));
  const factor = unitList && typeof unitList[1] === "string" ? NM_PER[unitList[1]] ?? res.factor : res.factor;
  const P = (x: SExp | undefined, y: SExp | undefined): NmPoint => ({ x: Math.round(Number(x) * factor), y: Math.round(-Number(y) * factor) + 0 });
  const structure = child(root, "structure") ?? [];
  const layers = children(structure, "layer").map((l) => String(l[1]));
  const bpath = child(child(structure, "boundary") ?? [], "path");
  const boundary: NmPoint[] = [];
  if (bpath) for (let i = 3; i + 1 < bpath.length; i += 2) boundary.push(P(bpath[i] as string, bpath[i + 1] as string));
  const images = new Map<string, { id: string; at: NmPoint }[]>();
  for (const im of children(child(root, "library") ?? [], "image")) {
    images.set(String(im[1]), children(im, "pin").map((p) => {
      // (pin padstack [(rotate r)] id x y)
      const rest = p.slice(2).filter((x) => !isList(x)) as string[];
      return { id: rest[0]!, at: { x: Number(rest[1]) * factor, y: Number(rest[2]) * factor } };
    }));
  }
  const pins = new Map<string, NmPoint>();
  const components: DsnDesign["components"] = [];
  for (const comp of children(child(root, "placement") ?? [], "component")) {
    const image = String(comp[1]);
    for (const pl of children(comp, "place")) {
      const ref = String(pl[1]);
      const at = P(pl[2] as string, pl[3] as string);
      const side = pl[4] === "back" ? "back" : "front";
      const rotation = Number(pl[5] ?? 0);
      components.push({ ref, image, at, side, rotation });
      for (const pin of images.get(image) ?? []) {
        // Image frame: y up; back side mirrors x (seen from the top), then the place rotates counter-clockwise.
        const x0 = side === "back" ? -pin.at.x : pin.at.x, y0 = pin.at.y;
        const a = (rotation * Math.PI) / 180;
        const x = x0 * Math.cos(a) - y0 * Math.sin(a), y = x0 * Math.sin(a) + y0 * Math.cos(a);
        pins.set(`${ref}-${pin.id}`, { x: Math.round(at.x + x), y: Math.round(at.y - y) + 0 });
      }
    }
  }
  const nets = new Map<string, string[]>();
  for (const net of children(child(root, "network") ?? [], "net")) nets.set(String(net[1]), (child(net, "pins") ?? []).slice(1).map(String));
  const { wires, vias } = readWiring(child(root, "wiring") ?? [], factor, 1);
  return { pins, nets, layers, components, wires, vias, boundary };
}

function readWiring(w: SExp, factor: number, value: number, netOf?: string) {
  const P = (x: SExp | undefined, y: SExp | undefined): NmPoint => ({ x: Math.round((factor * Number(x)) / value), y: Math.round((-factor * Number(y)) / value) + 0 });
  const wires: DsnDesign["wires"] = [];
  const vias: DsnDesign["vias"] = [];
  for (const wire of children(w, "wire")) {
    const path = child(wire, "path");
    if (!path) continue; // polygons (zones on signal layers): "we kept our own zones", FromSESSION
    const net = netOf ?? String(child(wire, "net")?.[1] ?? "");
    const pts: NmPoint[] = [];
    for (let i = 3; i + 1 < path.length; i += 2) pts.push(P(path[i] as string, path[i + 1] as string));
    wires.push({ net, layer: String(path[1]), width: Math.round((factor * Number(path[2])) / value), points: pts });
  }
  for (const via of children(w, "via")) {
    const net = netOf ?? String(child(via, "net")?.[1] ?? "");
    const coords = via.slice(2).filter((x) => !isList(x)) as string[];
    for (let i = 0; i + 1 < coords.length; i += 2) vias.push({ net, padstack: String(via[1]), at: P(coords[i], coords[i + 1]) });
  }
  return { wires, vias };
}

export interface SesResult {
  ops: PlaceOp[];
  wires: number;
  vias: number;
  nets: string[];
  warnings: string[];
  text: string;
}

/**
 * A Freerouting session (.ses) as placement ops: its tracks and vias (FromSESSION), to land as a proposal over
 * the board as it was exported. Via drill from the padstack name (`makeVIA`), diameter from its circle.
 */
export function readSes(text: string, db: Layout): SesResult {
  const root = parseSexp(text);
  if (head(root) !== "session") throw new Error('Not a Specctra session file (no (session …)): "Session file is missing the "session" section"');
  const routes = child(root, "routes");
  if (!routes) throw new Error('Session file is missing the "routes" section');
  const res = resolution(child(routes, "resolution"));
  const lib = child(routes, "library_out") ?? [];
  const conductors = db.technology.layers.filter((l) => l.role === "conductor").sort((a, b) => a.order - b.order).map((l) => l.id);
  const warnings: string[] = [];
  // A session says nothing of the solder mask: the board's own way (D0597).
  const tented = boardTenting(db);
  const padstack = new Map<string, number>();
  for (const ps of children(lib, "padstack")) {
    const circle = child(child(ps, "shape") ?? [], "circle");
    if (circle) padstack.set(String(ps[1]), Math.round((res.factor * Number(circle[2])) / res.value));
  }
  const ops: PlaceOp[] = [];
  const nets: string[] = [];
  let nw = 0, nv = 0;
  const known = new Set(topCell(db).instances.flatMap((i) => i.pcb?.nets ?? []).filter((x): x is string => !!x));
  for (const net of children(child(routes, "network_out") ?? [], "net")) {
    const name = String(net[1]);
    if (!known.has(name)) warnings.push(`Net "${name}" isn't on the board: its wiring is kept without a net`);
    nets.push(name);
    const { wires, vias } = readWiring(net, res.factor, res.value, name);
    for (const w of wires) {
      if (!conductors.includes(w.layer)) {
        warnings.push(`Layer "${w.layer}" isn't one of the board's copper layers: wire skipped`);
        continue;
      }
      if (w.points.length < 2) continue;
      ops.push({ op: "add_shape", shape: { layer: w.layer, ...(known.has(name) ? { net: name } : {}), purpose: "track", geom: { type: "path", points: w.points, width: w.width, ends: "round" } } });
      nw++;
    }
    for (const v of vias) {
      const m = /:([0-9.]+)_[^_]*$/.exec(v.padstack);
      const drill = m ? Math.round(Number(m[1]) * 1000) : undefined;
      const diameter = padstack.get(v.padstack);
      if (!diameter) {
        warnings.push(`A wire_via refers to missing padstack '${v.padstack}'`);
        continue;
      }
      const via: LayoutVia = { at: v.at, net: known.has(name) ? name : null, diameter, drill: drill ?? Math.round(diameter / 2), from: conductors[0]!, to: conductors[conductors.length - 1]!, tented };
      if (!drill) warnings.push(`Via padstack ${v.padstack} doesn't say its drill: half the diameter (FITTED)`);
      ops.push({ op: "add_via", via });
      nv++;
    }
  }
  return { ops, wires: nw, vias: nv, nets, warnings, text: `Session: ${nw} wire${nw === 1 ? "" : "s"} and ${nv} via${nv === 1 ? "" : "s"} on ${nets.length} net${nets.length === 1 ? "" : "s"}${warnings.length ? `; ${warnings.length} warning${warnings.length === 1 ? "" : "s"}` : ""}.` };
}

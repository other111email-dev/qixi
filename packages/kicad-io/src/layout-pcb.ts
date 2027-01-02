/**
 * The layout database (D0247) ↔ `.kicad_pcb` (D0236 step 1, D0249).
 *
 * In: `importKicadLayout` = today's board importer (pcb.ts, D0064) followed by `layoutFromBoard`.
 * Out: `writeKicadPcb` writes a whole board from the database: layers, a stackup, nets, footprints
 * (one per placed instance, its pads and drawings from the instance's cell), tracks, arcs, vias, zones
 * (as filled) and drawings. KiCad is then an export target and an oracle (kicad-cli reads it back,
 * `kicad-cli pcb drc` runs, same nets: tests/kicad-oracle/layout-roundtrip.test.ts).
 *
 * The file format, read from KiCad 9.0.8 (D0023), reimplemented, not copied:
 * pcbnew/pcb_io/kicad_sexpr/pcb_io_kicad_sexpr.cpp —
 * - formatHeader / formatBoardLayers: `(version 20241229)` (pcb_io_kicad_sexpr.h SEXPR_BOARD_FILE_VERSION),
 *   `(layers (ordinal "canonical name" type ["user name"]) …)`, copper first;
 * - formatSetup / BOARD_STACKUP::FormatBoardStackup: `(stackup (layer "F.Cu" (type "copper") (thickness t)) …)`;
 * - formatNetInformation: `(net code "name")`, code 0 = no net;
 * - format(FOOTPRINT): `(footprint "lib:name" (layer) (uuid) (at x y angle) (property …) (attr …) items… (model …))`;
 *   children are footprint-relative, pad and text angles absolute (the footprint's rotation included);
 * - format(PAD): `(pad "num" type shape (at x y angle) (size w h) (drill …) (layers …) (net …) …)`,
 *   custom pads `(options (clearance outline) (anchor rect)) (primitives (gr_poly …))`;
 * - format(PCB_TRACK / PCB_ARC / PCB_VIA), format(ZONE) with `(filled_polygon (layer) (pts …))`,
 *   format(PCB_SHAPE) `gr_*` / `fp_*` with `(stroke (width) (type solid)) (fill yes|no)`.
 * Layer ordinals are KiCad 9's (include/layer_ids.h PCB_LAYER_ID: F_Cu 0, B_Cu 2, In1_Cu 4 … even,
 * technical layers odd from F_Mask 1; as the demos' (layers …) tables have them).
 *
 * Numbers are written as mm with up to six decimals, exactly the database's integer nm (KiCad's own
 * resolution), so a board read and written loses no position.
 *
 * Zones (D0271) are written with their outline, holes and settings (format(ZONE)); a zone known only by
 * its fill (a v1 file, a fab package) gets a rectangle round the fill and 0.5 mm defaults. Pads and vias
 * (D0272) with their corners, offsets, margins, thermal settings, custom primitives and per-layer
 * padstacks (format(PAD) formatCornerProperties / formatPrimitives / formatPadLayer, format(PCB_TRACK)
 * for vias); footprints with their pad defaults, flags and zones; the setup's mask and paste settings.
 *
 * Not carried yet (listed in apps/zhinu/docs/design/layout-database-limits.md): design rules, net classes
 * (the `.kicad_pro` / `.kicad_dru`), groups, dimensions, copper layer types, teardrop parameters on pads and
 * vias, pad tenting overrides.
 *
 * Portable (D0019).
 */
import {
  boardFromLayout,
  type Cell,
  type CellPad,
  type Geom,
  type Instance,
  instanceXform,
  type Layout,
  type Model3d,
  layoutFromBoard,
  type LayoutPadDetails,
  type LayoutShape,
  type LayoutZone,
  transformGeom,
  type Xform,
  mmToNm,
  type NmPoint,
  rotateExact,
  type Technology,
  topCell,
} from "@zhinu/board";
import { importKicadPcb } from "./pcb.ts";
import { A, atom, child, children, isList, L, parseSExpr, printSExpr, S, type SAtom, type SExpr, type SList } from "./sexpr.ts";
import type { Stackup } from "@zhinu/board";
import { expandBlocks } from "@zhinu/board";

/** `.kicad_pcb` text → the layout database (through today's importer, pcb.ts). */
export function importKicadLayout(text: string, fileName: string, opts: { fills?: boolean; technology?: Technology } = {}): Layout {
  const board = importKicadPcb(text, fileName, opts.fills === false ? { fills: false } : {});
  const db = layoutFromBoard(board, opts.technology ? { technology: opts.technology } : {});
  // parseSetup T_aux_axis_origin / T_grid_origin: the board model doesn't keep them, the database does
  // (fab outputs are relative to the aux origin). A text search: the setup block is near the top.
  const origin = (name: string) => {
    const m = new RegExp(`\\(${name} (-?[\\d.]+) (-?[\\d.]+)\\)`).exec(text.slice(0, 200_000));
    return m ? { x: mmToNm(Number(m[1])), y: mmToNm(Number(m[2])) } : undefined;
  };
  const aux = origin("aux_axis_origin"), grid = origin("grid_origin");
  if (aux || grid) db.origins = { ...(aux ? { aux } : {}), ...(grid ? { grid } : {}) };
  if (!opts.technology) {
    const stackup = readStackup(text);
    if (stackup) db.technology = { ...db.technology, stackup };
  }
  return db;
}

/**
 * The board's dielectrics from `(setup (stackup …))` (D0321), as BOARD_STACKUP::FormatBoardStackup writes them
 * (pcbnew/board_stackup_manager/board_stackup.cpp): `(layer "dielectric N" (type "core"|"prepreg") (thickness t)
 * (material m) (epsilon_r e) (loss_tangent d) [addsublayer (thickness …) …])`, between the copper items above and
 * below. Sublayers (several plies) add up to one dielectric with the first ply's material and εr.
 */
export function readStackup(text: string): Stackup | undefined {
  const start = text.indexOf("(stackup");
  if (start < 0 || start > 400_000) return undefined;
  let depth = 0, end = start;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') { i = text.indexOf('"', i + 1); if (i < 0) return undefined; continue; }
    if (ch === "(") depth++;
    else if (ch === ")" && --depth === 0) { end = i + 1; break; }
  }
  let root: SList;
  try {
    root = parseSExpr(text.slice(start, end));
  } catch {
    return undefined;
  }
  const st = (isList(root.items[0]) ? root.items[0] : root) as SList;
  const dielectrics: Stackup["dielectrics"] = [];
  let above: string | undefined;
  let pending: Omit<Stackup["dielectrics"][number], "above" | "below"> | undefined;
  const mmNm = (v: string | undefined) => Math.round(Number(v ?? 0) * 1e6);
  for (const l of children(st, "layer")) {
    const id = atom(l, 1) ?? "";
    const type = atom(child(l, "type"), 1) ?? "";
    if (type === "copper") {
      if (pending && above) dielectrics.push({ above, below: id, ...pending });
      pending = undefined;
      above = id;
    } else if (type === "core" || type === "prepreg") {
      const thick = children(l, "thickness").reduce((s, t) => s + mmNm(atom(t, 1)), 0);
      const er = Number(atom(child(l, "epsilon_r"), 1) ?? 4.5);
      const loss = atom(child(l, "loss_tangent"), 1);
      const add = { kind: type, material: atom(child(l, "material"), 1) ?? "FR4", thickness: thick, er: er > 0 ? er : 4.5, ...(loss !== undefined ? { lossTangent: Number(loss) } : {}) } as const;
      pending = pending ? { ...pending, thickness: pending.thickness + add.thickness } : add;
    }
  }
  if (!dielectrics.length) return undefined;
  const finish = atom(child(st, "copper_finish"), 1);
  return { dielectrics, ...(finish && finish !== "None" ? { finish } : {}) };
}

/** Integer nm as a KiCad mm number: exact, up to six decimals, no exponent. */
function mmAtom(nm: number): SAtom {
  const neg = nm < 0;
  const a = Math.abs(Math.round(nm));
  const int = Math.floor(a / 1e6), frac = a % 1e6;
  const f = frac ? `.${String(frac).padStart(6, "0").replace(/0+$/, "")}` : "";
  return { type: "atom", value: `${neg && a ? "-" : ""}${int}${f}`, quoted: false };
}
/** Plain number (angles, scales): up to 6 decimals. */
const numAtom = (v: number): SAtom => ({ type: "atom", value: String(Math.round(v * 1e6) / 1e6 + 0), quoted: false });
const at2 = (name: string, p: NmPoint) => L(name, mmAtom(p.x), mmAtom(p.y));
/** (pts (xy …) …) built without spreading the points into a call: pours can have more points than a call takes arguments. */
const pts = (points: NmPoint[]): SList => {
  const items: SExpr[] = [A("pts")];
  for (const p of points) items.push(at2("xy", p));
  return { type: "list", items };
};

/** KiCad 9 layer ordinals (layer_ids.h). */
function ordinal(id: string): number | undefined {
  const fixed: Record<string, number> = {
    "F.Cu": 0, "B.Cu": 2, "F.Mask": 1, "B.Mask": 3, "F.SilkS": 5, "B.SilkS": 7, "F.Adhes": 9, "B.Adhes": 11, "F.Paste": 13, "B.Paste": 15,
    "Dwgs.User": 17, "Cmts.User": 19, "Eco1.User": 21, "Eco2.User": 23, "Edge.Cuts": 25, "Margin": 27, "B.CrtYd": 29, "F.CrtYd": 31, "B.Fab": 33, "F.Fab": 35,
  };
  if (id in fixed) return fixed[id];
  const inner = /^In(\d+)\.Cu$/.exec(id);
  if (inner) return 2 + 2 * Number(inner[1]);
  const user = /^User\.(\d+)$/.exec(id);
  if (user) return 37 + 2 * Number(user[1]);
  return undefined;
}

/** Deterministic uuid from a seed (FNV-1a based, version-4 shaped), so the same layout writes the same file. */
function uuidFrom(seed: string): string {
  const h = (salt: number) => {
    let x = 0x811c9dc5 ^ salt;
    for (let i = 0; i < seed.length; i++) x = Math.imul(x ^ seed.charCodeAt(i), 0x01000193);
    return (x >>> 0).toString(16).padStart(8, "0");
  };
  const s = h(1) + h(2) + h(3) + h(4);
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-4${s.slice(13, 16)}-a${s.slice(17, 20)}-${s.slice(20, 32)}`;
}

const stroke = (w: number) => L("stroke", L("width", mmAtom(w)), L("type", "solid"));
/** EDA_TEXT::Format effects: (font (size h w) (thickness t) [(bold yes)] [(italic yes)]) [(justify … [mirror])]. Missing details: KiCad's defaults (width = height, thickness = height / 6.67). */
const font = (size: number, mirrored = false, g: { width?: number; thickness?: number; bold?: boolean; italic?: boolean; justify?: string[] } = {}) => {
  const just = [...(g.justify ?? []), ...(mirrored ? ["mirror"] : [])];
  return L("effects",
    L("font", L("size", mmAtom(size), mmAtom(g.width ?? size)), L("thickness", mmAtom(g.thickness ?? Math.round(size * 0.15))), g.bold ? L("bold", "yes") : undefined, g.italic ? L("italic", "yes") : undefined),
    just.length ? L("justify", ...just) : undefined);
};

/** One drawing as `gr_*` (board) or `fp_*` (footprint, points already in the footprint's frame). */
function drawing(prefix: "gr" | "fp", layer: string, g: Geom, seed: string, warn: (m: string) => void, net?: SList): SList[] {
  const tail = [L("layer", S(layer)), ...(net ? [net] : []), L("uuid", S(uuidFrom(seed)))];
  switch (g.type) {
    case "path":
      return g.points.slice(1).map((b, i) => L(`${prefix}_line`, at2("start", g.points[i]!), at2("end", b), stroke(g.width), L("layer", S(layer)), net, L("uuid", S(uuidFrom(`${seed}:${i}`)))));
    case "arc":
      return [L(`${prefix}_arc`, at2("start", g.start), at2("mid", g.mid), at2("end", g.end), stroke(g.width), ...tail)];
    case "circle":
      return [L(`${prefix}_circle`, at2("center", g.center), at2("end", { x: g.center.x + g.radius, y: g.center.y }), stroke(g.width), L("fill", g.filled ? "yes" : "no"), ...tail)];
    case "polygon":
      if (g.holes?.length) warn("Polygons with holes are written without their holes");
      return [L(`${prefix}_poly`, pts(g.points), stroke(g.width), L("fill", g.filled ? "yes" : "no"), ...tail)];
    case "text": {
      const at = L("at", mmAtom(g.at.x), mmAtom(g.at.y), numAtom(g.rotation));
      // format(PCB_TEXT): `(unlocked yes)` after (at …) for a footprint text not kept upright (D0418).
      const unl = prefix === "fp" && g.unlocked ? L("unlocked", "yes") : undefined;
      // (layer "F.SilkS" knockout) for a knockout text (D0418).
      const ttail = g.knockout ? [L("layer", S(layer), "knockout"), ...tail.slice(1)] : tail;
      return [prefix === "gr" ? L("gr_text", S(g.template ?? g.text), at, ...ttail, font(g.size, g.mirrored, g)) : L("fp_text", "user", S(g.template ?? g.text), at, unl, ...ttail, font(g.size, g.mirrored, g))];
    }
  }
}

/** FITTED when the source's layers aren't known: the board model kept only a pad's copper layers; mask and paste follow from its type and side (as KiCad's own library pads). */
function padLayers(p: CellPad, side: "top" | "bottom"): SExpr[] {
  const cu = p.layers;
  // The source's own non-copper layers when known (they decide mask openings: IPC-D-356 access codes).
  if (p.otherLayers) return [...cu.map(S), ...p.otherLayers.map(S)];
  if (p.kind === "tht" || p.kind === "npth") {
    const all = cu.includes("F.Cu") && cu.includes("B.Cu") && (cu.length > 2 || p.kind === "npth");
    return all ? [S("*.Cu"), S("*.Mask")] : [...cu.map(S), S("F.Mask"), S("B.Mask")];
  }
  const face = cu.includes("B.Cu") && !cu.includes("F.Cu") ? "B" : cu.includes("F.Cu") ? "F" : side === "bottom" ? "B" : "F";
  return p.kind === "connector" ? [...cu.map(S), S(`${face}.Mask`)] : [...cu.map(S), S(`${face}.Mask`), S(`${face}.Paste`)];
}

export function writeKicadPcb(dbIn: Layout, opts: { title?: string; /** A part's 3D models (by its designator, and which one of that name) instead of its footprint's own: what its 3D view shows (Q0593). */ models?: (ref: string, nth: number) => Model3d[] | undefined } = {}): { text: string; warnings: string[] } {
  // KiCad has no cells in a board: a block is written as its footprints, tracks, vias and zones (D0541).
  const db = expandBlocks(dbIn);
  const warnings: string[] = [];
  const warn = (m: string) => { if (!warnings.includes(m)) warnings.push(m); };
  const tech = db.technology;
  const top = topCell(db);
  const cells = new Map(db.cells.map((c) => [c.name, c]));

  // Layers: KiCad's ordinals; copper first, top to bottom.
  const known = tech.layers.filter((l) => {
    if (ordinal(l.id) === undefined) { warn(`Layer "${l.id}" has no KiCad equivalent: its shapes are left out`); return false; }
    return true;
  });
  const copper = known.filter((l) => l.role === "conductor").sort((a, b) => a.order - b.order);
  const others = known.filter((l) => l.role !== "conductor").sort((a, b) => ordinal(a.id)! - ordinal(b.id)!);
  const okLayer = new Set(known.map((l) => l.id));
  const layerTable = L("layers", ...[...copper, ...others].map((l) => L(String(ordinal(l.id)), S(l.id), l.role === "conductor" ? "signal" : "user", l.name !== l.id ? S(l.name) : undefined)));

  // Stackup: copper and dielectrics between them (dielectric thickness FITTED: the rest of the board thickness, shared out).
  const thick = tech.thickness ?? 1_600_000;
  const cuSum = copper.reduce((s, l) => s + (l.thickness ?? 35_000), 0);
  const masks = known.filter((l) => l.role === "mask");
  const dielectric = copper.length > 1 ? Math.round((thick - cuSum - masks.reduce((s, l) => s + (l.thickness ?? 0), 0)) / (copper.length - 1)) : 0;
  const stack: SList[] = [];
  const face = (side: "top" | "bottom") => {
    const f = side === "top" ? "Top" : "Bottom";
    const roles: [string, string][] = side === "top" ? [["silk", "Silk Screen"], ["paste", "Solder Paste"], ["mask", "Solder Mask"]] : [["mask", "Solder Mask"], ["paste", "Solder Paste"], ["silk", "Silk Screen"]];
    for (const [role, type] of roles) {
      const l = known.find((x) => x.role === role && x.side === side);
      if (l) stack.push(L("layer", S(l.id), L("type", S(`${f} ${type}`)), l.thickness ? L("thickness", mmAtom(l.thickness)) : undefined));
    }
  };
  face("top");
  // The technology's own dielectrics where it has them (D0321: JLC04161H-7628's prepreg / core / prepreg), else
  // BOARD_STACKUP::BuildDefaultStackupList's: the rest of the thickness shared evenly, core first, then alternating.
  copper.forEach((l, i) => {
    if (i) {
      const d = tech.stackup?.dielectrics.find((x) => x.above === copper[i - 1]!.id && x.below === l.id);
      if (d) stack.push(L("layer", S(`dielectric ${i}`), L("type", S(d.kind)), L("thickness", mmAtom(d.thickness)), L("material", S(d.material)), L("epsilon_r", numAtom(d.er)), L("loss_tangent", numAtom(d.lossTangent ?? 0.02))));
      else stack.push(L("layer", S(`dielectric ${i}`), L("type", S(i % 2 ? "core" : "prepreg")), L("thickness", mmAtom(dielectric)), L("material", S("FR4")), L("epsilon_r", 4.5), L("loss_tangent", 0.02)));
    }
    stack.push(L("layer", S(l.id), L("type", S("copper")), L("thickness", mmAtom(l.thickness ?? 35_000))));
  });
  face("bottom");

  // Nets.
  const netNames = new Set<string>();
  const addNet = (n: string | null | undefined) => { if (n) netNames.add(n); };
  for (const s of top.shapes) addNet(s.net);
  for (const v of top.vias ?? []) addNet(v.net);
  for (const z of top.zones ?? []) addNet(z.net);
  for (const i of top.instances) {
    i.pcb?.nets.forEach(addNet);
    for (const z of cells.get(i.cell)?.zones ?? []) addNet(z.net);
  }
  const nets = [...netNames];
  const code = new Map(nets.map((n, i) => [n, i + 1]));
  // Pads carry (net code "name"); tracks, vias and zones only (net code) (format(PCB_TRACK), format(ZONE)).
  const netRef = (n: string | null | undefined) => (n ? L("net", code.get(n)!, S(n)) : L("net", 0, S("")));
  const netCode = (n: string | null | undefined) => L("net", n ? code.get(n)! : 0);

  // Vias: the board's tenting default is the most common one; vias that differ are warned about.
  const vias = top.vias ?? [];
  const tentKey = (t: string[]) => [...t].sort().join(",");
  const tentCount = new Map<string, number>();
  for (const v of vias) tentCount.set(tentKey(v.tented), (tentCount.get(tentKey(v.tented)) ?? 0) + 1);
  const tentDefault = vias.length ? [...tentCount].sort((a, b) => b[1] - a[1])[0]![0] : "bottom,top";
  // KiCad's (tenting …) lists front before back; a via that differs from the board says so itself (parseTenting).
  const tentOf = (key: string) => {
    const t = key.split(",").filter(Boolean);
    return [...(t.includes("top") ? ["front"] : []), ...(t.includes("bottom") ? ["back"] : [])];
  };
  const tentAtoms = tentOf(tentDefault);
  const viaTent = (t: string[]) => (tentKey(t) === tentDefault ? undefined : L("tenting", ...(tentOf(tentKey(t)).length ? tentOf(tentKey(t)) : ["none"])));

  const items: SExpr[] = [
    L("version", 20241229),
    L("generator", S("zhinu")),
    L("generator_version", S("9.0")),
    L("general", L("thickness", mmAtom(thick)), L("legacy_teardrops", "no")),
    L("paper", S("A4")),
    ...(opts.title ? [L("title_block", L("title", S(opts.title)))] : []),
    layerTable,
    // A stackup only when the technology knows its copper thicknesses (a board without one is read with KiCad's defaults).
    L("setup", copper.every((l) => l.thickness !== undefined) ? L("stackup", ...stack, L("copper_finish", S(tech.stackup?.finish ?? "None")), L("dielectric_constraints", "no")) : undefined,
      L("pad_to_mask_clearance", mmAtom(tech.pcb?.padToMask ?? 0)),
      tech.pcb?.maskMinWidth !== undefined ? L("solder_mask_min_width", mmAtom(tech.pcb.maskMinWidth)) : undefined,
      tech.pcb?.padToPaste !== undefined ? L("pad_to_paste_clearance", mmAtom(tech.pcb.padToPaste)) : undefined,
      tech.pcb?.pasteRatio !== undefined ? L("pad_to_paste_clearance_ratio", numAtom(tech.pcb.pasteRatio)) : undefined,
      L("allow_soldermask_bridges_in_footprints", tech.pcb?.allowMaskBridges ? "yes" : "no"), L("tenting", ...tentAtoms),
      db.origins?.aux ? at2("aux_axis_origin", db.origins.aux) : undefined, db.origins?.grid ? at2("grid_origin", db.origins.grid) : undefined),
    L("net", 0, S("")),
    ...nets.map((n, i) => L("net", i + 1, S(n))),
  ];

  // Footprints.
  const seen = new Map<string, number>();
  for (const inst of top.instances) {
    const cell = cells.get(inst.cell);
    if (!cell) { warn(`Instance "${inst.name}" places missing cell "${inst.cell}"`); continue; }
    if (!inst.pcb) { warn(`Instance "${inst.name}" (cell "${inst.cell}") isn't a footprint: left out of the KiCad board`); continue; }
    const k = (seen.get(inst.name) ?? 0) + 1;
    seen.set(inst.name, k);
    items.push(footprint(inst, cell, `${inst.sourceId ?? inst.name}#${k}`, netRef, netCode, okLayer, warn, opts.models?.(inst.name, k)));
  }

  // Board drawings, outline, tracks.
  top.shapes.forEach((s: LayoutShape, i) => {
    if (!okLayer.has(s.layer)) return;
    const seed = `shape:${i}`;
    if (s.purpose === "track" && (s.geom.type === "path" || s.geom.type === "arc")) {
      const g = s.geom;
      if (g.type === "arc") items.push(L("arc", at2("start", g.start), at2("mid", g.mid), at2("end", g.end), L("width", mmAtom(g.width)), L("layer", S(s.layer)), netCode(s.net), L("uuid", S(uuidFrom(seed)))));
      else g.points.slice(1).forEach((b, j) => items.push(L("segment", at2("start", g.points[j]!), at2("end", b), L("width", mmAtom(g.width)), L("layer", S(s.layer)), netCode(s.net), L("uuid", S(uuidFrom(`${seed}:${j}`))))));
    } else items.push(...drawing("gr", s.layer, s.geom, seed, warn, s.net ? netCode(s.net) : undefined));
  });
  vias.forEach((v, i) => {
    // format(PCB_TRACK) for vias: type, at, size, drill, layers, unused-layer removal, locked, free, zone layers, tenting, padstack.
    const d = v.details;
    const ru = d?.removeUnused;
    // PCB_IO_KICAD_SEXPR::format writes the type of any via that isn't a through one; without it the parser makes it a
    // through via whatever its layers say (PCB_VIA::SetLayerPair), so one made here says it too.
    const ends = [v.from, v.to].sort().join(), type = d?.type ?? (ends === "B.Cu,F.Cu" ? undefined : "blind");
    items.push(L("via", type ? A(type) : undefined, at2("at", v.at), L("size", mmAtom(v.diameter)), L("drill", mmAtom(v.drill)), L("layers", S(v.from), S(v.to)),
      ru ? L("remove_unused_layers", "yes") : undefined, ru ? L("keep_end_layers", ru.keepEnds ? "yes" : "no") : undefined,
      d?.locked ? L("locked", "yes") : undefined, d?.free ? L("free", "yes") : undefined,
      ru ? L("zone_layer_connections", ...(ru.flashed ?? []).map(S)) : undefined,
      viaTent(v.tented),
      d?.stack ? L("padstack", L("mode", d.stack.mode), ...d.stack.layers.map((ly) => L("layer", S(ly.layer), L("size", mmAtom(ly.size))))) : undefined,
      netCode(v.net), L("uuid", S(uuidFrom(`via:${i}`)))));
  });
  let fallback = false;
  (top.zones ?? []).forEach((z, i) => {
    const item = zoneItem(z, (p) => p, `zone:${i}`, netCode, okLayer);
    if (item) items.push(item.list);
    if (item?.fallback) fallback = true;
  });
  if (fallback) warn("Zones known only by their fill are written with a rectangular outline round the fill and 0.5 mm defaults");
  items.push(L("embedded_fonts", "no"));
  return { text: `${printSExpr({ type: "list", items: [...L("kicad_pcb").items, ...items] })}\n`, warnings };
}

/**
 * One zone as `(zone …)` (format(ZONE), D0271), points through `t` (footprint zones: the instance's
 * transform, as KiCad writes them in board coordinates). Undefined when none of its layers is known.
 */
function zoneItem(z: LayoutZone, t: Xform, seed: string, netCode: (n: string | null | undefined) => SList, okLayer: Set<string>): { list: SList; fallback: boolean } | undefined {
  const layers = z.layers.filter((l) => okLayer.has(l));
  if (!layers.length) return undefined;
  const fills = z.fills.filter((f) => layers.includes(f.layer));
  let outline = z.outline?.map(t);
  const fallback = !outline;
  if (!outline) {
    if (!fills.length) return undefined;
    // Known by its fill only: a rectangle round it. A loop, not Math.min(...points): big pours have more points than the call stack takes arguments.
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const f of fills) for (const q of f.points) {
      const p = t(q);
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.y > y1) y1 = p.y;
    }
    outline = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  }
  const rule = !!z.keepout || !!z.placement;
  const filled = z.filled ?? (fallback && fills.length > 0);
  const ko = z.keepout;
  const allowed = (no: boolean) => (no ? "not_allowed" : "allowed");
  const connect = z.connect === "full" ? "yes" : z.connect === "none" ? "no" : z.connect === "tht-thermal" ? "thru_hole_only" : undefined;
  const fillItems: (SExpr | undefined)[] = [
    filled ? A("yes") : undefined,
    z.fillMode === "hatch" ? L("mode", "hatch") : undefined,
    L("thermal_gap", mmAtom(z.thermalGap ?? 500_000)), L("thermal_bridge_width", mmAtom(z.spokeWidth ?? 500_000)),
    z.smoothing ? L("smoothing", z.smoothing) : undefined,
    z.smoothing && z.cornerRadius ? L("radius", mmAtom(z.cornerRadius)) : undefined,
    // (island_area_min) is in mm² (format(ZONE): GetMinIslandArea() / IU_PER_MM).
    z.islands && z.islands !== "always" ? L("island_removal_mode", z.islands === "never" ? 1 : 2) : undefined,
    z.islands && z.islands !== "always" ? L("island_area_min", numAtom((z.islandMinArea ?? 0) / 1e12)) : undefined,
    ...(z.fillMode === "hatch" && z.hatch
      ? [
          L("hatch_thickness", mmAtom(z.hatch.thickness)), L("hatch_gap", mmAtom(z.hatch.gap)), L("hatch_orientation", numAtom(z.hatch.orientation)),
          z.hatch.smoothingLevel ? L("hatch_smoothing_level", numAtom(z.hatch.smoothingLevel)) : undefined,
          z.hatch.smoothingLevel ? L("hatch_smoothing_value", numAtom(z.hatch.smoothingValue ?? 0)) : undefined,
          L("hatch_border_algorithm", z.hatch.border ?? "min_thickness"), L("hatch_min_hole_area", numAtom(z.hatch.minHoleArea ?? 0.3)),
        ]
      : []),
  ];
  const net = rule ? null : z.net;
  const list = L("zone", netCode(net), L("net_name", S(net ?? "")),
    z.locked ? L("locked", "yes") : undefined,
    layers.length > 1 ? L("layers", ...layers.map(S)) : L("layer", S(layers[0]!)),
    L("uuid", S(z.id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(z.id) ? z.id : uuidFrom(seed))),
    z.name ? L("name", S(z.name)) : undefined,
    L("hatch", z.outlineHatch?.style ?? "edge", mmAtom(z.outlineHatch?.pitch ?? 500_000)),
    z.priority ? L("priority", z.priority) : undefined,
    z.teardrop ? L("attr", L("teardrop", L("type", z.teardrop))) : undefined,
    L("connect_pads", connect ? A(connect) : undefined, L("clearance", mmAtom(z.clearance ?? 500_000))),
    L("min_thickness", mmAtom(z.minWidth ?? 250_000)),
    // KiCad 6+ fills say "no"; a KiCad 5 stroked fill leaves it out so KiCad inflates the fill as it did when reading the original.
    z.strokedFill ? undefined : L("filled_areas_thickness", "no"),
    ko ? L("keepout", L("tracks", allowed(ko.tracks)), L("vias", allowed(ko.vias)), L("pads", allowed(ko.pads)), L("copperpour", allowed(ko.pour)), L("footprints", allowed(ko.footprints))) : undefined,
    z.placement ? L("placement", L("enabled", z.placement.enabled ? "yes" : "no"), z.placement.sheet !== undefined ? L("sheetname", S(z.placement.sheet)) : z.placement.componentClass !== undefined ? L("component_class", S(z.placement.componentClass)) : undefined) : undefined,
    L("fill", ...fillItems),
    L("polygon", pts(outline)),
    ...(z.holes ?? []).map((h) => L("polygon", pts(h.map(t)))),
    ...fills.map((f) => L("filled_polygon", L("layer", S(f.layer)), f.island ? L("island") : undefined, pts(f.points.map(t)))));
  return { list, fallback };
}

/** format(PAD) formatCornerProperties: roundrect ratio when the source had one (absent, KiCad reads its default 0.25: padstack.cpp round_rect_radius_ratio), chamfer. */
function corners(shape: string, d: Pick<LayoutPadDetails, "roundRatio" | "chamfer"> | undefined): SExpr[] {
  const out: SExpr[] = [];
  if (shape === "roundrect" && d?.roundRatio !== undefined) out.push(L("roundrect_rratio", numAtom(d.roundRatio)));
  if (d?.chamfer) out.push(L("chamfer_ratio", numAtom(d.chamfer.ratio)), L("chamfer", ...d.chamfer.corners));
  return out;
}
const connectCode = (c: string | undefined) => (c === "none" ? 0 : c === "thermal" ? 1 : c === "full" ? 2 : c === "tht-thermal" ? 3 : undefined);

/** Custom pad primitives (format(PAD) formatPrimitives), pad-relative. */
function primitives(gs: Geom[]): SList {
  const out: SExpr[] = [];
  for (const g of gs) {
    switch (g.type) {
      case "polygon":
        out.push(L("gr_poly", pts(g.points), L("width", mmAtom(g.width)), L("fill", g.filled ? "yes" : "no")));
        break;
      case "path":
        g.points.slice(1).forEach((b, i) => out.push(L("gr_line", at2("start", g.points[i]!), at2("end", b), L("width", mmAtom(g.width)))));
        break;
      case "arc":
        out.push(L("gr_arc", at2("start", g.start), at2("mid", g.mid), at2("end", g.end), L("width", mmAtom(g.width))));
        break;
      case "circle":
        out.push(L("gr_circle", at2("center", g.center), at2("end", { x: g.center.x + g.radius, y: g.center.y }), L("width", mmAtom(g.width)), L("fill", g.filled ? "yes" : "no")));
        break;
      case "text":
        break;
    }
  }
  return L("primitives", ...out);
}

function footprint(inst: Instance, cell: Cell, seed: string, netRef: (n: string | null | undefined) => SList, netCode: (n: string | null | undefined) => SList, okLayer: Set<string>, warn: (m: string) => void, models?: Model3d[]): SList {
  const pcb = inst.pcb!;
  const side = pcb.side;
  const fpLayer = side === "bottom" ? "B.Cu" : "F.Cu";
  const fab = side === "bottom" ? "B.Fab" : "F.Fab";
  // Labels are kept in board coordinates: back to the footprint's frame (rotation only, no mirror: bottom cells are stored as placed).
  const toLocal = (p: NmPoint): NmPoint => {
    const q = rotateExact({ x: p.x - inst.at.x, y: p.y - inst.at.y }, -inst.rotation);
    return { x: Math.round(q.x), y: Math.round(q.y) };
  };
  const hiddenField = (name: string, value: string, i: number) =>
    L("property", S(name), S(value), L("at", 0, 0, numAtom(inst.rotation)), L("layer", S(fab)), L("hide", "yes"), L("uuid", S(uuidFrom(`${seed}:field:${i}`))), font(1_000_000));
  // The texts that are the footprint's Reference and Value fields (D0326): written as KiCad's (property …) with
  // their place and angle, as pcb_io_kicad_sexpr.cpp format(PCB_TEXT/PCB_FIELD) does: the position in the
  // footprint's frame (minus its position, turned by −orientation), the angle as on the board (GetTextAngle,
  // absolute; the parser, parsePCB_TEXT_effects, reads it as absolute too). Texts written as templates
  // ("${REFERENCE}" on F.Fab) stay user texts.
  const plain = (k: number, want: string) => { const g = pcb.labels[k]?.geom; return g?.type === "text" && !g.template && !!want && g.text === want && okLayer.has(pcb.labels[k]!.layer); };
  const refK = pcb.labels.findIndex((_, k) => plain(k, inst.name));
  const valK = pcb.labels.findIndex((_, k) => k !== refK && plain(k, pcb.value));
  const field = (name: string, value: string, k: number, i: number) => {
    const s = pcb.labels[k]!, g = s.geom as Extract<Geom, { type: "text" }>, p = toLocal(g.at);
    return L("property", S(name), S(value), L("at", mmAtom(p.x), mmAtom(p.y), numAtom(g.rotation ?? 0)), g.unlocked ? L("unlocked", "yes") : undefined, g.knockout ? L("layer", S(s.layer), "knockout") : L("layer", S(s.layer)), L("uuid", S(uuidFrom(`${seed}:field:${i}`))), font(g.size, g.mirrored, g));
  };
  const fs = cell.fp;
  const flags = [
    pcb.mount === "smd" ? "smd" : pcb.mount === "tht" ? "through_hole" : undefined,
    fs?.boardOnly ? "board_only" : undefined,
    pcb.excludeFromPos ? "exclude_from_pos_files" : undefined,
    pcb.excludeFromBom ? "exclude_from_bom" : undefined,
    fs?.allowMaskBridges ? "allow_soldermask_bridges" : undefined,
    fs?.allowMissingCourtyard ? "allow_missing_courtyard" : undefined,
    pcb.dnp ? "dnp" : undefined,
  ].filter((x): x is string => !!x);
  const body: SExpr[] = [
    L("layer", S(fpLayer)),
    L("uuid", S(inst.sourceId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(inst.sourceId) ? inst.sourceId : uuidFrom(seed))),
    L("at", mmAtom(inst.at.x), mmAtom(inst.at.y), inst.rotation ? numAtom(inst.rotation) : undefined),
    refK >= 0 ? field("Reference", inst.name, refK, 0) : hiddenField("Reference", inst.name, 0),
    valK >= 0 ? field("Value", pcb.value, valK, 1) : hiddenField("Value", pcb.value, 1),
    ...Object.entries(pcb.fields ?? {}).map(([k, v], i) => hiddenField(k, v, i + 2)),
    // parseFOOTPRINT_unchecked: the footprint's pad defaults.
    ...(fs?.maskMargin !== undefined ? [L("solder_mask_margin", mmAtom(fs.maskMargin))] : []),
    ...(fs?.pasteMargin !== undefined ? [L("solder_paste_margin", mmAtom(fs.pasteMargin))] : []),
    ...(fs?.pasteRatio !== undefined ? [L("solder_paste_margin_ratio", numAtom(fs.pasteRatio))] : []),
    ...(fs?.clearance !== undefined ? [L("clearance", mmAtom(fs.clearance))] : []),
    ...(connectCode(fs?.zoneConnect) !== undefined ? [L("zone_connect", connectCode(fs?.zoneConnect)!)] : []),
    ...(flags.length ? [L("attr", ...flags)] : []),
    ...(fs?.netTiePadGroups ? [L("net_tie_pad_groups", ...fs.netTiePadGroups.map(S))] : []),
  ];
  cell.shapes.forEach((s, i) => { if (okLayer.has(s.layer)) body.push(...drawing("fp", s.layer, s.geom, `${seed}:g:${i}`, warn)); });
  pcb.labels.forEach((s, i) => {
    if (!okLayer.has(s.layer) || s.geom.type !== "text" || i === refK || i === valK) return;
    body.push(...drawing("fp", s.layer, { ...s.geom, at: toLocal(s.geom.at) }, `${seed}:t:${i}`, warn));
  });
  (cell.pads ?? []).forEach((p, i) => {
    const rot = Math.round((p.rotation + inst.rotation) * 1e6) / 1e6;
    const type = p.kind === "tht" ? "thru_hole" : p.kind === "npth" ? "np_thru_hole" : p.kind === "connector" ? "connect" : "smd";
    const pad: SExpr[] = [
      S(p.number), A(type), A(p.shape),
      L("at", mmAtom(p.at.x), mmAtom(p.at.y), rot ? numAtom(rot) : undefined),
      L("size", mmAtom(p.size.w), mmAtom(p.size.h)),
    ];
    const d = p.details;
    if (d?.delta) pad.push(at2("rect_delta", d.delta));
    // (drill [oval] w [h] (offset x y)): SMD pads with a shape offset have a (drill (offset …)) only.
    if (p.drill || d?.offset) {
      pad.push(L("drill",
        p.drill && p.drill.w !== p.drill.h ? A("oval") : undefined,
        p.drill ? mmAtom(p.drill.w) : undefined,
        p.drill && p.drill.w !== p.drill.h ? mmAtom(p.drill.h) : undefined,
        d?.offset ? at2("offset", d.offset) : undefined));
    }
    // The pad's own property (D0272); else the board model's per-footprint "test point" on its first numbered pad (FITTED: KiCad keeps it per pad, PAD_PROP::TESTPOINT).
    if (d?.property) pad.push(L("property", `pad_prop_${d.property}`));
    else if (pcb.testPoint && i === (cell.pads ?? []).findIndex((x) => x.number)) pad.push(L("property", "pad_prop_testpoint"));
    pad.push(L("layers", ...padLayers(p, side)));
    if (d?.removeUnused) pad.push(L("remove_unused_layers", "yes"), L("keep_end_layers", d.removeUnused.keepEnds ? "yes" : "no"), L("zone_layer_connections", ...(d.removeUnused.flashed ?? []).map(S)));
    pad.push(...corners(p.shape, d));
    if (p.kind !== "npth") pad.push(netRef(pcb.nets[i]));
    if (p.pinFunction) pad.push(L("pinfunction", S(p.pinFunction)));
    if (p.pinType) pad.push(L("pintype", S(p.pinType)));
    if (d?.dieLength) pad.push(L("die_length", mmAtom(d.dieLength)));
    if (d?.maskMargin !== undefined) pad.push(L("solder_mask_margin", mmAtom(d.maskMargin)));
    if (d?.pasteMargin !== undefined) pad.push(L("solder_paste_margin", mmAtom(d.pasteMargin)));
    if (d?.pasteRatio !== undefined) pad.push(L("solder_paste_margin_ratio", numAtom(d.pasteRatio)));
    if (d?.clearance !== undefined) pad.push(L("clearance", mmAtom(d.clearance)));
    if (connectCode(d?.zoneConnect) !== undefined) pad.push(L("zone_connect", connectCode(d?.zoneConnect)!));
    if (d?.thermalWidth !== undefined) pad.push(L("thermal_bridge_width", mmAtom(d.thermalWidth)));
    if (d?.thermalAngle !== undefined) pad.push(L("thermal_bridge_angle", numAtom(d.thermalAngle)));
    if (d?.thermalGap !== undefined) pad.push(L("thermal_gap", mmAtom(d.thermalGap)));
    // Primitives are pad-relative and turn with the pad: undo the pad's own position and rotation in the footprint's frame.
    const padFrame: Xform = (q) => {
      const r = rotateExact({ x: q.x - p.at.x, y: q.y - p.at.y }, -p.rotation);
      return { x: Math.round(r.x), y: Math.round(r.y) };
    };
    if (p.shape === "custom" && (p.primitives?.length || p.outline)) {
      pad.push(L("options", L("clearance", d?.customClearance ?? "outline"), L("anchor", d?.anchor ?? "rect")));
      pad.push(p.primitives?.length
        ? primitives(p.primitives.map((g) => transformGeom(g, padFrame)))
        : L("primitives", L("gr_poly", pts(p.outline!.map(padFrame)), L("width", 0), L("fill", "yes"))));
    }
    pad.push(L("uuid", S(uuidFrom(`${seed}:pad:${i}`))));
    // format(PAD) formatPadLayer: the padstack's other layers.
    if (d?.stack) {
      pad.push(L("padstack", L("mode", d.stack.mode), ...d.stack.layers.map((ly) => L("layer", S(ly.layer),
        L("shape", ly.shape), L("size", mmAtom(ly.size.w), mmAtom(ly.size.h)),
        ly.delta ? at2("rect_delta", ly.delta) : undefined, ly.offset ? at2("offset", ly.offset) : undefined,
        ...corners(ly.shape, ly),
        ly.shape === "custom" ? L("options", L("anchor", ly.anchor ?? "rect")) : undefined,
        ly.thermalAngle !== undefined ? L("thermal_bridge_angle", numAtom(ly.thermalAngle)) : undefined,
        ly.thermalGap !== undefined ? L("thermal_gap", mmAtom(ly.thermalGap)) : undefined,
        ly.thermalWidth !== undefined ? L("thermal_bridge_width", mmAtom(ly.thermalWidth)) : undefined,
        ly.clearance !== undefined ? L("clearance", mmAtom(ly.clearance)) : undefined,
        connectCode(ly.zoneConnect) !== undefined ? L("zone_connect", connectCode(ly.zoneConnect)!) : undefined))));
    }
    body.push(L("pad", ...pad));
  });
  // Footprint zones, in board coordinates (format(ZONE) inside a footprint).
  const place = instanceXform(inst);
  (cell.zones ?? []).forEach((z, i) => {
    const item = zoneItem(z, place, `${seed}:zone:${i}`, netCode, okLayer);
    if (item) body.push(item.list);
  });
  for (const m of models?.map((o) => ({ ...o, offset: { x: o.offset.x * 1e6, y: o.offset.y * 1e6, z: o.offset.z * 1e6 } })) ?? pcb.models) {
    body.push(L("model", S(m.path),
      L("offset", L("xyz", mmAtom(Math.round(m.offset.x)), mmAtom(Math.round(m.offset.y)), mmAtom(Math.round(m.offset.z)))),
      L("scale", L("xyz", numAtom(m.scale.x), numAtom(m.scale.y), numAtom(m.scale.z))),
      L("rotate", L("xyz", numAtom(m.rotation.x), numAtom(m.rotation.y), numAtom(m.rotation.z)))));
  }
  return L("footprint", S(cell.libId ?? cell.name), ...body);
}

/** Convenience for viewers: the board model a `.kicad_pcb` gives, through the database (what the board view shows). */
export const boardViaLayout = (text: string, fileName: string, opts: { fills?: boolean } = {}) => boardFromLayout(importKicadLayout(text, fileName, opts));

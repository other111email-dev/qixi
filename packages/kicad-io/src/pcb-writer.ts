/**
 * A starter `.kicad_pcb` from a board sketch (D0085): the outline on
 * Edge.Cuts, mounting holes, the schematic's connectors where they were
 * drawn, keep-out rule areas, and regions/notes on User.Drawings. Everything
 * else comes from KiCad's Update PCB from Schematic (F8), which must match
 * the connectors we placed instead of adding second copies.
 *
 * KiCad behaviour this relies on, read from KiCad 9.0.8 (D0023), not copied:
 * - pcbnew/netlist_reader/board_netlist_updater.cpp,
 *   BOARD_NETLIST_UPDATER::UpdateNetlist: a footprint matches a schematic
 *   symbol by `footprint->GetPath() == component path + symbol uuid` (the
 *   default; by reference when "Re-link footprints by reference" is ticked),
 *   so we write both the `(path …)` and the Reference. A matched footprint
 *   whose FPID differs from the symbol's is swapped for the library one by
 *   replaceFootprint → ExchangeFootprint, which keeps position, rotation and
 *   side ("Update footprints" option). Unmatched footprints are deleted only
 *   when "Delete extra footprints" is ticked and they aren't FP_BOARD_ONLY,
 *   so mounting holes are written `board_only`.
 * - pcbnew/pcb_io/kicad_sexpr/pcb_io_kicad_sexpr.cpp, format(FOOTPRINT /
 *   PAD / PCB_TEXT / ZONE): footprint `(at x y angle)`; pad and text angles
 *   are absolute (the footprint's rotation included) while their positions
 *   are footprint-relative; footprint `(path)`, `(sheetname)`, `(sheetfile)`,
 *   `(attr … board_only …)`; a rule area is a zone with `(keepout (tracks …)
 *   (vias …) (pads …) (copperpour …) (footprints …))` and `(placement …)`.
 * - pcb_io_kicad_sexpr.h: SEXPR_BOARD_FILE_VERSION 20241229 (KiCad 9).
 * - trigo.cpp RotatePoint: board = position + (x·cos + y·sin, y·cos − x·sin).
 *
 * Connector footprints: with the footprint's library text (the server reads
 * KiCad's installed library), the real footprint is embedded under the
 * schematic's library id, so F8 only assigns nets. Without it (the browser
 * preview, or a library that isn't installed) a placeholder outline is
 * written under `Zhinu_Starter:<name>`, which F8 swaps for the real one in
 * place. Orientation: the footprint's local "up" (−y) faces out of the board
 * (FITTED convention: KiCad's library has no "mating side" field).
 *
 * Portable (D0019): no Node APIs; the host passes footprint text in.
 */
import { A, atom, child, children, head, isList, L, parseSExpr, printSExpr, S, type SExpr, type SList } from "./sexpr.ts";
import type { Board } from "@zhinu/board";
import { importKicadPcb } from "./pcb.ts";
import { bbox, type BoardEdge, sketchParts, boardSketchMm, outlineOf, type Project, type Sketch } from "@zhinu/core";

type Pt = { x: number; y: number };

export interface StarterConnector {
  /** Designator of the schematic part (J1); without one the connector is only drawn on User.Drawings. */
  ref?: string;
  label: string;
  at: Pt;
  edge?: BoardEdge;
  /** KiCad orientation (degrees, counter-clockwise). */
  rotation: number;
  footprint?: string;
  value?: string;
  /** KiCad KIID path ("/<sheet>/<symbol uuid>"), sheet name and file: what F8 matches. */
  path?: string;
  sheetName?: string;
  sheetFile?: string;
  /** "center": `at` is the courtyard centre (placed parts, D0094); default: the outward side sits on the edge at `at`. */
  anchor?: "edge" | "center";
  /** Courtyard size for a placeholder outline (mm, footprint frame); default 10 × 6. */
  size?: { w: number; h: number };
}

export interface StarterBoard {
  name: string;
  /** All in mm, y down, relative to the outline's top-left corner. */
  outline: Pt[];
  holes: { at: Pt; diameter: number }[];
  connectors: StarterConnector[];
  keepouts: { points: Pt[]; label?: string }[];
  regions: { ref: string; box: { x: number; y: number; w: number; h: number } }[];
  notes: { at: Pt; text: string }[];
  /** Parts placed by a placement proposal (D0094): centre-anchored, written like connectors. */
  parts?: StarterConnector[];
  /**
   * Where the outline's top-left corner was drawn, in mm (sketch units ×
   * mmPerUnit). Pass it as `origin` to get a board that lines up with the
   * strokes, as the board view does while drawing (D0077); exports keep the
   * default origin, on the page.
   */
  drawnAt?: Pt;
}

export interface StarterOptions {
  /** `.kicad_mod` text for a library id ("Lib:Name"), if the host has KiCad's library. */
  footprint?: (libId: string) => string | undefined;
  /** Where the outline's top-left corner goes on the page (mm). Default (50, 50), on an A4 sheet. */
  origin?: Pt;
}

/**
 * The board sketch with its connectors tied to schematic parts (by
 * designator), ready for `writeStarterPcb`. Undefined until the sketch has
 * an outline and a scale.
 */
export function starterBoardFromSketch(project: Project, sketch: Sketch, opts: { placements?: "accepted" | "all" | "none" } = {}): { board: StarterBoard; warnings: string[] } | undefined {
  const mm = boardSketchMm(sketch);
  if (!mm) return undefined;
  const byRef = new Map(sketchParts(project).map((p) => [p.ref.toUpperCase(), p]));
  const warnings: string[] = [];
  const used = new Set<string>();
  const connectors = mm.connectors.map((c): StarterConnector => {
    const base = { label: c.label, at: c.at, rotation: c.rotation, ...(c.edge ? { edge: c.edge } : {}) };
    if (!c.ref) return base;
    const part = byRef.get(c.ref.toUpperCase());
    if (!part) {
      warnings.push(`Connector "${c.label}": no part ${c.ref} in the schematic, drawn only`);
      return base;
    }
    if (used.has(part.ref)) {
      warnings.push(`Connector "${c.label}": ${part.ref} is already placed once, drawn only`);
      return base;
    }
    used.add(part.ref);
    const footprint = c.footprint ?? part.footprint;
    if (!footprint) warnings.push(`${part.ref} has no footprint in the schematic: placed as an outline; assign one, then Update PCB from Schematic`);
    return { ...base, ref: part.ref, value: part.value, path: part.path, sheetName: part.sheetName, sheetFile: part.sheetFile, ...(footprint ? { footprint } : {}) };
  });
  const ob = bbox(outlineOf(sketch)!), k = sketch.mmPerUnit!;
  // Placed parts from the sketch's placement proposal (D0094): kept ones for an export, all but dropped ones for a preview.
  const which = opts.placements ?? "accepted";
  const placement = project.layout?.placements[sketch.id];
  const parts: StarterConnector[] = [];
  if (placement && which !== "none") {
    for (const pp of placement.parts) {
      if (pp.status === "rejected" || (which === "accepted" && pp.status !== "accepted")) continue;
      const part = byRef.get(pp.ref.toUpperCase());
      if (!part || used.has(part.ref)) continue;
      used.add(part.ref);
      parts.push({ ref: part.ref, label: part.ref, value: which === "all" && pp.status === "pending" ? `${part.value} (proposed)` : part.value, at: pp.at, rotation: pp.rotation, anchor: "center", size: pp.size, path: part.path, sheetName: part.sheetName, sheetFile: part.sheetFile, ...(part.footprint ? { footprint: part.footprint } : {}) });
    }
    const pending = placement.parts.filter((x) => x.status === "pending").length;
    if (which === "accepted" && pending) warnings.push(`${pending} placed part${pending > 1 ? "s are" : " is"} still pending in the placement proposal, so not on the starter board: keep or drop them on the board view`);
  }
  return { board: { name: mm.name, outline: mm.outline, holes: mm.holes, connectors, keepouts: mm.keepouts, regions: mm.regions, notes: mm.notes, drawnAt: { x: ob.x * k, y: ob.y * k }, ...(parts.length ? { parts } : {}) }, warnings };
}

/** Stable uuids from a seed (FNV-1a), so writing the same sketch twice gives the same file. */
function uuidFrom(seed: string): string {
  let out = "";
  for (let k = 0; k < 4; k++) {
    let h = 0x811c9dc5 ^ (k * 0x9e3779b1);
    for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193) >>> 0;
    out += (h >>> 0).toString(16).padStart(8, "0");
  }
  return `${out.slice(0, 8)}-${out.slice(8, 12)}-4${out.slice(13, 16)}-8${out.slice(17, 20)}-${out.slice(20, 32)}`;
}

/** trigo.cpp RotatePoint, as the board reader uses it: footprint-local → board offset. */
function rotate(p: Pt, deg: number): Pt {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return { x: p.x * c + p.y * s, y: p.y * c - p.x * s };
}

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const xy = (p: Pt) => L("xy", r4(p.x), r4(p.y));
const stroke = (w: number) => L("stroke", L("width", w), L("type", "solid"));
const font = (size = 1) => L("effects", L("font", L("size", size, size), L("thickness", size * 0.15)));

/** KiCad 9's default two-layer stack (as pcbnew writes a new board). */
const LAYERS: [number, string, string, string?][] = [
  [0, "F.Cu", "signal"], [2, "B.Cu", "signal"],
  [9, "F.Adhes", "user", "F.Adhesive"], [11, "B.Adhes", "user", "B.Adhesive"],
  [13, "F.Paste", "user"], [15, "B.Paste", "user"],
  [5, "F.SilkS", "user", "F.Silkscreen"], [7, "B.SilkS", "user", "B.Silkscreen"],
  [1, "F.Mask", "user"], [3, "B.Mask", "user"],
  [17, "Dwgs.User", "user", "User.Drawings"], [19, "Cmts.User", "user", "User.Comments"],
  [21, "Eco1.User", "user", "User.Eco1"], [23, "Eco2.User", "user", "User.Eco2"],
  [25, "Edge.Cuts", "user"], [27, "Margin", "user"],
  [31, "F.CrtYd", "user", "F.Courtyard"], [29, "B.CrtYd", "user", "B.Courtyard"],
  [35, "F.Fab", "user"], [33, "B.Fab", "user"],
];

/** KiCad's MountingHole library names: MountingHole_3.2mm_M3, … */
const HOLE_NAMES: Record<string, string> = { "2.2": "M2", "2.7": "M2.5", "3.2": "M3", "4.3": "M4", "5.3": "M5", "6.4": "M6", "8.4": "M8" };

function holeFootprint(h: { at: Pt; diameter: number }, ref: string, o: Pt): SList {
  const d = r4(h.diameter);
  const screw = HOLE_NAMES[String(d)];
  const name = `MountingHole_${d}mm${screw ? `_${screw}` : ""}`;
  const seed = `hole:${ref}`;
  return L("footprint", S(`MountingHole:${name}`),
    L("layer", S("F.Cu")), L("uuid", S(uuidFrom(seed))), L("at", r4(h.at.x + o.x), r4(h.at.y + o.y)),
    L("descr", S(`Mounting hole ${d}mm${screw ? `, ${screw}` : ""}, no annular (from the board sketch)`)),
    L("property", S("Reference"), S(ref), L("at", 0, r4(-d / 2 - 1.5), 0), L("layer", S("F.SilkS")), L("uuid", S(uuidFrom(`${seed}:ref`))), font()),
    L("property", S("Value"), S(name), L("at", 0, r4(d / 2 + 1.5), 0), L("layer", S("F.Fab")), L("hide", "yes"), L("uuid", S(uuidFrom(`${seed}:val`))), font()),
    // board_only: not in the schematic, so F8 never deletes it.
    L("attr", "board_only", "exclude_from_pos_files", "exclude_from_bom"),
    L("fp_circle", L("center", 0, 0), L("end", r4(d / 2), 0), stroke(0.15), L("fill", "no"), L("layer", S("Cmts.User")), L("uuid", S(uuidFrom(`${seed}:c1`)))),
    L("fp_circle", L("center", 0, 0), L("end", r4(d / 2 + 0.25), 0), stroke(0.05), L("fill", "no"), L("layer", S("F.CrtYd")), L("uuid", S(uuidFrom(`${seed}:c2`)))),
    L("pad", S(""), "np_thru_hole", "circle", L("at", 0, 0), L("size", d, d), L("drill", d), L("layers", S("*.Cu"), S("*.Mask")), L("uuid", S(uuidFrom(`${seed}:pad`)))),
  );
}

/** Courtyard (else any graphic) bounds of a parsed footprint, in its local frame. */
function localBounds(fp: SList): { x0: number; y0: number; x1: number; y1: number } | undefined {
  const pts: Pt[] = [];
  const add = (l: SList | undefined) => l && pts.push({ x: Number(atom(l, 1)), y: Number(atom(l, 2)) });
  const collect = (layerTest: (layer: string) => boolean) => {
    for (const e of fp.items) {
      if (!isList(e)) continue;
      const h = head(e) ?? "";
      const layer = atom(child(e, "layer")) ?? "";
      if (!/^fp_(line|rect|poly|circle|arc)$/.test(h) || !layerTest(layer)) continue;
      if (h === "fp_circle") {
        const c = child(e, "center"), end = child(e, "end");
        const cx = Number(atom(c, 1)), cy = Number(atom(c, 2));
        const r = Math.hypot(Number(atom(end, 1)) - cx, Number(atom(end, 2)) - cy);
        pts.push({ x: cx - r, y: cy - r }, { x: cx + r, y: cy + r });
      } else if (h === "fp_poly") for (const p of children(child(e, "pts") ?? L("pts"), "xy")) add(p);
      else for (const k of ["start", "mid", "end"]) add(child(e, k));
    }
  };
  collect((l) => l === "F.CrtYd");
  if (!pts.length) collect((l) => l === "F.Fab" || l === "F.SilkS");
  // Pads, as the last resort.
  if (!pts.length) for (const p of children(fp, "pad")) add(child(p, "at"));
  const ok = pts.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (!ok.length) return undefined;
  return { x0: Math.min(...ok.map((p) => p.x)), y0: Math.min(...ok.map((p) => p.y)), x1: Math.max(...ok.map((p) => p.x)), y1: Math.max(...ok.map((p) => p.y)) };
}

/**
 * A library footprint as placement needs it (core/placement.ts
 * FootprintInfo): courtyard size and centre (else silkscreen/fab, else pads),
 * and pad centres by number, in the footprint's own frame. Undefined when the
 * text isn't a footprint.
 */
export function footprintInfo(text: string): { w: number; h: number; cx: number; cy: number; pads: { number: string; x: number; y: number }[] } | undefined {
  let fp: SList;
  try {
    fp = parseSExpr(text);
  } catch {
    return undefined;
  }
  if (head(fp) !== "footprint" && head(fp) !== "module") return undefined;
  const b = localBounds(fp);
  if (!b) return undefined;
  const pads = children(fp, "pad").flatMap((p) => {
    const n = atom(p, 1), at = child(p, "at");
    return n && at ? [{ number: n, x: Number(atom(at, 1)), y: Number(atom(at, 2)) }] : [];
  });
  return { w: r4(b.x1 - b.x0), h: r4(b.y1 - b.y0), cx: r4((b.x0 + b.x1) / 2), cy: r4((b.y0 + b.y1) / 2), pads };
}

/**
 * Where the footprint origin goes so its outward side (local −y) sits on the
 * edge and it's centred on the drawn point along the edge.
 */
function originFor(at: Pt, rotation: number, b: { x0: number; y0: number; x1: number; y1: number }, mode: "edge" | "center" = "edge"): Pt {
  const anchor = rotate({ x: (b.x0 + b.x1) / 2, y: mode === "center" ? (b.y0 + b.y1) / 2 : b.y0 }, rotation);
  return { x: at.x - anchor.x, y: at.y - anchor.y };
}

/** Add the footprint's rotation to an `(at x y [angle])` (pads and texts store absolute angles). */
function turnAt(l: SList, rotation: number) {
  const at = child(l, "at");
  if (!at) return;
  const a = Number(atom(at, 3) ?? 0) + rotation;
  const norm = ((a % 360) + 360) % 360;
  at.items = [at.items[0]!, at.items[1]!, at.items[2]!, A(r4(norm))];
}

function fields(c: StarterConnector, libId: string, seed: string, b: { x0: number; y0: number; x1: number; y1: number }, rotation: number): SList[] {
  const angle = ((rotation % 360) + 360) % 360;
  return [
    L("property", S("Reference"), S(c.ref!), L("at", r4((b.x0 + b.x1) / 2), r4(b.y1 + 1.2), angle), L("layer", S("F.SilkS")), L("uuid", S(uuidFrom(`${seed}:ref`))), font()),
    L("property", S("Value"), S(c.value ?? c.label), L("at", r4((b.x0 + b.x1) / 2), r4(b.y1 + 2.6), angle), L("layer", S("F.Fab")), L("uuid", S(uuidFrom(`${seed}:val`))), font()),
    L("property", S("Footprint"), S(libId), L("at", 0, 0, angle), L("layer", S("F.Fab")), L("hide", "yes"), L("uuid", S(uuidFrom(`${seed}:fp`))), font()),
  ];
}

function linkFields(c: StarterConnector): SList[] {
  return [c.path ? L("path", S(c.path)) : undefined, c.sheetName ? L("sheetname", S(c.sheetName)) : undefined, c.sheetFile ? L("sheetfile", S(c.sheetFile)) : undefined].filter((x): x is SList => !!x);
}

const NEEDS_UUID = new Set(["property", "fp_text", "fp_text_box", "fp_line", "fp_rect", "fp_circle", "fp_arc", "fp_poly", "fp_curve", "pad", "zone", "dimension", "group"]);

/** The schematic's own footprint, from the library text, placed and linked. */
function embeddedFootprint(c: StarterConnector, libId: string, text: string, o: Pt): SList | undefined {
  let lib: SList;
  try {
    lib = parseSExpr(text);
  } catch {
    return undefined;
  }
  if (head(lib) !== "footprint" && head(lib) !== "module") return undefined;
  const b = localBounds(lib) ?? { x0: -1, y0: -1, x1: 1, y1: 1 };
  const pos = originFor(c.at, c.rotation, b, c.anchor);
  const seed = `fp:${c.path ?? c.ref}`;
  const keep: SExpr[] = [];
  let n = 0;
  for (const e of lib.items.slice(2)) {
    if (!isList(e)) continue;
    const h = head(e);
    // Header items the board form writes itself (or doesn't have).
    if (h === "version" || h === "generator" || h === "generator_version" || h === "layer" || h === "tedit" || h === "uuid" || h === "at") continue;
    if (h === "property") {
      const name = atom(e, 1);
      if (name === "Reference" || name === "Value" || name === "Footprint") continue;
    }
    if (h === "property" || h === "fp_text" || h === "pad") turnAt(e, c.rotation);
    // Every board item needs its own uuid; the library file has none.
    if (NEEDS_UUID.has(h ?? "") && !child(e, "uuid")) e.items.push(L("uuid", S(uuidFrom(`${seed}:${n++}`))));
    keep.push(e);
  }
  const descr = keep.filter((e) => isList(e) && (head(e as SList) === "descr" || head(e as SList) === "tags"));
  const rest = keep.filter((e) => !descr.includes(e));
  const attrIdx = rest.findIndex((e) => isList(e) && head(e as SList) === "attr");
  const before = attrIdx >= 0 ? rest.slice(0, attrIdx) : rest.filter((e) => isList(e) && head(e as SList) === "property");
  const after = attrIdx >= 0 ? rest.slice(attrIdx) : rest.filter((e) => !before.includes(e));
  return {
    type: "list",
    items: [
      ...L("footprint", S(libId)).items,
      L("layer", S("F.Cu")), L("uuid", S(uuidFrom(seed))), L("at", r4(pos.x + o.x), r4(pos.y + o.y), r4(((c.rotation % 360) + 360) % 360)),
      ...descr,
      ...fields(c, libId, seed, b, c.rotation),
      ...before,
      ...linkFields(c),
      ...after,
    ],
  };
}

/** No library text: a 10 × 6 mm outline under a library F8 will swap for the schematic's footprint. */
function placeholderFootprint(c: StarterConnector, o: Pt): SList {
  const hw = c.size ? r4(c.size.w / 2) : 5, hh = c.size ? r4(c.size.h / 2) : 3;
  const b = { x0: -hw, y0: -hh, x1: hw, y1: hh };
  const pos = originFor(c.at, c.rotation, b, c.anchor);
  const name = (c.footprint?.split(":").pop() ?? "Connector").replace(/[^\w.+-]/g, "_");
  const libId = `Zhinu_Starter:${name}`;
  const seed = `fp:${c.path ?? c.ref}`;
  const rect = (layer: string, w: number, k: string) => L("fp_rect", L("start", b.x0, b.y0), L("end", b.x1, b.y1), stroke(w), L("fill", "no"), L("layer", S(layer)), L("uuid", S(uuidFrom(`${seed}:${k}`))));
  return L("footprint", S(libId),
    L("layer", S("F.Cu")), L("uuid", S(uuidFrom(seed))), L("at", r4(pos.x + o.x), r4(pos.y + o.y), r4(((c.rotation % 360) + 360) % 360)),
    L("descr", S(`Placeholder from the board sketch for ${c.footprint ?? "a connector with no footprint yet"}; Update PCB from Schematic (with "Update footprints") puts the real one here`)),
    ...fields(c, libId, seed, b, c.rotation),
    ...linkFields(c),
    L("attr", "through_hole"),
    rect("F.CrtYd", 0.05, "crt"), rect("F.Fab", 0.1, "fab"),
    // The edge it faces: a line on the outward side.
    c.anchor === "center" ? undefined : L("fp_line", L("start", b.x0, b.y0 + 0.6), L("end", b.x1, b.y0 + 0.6), stroke(0.12), L("layer", S("F.SilkS")), L("uuid", S(uuidFrom(`${seed}:edge`)))),
  );
}

/** A drawn-only connector (no schematic part) or a region: a rectangle and a label on User.Drawings. */
function drawing(box: { x: number; y: number; w: number; h: number }, text: string, seed: string, o: Pt): SList[] {
  return [
    L("gr_rect", L("start", r4(box.x + o.x), r4(box.y + o.y)), L("end", r4(box.x + box.w + o.x), r4(box.y + box.h + o.y)), L("stroke", L("width", 0.1), L("type", "dash")), L("fill", "no"), L("layer", S("Dwgs.User")), L("uuid", S(uuidFrom(`${seed}:r`)))),
    L("gr_text", S(text), L("at", r4(box.x + box.w / 2 + o.x), r4(box.y + box.h / 2 + o.y), 0), L("layer", S("Dwgs.User")), L("uuid", S(uuidFrom(`${seed}:t`))), font(1)),
  ];
}

/** Write the starter board as KiCad 9 `.kicad_pcb` text. */
export function writeStarterPcb(b: StarterBoard, opts: StarterOptions = {}): { text: string; warnings: string[] } {
  const o = opts.origin ?? { x: 50, y: 50 };
  const warnings: string[] = [];
  const items: SExpr[] = [
    L("version", 20241229), L("generator", S("zhinu")), L("generator_version", S("9.0")),
    L("general", L("thickness", 1.6), L("legacy_teardrops", "no")),
    L("paper", S("A4")),
    L("title_block", L("title", S(b.name)), L("comment", 1, S("Starter board from a Zhinü board sketch: run Update PCB from Schematic (F8) to bring in the rest"))),
    L("layers", ...LAYERS.map(([id, name, type, user]) => L(String(id), S(name), type, user ? S(user) : undefined))),
    L("setup", L("pad_to_mask_clearance", 0), L("allow_soldermask_bridges_in_footprints", "no"), L("tenting", "front", "back")),
    L("net", 0, S("")),
  ];

  b.holes.forEach((h, i) => items.push(holeFootprint(h, `H${i + 1}`, o)));

  b.connectors.forEach((c, i) => {
    if (!c.ref) {
      // Not tied to a schematic part: drawn where it goes, for the person to see in KiCad.
      const r = rotate({ x: 0, y: 3 }, c.rotation);
      const w = c.edge === "left" || c.edge === "right" ? 6 : 10, h = c.edge === "left" || c.edge === "right" ? 10 : 6;
      const cx = c.at.x + r.x, cy = c.at.y + r.y;
      items.push(...drawing({ x: cx - w / 2, y: cy - h / 2, w, h }, c.label, `conn:${i}:${c.label}`, o));
      return;
    }
    const lib = c.footprint;
    const text = lib ? opts.footprint?.(lib) : undefined;
    const fp = lib && text ? embeddedFootprint(c, lib, text, o) : undefined;
    if (lib && text && !fp) warnings.push(`${c.ref}: couldn't read ${lib} from KiCad's library; placed as an outline`);
    if (lib && !text && opts.footprint) warnings.push(`${c.ref}: ${lib} isn't available here (KiCad's footprint libraries aren't installed, or don't have it); placed as an outline with no pads, which Update PCB from Schematic in KiCad replaces`);
    items.push(fp ?? placeholderFootprint(c, o));
  });

  // Placed parts (D0094): like connectors, centred on their spot.
  for (const c of b.parts ?? []) {
    const lib = c.footprint;
    const text = lib ? opts.footprint?.(lib) : undefined;
    const fp = lib && text ? embeddedFootprint(c, lib, text, o) : undefined;
    if (lib && text && !fp) warnings.push(`${c.ref}: couldn't read ${lib} from KiCad's library; placed as an outline`);
    if (lib && !text && opts.footprint) warnings.push(`${c.ref}: ${lib} isn't available here (KiCad's footprint libraries aren't installed, or don't have it); placed as an outline with no pads, which Update PCB from Schematic in KiCad replaces`);
    items.push(fp ?? placeholderFootprint(c, o));
  }

  b.keepouts.forEach((k, i) =>
    items.push(L("zone", L("net", 0), L("net_name", S("")), L("layers", S("F.Cu"), S("B.Cu")), L("uuid", S(uuidFrom(`keepout:${i}`))), L("name", S(k.label ?? `keep-out ${i + 1}`)),
      L("hatch", "edge", 0.5), L("connect_pads", L("clearance", 0)), L("min_thickness", 0.25), L("filled_areas_thickness", "no"),
      L("keepout", L("tracks", "not_allowed"), L("vias", "not_allowed"), L("pads", "not_allowed"), L("copperpour", "not_allowed"), L("footprints", "not_allowed")),
      L("placement", L("enabled", "no"), L("sheetname", S(""))),
      L("fill", L("thermal_gap", 0.5), L("thermal_bridge_width", 0.5)),
      L("polygon", L("pts", ...k.points.map((p) => xy({ x: p.x + o.x, y: p.y + o.y }))))),
    ),
  );

  b.regions.forEach((r, i) => items.push(...drawing(r.box, r.ref, `region:${i}:${r.ref}`, o)));
  b.notes.forEach((n, i) => items.push(L("gr_text", S(n.text), L("at", r4(n.at.x + o.x), r4(n.at.y + o.y), 0), L("layer", S("Cmts.User")), L("uuid", S(uuidFrom(`note:${i}`))), font(1))));

  // The outline last, as one closed polygon on Edge.Cuts.
  items.push(L("gr_poly", L("pts", ...b.outline.map((p) => xy({ x: p.x + o.x, y: p.y + o.y }))), L("stroke", L("width", 0.1), L("type", "solid")), L("fill", "no"), L("layer", S("Edge.Cuts")), L("uuid", S(uuidFrom("outline")))));

  items.push(L("embedded_fonts", "no"));
  return { text: `${printSExpr({ type: "list", items: [...L("kicad_pcb").items, ...items] })}\n`, warnings };
}

/**
 * The board a board sketch makes, as the board viewer's model, lined up with
 * the sketch's strokes (origin = where the outline was drawn): what the board
 * view shows live while the person draws (D0077). Undefined until the sketch
 * has an outline and a scale. Footprints aren't read here (portable), so
 * placed connectors show as their outline drawings.
 */
export function sketchBoard(project: Project, sketch: Sketch): { board: Board; warnings: string[] } | undefined {
  // The live view shows proposed placements too (D0094), marked "(proposed)" in their value.
  const joined = starterBoardFromSketch(project, sketch, { placements: "all" });
  if (!joined) return undefined;
  const { text, warnings } = writeStarterPcb(joined.board, { origin: joined.board.drawnAt ?? { x: 0, y: 0 } });
  const board = importKicadPcb(text, `${sketch.name}.kicad_pcb`);
  return { board, warnings: [...joined.warnings, ...warnings] };
}

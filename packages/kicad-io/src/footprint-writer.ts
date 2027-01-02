/**
 * A generated land pattern (core land-pattern.ts, D0242) as a KiCad 9
 * library footprint (`.kicad_mod`).
 *
 * Token order from KiCad 9.0.8 pcbnew/pcb_io/kicad_sexpr/pcb_io_kicad_sexpr.cpp,
 * PCB_IO_KICAD_SEXPR::format(FOOTPRINT) / format(PAD) / format(PCB_SHAPE) /
 * format(PCB_TEXT) (read and reimplemented, not copied, D0023):
 * - footprint: name, (version 20241229) (SEXPR_BOARD_FILE_VERSION in
 *   pcb_io_kicad_sexpr.h), (generator …) (generator_version …), (layer),
 *   (descr), (tags), properties (Reference, Value, Datasheet, Description:
 *   (at) (layer) (hide yes) (uuid) (effects)), (attr smd), graphics, pads,
 *   (embedded_fonts no);
 * - shapes: geometry, (stroke (width) (type solid)), (fill) for rect/poly/
 *   circle, (layer), (uuid);
 * - pads: (pad "n" smd shape (at x y) (size w h) (property pad_prop_heatsink)
 *   (layers …) (roundrect_rratio r) … (zone_connect) … (uuid)): property after
 *   size/drill, roundrect_rratio after layers, uuid last.
 * The library's own footprints don't carry uuids, but format() writes them
 * for pads and shapes unconditionally; we write stable ones (same input, same
 * file).
 *
 * Portable (D0019).
 */
import type { GeneratedFootprint, LandHole, LandPad } from "@zhinu/core";
import { L, printSExpr, S, type SList } from "./sexpr.ts";

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

function uuidFrom(seed: string): string {
  let out = "";
  for (let k = 0; k < 4; k++) {
    let h = 0x811c9dc5 ^ (k * 0x9e3779b1);
    for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193) >>> 0;
    out += (h >>> 0).toString(16).padStart(8, "0");
  }
  return `${out.slice(0, 8)}-${out.slice(8, 12)}-4${out.slice(13, 16)}-8${out.slice(17, 20)}-${out.slice(20, 32)}`;
}

const stroke = (w: number) => L("stroke", L("width", w), L("type", "solid"));
const font = (size: number) => L("effects", L("font", L("size", size, size), L("thickness", r4(size * 0.15))));

/** What the file needs of a footprint: a generated one (D0242), or one a design carries (D0556). */
export type WritableFootprint = Pick<GeneratedFootprint, "name" | "description" | "tags" | "pads" | "paste" | "lines" | "polys" | "courtyard" | "text" | "datasheet"> & { /** Holes without copper. */ holes?: LandHole[] | undefined };

/** The `.kicad_mod` text of a generated footprint. */
export function writeFootprint(fp: WritableFootprint, opts: { generatorVersion?: string } = {}): string {
  const seed = (s: string) => S(uuidFrom(`${fp.name}:${s}`));
  let n = 0;
  const prop = (name: string, value: string, at: [number, number], layer: string, hide: boolean, size = 1) =>
    L("property", S(name), S(value), L("at", at[0], at[1], 0), L("layer", S(layer)), hide ? L("hide", "yes") : undefined, L("uuid", seed(`prop:${name}`)), font(size));
  const items: (SList | undefined)[] = [
    L("version", 20241229),
    L("generator", S("zhinu")),
    L("generator_version", S(opts.generatorVersion ?? "9.0")),
    L("layer", S("F.Cu")),
    L("descr", S(fp.description)),
    L("tags", S(fp.tags)),
    prop("Reference", "REF**", [0, fp.text.refY], "F.SilkS", false),
    prop("Value", fp.name, [0, fp.text.valueY], "F.Fab", false),
    prop("Datasheet", fp.datasheet ?? "", [0, 0], "F.Fab", true),
    prop("Description", fp.description, [0, 0], "F.Fab", true),
    L("attr", "smd"),
  ];
  for (const l of fp.lines) items.push(L("fp_line", L("start", r4(l.a.x), r4(l.a.y)), L("end", r4(l.b.x), r4(l.b.y)), stroke(l.width), L("layer", S(l.layer)), L("uuid", seed(`g${n++}`))));
  for (const p of fp.polys) items.push(L("fp_poly", L("pts", ...p.pts.map((q) => L("xy", r4(q.x), r4(q.y)))), stroke(p.width), L("fill", p.fill ? "yes" : "no"), L("layer", S(p.layer)), L("uuid", seed(`g${n++}`))));
  const c = fp.courtyard;
  items.push(L("fp_rect", L("start", c.x0, c.y0), L("end", c.x1, c.y1), stroke(0.05), L("fill", "no"), L("layer", S("F.CrtYd")), L("uuid", seed("courtyard"))));
  items.push(L("fp_text", "user", S("${REFERENCE}"), L("at", 0, 0, 0), L("layer", S("F.Fab")), L("uuid", seed("fabref")), font(fp.text.fabSize)));
  const pad = (p: LandPad, k: number) => L("pad", S(p.number), p.drill ? "thru_hole" : "smd", p.shape,
    L("at", r4(p.x), r4(p.y)), L("size", r4(p.w), r4(p.h)),
    p.drill ? (p.drill.w === p.drill.h ? L("drill", r4(p.drill.w)) : L("drill", "oval", r4(p.drill.w), r4(p.drill.h))) : undefined,
    p.heatsink ? L("property", "pad_prop_heatsink") : undefined,
    L("layers", ...p.layers.map((x) => S(x))),
    p.drill ? L("remove_unused_layers", "no") : undefined,
    p.shape === "roundrect" ? L("roundrect_rratio", p.rratio ?? 0.25) : undefined,
    p.heatsink ? L("zone_connect", 2) : undefined,
    L("uuid", seed(`pad${k}`)));
  // Paste openings first (KiCad sorts pads by number; "" before "1"), then the numbered pads.
  // Holes without copper as KiCad's own footprints have them: the pad as large as the hole.
  (fp.holes ?? []).forEach((h, k) => items.push(L("pad", S(""), "np_thru_hole", "circle", L("at", r4(h.x), r4(h.y)), L("size", r4(h.d), r4(h.d)), L("drill", r4(h.d)), L("layers", S("*.Cu"), S("*.Mask")), L("uuid", seed(`hole${k}`)))));
  fp.paste.forEach((p, k) => items.push(pad(p, 1000 + k)));
  fp.pads.forEach((p, k) => items.push(pad(p, k)));
  items.push(L("embedded_fonts", "no"));
  return `${printSExpr(L("footprint", S(fp.name), ...items))}\n`;
}

/**
 * Technologies (D0236 §2, D0248, D0410): Zhinü's shipped technology files and how they load. The rules are data in
 * `technologies/<id>/technology.json` beside its README.md (Qixi Q0010; `<id>.tech.json` before, D0410, building D0248 §5): each with its value, why, source and the quoted line or
 * deck rule it came from; a workspace keeps its own copies and additions in its knowledge base (the server's
 * technology host). This module only reads the shipped files (format and migrations: tech-file.ts).
 *
 * - `JLC_2LAYER`: a 1.6 mm FR-4 2-layer board at JLCPCB, KiCad's layer names (so a board drawn on it exports to
 *   `.kicad_pcb` unchanged) and JLC's published minimums.
 * - `JLC_4LAYER`, `JLC_6LAYER` (D0321): JLC's 1.6 mm multilayer boards, their published stackups (JLC04161H-7628,
 *   JLC06161H-3313) and multilayer minimums; KiCad's In1.Cu … names.
 * - `GF180MCU`: GlobalFoundries 180 nm MCU process (the open PDK, Apache-2.0), its main drawing layers with their
 *   GDS numbers and a few width / spacing rules, enough for a small cell and the KLayout oracle.
 */
import type { Technology } from "./model.ts";
import { readTechnologyFile, readTechnologyHeader, type TechnologyFile } from "./tech-file.ts";
import jlc2 from "./technologies/jlc-2layer-1.6mm/technology.json" with { type: "json" };
import jlc2oz from "./technologies/jlc-2layer-1.6mm-2oz/technology.json" with { type: "json" };
import jlc4 from "./technologies/jlc-4layer-1.6mm/technology.json" with { type: "json" };
import jlc6 from "./technologies/jlc-6layer-1.6mm/technology.json" with { type: "json" };
import gf180 from "./technologies/gf180mcu/technology.json" with { type: "json" };

const load = (raw: unknown, name: string): Technology => readTechnologyFile(raw, `technologies/${name}`).technology;

export const JLC_2LAYER: Technology = load(jlc2, "jlc-2layer-1.6mm/technology.json");
/** JLC 2-layer with 2 oz outer copper (D0416): its own track / space, annular ring and mask bridge columns. */
export const JLC_2LAYER_2OZ: Technology = load(jlc2oz, "jlc-2layer-1.6mm-2oz/technology.json");
export const JLC_4LAYER: Technology = load(jlc4, "jlc-4layer-1.6mm/technology.json");
export const JLC_6LAYER: Technology = load(jlc6, "jlc-6layer-1.6mm/technology.json");
export const GF180MCU: Technology = load(gf180, "gf180mcu/technology.json");

/** Zhinü's shipped technologies (a workspace adds its own and may replace these by id: the server's technology host). */
export const TECHNOLOGIES: readonly Technology[] = [JLC_2LAYER, JLC_2LAYER_2OZ, JLC_4LAYER, JLC_6LAYER, GF180MCU];

/**
 * The shipped files whole (D0449): with their `version` and provenance, for seeding a new knowledge base's
 * `technologies/` (the server hashes each one's text as written, so a copy knows what it was copied from).
 */
export const SHIPPED_TECHNOLOGY_FILES: readonly TechnologyFile[] = ([[jlc2, "jlc-2layer-1.6mm"], [jlc2oz, "jlc-2layer-1.6mm-2oz"], [jlc4, "jlc-4layer-1.6mm"], [jlc6, "jlc-6layer-1.6mm"], [gf180, "gf180mcu"]] as const).map(([raw, id]) => readTechnologyFile(raw, `technologies/${id}/technology.json`));

/** The PCB technologies of one fab family by copper layer count (layout.setTechnology's "4 layers"). */
export const PCB_BY_LAYERS: Readonly<Record<number, Technology>> = { 2: JLC_2LAYER, 4: JLC_4LAYER, 6: JLC_6LAYER };

/** Copper layers of a technology, top to bottom. */
export const techCopperLayers = (t: Technology): string[] => t.layers.filter((l) => l.role === "conductor").sort((a, b) => a.order - b.order).map((l) => l.id);

/**
 * What a PCB technology says about the board facts the layout rules use (D0322; core's LayoutSettings): the copper
 * layer count, inner copper weight, and the dielectric between an outer layer and its reference plane (its εr).
 * One source: the session writes these into the design's layout settings whenever the board's technology changes.
 */
export function stackupSettings(t: Technology): { layers: number; innerCopperOz?: number; dielectric?: number; er?: number } {
  const cu = t.layers.filter((l) => l.role === "conductor");
  const out: { layers: number; innerCopperOz?: number; dielectric?: number; er?: number } = { layers: cu.length };
  if (t.kind !== "pcb") return out;
  const inner = cu.find((l) => !l.side && l.thickness);
  // Finished inner copper as the fab sells it: 0.0152 mm is JLC's "H/HOZ" (0.5 oz) after processing; nearest 0.5 oz.
  if (inner?.thickness) out.innerCopperOz = Math.max(0.5, Math.round((inner.thickness / 35_000) * 2) / 2);
  const top = t.stackup?.dielectrics.find((d) => d.above === "F.Cu");
  if (top) (out.dielectric = top.thickness / 1e6), (out.er = top.er);
  else if (cu.length === 2 && t.thickness) {
    // A 2-layer board: the core is the board less its copper and mask (1.6 − 2 × 0.035 − 2 × 0.01 = 1.51 mm).
    const rest = t.layers.filter((l) => l.role === "conductor" || l.role === "mask").reduce((s, l) => s + (l.thickness ?? 0), 0);
    out.dielectric = Math.round((t.thickness - rest) / 1e3) / 1e3;
  }
  return out;
}


import jlccncSheetMetal from "./technologies/jlccnc-sheet-metal/technology.json" with { type: "json" };
import jlccncMilling from "./technologies/jlccnc-cnc-milling/technology.json" with { type: "json" };
import jlc3dpFdm from "./technologies/jlc3dp-fdm/technology.json" with { type: "json" };
import prusaFdm from "./technologies/prusa-fdm-0.4/technology.json" with { type: "json" };
import prusaNextruder from "./technologies/prusa-nextruder-0.4/technology.json" with { type: "json" };

/**
 * Shipped technologies of kinds Zhinü's layout doesn't read (Qixi Q0010): the raw files, for the tool that knows the
 * kind (Niulang's sheet metal reads `jlccnc-sheet-metal`, niulang-core sheet-metal-tech.ts; its check "Can it be made?"
 * the additive and cnc-milling ones, making-tech.ts) and for seeding. Their
 * headers are checked here (`readTechnologyHeader`).
 */
export const SHIPPED_OTHER_TECHNOLOGY_FILES: readonly Record<string, unknown>[] = ([jlccncSheetMetal, jlccncMilling, jlc3dpFdm, prusaFdm, prusaNextruder] as Record<string, unknown>[]).map((raw) => {
  const h = readTechnologyHeader(raw, `technologies/${String(raw.id)}/technology.json`);
  if (h.layout) throw new Error(`${h.id}: a ${h.kind} technology belongs in SHIPPED_TECHNOLOGY_FILES`);
  return raw;
});

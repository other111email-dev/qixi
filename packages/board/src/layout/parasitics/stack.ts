/**
 * Where a board's copper and dielectrics lie in height, for the parasitics (D0535). Everything comes from the layout's
 * technology (copper thickness on its layers, dielectrics in its stackup, D0321); what a technology doesn't say is left
 * out and named, never guessed, except the values below, which have a source and are shown with every result.
 */
import type { Technology } from "../model.ts";

/** Copper at 20 °C: the International Annealed Copper Standard (IEC 60028), 5.8 × 10⁷ S/m. */
export const COPPER_SIGMA = 5.8e7;
/** Copper on a hole's wall. JLCPCB's "Average hole plating thickness" (jlcpcb.com/capabilities/pcb-capabilities, read 2026-12-24). */
export const PLATING_NM = 18_000;
/** εr of JLCPCB's 2-layer boards, whose technology file has no stackup: "4.5 (2-Layer PCB)" (same page, read 2026-12-24). */
const TWO_LAYER_ER: Record<string, number> = { "jlc-2layer-1.6mm": 4.5, "jlc-2layer-1.6mm-2oz": 4.5 };

/** Heights in nanometres, up from 0 at the top face of the first copper layer (so everything else is negative). */
export interface StackCopper { id: string; top: number; bottom: number }
export interface StackDielectric { above: string; below: string; top: number; bottom: number; er?: number }
export interface BoardStack {
  copper: StackCopper[];
  dielectrics: StackDielectric[];
  /** Why capacitance can't be worked out (no εr), in words. */
  noEr?: string;
}

/** The board's layers in height. Throws in plain words when a thickness is missing. `er` is a person's own value for dielectrics without one. */
export function boardStack(tech: Technology, er?: number): BoardStack {
  const cu = tech.layers.filter((l) => l.role === "conductor").sort((a, b) => a.order - b.order);
  if (!cu.length) throw new Error("this layout has no copper layers");
  const bare = cu.filter((l) => !l.thickness).map((l) => l.name);
  if (bare.length) throw new Error(`the technology ${tech.name} doesn't say how thick the copper on ${bare.join(", ")} is`);
  const mask = tech.layers.filter((l) => l.role === "mask").reduce((s, l) => s + (l.thickness ?? 0), 0);
  const copper: StackCopper[] = [], dielectrics: StackDielectric[] = [];
  let z = 0;
  const known = cu.slice(1).map((l, i) => tech.stackup?.dielectrics.find((d) => (d.above === cu[i]!.id && d.below === l.id) || (d.above === l.id && d.below === cu[i]!.id)));
  // Without a stackup the board's thickness less its copper and mask is shared out evenly, as KiCad does (BuildDefaultStackupList).
  const rest = tech.thickness !== undefined ? tech.thickness - mask - cu.reduce((s, l) => s + l.thickness!, 0) - known.reduce((s, d) => s + (d?.thickness ?? 0), 0) : undefined;
  const open = known.filter((d) => !d).length;
  if (open && (rest === undefined || rest <= 0)) throw new Error(`the technology ${tech.name} doesn't say how thick the board between its copper layers is`);
  cu.forEach((l, i) => {
    copper.push({ id: l.id, top: z, bottom: z - l.thickness! });
    z -= l.thickness!;
    const next = cu[i + 1];
    if (!next) return;
    const d = known[i];
    const t = d?.thickness ?? Math.round(rest! / open);
    const e = d?.er ?? er ?? TWO_LAYER_ER[tech.id];
    dielectrics.push({ above: l.id, below: next.id, top: z, bottom: z - t, ...(e !== undefined ? { er: e } : {}) });
    z -= t;
  });
  const without = dielectrics.filter((d) => d.er === undefined);
  return { copper, dielectrics, ...(without.length ? { noEr: `the technology ${tech.name} doesn't say the dielectric constant between ${without.map((d) => `${d.above} and ${d.below}`).join(", ")}` } : {}) };
}

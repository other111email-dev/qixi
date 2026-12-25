/**
 * Pours that aren't as they would be made (D0535): the calculation takes a pour as it was last filled, so an old fill
 * gives numbers for copper that won't exist. Portable (D0019).
 */
import { type DrcItem } from "../drc.ts";
import { topCell, type Layout } from "../model.ts";
import { boxesTouch, featureBox, featureDistance } from "../poly.ts";

/** Why the pours can't be used as they are, in words; undefined when nothing speaks against it. `stale`: known to be older than the layout. */
export function poursUnfit(items: readonly DrcItem[], stale: boolean | undefined): string | undefined {
  const refill = "Refill them (Shift+B in the layout), then work it out again.";
  if (stale) return `The pours are older than the layout. ${refill}`;
  const copper = items.filter((i) => i.kind === "pad" || i.kind === "track" || i.kind === "via" || i.kind === "zone").map((i) => ({ i, box: featureBox(i.feature) }));
  // A pour on another net's copper was filled before that copper was there, or around a shape Zhinü doesn't have
  // (KiCad's chamfered pads are read with their corners, pcb.ts). Either way its copper isn't what the layout says.
  for (const z of copper) if (z.i.kind === "zone" && z.i.net) for (const o of copper) {
    if (o.i.layer !== z.i.layer || !o.i.net || o.i.net === z.i.net || !boxesTouch(z.box, o.box) || (o.i.kind === "zone" && o.i.net < z.i.net)) continue;
    if (featureDistance(z.i.feature, o.i.feature, 0).d < 0 || (o.i.kind !== "zone" && featureDistance(z.i.feature, o.i.feature, 0).d <= 0)) return `The pour of ${z.i.net} on ${z.i.layer} touches ${o.i.net}'s copper, so it doesn't fit the layout as it is now. ${refill}`;
  }
  return undefined;
}

/** Zones drawn but never filled: their copper isn't in any number. */
export const unfilled = (db: Layout): string[] => [...new Set((topCell(db).zones ?? []).filter((z) => !z.keepout && z.net && z.outline && z.outline.length >= 3 && !z.fills.length).map((z) => `${z.net} on ${z.layers.join(", ")}`))];

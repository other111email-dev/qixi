/**
 * Which sides of a new via the solder mask covers (D0597). The layout keeps no setting of its own for it: reading a KiCad
 * board gives each via the board's (tenting …), and writing one takes the most common among them as the board's
 * (kicad-io layout-pcb.ts). So the board's setting here is what most of its vias have, and with none, or no majority,
 * KiCad's default: both sides covered (BOARD_DESIGN_SETTINGS m_TentViasFront / m_TentViasBack are true in 9.0.8; D0408).
 * Stitching vias don't count: they are always made covered, whatever the board's own are.
 */
import { type Layout, type LayoutVia, topCell } from "./model.ts";

export type Tented = LayoutVia["tented"];

export function boardTenting(db: Layout): Tented {
  const count = new Map<string, number>();
  for (const v of topCell(db).vias ?? []) {
    if (v.stitch) continue;
    const k = [...v.tented].sort().reverse().join(",");
    count.set(k, (count.get(k) ?? 0) + 1);
  }
  const [first, second] = [...count].sort((a, b) => b[1] - a[1]);
  if (!first || first[1] === second?.[1]) return ["top", "bottom"];
  return first[0].split(",").filter(Boolean) as Tented;
}

/** In words: "covered with solder mask", "bare copper on both sides", "covered on top only". */
export const tentingWords = (t: Tented): string =>
  t.length === 2 ? "covered with solder mask on both sides" : t.length ? `covered with solder mask on the ${t[0]} only` : "not covered with solder mask";

/** The vias of a cover_vias edit (D0597): those of `nets`, or all, that aren't covered that way yet; locked ones apart. By their places in the list. */
export function viasToCover(vias: LayoutVia[], tented: Tented, nets?: string[]): { change: number[]; locked: number[] } {
  const want = new Set(tented), change: number[] = [], locked: number[] = [];
  vias.forEach((v, i) => {
    if (nets && !(v.net && nets.includes(v.net))) return;
    if (v.tented.length === want.size && v.tented.every((t) => want.has(t))) return;
    (v.details?.locked ? locked : change).push(i);
  });
  return { change, locked };
}

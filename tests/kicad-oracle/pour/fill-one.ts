/**
 * Fill one .kicad_pcb's zones with Zhinü's filler (D0286) in its own process (a big board can take long; the
 * test kills it after its budget): node fill-one.ts <in.kicad_pcb> <ours.kicad_pcb> [<base.kicad_pcb>]. Prints JSON: per zone
 * and layer, the area of the fill as read from the file (KiCad's) and ours, mm²; the time; skipped zones.
 * The board's .kicad_pro / .kicad_dru beside it are read for the rules, as the DRC does.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { fillZones, poly, resolveRules, topCell, zoneFill } from "@zhinu/board";
import { importKicadLayout, writeKicadPcb } from "@zhinu/kicad-io";

const [, , input, output, base] = process.argv;
const db = importKicadLayout(readFileSync(input!, "utf8"), basename(input!));
const pro = input!.replace(/\.kicad_pcb$/, ".kicad_pro"), dru = input!.replace(/\.kicad_pcb$/, ".kicad_dru");
const rules = resolveRules(db, {
  ...(existsSync(pro) ? { kicadPro: { name: basename(pro), text: readFileSync(pro, "utf8") } } : {}),
  ...(existsSync(dru) ? { kicadDru: { name: basename(dru), text: readFileSync(dru, "utf8") } } : {}),
});
const before = topCell(db).zones ?? [];
const r = fillZones(db, rules);
const zones = r.zones.map((z) => {
  const k = before[z.index]!;
  return { index: z.index, id: k.id ?? null, net: z.net, layer: z.layer, kicad: poly.area(zoneFill(k, z.layer)) / 1e12, ours: z.area / 1e12, pieces: z.pieces, islandsRemoved: z.islandsRemoved, ms: z.ms };
});
if (output) writeFileSync(output, writeKicadPcb(r.db).text);
// The same board written by Zhinü with KiCad's fill as read: the baseline for the DRC comparison.
if (base) writeFileSync(base, writeKicadPcb(db).text);
console.log(JSON.stringify({ ms: r.ms, zones, skipped: r.skipped, notes: r.notes }));

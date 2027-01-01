/**
 * Touch up one .kicad_pcb (D0551) in its own process: node touch-one.ts <in.kicad_pcb> <base.kicad_pcb> <touched.kicad_pcb> [stitch].
 * Its teardrops off, its pours filled: the base. The same with teardrops everywhere (track ends too): the touched board.
 * With `stitch`, ground is poured over both outer layers where it isn't first, and the touched board has stitching vias and
 * a fence beside the longest track too. Prints what was made as JSON.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { applyPlaceOps, boardOutline, collectDrcItems, fillZones, ensureLayoutIds, type Layout, type LayoutZone, resolveRules, stitchPlan, teardropPlan, topCell, type TouchupPlan } from "@zhinu/board";
import { importKicadLayout, writeKicadPcb } from "@zhinu/kicad-io";

const [, , input, base, touched, stitch] = process.argv as string[];
const read = ensureLayoutIds(importKicadLayout(readFileSync(input!, "utf8"), basename(input!)), "t");
const pro = input!.replace(/\.kicad_pcb$/, ".kicad_pro");
const outline = boardOutline(collectDrcItems(read))!.reduce((a, b) => (b.length > a.length ? b : a));
const zones = (topCell(read).zones ?? []).filter((z) => !z.teardrop);
const ground = (stitch ? ["F.Cu", "B.Cu"] : []).filter((l) => !zones.some((z) => z.net === "GND" && z.layers.includes(l))).map((l): LayoutZone => ({ id: `ground-${l}`, net: "GND", layers: [l], fills: [], outline: outline.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })), clearance: 300_000, minWidth: 250_000, name: `ground ${l}` }));
const start: Layout = { ...read, cells: read.cells.map((c) => (c.name === read.top ? { ...c, zones: [...zones, ...ground] } : c)) };
const rules = resolveRules(start, existsSync(pro) ? { kicadPro: { name: basename(pro), text: readFileSync(pro, "utf8") } } : {});
let db = fillZones(start, rules).db;
writeFileSync(base!, writeKicadPcb(db).text);
const said: string[] = [];
const put = (p: TouchupPlan) => {
  said.push(p.text);
  db = applyPlaceOps(db, p.ops.map((command) => ({ op: "command" as const, command })), { by: "test", origin: "ai", at: "" }, { rules }).db;
  return p.made;
};
const teardrops = put(teardropPlan(db, rules, { trackEnds: true }));
// The longest track that isn't ground, by its ends.
const long = topCell(db).shapes.filter((s) => s.net && s.net !== "GND" && s.id && s.geom.type === "path").sort((a, b) => len(b) - len(a))[0]!;
function len(s: { geom: unknown }): number {
  const p = (s.geom as { points: { x: number; y: number }[] }).points;
  return Math.hypot(p.at(-1)!.x - p[0]!.x, p.at(-1)!.y - p[0]!.y);
}
const fence = !stitch ? 0 : put(stitchPlan(db, rules, { kind: "track", tracks: [long.id!], net: "GND", filled: true }));
const grid = !stitch ? 0 : put(stitchPlan(db, rules, { net: "GND", filled: true }));
db = fillZones(db, rules).db;
writeFileSync(touched!, writeKicadPcb(db).text);
const back = topCell(importKicadLayout(readFileSync(touched!, "utf8"), "t.kicad_pcb"));
console.log(JSON.stringify({ teardrops, fence, grid, said, back: { teardrops: (back.zones ?? []).filter((z) => z.teardrop).length, vias: back.vias?.length ?? 0 }, vias: topCell(db).vias?.length ?? 0 }));

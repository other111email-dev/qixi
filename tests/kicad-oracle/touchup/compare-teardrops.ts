/**
 * KiCad's own teardrops on a board against the ones Zhinü makes with KiCad's defaults (D0551):
 * node compare-teardrops.ts <in.kicad_pcb> [settings as JSON, for a board made with others]. Prints JSON: how many KiCad has, how many ours match (the area where the two
 * outlines differ, as a part of KiCad's), the worst, and those only one of the two has.
 */
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { type Layout, poly, resolveRules, teardropPlan, applyPlaceOps, topCell } from "@zhinu/board";
import { importKicadLayout } from "@zhinu/kicad-io";

const input = process.argv[2]!;
const db = importKicadLayout(readFileSync(input, "utf8"), basename(input));
const pro = input.replace(/\.kicad_pcb$/, ".kicad_pro");
const rules = resolveRules(db, existsSync(pro) ? { kicadPro: { name: basename(pro), text: readFileSync(pro, "utf8") } } : {});
const theirs = (topCell(db).zones ?? []).filter((z) => z.teardrop && z.outline);
const bare: Layout = { ...db, cells: db.cells.map((c) => (c.name === db.top ? { ...c, zones: (c.zones ?? []).filter((z) => !z.teardrop) } : c)) };
const t0 = Date.now();
const plan = teardropPlan(bare, rules, { settings: JSON.parse(process.argv[3] ?? "{}") });
const ms = Date.now() - t0;
const after = applyPlaceOps(bare, plan.ops.map((command) => ({ op: "command" as const, command })), { by: "test", origin: "ai", at: "" }).db;
const ours = (topCell(after).zones ?? []).filter((z) => z.teardrop);
const norm = (z: (typeof ours)[number]) => poly.normalise([z.outline!]);
const left = new Set(ours);
let worst = 0, matched = 0;
const only: string[] = [];
const where = (z: (typeof ours)[number]) => `${z.net} ${z.layers[0]} ${z.outline![3] ? `${z.outline![3].x / 1e6},${z.outline![3].y / 1e6}` : ""}`;
for (const z of theirs) {
  const a = norm(z), area = poly.area(a);
  let best: { o: (typeof ours)[number]; d: number } | undefined;
  for (const o of left) {
    if (o.net !== z.net || o.layers[0] !== z.layers[0] || !poly.boxesTouch(poly.polysBox(a), poly.polysBox([o.outline!]))) continue;
    const b = norm(o), d = (area + poly.area(b) - 2 * poly.area(poly.intersect(a, b))) / area;
    if (!best || d < best.d) best = { o, d };
  }
  if (!best || best.d > 0.5) only.push(`KiCad only: ${where(z)}`);
  else {
    left.delete(best.o);
    matched++;
    if (best.d > 0.02) only.push(`differs ${best.d.toFixed(3)}: ${where(z)}`);
    worst = Math.max(worst, best.d);
  }
}
for (const o of left) only.push(`ours only: ${where(o)}`);
console.log(JSON.stringify({ kicad: theirs.length, ours: ours.length, matched, worst: +worst.toFixed(4), ms, text: plan.text, only }));

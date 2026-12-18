/**
 * The core's share of a schematic drag (e15, D0487): the whole-design netlist, `objects.drag` through the engine,
 * and the drag preview, on a KiCad design. Run under scripts/safe-run.sh:
 *   scripts/safe-run.sh node packages/server/scripts/measure-drag.ts /usr/share/kicad/demos/vme-wren/vme-wren.kicad_sch
 * Times are the median of several warm runs. tests/e2e/drag-perf.spec.ts measures the same in the browser.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { computeNetlist, Engine, NetlistCache, pinPoints, type Project, type SheetDoc } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";
import * as core from "@zhinu/core";

const file = process.argv[2] ?? "/usr/share/kicad/demos/vme-wren/vme-wren.kicad_sch";
const dir = dirname(file);
const project: Project = await importKicadSchematic(file.slice(dir.length + 1), async (p) => readFileSync(join(dir, p), "utf8"));
const median = (f: () => unknown, n = 7) => {
  const ts: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = performance.now();
    f();
    ts.push(performance.now() - t);
  }
  return ts.sort((a, b) => a - b)[n >> 1]!.toFixed(1);
};
const sheets = Object.entries(project.sheets) as [string, SheetDoc][];
const parts = sheets.reduce((n, [, d]) => n + d.symbols.length, 0);
sheets.sort((a, b) => b[1].symbols.length - a[1].symbols.length);
const [, doc] = sheets[0]!;
const key = (p: { x: number; y: number }) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`;
const ends = new Map<string, number>();
for (const w of doc.wires) for (const p of [w.a, w.b]) ends.set(key(p), (ends.get(key(p)) ?? 0) + 1);
const part = doc.symbols.filter((s) => !s.libId.startsWith("power:")).sort((a, b) => pinPoints({ ...doc, symbols: [b], sheets: [] }).reduce((k, p) => k + (ends.get(key(p)) ?? 0), 0) - pinPoints({ ...doc, symbols: [a], sheets: [] }).reduce((k, p) => k + (ends.get(key(p)) ?? 0), 0))[0]!;
console.log(`${file.split("/").pop()}: ${sheets.length} pages, ${parts} parts; biggest page ${doc.symbols.length} parts, ${doc.wires.length} wires; dragging ${part.annotations[0]?.reference}`);
computeNetlist(project);
console.log(`computeNetlist (whole design, cold caches each time): ${median(() => computeNetlist(structuredClone(project)), 3)} ms incl. clone; clone alone ${median(() => structuredClone(project), 3)} ms`);
console.log(`computeNetlist (whole design, same objects): ${median(() => computeNetlist(project))} ms`);
let n = 0;
const engine = new Engine(project, { now: () => "2026-12-05T00:00:00Z", newId: () => `00000000-0000-4000-8000-${(++n).toString(16).padStart(12, "0")}` });
const actor = { kind: "human", id: "Ben" } as const;
let dx = 1.27;
console.log(`objects.drag through the engine: ${median(() => { engine.dispatch(actor, { type: "objects.drag", args: { uuids: [part.uuid], delta: { x: dx, y: 0 } } }); dx = -dx; })} ms`);
const after = engine.state;
const cache = new NetlistCache();
computeNetlist(project, cache);
console.log(`computeNetlist after one drag, pages kept in a NetlistCache (only the dragged page rebuilt): ${median(() => { engine.dispatch(actor, { type: "objects.drag", args: { uuids: [part.uuid], delta: { x: dx, y: 0 } } }); dx = -dx; const t = performance.now(); computeNetlist(engine.state, cache); return performance.now() - t; }, 1)} ms (one, incl. the drag); netlist alone: see below`);
let tn: number[] = [];
for (let i = 0; i < 7; i++) {
  engine.dispatch(actor, { type: "objects.drag", args: { uuids: [part.uuid], delta: { x: dx, y: 0 } } });
  dx = -dx;
  const t = performance.now();
  computeNetlist(engine.state, cache);
  tn.push(performance.now() - t);
}
console.log(`  netlist alone, cached pages: ${tn.sort((a, b) => a - b)[3]!.toFixed(1)} ms (median of 7 drags)`);
console.log(`computeNetlist after one drag (one page changed): ${median(() => computeNetlist(after), 1)} ms (first), ${median(() => computeNetlist(after))} ms (again)`);
const prev = (core as Record<string, unknown>)["dragPreview"] as ((d: SheetDoc, ids: Set<string>) => { at(delta: { x: number; y: number }): unknown }) | undefined;
if (prev) {
  const d = engine.state.sheets[sheets[0]![0]]!;
  const ids = new Set([part.uuid]);
  console.log(`dragPreview: plan ${median(() => prev(d, ids))} ms, per pointer move ${median(() => prev(d, ids).at({ x: 2.54, y: 1.27 }), 1)} ms`);
  const plan = prev(d, ids);
  let k = 0;
  console.log(`dragPreview per pointer move (plan kept): ${median(() => plan.at({ x: 1.27 * (++k % 5), y: 1.27 }), 21)} ms`);
}

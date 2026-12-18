/**
 * The drag preview and `objects.drag` give the same wires (e15, D0487): one function (core drag.ts) for both,
 * checked on every KiCad test design (fixtures/kicad) and KiCad's ecc83 demo, for every part and a few
 * offsets. Also: the junction tidy with its point index keeps the dots the per-point scan kept, after each drag.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { computeNetlist, dragPreview, Engine, junctionNeeded, NetlistCache, type Point, type Project, sheetInstances, type SheetDoc } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";

const REPO = join(import.meta.dirname, "../../..");
const DEMOS = process.env.KICAD_DEMOS_DIR ?? "/usr/share/kicad/demos";
const designs = [
  ...readdirSync(join(REPO, "fixtures/kicad")).filter((n) => existsSync(join(REPO, "fixtures/kicad", n, `${n}.kicad_sch`))).map((n) => join(REPO, "fixtures/kicad", n, `${n}.kicad_sch`)),
  ...(existsSync(join(DEMOS, "ecc83/ecc83-pp.kicad_sch")) ? [join(DEMOS, "ecc83/ecc83-pp.kicad_sch")] : []),
];
const load = (file: string): Promise<Project> => importKicadSchematic(basename(file), async (p) => readFileSync(join(dirname(file), p), "utf8"));
const seg = (w: { a: Point; b: Point }) => `${w.a.x},${w.a.y}-${w.b.x},${w.b.y}`;
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

/** The tidy as it was before its point index: junctionNeeded asked at every point. */
function tidyByScan(doc: SheetDoc): void {
  doc.junctions = doc.junctions.filter((j) => junctionNeeded({ ...doc, junctions: doc.junctions.filter((x) => x !== j) }, j));
  for (const w of [...doc.wires, ...(doc.buses ?? [])]) for (const p of [w.a, w.b]) if (junctionNeeded(doc, p)) doc.junctions.push({ x: p.x, y: p.y });
}

describe("drag preview = objects.drag, cached netlist = fresh netlist (e15, D0487)", () => {
  for (const file of designs)
    it(`${file.split("/").pop()}: every part, four offsets`, async () => {
      const project = await load(file);
      let n = 0;
      const engine = new Engine(project, { now: () => "2026-12-05T00:00:00Z", newId: () => `00000000-0000-4000-8000-${(++n).toString(16).padStart(12, "0")}` });
      const ben = { kind: "human", id: "Ben" } as const;
      let checked = 0, followed = 0;
      const cache = new NetlistCache();
      computeNetlist(engine.state, cache);
      for (const [key, doc0] of Object.entries(project.sheets))
        for (const s of doc0.symbols) {
          for (const delta of [{ x: 2.54, y: 0 }, { x: 0, y: -3.81 }, { x: 5.08, y: 7.62 }, { x: -1.27, y: 1.27 }]) {
            const doc = engine.state.sheets[key]!;
            const ids = new Set([s.uuid]);
            const prev = dragPreview(doc, ids).at(delta);
            followed += prev.wires.length;
            // What the drop must leave: the other wires as they were, the preview's wires instead of the followers.
            const pv = dragPreview(doc, ids);
            const want = [...doc.wires.filter((w) => !pv.followers.has(w.uuid!)), ...prev.wires].filter((w) => !(w.a.x === w.b.x && w.a.y === w.b.y)).map(seg).sort(); // zero-length wires go
            const wantBuses = [...(doc.buses ?? []).filter((w) => !pv.followers.has(w.uuid!)).map(seg), ...prev.buses.map(seg)].sort();
            engine.dispatch(ben, { type: "objects.drag", args: { uuids: [s.uuid], delta } });
            const after = engine.state.sheets[key]!;
            expect(after.wires.map(seg).sort(), `${s.fields["Reference"]} by ${delta.x},${delta.y}`).toEqual(want);
            expect((after.buses ?? []).map(seg).sort()).toEqual(wantBuses);
            // The part went where the preview drew it.
            const moved = after.symbols.find((x) => x.uuid === s.uuid)!;
            expect(moved.at).toEqual({ x: r4(doc.symbols.find((x) => x.uuid === s.uuid)!.at.x + delta.x), y: r4(doc.symbols.find((x) => x.uuid === s.uuid)!.at.y + delta.y) });
            // The dots: as the per-point scan would have tidied them.
            const scan = structuredClone(after) as SheetDoc;
            tidyByScan(scan);
            expect(after.junctions).toEqual(scan.junctions);
            // Connectivity near the edit: with the cache only the dragged page is rebuilt; the same nets as from scratch.
            expect(computeNetlist(engine.state, cache)).toEqual(computeNetlist(engine.state));
            engine.undo(ben);
            expect(computeNetlist(engine.state, cache)).toEqual(computeNetlist(engine.state));
            checked++;
          }
        }
      expect(checked).toBeGreaterThan(0);
      // The cache keeps only what the newest netlist used: one graph per instance of each page, after a bus
      // alias change (every page's key changes) too.
      const sized = (p: Project) => {
        for (const [k, doc] of Object.entries(p.sheets)) expect(cache.graphs.get(doc)?.size ?? 0, k).toBe(sheetInstances(p).filter((i) => i.file === k).length);
      };
      sized(engine.state);
      const aliased: Project = { ...engine.state, sheets: Object.fromEntries(Object.entries(engine.state.sheets).map(([k, d], i) => [k, i ? d : { ...d, busAliases: { ...(d.busAliases ?? {}), ZZTEST: ["A", "B"] } }])) };
      computeNetlist(aliased, cache);
      sized(aliased);
      if (file.includes("rc_filter") || file.includes("ecc83")) expect(followed).toBeGreaterThan(0);
    });
});

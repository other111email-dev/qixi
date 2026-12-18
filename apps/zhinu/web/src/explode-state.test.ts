/** Explode is one on/off per box and is inherited when you descend (D0187). */
import type { Project, SheetDoc } from "@zhinu/core";
import { buildScene } from "@zhinu/render";
import { describe, expect, it } from "vitest";
import { explodeSpecFor, isExploded, levelsOn, setExploded, toggleExploded } from "./explode-state.ts";

const sheet = (file: string, uuid: string, sheets: SheetDoc["sheets"] = []): SheetDoc =>
  ({ file, uuid, libSymbols: {}, symbols: [], wires: [{ a: { x: 10, y: 10 }, b: { x: 110, y: 10 }, uuid: `w-${uuid}` }], junctions: [], noConnects: [], labels: [], sheets, buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } }) as SheetDoc;
const box = (uuid: string, file: string) => ({ uuid, name: uuid.toUpperCase(), file, at: { x: 50, y: 50 }, size: { x: 60, y: 40 }, pins: [] }) as unknown as SheetDoc["sheets"][number];

/** root ⊃ box B ⊃ box C ⊃ box D: the deep-hierarchy shape Ben tried ("Module B"). */
const design = (): Project =>
  ({
    schemaVersion: 30, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: {
      "r.kicad_sch": sheet("r.kicad_sch", "root", [box("b", "b.kicad_sch")]),
      "b.kicad_sch": sheet("b.kicad_sch", "bb", [box("c", "c.kicad_sch")]),
      "c.kicad_sch": sheet("c.kicad_sch", "cc", [box("d", "d.kicad_sch")]),
      "d.kicad_sch": sheet("d.kicad_sch", "dd"),
    },
  }) as unknown as Project;
const shown = (p: Project, path: string, state: Parameters<typeof explodeSpecFor>[0]) =>
  (buildScene(p, path, explodeSpecFor(state, path)).exploded ?? []).map((e) => e.path).sort();

describe("explode state (D0187)", () => {
  it("a box explodes if it or any box above it is on; the nearest entry wins", () => {
    let s = setExploded({}, ["/root/b"], true);
    expect(isExploded(s, "/root/b")).toBe(true);
    expect(isExploded(s, "/root/b/c/d")).toBe(true);
    expect(isExploded(s, "/root")).toBe(false);
    expect(isExploded(s, "/root/bx")).toBe(false); // a prefix of the name, not a box above it
    s = toggleExploded(s, "/root/b/c");
    expect(isExploded(s, "/root/b/c")).toBe(false);
    expect(isExploded(s, "/root/b/c/d")).toBe(false);
    expect(isExploded(s, "/root/b")).toBe(true);
  });

  it("turning a box on or off clears what was set inside it: always all levels", () => {
    const s = toggleExploded(setExploded(setExploded({}, ["/root/b"], true), ["/root/b/c"], false), "/root/b");
    expect(s).toEqual({ "/root/b": false });
    expect(toggleExploded(s, "/root/b")).toEqual({ "/root/b": true });
  });

  it("explode Module B, descend into it: its children are exploded; back up, B still is", () => {
    const p = design();
    const s = toggleExploded({}, "/root/b");
    expect(shown(p, "/root", s)).toEqual(["/root/b", "/root/b/c", "/root/b/c/d"]);
    expect(shown(p, "/root/b", s)).toEqual(["/root/b/c", "/root/b/c/d"]);
    expect(shown(p, "/root/b/c", s)).toEqual(["/root/b/c/d"]);
    // Collapse C from inside B: going back up, B is exploded and C, inside it, is closed.
    const t = toggleExploded(s, "/root/b/c");
    expect(shown(p, "/root/b", t)).toEqual([]);
    expect(shown(p, "/root", t)).toEqual(["/root/b"]);
    // Collapse B: nothing.
    expect(shown(p, "/root", toggleExploded(t, "/root/b"))).toEqual([]);
  });

  it("sheetBoxes say how far each box is open, for the right-click label", () => {
    const p = design();
    const boxes = buildScene(p, "/root", explodeSpecFor(toggleExploded({}, "/root/b"), "/root")).sheetBoxes!;
    expect(boxes.every((b) => b.levels > 0)).toBe(true);
  });

  it("agents' levels: any number above 0, \"all\" or none means on; 0 means off", () => {
    expect([undefined, "all", 1, 3, 0].map((l) => levelsOn(l as never))).toEqual([true, true, true, true, false]);
  });
});

import { describe, expect, it } from "vitest";
import type { Patch } from "immer";
import { isLean, leanPatches, leanProject, shareLibSymbols, unshareLibSymbols } from "./lean.ts";
import type { Project, SheetDoc } from "./model.ts";

const sheet = (file: string, kicad: boolean): SheetDoc => ({
  file, uuid: file, libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], notes: [], paper: { x: 297, y: 210 }, busAliases: {},
  ...(kicad ? { kicad: { head: ["(version 1)"], libSymbols: { "Device:R": "(symbol …)" }, items: { u1: "(symbol …)" }, passthrough: [] } } : {}),
});
const project = (): Project => ({
  schemaVersion: 30, name: "t", rootFile: "a.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
  sheets: { "a.kicad_sch": sheet("a.kicad_sch", true), "b.kicad_sch": sheet("b.kicad_sch", false) },
} as Project);

describe("lean project (D0204)", () => {
  it("drops only the sheets' KiCad text and shares the rest", () => {
    const p = project();
    const l = leanProject(p);
    expect(isLean(l)).toBe(true);
    expect(isLean(p)).toBe(false);
    expect(l.sheets["b.kicad_sch"]).toBe(p.sheets["b.kicad_sch"]);
    expect(l.sheets["a.kicad_sch"]!.symbols).toBe(p.sheets["a.kicad_sch"]!.symbols);
    expect(leanProject(l)).toBe(l);
  });
  it("drops patches into a kicad block and leans whole-sheet and whole-project values", () => {
    const p = project();
    const ps: Patch[] = [
      { op: "add", path: ["sheets", "a.kicad_sch", "kicad", "libSymbols", "Device:C"], value: "(symbol C)" },
      { op: "replace", path: ["sheets", "a.kicad_sch", "kicad"], value: p.sheets["a.kicad_sch"]!.kicad },
      { op: "add", path: ["sheets", "c.kicad_sch"], value: sheet("c.kicad_sch", true) },
      { op: "replace", path: ["sheets"], value: p.sheets },
      { op: "replace", path: [], value: p },
      { op: "replace", path: ["name"], value: "u" },
    ];
    const out = leanPatches(ps);
    expect(out.map((x) => x.path.join("/"))).toEqual(["sheets/c.kicad_sch", "sheets", "", "name"]);
    expect(out[0]!.value.kicad).toBeUndefined();
    expect(isLean({ ...p, sheets: out[1]!.value })).toBe(true);
    expect(isLean(out[2]!.value)).toBe(true);
    expect(out[3]).toBe(ps[5]);
    const plain: Patch[] = [{ op: "replace", path: ["name"], value: "x" }];
    expect(leanPatches(plain)).toBe(plain);
  });

  it("library symbols shared once and put back; a symbol that differs under the same id stays in its sheet (batch-6 B)", () => {
    const r = { name: "R", pins: [] } as never, r2 = { name: "R", pins: [{ number: "1" }] } as never, c = { name: "C", pins: [] } as never;
    const p = { name: "x", sheets: { "a.kicad_sch": { file: "a.kicad_sch", libSymbols: { "Device:R": r, "Device:C": c } }, "b.kicad_sch": { file: "b.kicad_sch", libSymbols: { "Device:R": JSON.parse(JSON.stringify(r)) } }, "c.kicad_sch": { file: "c.kicad_sch", libSymbols: { "Device:R": r2 } } } } as unknown as Project;
    const s = shareLibSymbols(p);
    expect(s.libSymbols.symbols).toEqual({ "Device:R": r, "Device:C": c });
    expect(s.libSymbols.sheets).toEqual({ "a.kicad_sch": ["Device:R", "Device:C"], "b.kicad_sch": ["Device:R"], "c.kicad_sch": [] });
    expect(s.project.sheets["c.kicad_sch"]!.libSymbols).toEqual({ "Device:R": r2 });
    expect(shareLibSymbols(p)).toBe(s); // cached per project
    const back = unshareLibSymbols(s.project, s.libSymbols);
    expect(back).toEqual(p);
    expect(back.sheets["b.kicad_sch"]!.libSymbols["Device:R"]).toBe(r); // the shared object, not a copy
  });
});

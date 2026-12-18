/** The KiCad export writes a starter board from the board sketch, never over an existing board (D0085). */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_LAYOUT_SETTINGS, type Project, rectPoints } from "@zhinu/core";
import { kicadDruWithRules, kicadProWithRules } from "@zhinu/kicad-io";
import { afterAll, describe, expect, it } from "vitest";
import { writeLayoutRules, writeStarterBoard } from "./export.ts";

const project = (mmPerUnit?: number): Project =>
  ({
    schemaVersion: 30, name: "t", rootFile: "demo.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {},
    sheets: { "demo.kicad_sch": { file: "demo.kicad_sch", uuid: "R", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
    sketches: { k: { id: "k", name: "rough board", kind: "board", strokes: [], ...(mmPerUnit ? { mmPerUnit } : {}), shapes: [{ id: "o", kind: "outline", points: rectPoints({ x: 0, y: 0, w: 80, h: 40 }), strokes: [], source: "typed" }] } },
  }) as Project;

const dirs: string[] = [];
const fresh = () => {
  const d = mkdtempSync(join(tmpdir(), "zhinu-export-"));
  dirs.push(d);
  return d;
};
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe("starter board in the KiCad export (D0085)", () => {
  it("writes <name>.kicad_pcb from a scaled board sketch", () => {
    const out = fresh();
    const r = writeStarterBoard(project(0.5), out)!;
    expect(r).toMatchObject({ file: "demo.kicad_pcb", written: true });
    expect(readFileSync(join(out, "demo.kicad_pcb"), "utf8")).toMatch(/^\(kicad_pcb/);
  });

  it("never overwrites a board, and says so", () => {
    const out = fresh();
    writeFileSync(join(out, "demo.kicad_pcb"), "mine");
    expect(writeStarterBoard(project(0.5), out)).toMatchObject({ written: false, message: expect.stringMatching(/already has a board/) });
    expect(readFileSync(join(out, "demo.kicad_pcb"), "utf8")).toBe("mine");
    expect(writeStarterBoard(project(0.5), fresh(), { hasBoard: true })).toMatchObject({ written: false, message: expect.stringMatching(/design already has a board/) });
  });

  it("asks for a scale first; nothing without a board sketch", () => {
    expect(writeStarterBoard(project(), fresh())).toMatchObject({ written: false, message: expect.stringMatching(/scale/) });
    expect(writeStarterBoard({ ...project(), sketches: {} }, fresh())).toBeUndefined();
  });
});

describe("layout rules in the KiCad export (D0093)", () => {
  it("writes the rules from knowledge into the project and rules files, keeping the person's own", () => {
    const out = fresh();
    writeFileSync(join(out, "demo.kicad_pro"), JSON.stringify({ meta: { filename: "demo.kicad_pro", version: 3 }, net_settings: { classes: [{ name: "Default", priority: 2147483647, clearance: 0.2 }, { name: "Mine", priority: 1 }] } }));
    writeFileSync(join(out, "demo.kicad_dru"), "(version 1)\n(rule mine (constraint clearance (min 0.3mm)))\n");
    const p = project();
    p.knowledge = { f: { uuid: "f", target: { type: "net", name: "VIN" }, kind: "expected", text: "2 A in", expected: { quantity: "current", unit: "A", max: 2, method: "estimated" }, sources: [], basis: "x", because: [], reconfirmed: [] } };
    // VIN isn't a net of this empty design, so: nothing derived; files stay the person's (plus an exact Default).
    let r = writeLayoutRules(p, out);
    expect(r.active).toBe(0);
    expect(JSON.parse(readFileSync(join(out, "demo.kicad_pro"), "utf8")).net_settings.classes.map((c: { name: string }) => c.name)).toEqual(["Default", "Mine"]);
    // With a rule: a Zhinu class and a marked block in the rules file.
    const set = { settings: { ...DEFAULT_LAYOUT_SETTINGS }, skipped: [], rules: [{ id: "current:2 A", kind: "current" as const, nets: ["VIN"], netclass: "Zhinu-2A", summary: "VIN: tracks ≥ 0.80 mm (2 A)", why: "", values: { trackWidth: 0.8 }, facts: [], warnings: [], active: true, level: "unverified" as const }] };
    writeFileSync(join(out, "demo.kicad_pro"), kicadProWithRules(readFileSync(join(out, "demo.kicad_pro"), "utf8"), set, "demo.kicad_pro"));
    writeFileSync(join(out, "demo.kicad_dru"), kicadDruWithRules(readFileSync(join(out, "demo.kicad_dru"), "utf8"), set)!);
    r = writeLayoutRules(p, out); // a later export without the rule takes ours out again
    expect(JSON.parse(readFileSync(join(out, "demo.kicad_pro"), "utf8")).net_settings.classes.map((c: { name: string }) => c.name)).toEqual(["Default", "Mine"]);
    const dru = readFileSync(join(out, "demo.kicad_dru"), "utf8");
    expect(dru).toContain("(rule mine");
    expect(dru).not.toContain("Zhinu");
  });
});

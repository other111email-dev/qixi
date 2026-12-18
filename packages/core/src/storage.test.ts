import { describe, expect, it } from "vitest";
import { Engine, markImported } from "./engine.ts";
import { batchTransactions } from "./history.ts";
import { type Project, SCHEMA_VERSION } from "./model.ts";
import { FormatError, loadProject, saveProject, saveProjectV24, sheetPaths } from "./storage.ts";

const ben = { kind: "human", id: "Ben" } as const;
const project = (): Project => ({
  schemaVersion: 30, name: "t", rootFile: "root.kicad_sch", warnings: ["w"], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
  sheets: {
    "root.kicad_sch": { file: "root.kicad_sch", uuid: "root", libSymbols: {}, symbols: [], wires: [{ uuid: "w1", a: { x: 0, y: 0 }, b: { x: 1, y: 0 } }], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } },
    "sub/child.kicad_sch": { file: "sub/child.kicad_sch", uuid: "c", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } },
  },
});

describe("native storage", () => {
  it("round-trips project, provenance and history", () => {
    let n = 0;
    const e = new Engine(markImported(project(), ben, "t0", "root.kicad_sch"), { now: () => "t1", newId: () => `id${++n}` });
    e.dispatch(ben, { type: "label.add", args: { sheet: "root.kicad_sch", kind: "local", text: "A", at: { x: 0, y: 0 } } });
    const files = saveProject(e.state, batchTransactions(e.log, e.state, 1));
    // v25 (D0482): one schematic.jsonl, history by month (an undated "t1" goes in 0000-00).
    expect(Object.keys(files).sort()).toEqual(["history/0000-00.jsonl", "schematic.jsonl"]);
    const { project: back, history } = loadProject(files);
    expect(back).toEqual(e.state);
    expect(history).toEqual([{ id: expect.stringMatching(/^t1-[0-9a-z]{4}$/), batch: 1, from: "t1", to: "t1", actor: ben, changes: [{ text: "added local label A" }] }]);
    expect(saveProject(back, history)).toEqual(files);
  });

  it("sheetPaths gives project.json's sheet paths without saving (D0197)", () => {
    const p = { ...project(), sheets: { ...project().sheets, "sub_child.kicad_sch": project().sheets["sub/child.kicad_sch"]! } };
    expect(sheetPaths(p)).toEqual((JSON.parse(saveProjectV24(p)["project.json"]!) as { sheets: Record<string, string> }).sheets);
    expect(Object.values(sheetPaths(p))).toContain("sheets/sub_child_2.json");
  });

  it("writes identical output for identical input (stable for git)", () => {
    expect(saveProject(project())).toEqual(saveProject(JSON.parse(JSON.stringify(project())) as Project));
  });

  it("refuses files from a newer format version", () => {
    const files = saveProject(project());
    files["schematic.jsonl"] = files["schematic.jsonl"]!.replace(`"schemaVersion":${SCHEMA_VERSION}`, `"schemaVersion":${SCHEMA_VERSION + 1}`);
    expect(() => loadProject(files)).toThrow(FormatError);
    const old = saveProjectV24(project());
    old["project.json"] = old["project.json"]!.replace(`"schemaVersion": ${SCHEMA_VERSION}`, `"schemaVersion": ${SCHEMA_VERSION + 1}`);
    expect(() => loadProject(old)).toThrow(FormatError);
  });

  it("migrates v0 saves: symbols get fieldsAutoplaced = false (D0048)", () => {
    const p = project();
    p.sheets["root.kicad_sch"]!.symbols.push({ uuid: "r1", libId: "Device:R", at: { x: 0, y: 0 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: {}, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: true, annotations: [] });
    const files = saveProjectV24(p, [], 7);
    files["project.json"] = files["project.json"]!.replace('"schemaVersion": 7', '"schemaVersion": 0');
    files["sheets/root.json"] = files["sheets/root.json"]!.replace(/\s*"fieldsAutoplaced": true,/, "");
    expect(files["sheets/root.json"]).not.toContain("fieldsAutoplaced");
    const back = loadProject(files).project;
    expect(back.schemaVersion).toBe(SCHEMA_VERSION); // v0 → v1 → … → latest
    expect(back.sheets["root.kicad_sch"]!.symbols[0]!.fieldsAutoplaced).toBe(false);
  });

  it("migrates pre-bus saves (v7): KiCad bus entries and bus wires move from passthrough text into the model (D0089)", () => {
    const p = project();
    const doc = p.sheets["root.kicad_sch"]!;
    doc.buses.push({ uuid: "b1", a: { x: 0, y: 0 }, b: { x: 10, y: 0 } });
    const busText = '(bus\n\t(pts\n\t\t(xy 0 0) (xy 10 0)\n\t)\n\t(uuid "b1")\n)';
    const entryText = '(bus_entry\n\t(at 2.54 0)\n\t(size 2.54 2.54)\n\t(stroke (width 0) (type default))\n\t(uuid "e1")\n)';
    doc.kicad = { head: [], libSymbols: {}, items: {}, passthrough: [busText, entryText, '(bus_alias "X" (members "A" "B"))'] };
    const files = saveProjectV24(p);
    // The last version before buses were modelled (v7; v6 on the buses branch before it was merged).
    files["project.json"] = files["project.json"]!.replace(`"schemaVersion": ${SCHEMA_VERSION}`, '"schemaVersion": 7');
    const sheet = JSON.parse(files["sheets/root.json"]!) as Record<string, unknown>;
    delete sheet["busEntries"];
    files["sheets/root.json"] = JSON.stringify(sheet);
    const back = loadProject(files).project.sheets["root.kicad_sch"]!;
    expect(back.busEntries).toEqual([{ uuid: "e1", at: { x: 2.54, y: 0 }, size: { x: 2.54, y: 2.54 } }]);
    expect(back.kicad!.passthrough).toEqual(['(bus_alias "X" (members "A" "B"))']);
    expect(back.kicad!.items).toEqual({ b1: busText, e1: entryText });
  });

  it("reports which file is broken", () => {
    const files = saveProjectV24(project());
    files["sheets/root.json"] = "{ not json";
    expect(() => loadProject(files)).toThrow(/sheets\/root.json/);
    const v25 = saveProject(project());
    v25["schematic.jsonl"] = v25["schematic.jsonl"]!.replace(/\n\{"id"/, '\n{ not json');
    expect(() => loadProject(v25)).toThrow(/schematic.jsonl line 2/);
  });
});

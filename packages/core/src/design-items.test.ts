/** Items (D0298) rows from batch 14 items 15 and 26 (D0337, D0338): Board / Start a board, DRC and LVS, outputs that open their views; the nets table. */
import { describe, expect, it } from "vitest";
import type { NetlistResult } from "./connectivity.ts";
import { designItems, DESIGN_ITEMS_VERSION, fabKinds, type ItemEntry, itemsText } from "./design-items.ts";
import { type Project, SCHEMA_VERSION, type SymbolInstance } from "./model.ts";
import { netsTable } from "./table.ts";

const sym = (uuid: string, ref: string, value: string): SymbolInstance => ({
  uuid, libId: "Device:R", at: { x: 0, y: 0 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1,
  fields: { Reference: ref, Value: value, Footprint: "R_0603", Datasheet: "~" }, fieldStyles: {},
  inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: ref, unit: 1 }],
});
const project = (): Project => ({
  schemaVersion: SCHEMA_VERSION, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
  sheets: {
    "r.kicad_sch": {
      file: "r.kicad_sch", uuid: "root", libSymbols: {}, wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
      symbols: [sym("u1", "R1", "10k"), sym("u2", "R2", "10k")],
    } as Project["sheets"][string],
  },
});
const entry = (e: ItemEntry[], k: string) => e.find((x) => x.key === k);

describe("Items: the board (batch 14 item 15)", () => {
  it("a design with a board shows Board with its technology, and DRC / LVS beside ERC (not run until run)", () => {
    const i = designItems(project(), { id: "my/amp", label: "amp", layout: { kind: "pcb", technology: "JLC 2-layer", file: "layout/layout.json" }, checks: { drc: null, lvs: null } });
    expect(i.version).toBe(DESIGN_ITEMS_VERSION);
    expect(entry(i.entries, "layout")).toMatchObject({ label: "Layout", note: "JLC 2-layer", open: { kind: "board" }, files: "layout/layout.json" });
    const checks = entry(i.entries, "checks")!.children!;
    expect(checks.map((c) => `${c.label} ${c.badge}`)).toEqual(expect.arrayContaining(["DRC not run", "LVS not run"]));
    expect(checks[0]!.label).toBe("ERC");
    expect(checks.find((c) => c.label === "DRC")!.open).toEqual({ kind: "drc" });
  });
  it("kept layout measurements are listed under the layout, an agent's marked AI (e11, D0495)", () => {
    const i = designItems(project(), { id: "my/amp", label: "amp", layout: { kind: "pcb", technology: "JLC 2-layer" }, measurements: [{ id: "m1", name: "Measurement 1" }, { id: "m2", name: "R1 to C3", ai: true }] });
    const group = entry(i.entries, "layout")!.children![0]!;
    expect(group).toMatchObject({ label: "Measurements", badge: "2" });
    expect(group.children!.map((r) => [r.label, r.note, r.open])).toEqual([["Measurement 1", undefined, { kind: "measurement", id: "m1" }], ["R1 to C3", "AI", { kind: "measurement", id: "m2" }]]);
    expect(entry(designItems(project(), { id: "my/amp", label: "amp", layout: { kind: "pcb", technology: "x" } }).entries, "layout")!.children).toBeUndefined();
  });
  it("run checks show their counts", () => {
    const i = designItems(project(), { id: "my/amp", label: "amp", layout: { kind: "pcb", technology: "2-layer" }, checks: { drc: 3, lvs: 0 } });
    const checks = entry(i.entries, "checks")!.children!;
    expect(checks.find((c) => c.label === "DRC")).toMatchObject({ badge: "3", tone: "warn" });
    expect(checks.find((c) => c.label === "LVS")).toMatchObject({ badge: "✓", tone: "good" });
    expect(entry(i.entries, "checks")!.tone).toBe("warn");
  });
  it("a design without a board offers Start a board…", () => {
    const i = designItems(project(), { id: "my/amp", label: "amp" });
    expect(entry(i.entries, "layout")).toMatchObject({ label: "Start a layout…", open: { kind: "startBoard" } });
    expect(entry(i.entries, "checks")!.children!.map((c) => c.label)).toEqual(["ERC"]);
  });
});

describe("Items: outputs open their views (batch 14 item 26)", () => {
  const files = [
    "exports/bom.csv", "netlist.json", "exports/kicad/amp.kicad_pro", "exports/kicad/amp.kicad_sch",
    "exports/jlc/amp-gerbers.zip", "exports/jlc/amp-BOM-JLC.csv", "exports/jlc/amp-CPL-JLC.csv", "exports/jlc/amp-JLC-README.txt",
    "exports/fab/amp-F_Cu.gbr", "exports/fab/amp-B_Cu.gbr", "exports/fab/amp-Edge_Cuts.gbr", "exports/fab/amp-PTH.drl",
  ];
  const outs = () => entry(designItems(project(), { id: "my/amp", label: "amp", files }).entries, "outputs")!.children!;
  const row = (label: string) => outs().find((r) => r.label === label)!;
  it("BOM → the BOM table, Netlist → the nets table, KiCad → open in KiCad; each keeps its file for Show the file", () => {
    expect(row("BOM")).toMatchObject({ open: { kind: "bom" }, files: "exports/bom.csv" });
    expect(row("Netlist")).toMatchObject({ open: { kind: "netlist" }, files: "netlist.json" });
    expect(row("KiCad project")).toMatchObject({ open: { kind: "kicad", path: "exports/kicad" } });
  });
  it("fab folders → the fab view, with their files by kind", () => {
    expect(row("Fab files (JLC)")).toMatchObject({ open: { kind: "fab", path: "exports/jlc" }, note: "Gerbers · BOM · Placement" }); // the gerbers zip counts as Gerbers
    const fab = row("Fab files");
    expect(fab).toMatchObject({ open: { kind: "fab", path: "exports/fab" }, note: "Gerbers 3 · Drill" });
    expect(fab.children!.map((c) => c.label)).toEqual(["Gerbers", "Drill"]);
    expect(fab.children![1]!.files).toBe("exports/fab/amp-PTH.drl");
  });
  it("fabKinds sorts KiCad's and JLC's names", () => {
    expect(fabKinds(["a.gtl", "a.gbl", "a.drl", "a-NPTH.drl", "b-pos.csv", "bom.csv", "x.txt"])).toEqual([
      { label: "Gerbers", files: ["a.gtl", "a.gbl"] },
      { label: "Drill", files: ["a.drl", "a-NPTH.drl"] },
      { label: "BOM", files: ["bom.csv"] },
      { label: "Placement", files: ["b-pos.csv"] },
    ]);
  });
});

describe("the nets table (batch 14 item 26)", () => {
  it("one row per net with its pins in order, power nets marked, single-pin nets flagged", () => {
    const nl = {
      nets: [
        { name: "VIN", power: false, nodes: [{ ref: "R2", pin: "1", pinName: "~", pinType: "passive" }, { ref: "R1", pin: "2", pinName: "~", pinType: "passive" }] },
        { name: "GND", power: true, nodes: [{ ref: "U1", pin: "4", pinName: "V-", pinType: "power_in" }, { ref: "R10", pin: "1", pinName: "~", pinType: "passive" }] },
        { name: "Net-(R3-Pad1)", power: false, nodes: [{ ref: "R3", pin: "1", pinName: "~", pinType: "passive" }] },
      ],
    } as unknown as NetlistResult;
    const t = netsTable(nl);
    expect(t.kind).toBe("nets");
    expect(t.rows.map((r) => r.cells["Connects"])).toEqual(["R1.2, R2.1", "R10.1, U1.4 (V-)", "R3.1"]);
    expect(t.rows[1]!.cells["Power"]).toBe("power");
    expect(t.rows[0]!.anchors).toEqual([{ type: "net", name: "VIN" }]);
    expect(t.rows[2]!.tone).toBe("bad");
  });
});

describe("Items: BOM, Interconnect, Faults (batch 23 item 4, D0440)", () => {
  const keys = (i: ReturnType<typeof designItems>) => i.entries.map((e) => e.key);
  it("Parts is called BOM and opens the BOM table", () => {
    expect(entry(designItems(project(), { id: "my/amp", label: "amp" }).entries, "parts")).toMatchObject({ label: "BOM & configs", badge: "2", open: { kind: "bom" } });
  });
  it("no Interconnect or Faults without their add-ons", () => {
    const k = keys(designItems(project(), { id: "my/amp", label: "amp" }));
    expect(k).not.toContain("interconnect");
    expect(k).not.toContain("faults");
  });
  it("Interconnect only when the design places boards or cables (system add-on on)", () => {
    expect(keys(designItems(project(), { id: "my/amp", label: "amp", interconnect: true }))).not.toContain("interconnect");
    const p = project();
    const s = p.sheets["r.kicad_sch"]!;
    s.symbols.push({ ...sym("b1", "A1", "Main board"), fields: { ...sym("b1", "A1", "Main board").fields, Zhinu_Item: "projects/x/main" } });
    const i = designItems(p, { id: "my/amp", label: "amp", interconnect: true });
    expect(entry(i.entries, "interconnect")).toMatchObject({ label: "Interconnect", badge: "1 part", open: { kind: "interconnect" } });
    expect(keys(i).indexOf("interconnect")).toBe(keys(i).indexOf("parts") + 1);
  });
  it("Faults right after Checks: not generated, its rows, or how many are stale", () => {
    const none = designItems(project(), { id: "my/amp", label: "amp", faults: null });
    expect(entry(none.entries, "faults")).toMatchObject({ label: "Faults", badge: "not generated", open: { kind: "faults" } });
    expect(keys(none).indexOf("faults")).toBe(keys(none).indexOf("checks") + 1);
    expect(entry(designItems(project(), { id: "my/amp", label: "amp", faults: { rows: 40, stale: 0 } }).entries, "faults")).toMatchObject({ badge: "40" });
    expect(entry(designItems(project(), { id: "my/amp", label: "amp", faults: { rows: 400, stale: 188 } }).entries, "faults")).toMatchObject({ badge: "188 stale", tone: "warn", note: "400 rows" });
  });
});

describe("Workspace tree (batch 25 c15 and c1, D0453)", () => {
  // root places Board_A (a.kicad_sch) and Board_B (a.kicad_sch again, reused); a.kicad_sch places RC_A (rc.kicad_sch).
  const deep = (): Project => {
    const p = project();
    const doc = (file: string, uuid: string, sheets: Project["sheets"][string]["sheets"]) => ({ ...p.sheets["r.kicad_sch"]!, file, uuid, symbols: [], sheets });
    const box = (uuid: string, name: string, file: string) => ({ uuid, name, file, pins: [], at: { x: 0, y: 0 }, size: { x: 10, y: 10 } });
    p.sheets["r.kicad_sch"]!.sheets = [box("sa", "Board_A", "a.kicad_sch"), box("sb", "Board_B", "a.kicad_sch")];
    p.sheets["a.kicad_sch"] = doc("a.kicad_sch", "a", [box("rc", "RC_A", "rc.kicad_sch")]);
    p.sheets["rc.kicad_sch"] = doc("rc.kicad_sch", "rc", []);
    return p;
  };
  it("sheets nest under the sheet that places them, folded below the first level, each with its full path on hover", () => {
    const i = designItems(deep(), { id: "my/deep", label: "deep hierarchy demo" });
    expect(i.version).toBe(8);
    const sch = entry(i.entries, "schematic")!;
    // Page numbers in hierarchy order (D0469); the top page is a row of its own.
    expect(sch.children!.map((c) => c.label)).toEqual(["page 1 · top", "page 2 · Board_A", "page 4 · Board_B"]);
    expect(sch.badge).toBe("5 pages");
    const a = sch.children![1]!;
    expect(a).toMatchObject({ hint: "Sheet · deep hierarchy demo / Board_A · page 2", open: { kind: "sheet", path: "/root/sa" } });
    expect(a.folded).toBe(false); // the first level is unfolded (the panel folds nested rows otherwise)
    expect(a.children!.map((c) => c.hint)).toEqual(["Sheet · deep hierarchy demo / Board_A / RC_A · page 3"]);
    // The reused sheet: the same name, told apart by where it sits and its path.
    expect(sch.children![2]!.children![0]).toMatchObject({ label: "page 5 · RC_A", hint: "Sheet · deep hierarchy demo / Board_B / RC_A · page 5", open: { kind: "sheet", path: "/root/sb/rc" } });
    // The agent's words nest the same rows, with the path.
    const text = itemsText(i);
    expect(text).toMatch(/\n {4}- page 4 · Board_B · deep hierarchy demo \/ Board_B · page 4\n {8}- page 5 · RC_A · deep hierarchy demo \/ Board_B \/ RC_A · page 5\n/);
  });
  it("rows deeper than the first level start folded", () => {
    const p = deep();
    p.sheets["rc.kicad_sch"]!.sheets = [{ uuid: "x", name: "Leaf", file: "leaf.kicad_sch", pins: [], at: { x: 0, y: 0 }, size: { x: 1, y: 1 } }];
    p.sheets["leaf.kicad_sch"] = { ...p.sheets["rc.kicad_sch"]!, file: "leaf.kicad_sch", uuid: "leaf", sheets: [] };
    const rc = entry(designItems(p, { id: "my/deep", label: "deep" }).entries, "schematic")!.children![1]!.children![0]!;
    expect(rc).toMatchObject({ label: "page 3 · RC_A", folded: true });
  });
  it("a system's placed boards show with their designators and open their cell", () => {
    const p = project();
    const s = p.sheets["r.kicad_sch"]!;
    s.symbols.push({ ...sym("b1", "A1", "Main board"), fields: { ...sym("b1", "A1", "Main board").fields, Zhinu_Item: "projects/robot/mainboard/hardware" } });
    const i = designItems(p, { id: "my/robot", label: "robot", designs: [{ id: "my/mainboard", label: "mainboard", kind: "pcb", names: ["mainboard"] }] });
    expect(entry(i.entries, "schematic")!.children).toEqual([expect.objectContaining({ label: "A1 Main board", open: { kind: "design", id: "my/mainboard" }, hint: expect.stringMatching(/^Board · part A1 of robot/) })]);
  });
  it("a placed board naming its v6 design folder (views/schematic) opens its cell too (Qixi Q0008)", () => {
    const p = project();
    const s = p.sheets["r.kicad_sch"]!;
    s.symbols.push({ ...sym("b1", "A1", "A1"), fields: { ...sym("b1", "A1", "A1").fields, Value: "A1", Zhinu_Item: "projects/robot/mainboard/views/schematic" } });
    const i = designItems(p, { id: "my/robot", label: "robot", designs: [{ id: "my/mainboard", label: "mainboard", kind: "pcb", names: ["mainboard"] }] });
    expect(entry(i.entries, "schematic")!.children).toEqual([expect.objectContaining({ label: "A1 mainboard", open: { kind: "design", id: "my/mainboard" } })]);
  });
  it("Whiteboards: the cell's boards (no New whiteboard: Add a view… makes one, Q0031), before Outputs; the whiteboard view once it has one", () => {
    const p = project();
    p.sketches = { w1: { id: "w1", name: "Ideas", shapes: [] } as never, w2: { id: "w2", name: "Board shape", board: true, shapes: [] } as never };
    const i = designItems(p, { id: "my/amp", label: "amp", files: ["exports/bom.csv"] });
    const wb = entry(i.entries, "whiteboards")!;
    expect(wb).toMatchObject({ label: "Whiteboards", badge: "2", open: { kind: "whiteboard" } });
    expect(wb.children!.map((c) => `${c.label}|${c.note ?? ""}`)).toEqual(["Board shape|the layout's", "Ideas|"]);
    expect(wb.children![1]!.open).toEqual({ kind: "whiteboard", id: "w1" });
    const k = i.entries.map((e) => e.key);
    expect(k.indexOf("whiteboards")).toBe(k.indexOf("outputs") - 1);
    expect(i.views).toContain("whiteboard");
    // None yet: no board, no whiteboard view (never made by opening, Q0031).
    const none = designItems(project(), { id: "my/amp", label: "amp" });
    expect(entry(none.entries, "whiteboards")!.children).toEqual([]);
    expect(none.views ?? []).not.toContain("whiteboard");
  });
});

describe("Simulations count runs in the one run shape (Qixi Q0016, batch 31 review fix 8)", () => {
  it("counts each run folder of a test once, however many points", () => {
    const p = { ...project(), sims: { tran: { uuid: "t", name: "tran", text: ".tran 1u 1m", author: "human" as const }, ac: { uuid: "a", name: "ac", text: ".ac dec 10 1 1k", author: "human" as const } } };
    const files = [
      "sims/tran.cir", "sims/ac.cir",
      "sims/runs/2026-12-09_04-31-20/points/1/tran/out.raw", "sims/runs/2026-12-09_04-31-20/run.json",
      "sims/runs/2026-12-09_05-00-00/points/01/tran/out.raw", "sims/runs/2026-12-09_05-00-00/points/02/tran/out.raw", "sims/runs/2026-12-09_05-00-00/points/01/ac/out.raw",
      "sims/scratch/2026-12-09_05-27-45/out.raw",
    ];
    const sims = designItems(p, { id: "my/amp", label: "amp", files }).entries.find((e) => e.key === "simulations")!;
    expect(sims.children!.map((c) => [c.label, c.note])).toEqual([["ac", "1 run"], ["tran", "2 runs"]]);
  });
});

describe("The cell's views in words, for agents (Qixi Q0072)", () => {
  const said = (views: string[]) => itemsText({ ...designItems(project(), { id: "my/amp", label: "amp" }), views } as never).split("\n").find((l) => l.startsWith("Views"));
  it("a breadboard is in the Assembly, never a row", () => {
    expect(said(["schematic", "breadboard"])).toMatch(/: schematic, assembly\. Its breadboard is in the assembly\.$/);
    expect(said(["schematic", "assembly", "breadboard"])).toMatch(/: schematic, assembly\. Its breadboard/);
    expect(said(["schematic", "assembly"])).toMatch(/: schematic, assembly\.$/);
  });
});

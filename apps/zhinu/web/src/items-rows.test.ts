/** The Workspace panel's rows (D0351; views only since batch 34 w1, Qixi Q0029). */
import { designItems, SCHEMA_VERSION, type Project } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { addableViews, itemsRows, viewOpen, withPageBoards } from "./items-rows.ts";

const project = (): Project => ({
  schemaVersion: SCHEMA_VERSION, name: "ecc83-pp", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
  sheets: {
    "r.kicad_sch": {
      file: "r.kicad_sch", uuid: "root", libSymbols: {}, wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 }, symbols: [],
    } as unknown as Project["sheets"][string],
  },
});

describe("Workspace rows: a cell's views (Q0029)", () => {
  it("one design row; under it only views in the one order, no children, unmarked when they open in this page (3D too, Q0090), a drawing 'in Niulang'", () => {
    const items = designItems(project(), {
      id: "ecc83-pp", label: "ecc83-pp", files: ["exports/bom.csv", "exports/netlist.net"],
      layout: { kind: "pcb", technology: "2-layer" }, checks: { drc: 0, lvs: null }, symbol: { pins: 4 },
      views: ["3d", "drawing", "datasheet", "layout", "schematic", "simulation", "symbol"],
      designs: [{ id: "ecc83-pp", label: "ecc83-pp", kind: "pcb" }, { id: "my/amp_core", label: "amp_core", kind: "ic", technology: "GF180MCU" }],
    });
    expect(items.others.map((o) => o.id)).toEqual(["my/amp_core"]); // still there for agents and a die's name
    const rows = itemsRows(items);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ key: "design", label: "ecc83-pp", top: true });
    const kids = rows[0]!.children!;
    expect(kids.map((c) => `${c.icon} ${c.label}${c.badge ? ` [${c.badge}]` : ""}${c.note ? ` (${c.note})` : ""}`)).toEqual([
      "📄 Schematic [ERC ✓]",
      "🔣 Symbol (4 pins)",
      "🖼️ Layout [DRC ✓] (2-layer)",
      "📑 Datasheet",
      "🧊 3D",
      "📐 Drawing (in Niulang)",
      "📖 Knowledge", // the cell's wiki (Qixi Q0043): after the views, not one of them
    ]);
    // Gone from the tree: Checks, Interconnect, Outputs, Simulations, Faults, Notes, Whiteboards (their windows have them).
    expect(kids.some((c) => /Checks|Outputs|Whiteboard|Simulation|Notes|Faults|Interconnect/.test(c.label))).toBe(false);
    for (const c of kids) expect(c.children).toBeUndefined();
    // Add a view… offers only what can be started: here a program (D0529) and a whiteboard (Q0031: made on purpose, never by opening).
    expect(addableViews(items).map((a) => a.key)).toEqual(["assembly", "code", "whiteboard"]);
    // With a program: its Code row after Schematic, opening the Code window, and no Code in Add a view….
    const withCode = { ...items, views: [...(items.views ?? []), "code"] };
    expect(itemsRows(withCode)[0]!.children!.slice(0, 2).map((c) => c.label)).toEqual(["Schematic", "Code"]);
    expect(viewOpen(withCode, "code")).toEqual({ kind: "code" });
    expect(addableViews(withCode).map((a) => a.key)).toEqual(["assembly", "whiteboard"]);
    // On a breadboard (Niulang 0257): its Assembly (Q0072), opening in the 3D window with its schematic for cross-probing (Q0099), parts placed by hand or not.
    const asm = (i: typeof items) => itemsRows(i)[0]!.children!.filter((c) => /Assembly|Breadboard/.test(c.label)).map((c) => [c.label, c.note, c.children]);
    const onBoard = { ...withCode, views: [...withCode.views, "breadboard"] }, both = { ...onBoard, views: [...onBoard.views, "assembly"] }, mech = { ...withCode, views: [...withCode.views, "assembly"] };
    for (const i of [onBoard, both]) {
      expect(asm(i)).toEqual([["Assembly", undefined, undefined]]);
      expect(viewOpen(i, "assembly")).toEqual({ kind: "breadboard" });
      expect(viewOpen(i, "layout")).toEqual({ kind: "board" });
    }
    // Mechanical parts only: in the 3D window.
    expect(asm(mech)).toEqual([["Assembly", undefined, undefined]]);
    expect(viewOpen(mech, "assembly")).toEqual({ threeD: true });
    expect(addableViews(both).map((a) => a.key)).toEqual(["whiteboard"]);
    expect(viewOpen(items, "layout")).toEqual({ kind: "board" });
    expect(viewOpen(items, "3d")).toEqual({ threeD: true });
    expect(viewOpen(items, "drawing")).toEqual({ other: "niulang" });
    // cell_items in words still lists everything, and says which views the person sees.
    expect(items.entries.map((e) => e.key)).toContain("whiteboards");
  });

  it("Add a view… replaces Make a symbol… and Start a layout…: its choices start them", () => {
    const items = designItems(project(), { id: "a", label: "amp", symbol: null });
    const started: string[] = [];
    const kids = itemsRows(items, (o) => started.push(o.kind))[0]!.children!;
    expect(kids.map((c) => c.label)).toEqual(["Schematic", "Knowledge", "＋ Add a view…"]);
    expect(kids.some((c) => /Make a symbol|Start a layout/.test(c.label))).toBe(false);
    const add = kids.at(-1)!;
    expect(add.choices!.map((c) => c.label)).toEqual(["Symbol", "Layout", "Assembly", "Code", "Whiteboard"]);
    for (const c of add.choices!) c.run();
    expect(started).toEqual(["makeSymbol", "startBoard", "newBreadboard", "code", "newWhiteboard"]);
    // With a whiteboard: its row (opening the whiteboard window), and no Whiteboard in Add a view….
    const p = project();
    p.sketches = { w1: { id: "w1", name: "Whiteboard 1", strokes: [], shapes: [] } as never };
    const withBoard = designItems(p, { id: "a", label: "amp", symbol: null });
    expect(itemsRows(withBoard)[0]!.children!.map((c) => c.label)).toEqual(["Schematic", "Whiteboard", "Knowledge"]);
    expect(viewOpen(withBoard, "whiteboard")).toEqual({ kind: "whiteboard" });
    expect(addableViews(withBoard).map((a) => a.key)).toEqual(["symbol", "layout", "assembly", "code"]);
  });

  it("BOM & configs shows when the cell places parts (the BOM is its schematic's), with its badge", () => {
    const p = project();
    const sheet = p.sheets["r.kicad_sch"]!;
    sheet.symbols.push({ uuid: "u1", libId: "Device:R", at: { x: 0, y: 0 }, rotation: 0, mirror: undefined, unit: 1, fields: { Reference: "R1", Value: "10k" }, annotations: [{ path: "/root", reference: "R1", unit: 1 }], pins: {}, inBom: true, onBoard: true } as never);
    const kids = itemsRows(designItems(p, { id: "a", label: "amp" }))[0]!.children!;
    expect(kids.map((c) => `${c.label}${c.badge ? ` [${c.badge}]` : ""}`)).toEqual(["Schematic [ERC ✓]", "BOM & configs [1]", "Knowledge"]);
  });
});

describe("the open cell's Whiteboard row follows the page's project (batch 36 fixT)", () => {
  const board = { id: "wb1", name: "Whiteboard 1", strokes: [], shapes: [] } as never;
  it("a board just removed leaves no row, though the session's answer still lists the view", () => {
    const p = project();
    p.sketches = { wb1: board };
    const answer = designItems(p, { id: "a", label: "amp", views: ["schematic", "whiteboard"] });
    expect(itemsRows(answer)[0]!.children!.map((c) => c.label)).toContain("Whiteboard");
    const now = withPageBoards(answer, { sketches: {} });
    expect(itemsRows(now)[0]!.children!.map((c) => c.label)).not.toContain("Whiteboard");
    expect(addableViews(now).map((a) => a.key)).toContain("whiteboard"); // Add a view… › Whiteboard instead
    expect(answer.views).toContain("whiteboard"); // the answer itself is left as it was
  });
  it("a board just made shows its row before the session answers again; otherwise the answer is kept as it is", () => {
    const answer = designItems(project(), { id: "a", label: "amp", views: ["schematic"] });
    expect(withPageBoards(answer, { sketches: { wb1: board } }).views).toContain("whiteboard");
    expect(withPageBoards(answer, { sketches: {} })).toBe(answer);
    expect(withPageBoards(answer, undefined)).toBe(answer);
  });
});

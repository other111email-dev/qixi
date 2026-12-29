/** Niulang's workspace (batch 25 L9, Niulang 0218; views only since batch 34 w1, Qixi Q0029), in the shared tree. */
import { describe, expect, it } from "vitest";
import { cellHint, onlyBreadboard, opensHere, pathTo, targetOf, workspaceCells, workspaceRows } from "./workspace-rows.ts";

const P = { folder: "ecc83", title: "ECC83 project" };
const items = [
  { id: "ecc83-enclosure", title: "ECC83 enclosure", cellKind: "mechanical" as const, dir: "projects/ecc83/ecc83-enclosure", project: P, views: ["3d", "drawing"] },
  { id: "ecc83-in-enclosure", title: "ECC83 board in its enclosure", cellKind: "assembly" as const, dir: "projects/ecc83/ecc83-in-enclosure", children: ["ecc83-pp", "ecc83-enclosure"], project: P, views: ["assembly"] },
  { id: "ecc83-pp", title: "ECC83 push-pull preamp board", cellKind: "board" as const, dir: "projects/ecc83/ecc83-pp", project: P, views: ["schematic", "layout", "3d"] },
  { id: "floss-pick", title: "Floss pick", cellKind: "mechanical" as const, dir: "projects/floss/floss-pick", project: { folder: "floss", title: "Floss" }, views: ["3d", "simulation"] },
  // A library part with Zhinü's views and its 3D (batch 33 n4): listed like any cell.
  { id: "zho-0420", title: "ZHO-0420S-05A4.5", cellKind: "mechanical" as const, dir: "libraries/parts/zho-0420", views: ["symbol", "datasheet", "models", "3d", "assembly"] },
  // A Zhinü schematic: a board with no board file, which Niulang can't open (batch 30 e3).
  { id: "test-led", title: "test LED", cellKind: "board" as const, dir: "projects/test-led/test-led", noBody: true as const },
];

describe("Niulang's workspace rows (views only, Q0029)", () => {
  it("a cell's rows are its views in the one order, Zhinü's marked, no children; no Whiteboards, no Knowledge base section", () => {
    const rows = workspaceRows({ items, open: "ecc83-enclosure", mine: ["ecc83-in-enclosure", "ecc83-pp", "zho-0420"] });
    // Every listed cell is a row of its own (no parts nested under an assembly), then Add a cell….
    expect(rows.map((r) => r.label)).toEqual(["ECC83 board in its enclosure", "ECC83 push-pull preamp board", "ZHO-0420S-05A4.5", "ECC83 enclosure", "Add a cell…"]);
    expect(rows.at(-1)!.link).toBe(true);
    expect(targetOf([rows.at(-1)!.key])).toEqual({ kind: "add-cell" });
    expect(rows.some((r) => r.header || /whiteboard/i.test(r.label))).toBe(false);
    const view = (id: string) => rows.find((r) => r.key === id)!.children!.map((c) => `${c.icon} ${c.label}${c.note ? ` (${c.note})` : ""}`);
    expect(view("ecc83-pp")).toEqual(["📄 Schematic (in the main window)", "🖼️ Layout (in the main window)", "🧊 3D", "📖 Knowledge"]);
    expect(view("zho-0420")).toEqual(["🔣 Symbol (in the main window)", "📑 Datasheet (in the main window)", "📈 Models (in the main window)", "🧊 3D", "⚙️ Assembly", "📖 Knowledge"]);
    expect(view("ecc83-enclosure")).toEqual(["🧊 3D", "📐 Drawing", "📖 Knowledge"]);
    for (const r of rows) for (const c of r.children ?? []) expect(c.children).toBeUndefined();
    expect(rows[0]!.icon).toBe("⚙️");
    expect(rows[0]!.hint).toBe("Assembly · ECC83 project / ECC83 board in its enclosure");
    expect(targetOf(["ecc83-pp", "view:schematic"])).toEqual({ kind: "view", cell: "ecc83-pp", view: "schematic" });
    expect(targetOf(["ecc83-pp"])).toEqual({ kind: "cell", id: "ecc83-pp" });
  });

  it("Add a view… lists what can be started, and only when given; its pick names the cell and the view", () => {
    const picked: string[] = [];
    const rows = workspaceRows({ items, open: "floss-pick", addable: (i) => (i.views?.includes("drawing") ? [] : ["drawing"]), onAddView: (c, v) => picked.push(`${c}:${v}`) });
    const kids = rows.find((r) => r.key === "floss-pick")!.children!;
    // simulation is no row: its runs are the Plot window's.
    expect(kids.map((c) => c.label)).toEqual(["3D", "Knowledge", "＋ Add a view…"]);
    const add = kids.at(-1)!;
    expect(add.link).toBe(true);
    expect(add.choices!.map((c) => c.label)).toEqual(["Drawing"]);
    add.choices![0]!.run();
    expect(picked).toEqual(["floss-pick:drawing"]);
    expect(workspaceRows({ items, open: "floss-pick" }).find((r) => r.key === "floss-pick")!.children!.map((c) => c.label)).toEqual(["3D", "Knowledge"]);
  });

  it("nothing open (batch 30 e3, Niulang 0228): the person's cells in their order, never every cell; one with only a schematic is in the list too (one list, Q0084)", () => {
    const cells = (mine?: string[], open?: string) => workspaceRows({ items, open, mine }).filter((r) => !r.header && !r.link).map((r) => r.key);
    expect(cells()).toEqual([]);
    expect(cells(["floss-pick", "test-led", "ecc83-in-enclosure"])).toEqual(["floss-pick", "test-led", "ecc83-in-enclosure"]);
    expect(cells(["floss-pick", "ecc83-in-enclosure"], "floss-pick")).toEqual(cells(["floss-pick", "ecc83-in-enclosure"]));
    expect(cells([], "floss-pick")).toEqual(["floss-pick"]);
    expect(workspaceCells(items, "test-led", []).map((i) => i.id)).toEqual(["test-led"]); // the open cell, as in Zhinü (Q0084)
    const removed: string[] = [];
    const rows = workspaceRows({ items, open: "ecc83-enclosure", mine: ["floss-pick"], onRemove: (id) => removed.push(id) });
    rows.find((r) => r.key === "floss-pick")!.remove!.run();
    expect(removed).toEqual(["floss-pick"]);
    expect(rows.find((r) => r.key === "ecc83-enclosure")!.remove).toBeUndefined();
    expect(workspaceRows({ items, open: undefined, mine: ["floss-pick"], sheetMetal: new Set(["floss-pick"]) }).find((r) => r.key === "floss-pick")!.icon).toBe("🥫");
  });

  it("one Assembly, with a breadboard, parts placed by hand or both (Q0072)", () => {
    expect(targetOf(["knob-arm", "view:assembly"])).toEqual({ kind: "view", cell: "knob-arm", view: "assembly" });
    for (const views of [["breadboard"], ["assembly"], ["assembly", "breadboard"]]) {
      const cell = { id: "dimmer", title: "dimmer", cellKind: "board" as const, dir: "projects/dimmer/dimmer", views };
      const kids = workspaceRows({ items: [cell], open: "dimmer" }).find((r) => r.key === "dimmer")!.children!;
      expect(kids.map((r) => [r.key, r.children])).toEqual([...(views.includes("assembly") ? [["view:config", undefined]] : []), ["view:assembly", undefined], ["knowledge", undefined]]); // BOM & configs: Qixi Q0115
      expect(onlyBreadboard(cell)).toBe(views.length === 1 && views[0] === "breadboard");
    }
  });

  it("a schematic opens here only with a breadboard (Niulang 0257)", () => {
    const amp = { id: "amp", title: "amp", cellKind: "board" as const, dir: "projects/amp/amp", noBody: true as const, views: ["schematic", "layout"] };
    expect(opensHere({ ...amp, views: ["3d", "schematic"] })).toBe(true); // a solid padded in a schematic's cell
    expect(opensHere(amp)).toBe(false);
    expect(opensHere({ ...amp, views: ["breadboard", "schematic"] })).toBe(true);
  });

  it("the filter keeps cells whose name or a view matches", () => {
    const rows = workspaceRows({ items, open: "ecc83-pp", mine: ["ecc83-in-enclosure"], filter: "enclosure" });
    expect(rows.map((r) => r.label)).toEqual(["ECC83 board in its enclosure"]);
    expect(workspaceRows({ items, open: "ecc83-pp", mine: ["ecc83-in-enclosure"], filter: "layout" })[0]!.children!.map((r) => r.label)).toEqual(["Layout"]);
  });

  it("paths: the open cell's row", () => {
    const rows = workspaceRows({ items, open: "ecc83-pp", mine: ["ecc83-in-enclosure"] });
    expect(pathTo(rows, "ecc83-pp")).toEqual(["ecc83-pp"]);
  });

  it("a library cell says which library", () => {
    expect(cellHint({ id: "m3", title: "M3 screw", cellKind: "mechanical", dir: "libraries/fasteners/m3" })).toBe("Part · library: fasteners / M3 screw");
  });
});

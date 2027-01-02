/** The Workspace tree's view rows, the same in both apps (batch 34 w1, Qixi Q0029). */
import { describe, expect, it } from "vitest";
import { ADD_VIEW_ROW, cellViewRows, cellViewsText, KNOWLEDGE_ICON, KNOWLEDGE_ROW, listedViews, viewOfRowKey, withBom } from "./view-rows.ts";

describe("cell view rows (Q0029)", () => {
  it("lists only the tree's views, in one order, whatever the folders' order", () => {
    expect(listedViews(["drawing", "3d", "simulation", "config", "schematic", "firmware", "code", "symbol", "models", "datasheet", "layout", "assembly"])).toEqual(["schematic", "code", "symbol", "layout", "config", "models", "datasheet", "3d", "assembly", "drawing"]);
  });

  it("the same rows in both apps, the other app's marked; no children; Add a view… with its choices", () => {
    const views = [{ key: "3d" as const, note: "4 features" }, { key: "schematic" as const, badge: "ERC ✓", tone: "good" as const }];
    const z = cellViewRows("zhinu", "GL55", views);
    const n = cellViewRows("niulang", "GL55", views);
    expect(cellViewsText(z)).toBe("Schematic [ERC ✓], 3D (in Niulang · 4 features)");
    expect(cellViewsText(n)).toBe("Schematic [ERC ✓] (in Zhinü), 3D (4 features)");
    expect(z.map((r) => r.key)).toEqual(n.map((r) => r.key));
    for (const r of z) expect(r.children).toBeUndefined();
    let ran = "";
    const withAdd = cellViewRows("zhinu", "GL55", views, [{ key: "symbol", run: () => (ran = "symbol") }, { key: "schematic", run: () => (ran = "no") }]);
    const add = withAdd.at(-1)!;
    expect(add).toMatchObject({ key: ADD_VIEW_ROW, link: true, label: "＋ Add a view…" });
    // A view the cell has is never offered again.
    expect(add.choices!.map((c) => c.label)).toEqual(["Symbol"]);
    add.choices![0]!.run();
    expect(ran).toBe("symbol");
    expect(viewOfRowKey(z[0]!.key)).toBe("schematic");
    expect(viewOfRowKey("view:nope")).toBeUndefined();
  });

  it("📖 Knowledge (Q0043): after the views, before Add a view…, in both apps; not a view", () => {
    const views = [{ key: "schematic" as const }, { key: "3d" as const }];
    for (const app of ["zhinu", "niulang"] as const) {
      const rows = cellViewRows(app, "ecc83-ladder", views, [{ key: "symbol", run: () => undefined }]);
      expect(rows.map((r) => r.key)).toEqual(["view:schematic", "view:3d", KNOWLEDGE_ROW, ADD_VIEW_ROW]);
      expect(rows[2]).toMatchObject({ label: "Knowledge", icon: KNOWLEDGE_ICON });
      expect(rows[2]!.children).toBeUndefined();
      expect(viewOfRowKey(rows[2]!.key)).toBeUndefined();
    }
    // A cell with no views at all (a library part still being made) still has its Knowledge row.
    expect(cellViewRows("zhinu", "GL55", []).map((r) => r.key)).toEqual([KNOWLEDGE_ROW]);
    // The views in words leave it out: it isn't a view.
    expect(cellViewsText(cellViewRows("zhinu", "amp", views))).toBe("Schematic, 3D (in Niulang)");
    expect(KNOWLEDGE_ICON).toBe("📖");
  });

  it("a breadboard is no view (Q0072): the cell has an Assembly, one row, with nothing under it", () => {
    expect(listedViews(["breadboard", "3d", "layout", "schematic"])).toEqual(["schematic", "layout", "3d", "assembly"]);
    expect(listedViews(["breadboard", "assembly"])).toEqual(["assembly"]);
    // A project's assembly has a BOM without a config folder (Qixi Q0115).
    expect(listedViews(withBom(["breadboard", "assembly"]))).toEqual(["config", "assembly"]);
    expect(listedViews(withBom(["breadboard", "3d"]))).toEqual(["3d", "assembly"]);
    const row = cellViewRows("niulang", "dimmer", [{ key: "assembly" }])[0]!;
    expect([row.label, row.children, viewOfRowKey(row.key)]).toEqual(["Assembly", undefined, "assembly"]);
    expect(viewOfRowKey("view:breadboard")).toBeUndefined();
    // Zhinü opens one with a breadboard, to probe it; one of mechanical parts only is Niulang's.
    expect(cellViewsText(cellViewRows("zhinu", "dimmer", [{ key: "assembly", here: true }]))).toBe("Assembly");
    expect(cellViewsText(cellViewRows("zhinu", "Knob arm", [{ key: "assembly" }]))).toBe("Assembly (in Niulang)");
    expect(cellViewRows("zhinu", "amp", [], [{ key: "assembly", run: () => undefined }]).at(-1)!.choices!.map((c) => c.label)).toEqual(["Assembly"]);
  });

  it("the whiteboard view (Q0031): last, opened in either app (no \"in …\"), offered by Add a view… when missing", () => {
    expect(listedViews(["whiteboard", "schematic", "3d"])).toEqual(["schematic", "3d", "whiteboard"]);
    const views = [{ key: "whiteboard" as const }];
    expect(cellViewsText(cellViewRows("zhinu", "amp", views))).toBe("Whiteboard");
    expect(cellViewsText(cellViewRows("niulang", "amp", views))).toBe("Whiteboard");
    expect(viewOfRowKey("view:whiteboard")).toBe("whiteboard");
    const add = cellViewRows("niulang", "amp", [], [{ key: "whiteboard", run: () => undefined }]).at(-1)!;
    expect(add.choices!.map((c) => c.label)).toEqual(["Whiteboard"]);
  });
});

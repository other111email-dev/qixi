/** Windows that follow a step card's step (batch 28 e9, D0493): the plan, without the dock. */
import { describe, expect, it } from "vitest";
import { needsOf, planStepWindows, type Win } from "./step-windows.ts";

const sch = (id: string, cell: string, page?: string, step = false): Win => ({ id, kind: "schematic", cell, ...(page ? { page } : {}), step });
const lay = (id: string, cell: string, side: "top" | "bottom" = "top", step = false): Win => ({ id, kind: "layout", cell, side, step });

describe("windows that follow the step", () => {
  const mine = [sch("s1", "led", "/"), lay("board", "led")];

  it("one board, one page, top: the open windows, nothing opens or closes", () => {
    const p = planStepWindows(needsOf([{ cell: "led", page: "/", side: "top", what: "red probe, black probe" }]), mine);
    expect(p).toEqual({ use: [{ id: "s1", need: expect.objectContaining({ kind: "schematic" }), navigate: false }, { id: "board", need: expect.objectContaining({ kind: "layout" }), navigate: false }], open: [], close: [] });
  });

  it("probes on two boards: a second schematic + layout pair opens for the other board, beside its pair", () => {
    const p = planStepWindows(needsOf([{ cell: "led", page: "/", side: "top", what: "red probe" }, { cell: "power", page: "/", side: "top", what: "black probe" }]), mine);
    expect(p.use.map((u) => u.id)).toEqual(["s1", "board"]);
    expect(p.open.map((o) => [o.need.kind, o.need.cell, o.need.note])).toEqual([["schematic", "power", "black probe"], ["layout", "power", "black probe"]]);
    expect(p.open.every((o) => o.pairWith)).toBe(true);
    expect(p.close).toEqual([]);
  });

  it("the next one-board step closes the pair the step opened, never the person's", () => {
    const open = [...mine, sch("step-s", "power", "/", true), lay("step-b", "power", "top", true), sch("theirs", "power", "/")];
    const p = planStepWindows(needsOf([{ cell: "led", page: "/", side: "top", what: "red probe, black probe" }]), open);
    expect(p.close.sort()).toEqual(["step-b", "step-s"]);
    expect(p.open).toEqual([]);
  });

  it("same board, two pages: a second schematic only", () => {
    const p = planStepWindows(needsOf([{ cell: "led", page: "/", side: "top", what: "red probe" }, { cell: "led", page: "/sub/", side: "top", what: "black probe" }]), mine);
    expect(p.open.map((o) => [o.need.kind, o.need.kind === "schematic" ? o.need.page : ""])).toEqual([["schematic", "/sub/"]]);
    expect(p.use.map((u) => u.id)).toEqual(["s1", "board"]);
  });

  it("same page, top and bottom: a second layout only, showing the bottom", () => {
    const p = planStepWindows(needsOf([{ cell: "led", page: "/", side: "top", what: "red probe" }, { cell: "led", page: "/", side: "bottom", what: "black probe" }]), mine);
    expect(p.open.map((o) => [o.need.kind, o.need.kind === "layout" ? o.need.side : ""])).toEqual([["layout", "bottom"]]);
  });

  it("a page the only schematic window doesn't show: that window moves there (as a probe always brought up its sheet)", () => {
    const p = planStepWindows(needsOf([{ cell: "led", page: "/sub/", side: "top", what: "red probe" }]), mine);
    expect(p.use[0]).toMatchObject({ id: "s1", navigate: true });
    expect(p.open).toEqual([]);
  });

  it("the steps end: every window a step opened closes", () => {
    expect(planStepWindows([], [...mine, sch("step-s", "power", "/", true)]).close).toEqual(["step-s"]);
  });
});

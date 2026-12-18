/** get_layout_sketch (D0085): the board sketch as placement intent, through the command API and plain code. */
import { type Actor, Engine, rectPoints } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { dividerProject } from "../../../fixtures/debug/divider.ts";
import { runTool, type ToolContext } from "./tools.ts";

const ben: Actor = { kind: "human", id: "Ben" };
let n = 0;

describe("get_layout_sketch", () => {
  it("describes outline, connectors with edge and pin nets, holes, keep-outs and regions", async () => {
    const e = new Engine(dividerProject(), { now: () => "2026-11-16T10:00:00Z", newId: () => `id-${++n}` });
    const ctx: ToolContext = { call: (async () => ({})) as unknown as ToolContext["call"], project: async () => e.state };
    expect((await runTool("get_layout_sketch", {}, ctx)).text).toMatch(/no board sketch/);

    const id = e.dispatch(ben, { type: "sketch.create", args: { name: "rough board", kind: "board" } }).created[0]!;
    e.dispatch(ben, {
      type: "sketch.shapes.put",
      args: {
        sketch: id,
        shapes: [
          { id: "o", kind: "outline", points: rectPoints({ x: 0, y: 0, w: 100, h: 60 }), strokes: [], source: "recognized" },
          { id: "c", kind: "connector", at: { x: 0, y: 20 }, rotation: 90, edge: "left", label: "12 V in", ref: "J1", strokes: [], source: "typed" },
          { id: "h", kind: "hole", at: { x: 6, y: 6 }, diameter: 3.2, strokes: [], source: "recognized" },
          { id: "k", kind: "keepout", points: rectPoints({ x: 60, y: 10, w: 20, h: 20 }), label: "antenna", strokes: [], source: "typed" },
          { id: "r", kind: "region", box: { x: 30, y: 10, w: 20, h: 20 }, ref: "R1", strokes: [], source: "typed" },
        ],
      },
    });
    const unscaled = (await runTool("get_layout_sketch", {}, ctx)).text;
    expect(unscaled).toMatch(/Not scaled yet/);
    expect(unscaled).toMatch(/connector "12 V in" → J1 on the left edge/);

    e.dispatch(ben, { type: "sketch.scale", args: { sketch: id, mmPerUnit: 0.5 } });
    const text = (await runTool("get_layout_sketch", { sketch: "rough board" }, ctx)).text;
    expect(text).toMatch(/Outline 50 × 30 mm, rectangle/);
    expect(text).toMatch(/"12 V in" = J1 on the left edge, 10 mm from its top end/);
    expect(text).toMatch(/pins → nets: 1 \/\+12V, 2 \/GND/);
    expect(text).toMatch(/Ø3.2 at \(3, 3\)/);
    expect(text).toMatch(/"antenna" \(30, 5\) 10 × 10 mm/);
    expect(text).toMatch(/- R1: \(15, 5\) 10 × 10 mm \(a part\)/);
    expect((await runTool("get_layout_sketch", { sketch: "nope" }, ctx)).text).toMatch(/No board sketch "nope"/);
  });
});

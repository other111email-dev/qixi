/** The layout editor's agent tools (D0260): mm in, the session's `layout.*` methods called with nm, words back. */
import { boxGeom, LAYOUT_SCHEMA_VERSION, type Layout, JLC_2LAYER } from "@zhinu/board";
import { describe, expect, it } from "vitest";
import { runTool, type ToolContext } from "./tools.ts";

const db: Layout = {
  layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
  technology: JLC_2LAYER,
  top: "board",
  cells: [
    { name: "board", shapes: [{ id: "s1", layer: "Edge.Cuts", purpose: "outline", geom: { ...boxGeom({ x: 0, y: 0 }, { x: 50e6, y: 30e6 }), filled: false } }], instances: [{ name: "R1", cell: "R", at: { x: 10e6, y: 10e6 }, rotation: 0, mirror: false, mag: 1, pcb: { side: "top", value: "1k", nets: ["A", "B"], labels: [], models: [], dnp: false, testPoint: false } }] },
    { name: "R", shapes: [], instances: [], pads: [{ number: "1", kind: "smd", shape: "rect", at: { x: -800000, y: 0 }, rotation: 0, size: { w: 800000, h: 900000 }, layers: ["F.Cu"] }, { number: "2", kind: "smd", shape: "rect", at: { x: 800000, y: 0 }, rotation: 0, size: { w: 800000, h: 900000 }, layers: ["F.Cu"] }] },
  ],
  source: { format: "zhinu", files: [] },
  warnings: [],
};

function ctx(): { ctx: ToolContext; calls: { method: string; params: unknown }[] } {
  const calls: { method: string; params: unknown }[] = [];
  const c: ToolContext = {
    call: (async (method: string, params: unknown) => {
      calls.push({ method, params });
      if (method === "layout.get") return { designId: "d", layout: db, proposals: [], rev: 1 };
      return { rev: 2, text: `did ${method}` };
    }) as unknown as ToolContext["call"],
    project: async () => undefined,
  };
  return { ctx: c, calls };
}

describe("layout editor tools (D0260)", () => {
  it("place_parts turns mm actions into one layout.edit with nm ops", async () => {
    const { ctx: c, calls } = ctx();
    const r = await runTool("place_parts", { actions: [{ action: "move_to", part: "R1", x: 20, y: 5.5, rotation: 90 }, { action: "flip", parts: ["R1"] }], why: "near J1" }, c);
    expect(r.text).toBe("did layout.edit");
    expect(calls.at(-1)).toEqual({ method: "layout.edit", params: { ops: [{ op: "move_to", name: "R1", at: { x: 20_000_000, y: 5_500_000 }, rotation: 90 }, { op: "flip", names: ["R1"] }], why: "near J1" } });
  });

  it("get_layout_parts says where every part is, the outline and the ratsnest", async () => {
    const { ctx: c } = ctx();
    const t = (await runTool("get_layout_parts", {}, c)).text;
    expect(t).toMatch(/R1 \(R, 1k\), at \(10, 10\) mm, 0°, top side/);
    expect(t).toMatch(/Outline from \(0, 0\) mm to \(50, 30\) mm/);
    expect(t).toMatch(/No pending proposals/);
  });

  it("propose_placement on an own board runs the rule set; draw_layout_shape draws a box", async () => {
    const { ctx: c, calls } = ctx();
    await runTool("propose_placement", {}, c);
    expect(calls.at(-1)!.method).toBe("layout.autoplace");
    await runTool("draw_layout_shape", { kind: "box", layer: "F.Cu", points: [{ x: 1, y: 1 }, { x: 3, y: 2 }], why: "test" }, c);
    expect(calls.at(-1)).toMatchObject({ method: "layout.edit", params: { ops: [{ op: "add_shape", shape: { layer: "F.Cu", geom: { type: "polygon", points: [{ x: 1e6, y: 1e6 }, { x: 3e6, y: 1e6 }, { x: 3e6, y: 2e6 }, { x: 1e6, y: 2e6 }] } } }] } });
  });
});

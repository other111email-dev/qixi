/** Sketch tools (D0075) against an engine, no model and no session server. */
import { type Actor, Engine, type LibSymbol, type Project } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { strokes } from "../../../fixtures/sketch/usb-buck-mcu-can.ts";
import { blockSpot } from "./sketch-tools.ts";
import { runTool, type ToolContext } from "./tools.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };

function project(): Project {
  return {
    schemaVersion: 30, name: "t", rootFile: "root.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "root.kicad_sch": { file: "root.kicad_sch", uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  };
}

function session() {
  let n = 0;
  const e = new Engine(project(), { now: () => "2026-11-16T12:00:00Z", newId: () => `id-${++n}` });
  const ctx: ToolContext = {
    call: (async (method: string, params: { commands: never; why?: string }) => {
      if (method !== "dispatch") throw new Error(`not in this test: ${method}`);
      const r = e.dispatch(agent, params.commands, params.why ? { why: params.why } : {});
      return { created: r.created, seq: r.txn.seq };
    }) as ToolContext["call"],
    project: async () => e.state,
  };
  return { e, ctx };
}
const ok = async (name: string, args: unknown, ctx: ToolContext) => {
  const r = await runTool(name, args, ctx);
  expect(r.isError, r.text).toBe(false);
  return r.text;
};

describe("sketch tools (D0075)", () => {
  it("read → recognise → label → expand, with the AI's labels recorded as its own", async () => {
    const { e, ctx } = session();
    expect((await runTool("read_sketch", {}, ctx)).text).toMatch(/no schematic sketch yet/);
    const k = e.dispatch(ben, { type: "sketch.create", args: { name: "CAN node", kind: "schematic" } }).created[0]!;
    e.dispatch(ben, { type: "sketch.strokes.add", args: { sketch: k, strokes } });

    const read = await ok("read_sketch", {}, ctx);
    expect(read).toMatch(/No blocks yet/);
    expect(read).toMatch(/s-a1: 29,10 51,10\n/); // strokes as compact polylines
    expect(read).toMatch(/would add or update: .*b-s-usb.*l-s-a3/);
    expect(read).toMatch(/Text only/);

    expect(await ok("recognize_sketch", { sketch: "CAN node" }, ctx)).toMatch(/block b-s-usb.*link l-s-a3/);
    expect(await ok("recognize_sketch", {}, ctx)).toMatch(/Nothing new/);

    // The model reads the handwriting; a role follows from the label when it doesn't give one.
    await ok("label_sketch", { blocks: [{ id: "b-s-usb", label: "USB-C" }, { id: "b-s-buck", label: "buck 5→3.3 V", role: "buck" }, { id: "b-s-mcu", label: "STM32G0" }], links: [{ id: "l-s-a1", label: "VBUS" }] }, ctx);
    const shapes = e.state.sketches[k]!.shapes;
    expect(shapes.find((s) => s.id === "b-s-usb")).toMatchObject({ label: "USB-C", role: "usb-c", source: "recognized" });
    expect(shapes.find((s) => s.id === "b-s-mcu")).toMatchObject({ role: "mcu" });
    expect(e.state.provenance[k]?.modifiedBy).toMatchObject({ kind: "agent", model: "test-model" });
    expect((await runTool("label_sketch", { blocks: [{ id: "nope", label: "x" }] }, ctx)).text).toMatch(/No shape nope/);

    const plan = await ok("expand_sketch", {}, ctx);
    expect(plan).toMatch(/4 blocks, 3 links/);
    expect(plan).toMatch(/Blocks without a label or role: b-s-can/);
    expect(plan).toMatch(/1\. Block b-s-usb "USB-C", role usb-c\n {3}out: VBUS to buck 5→3\.3 V/);
    expect(plan).toMatch(/3\. Block b-s-mcu "STM32G0", role mcu\n {3}in: \(unnamed\) from buck/);
    expect(plan).toMatch(/tag_block/);
    expect(await ok("expand_sketch", { blocks: ["b-s-can"] }, ctx)).toMatch(/1 block, 3 links/);
    expect((await runTool("expand_sketch", { blocks: ["zz"] }, ctx)).text).toMatch(/No block zz/);
  });
});

/** A two-pin part, as the library would give it (Device:R-like). */
const R: LibSymbol = {
  libId: "Device:R", fields: { Reference: "R", Value: "R" }, power: "none", unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false,
  pins: [
    { number: "1", name: "~", type: "passive", at: { x: 0, y: 3.81 }, angle: 270, length: 1.27, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 },
    { number: "2", name: "~", type: "passive", at: { x: 0, y: -3.81 }, angle: 90, length: 1.27, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 },
  ],
};

describe("sketches drawn on the sheet (D0077)", () => {
  it("expand places each block's parts inside the box where it was drawn, tagged with the block, as the agent's proposal", async () => {
    const { e, ctx } = session();
    const calls: string[] = [];
    const call = ctx.call;
    ctx.call = (async (method: string, params: never) => {
      calls.push(method);
      if (method === "library.get") return { symbol: R };
      if (method === "prefs.get") return {};
      return call(method as never, params);
    }) as ToolContext["call"];
    e.dispatch(ben, [
      { type: "sketch.create", args: { id: "k", name: "on the sheet", kind: "schematic", sheet: "/root" } },
      { type: "sketch.strokes.add", args: { sketch: "k", strokes } },
    ]);
    await ok("recognize_sketch", { sketch: "root.kicad_sch" }, ctx);
    await ok("label_sketch", { blocks: [{ id: "b-s-buck", label: "buck 5→3.3 V" }] }, ctx);
    const buck = e.state.sketches["k"]!.shapes.find((s) => s.id === "b-s-buck")!;
    if (buck.kind !== "block") throw new Error("not a block");

    const plan = await ok("expand_sketch", {}, ctx);
    expect(plan).toMatch(/drawn on root\.kicad_sch/);
    expect(plan).toMatch(/Block b-s-buck "buck 5→3\.3 V", role buck\n {3}drawn on root\.kicad_sch at x [-\d.]+…[-\d.]+, y [-\d.]+…[-\d.]+ mm: place_part with block "b-s-buck"/);

    // Two parts for the buck block: both inside its box, side by side or stacked, each with the Block field.
    expect(await ok("place_part", { part: "Device:R", value: "10k", block: "b-s-buck" }, ctx)).toMatch(/Placed R1/);
    await ok("place_part", { part: "Device:R", value: "22k", block: "b-s-buck" }, ctx);
    const placed = e.state.sheets["root.kicad_sch"]!.symbols;
    expect(placed).toHaveLength(2);
    for (const s of placed) {
      expect(s.fields["Block"]).toBe("b-s-buck");
      expect(s.at.x).toBeGreaterThan(buck.box.x);
      expect(s.at.x).toBeLessThan(buck.box.x + buck.box.w);
      expect(s.at.y).toBeGreaterThan(buck.box.y);
    }
    expect(placed[0]!.at).not.toEqual(placed[1]!.at);
    expect(blockSpot(e.state, "b-s-buck", 0)!.file).toBe("root.kicad_sch");
    expect((await runTool("place_part", { part: "Device:R", block: "nope" }, ctx)).text).toMatch(/No sketch block nope/);
    // An old panel sketch (no sheet) has no real coordinates.
    e.dispatch(ben, { type: "sketch.create", args: { id: "old", name: "old", kind: "schematic" } });
    e.dispatch(ben, { type: "sketch.shapes.put", args: { sketch: "old", shapes: [{ id: "b-old", kind: "block", box: { x: 0, y: 0, w: 20, h: 10 }, label: "x" }] } });
    expect(blockSpot(e.state, "b-old", 0)).toBeUndefined();
  });
});

describe("sketch_from_drawing (D0084)", () => {
  it("turns rectangles with text and an arrow, drawn with Draw, into the sheet's sketch", async () => {
    const { e, ctx } = session();
    const space = { type: "sheet" as const, path: "/root" };
    const ink = (id: string, shape: "rect" | "text" | "arrow", points: { x: number; y: number }[], text?: string) =>
      ({ type: "overlay.add", args: { kind: "ink", anchor: { type: "region", a: points[0], b: points.at(-1), path: "/root" }, lifetime: "persisted", group: "ink", ink: { space, strokes: [{ id, points, width: 0.3, color: "red", tool: "pen", shape, ...(text ? { text, size: 3 } : {}) }] } } });
    e.dispatch(ben, [
      ink("r1", "rect", [{ x: 10, y: 10 }, { x: 40, y: 30 }]),
      ink("t1", "text", [{ x: 14, y: 18 }], "USB-C"),
      ink("r2", "rect", [{ x: 70, y: 10 }, { x: 100, y: 30 }]),
      ink("t2", "text", [{ x: 74, y: 18 }], "Buck 5V"),
      ink("a1", "arrow", [{ x: 41, y: 20 }, { x: 69, y: 20 }]),
      ink("t3", "text", [{ x: 50, y: 15 }], "VBUS"),
    ] as never);
    const text = await ok("sketch_from_drawing", {}, ctx);
    expect(text).toMatch(/2 blocks, 1 link/);
    expect(text).toContain('"USB-C" → "Buck 5V" (VBUS)');
    const k = Object.values(e.state.sketches)[0]!;
    expect(k).toMatchObject({ sheet: "/root" });
    const blocks = k.shapes.filter((s) => s.kind === "block");
    expect(blocks.map((b) => [b.label, b.kind === "block" ? b.role : undefined])).toEqual([["USB-C", "usb-c"], ["Buck 5V", "buck"]]);
    expect(k.shapes.find((s) => s.kind === "link")).toMatchObject({ label: "VBUS", source: "drawn" });
    // read_sketch now reads it.
    expect(await ok("read_sketch", {}, ctx)).toMatch(/"USB-C"/);
  });
});

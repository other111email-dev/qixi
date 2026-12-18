/**
 * Batch 14 items 8 and 9 through the command API (Zhinü D0004):
 *  - item 8 (Niulang D0055): a rectangle with 16, 4 or 0 degrees of freedom is stored, solved (the solver
 *    answers for a free sketch too, with its geometry) and pads;
 *  - item 9 (Niulang D0056): the agent tools leave every sketch they make or edit fully constrained, the
 *    plain way, keep what the person fixed, say the scheme, and leave it free when asked.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type NiulangSessionMethods, type SketchOp } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
const tool = (name: string) => NIULANG_TOOLS.find((t) => t.name === name)!;

/** A 20 × 20 rectangle's ops at 16, 4 and 0 free (bare lines; + joined and H/V; + width, height, corner on the origin). */
const RECT: Record<16 | 4 | 0, SketchOp[]> = (() => {
  const lines: SketchOp[] = [
    { op: "add", infer: false, element: { id: "bottom", type: "line", from: [0, 0], to: [20, 0] } },
    { op: "add", infer: false, element: { id: "right", type: "line", from: [20, 0], to: [20, 20] } },
    { op: "add", infer: false, element: { id: "top", type: "line", from: [20, 20], to: [0, 20] } },
    { op: "add", infer: false, element: { id: "left", type: "line", from: [0, 20], to: [0, 0] } },
  ];
  const shape: SketchOp[] = [
    ...(["bottom.end right.start", "right.end top.start", "top.end left.start", "left.end bottom.start"].map((p) => ({ op: "constrain" as const, constraint: { type: "coincident" as const, refs: p.split(" ") } }))),
    { op: "constrain", constraint: { type: "horizontal", refs: ["bottom"] } },
    { op: "constrain", constraint: { type: "horizontal", refs: ["top"] } },
    { op: "constrain", constraint: { type: "vertical", refs: ["left"] } },
    { op: "constrain", constraint: { type: "vertical", refs: ["right"] } },
  ];
  const dims: SketchOp[] = [
    { op: "constrain", constraint: { type: "distance", refs: ["bottom"], value: 20 } },
    { op: "constrain", constraint: { type: "distance", refs: ["right"], value: 20 } },
    { op: "constrain", constraint: { type: "coincident", refs: ["bottom.start", "origin"] } },
  ];
  return { 16: lines, 4: [...lines, ...shape], 0: [...lines, ...shape, ...dims] };
})();

describe("sketches at any freedom, and agents constraining fully (batch 14 items 8, 9)", () => {
  let dir: string;
  let url: string;
  let http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-complete-"));
    for (const [p, t] of Object.entries(newKbFiles("Complete test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  }, 60_000);
  afterAll(() => {
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  for (const free of [16, 4, 0] as const) {
    it(`item 8: a rectangle with ${free} free is stored with its geometry, solves, lists its freedom and pads`, async () => {
      const b = await join_(url, ben);
      const item = `rect-${free}`;
      const e = await b.call("niulang.sketch.edit", { sketch: `${item}-sk`, item, title: `Rectangle ${free} free`, support: { kind: "datum", plane: "XZ" }, ops: RECT[free] });
      expect(e.report.dof).toBe(free);
      const g = await b.call("niulang.sketch.get", { sketch: `${item}-sk` });
      expect(g.report.status).toBe(free ? "under" : "fully");
      expect(g.sketch.elements).toHaveLength(4);
      expect(g.sketch.elements.every((x) => x.type === "line" && Math.hypot(x.to[0] - x.from[0], x.to[1] - x.from[1]) > 19.99)).toBe(true);
      expect((await b.call("niulang.sketch.list", { item }))[0]).toMatchObject({ status: free ? "under" : "fully", dof: free });
      const pad = await b.call("niulang.pad", { item, sketch: g.sketch, length: 5 });
      expect(pad.props.volume).toBeCloseTo(20 * 20 * 5, 4);
    }, 120_000);
  }

  it("item 9: niulang_sketch_edit leaves a box fully constrained and names the scheme; its values are proposals", async () => {
    const g = await join_(url, agent);
    const call = (m: string, p: unknown) => g.call(`niulang.${m}` as never, p as never) as never;
    const text = await tool("niulang_sketch_edit").run({ sketch: "cube-sk", item: "demo-cube", itemTitle: "Demo cube", title: "Rectangle 20 × 20", ops: [{ op: "box", from: [0, 0], to: [20, 20], id: "box" }] }, call);
    expect(text).toMatch(/Fully constrained \(0 degrees of freedom\)/);
    // The box brings its joined corners and H/V edges; the plain scheme adds the sizes and where it is.
    expect(text).toMatch(/Constraints: Fully constrained \(0 free\): added 3 constraints \(rectangle: width 20 mm, height 20 mm, lower-left corner on the origin\)/);
    expect(text).toMatch(/offer to constrain it another way/);
    const b = await join_(url, ben);
    const sk = (await b.call("niulang.sketch.get", { sketch: "cube-sk" })).sketch;
    expect((await b.call("niulang.sketch.get", { sketch: "cube-sk" })).report.dof).toBe(0);
    const width = sk.constraints.find((c) => c.name === "Width")!;
    expect(width).toMatchObject({ type: "distance", value: 20, source: "agent", proposed: true });
  }, 60_000);

  it("item 9: a hole (circle) and a slot reach 0 free through the tool", async () => {
    const g = await join_(url, agent);
    const call = (m: string, p: unknown) => g.call(`niulang.${m}` as never, p as never) as never;
    const hole = await tool("niulang_sketch_edit").run({ sketch: "hole-sk", item: "demo-cube", ops: [{ op: "add", element: { id: "hole", type: "circle", center: [10, 10], radius: 3 } }] }, call);
    expect(hole).toMatch(/Constraints: Fully constrained \(0 free\): added 3 constraints \(hole: diameter 6 mm, centre 10 mm right of the origin, centre 10 mm above the origin\)/);
    const slot = await tool("niulang_sketch_edit").run({ sketch: "slot-sk", item: "demo-cube", ops: [
      { op: "add", element: { id: "top", type: "line", from: [0, 3], to: [20, 3] } },
      { op: "add", element: { id: "right", type: "arc", center: [20, 0], from: [20, -3], to: [20, 3] } },
      { op: "add", element: { id: "bottom", type: "line", from: [20, -3], to: [0, -3] } },
      { op: "add", element: { id: "left", type: "arc", center: [0, 0], from: [0, 3], to: [0, -3] } },
    ] }, call);
    expect(slot).toMatch(/Constraints: Fully constrained \(0 free\).*slot: .*radius 3 mm/);
    const b = await join_(url, ben);
    for (const id of ["hole-sk", "slot-sk"]) expect((await b.call("niulang.sketch.get", { sketch: id })).report.dof).toBe(0);
  }, 60_000);

  it("item 9: keeps what Ben fixed; an agent's edit is completed around it", async () => {
    const b = await join_(url, ben);
    await b.call("niulang.sketch.edit", { sketch: "plate-sk", item: "plate", ops: [
      { op: "box", from: [5, 5], to: [45, 25], id: "p" },
      { op: "constrain", constraint: { id: "ben-w", name: "Width", type: "distance", refs: ["p-top"], value: 40 } },
      { op: "constrain", constraint: { id: "ben-fix", type: "fix", refs: ["p-bottom.start"], at: [5, 5] } },
    ] });
    const before = (await b.call("niulang.sketch.get", { sketch: "plate-sk" })).sketch.constraints;
    const g = await join_(url, agent);
    const call = (m: string, p: unknown) => g.call(`niulang.${m}` as never, p as never) as never;
    const text = await tool("niulang_sketch_edit").run({ sketch: "plate-sk", ops: [{ op: "add", element: { id: "h1", type: "circle", center: [15, 15], radius: 2 } }] }, call);
    expect(text).toMatch(/Constraints: Fully constrained \(0 free\)/);
    const after = await b.call("niulang.sketch.get", { sketch: "plate-sk" });
    expect(after.report.dof).toBe(0);
    for (const c of before) expect(after.sketch.constraints.find((x) => x.id === c.id)).toEqual(c);
    expect(after.sketch.constraints.filter((c) => c.name === "Width")).toHaveLength(1); // Ben's, not a second
    // The hole is placed from the plate's corner ("position from an edge").
    expect(text).toMatch(/h1: diameter 4 mm, centre 10 mm right of the lower-left corner, 10 mm above it/);
  }, 60_000);

  it("item 9: \"constrain the hole from the left edge instead\": the agent's own scheme stays, only the rest is added", async () => {
    const g = await join_(url, agent);
    const call = (m: string, p: unknown) => g.call(`niulang.${m}` as never, p as never) as never;
    const b = await join_(url, ben);
    const sk = (await b.call("niulang.sketch.get", { sketch: "plate-sk" })).sketch;
    const placed = sk.constraints.filter((c) => (c.type === "distanceX" || c.type === "distanceY") && c.refs.includes("h1.center")).map((c) => c.id);
    expect(placed).toHaveLength(2);
    const text = await tool("niulang_sketch_edit").run({ sketch: "plate-sk", ops: [
      { op: "remove", ids: placed },
      { op: "constrain", constraint: { name: "Hole from the left edge", type: "distance", refs: ["h1.center", "p-left"], value: 10 } },
    ] }, call);
    expect(text).toMatch(/Constraints: Fully constrained \(0 free\): added 1 constraint/);
    const after = await b.call("niulang.sketch.get", { sketch: "plate-sk" });
    expect(after.report.dof).toBe(0);
    expect(after.sketch.constraints.some((c) => c.name === "Hole from the left edge")).toBe(true);
  }, 60_000);

  it("item 9: niulang_feature_add with a rectangle stores a fully constrained sketch; fullyConstrain: false leaves it free", async () => {
    const g = await join_(url, agent);
    const call = (m: string, p: unknown) => g.call(`niulang.${m}` as never, p as never) as never;
    const text = await tool("niulang_feature_add").run({ item: "demo-2", itemTitle: "Demo 2", feature: { feature: "pad", length: 20 }, rectangle: { width: 20, height: 20 }, reason: "a demo cube" }, call);
    expect(text).toMatch(/Sketch: Fully constrained \(0 free\): added \d+ constraints \(rectangle: .*width 20 mm, height 20 mm, lower-left corner on the origin\)/);
    const b = await join_(url, ben);
    expect((await b.call("niulang.sketch.list", { item: "demo-2" }))[0]).toMatchObject({ status: "fully", dof: 0 });
    await tool("niulang_feature_add").run({ item: "demo-3", feature: { feature: "pad", length: 5 }, rectangle: { width: 10, height: 10 }, fullyConstrain: false }, call);
    expect((await b.call("niulang.sketch.list", { item: "demo-3" }))[0]).toMatchObject({ status: "under", dof: 16 });
  }, 180_000);

  it("the tool descriptions and the chat guidance say: fully constrained by default, say the scheme, offer another", () => {
    expect(tool("niulang_sketch_edit").description).toMatch(/By default the sketch is then completed to "Fully constrained \(0 free\)"/);
    expect(tool("niulang_feature_add").description).toMatch(/completed to fully constrained \(0 free\)/);
    expect(tool("niulang_pad").description).toMatch(/completed to fully constrained \(0 free\)/);
    expect(tool("niulang_sketch_edit").input.fullyConstrain).toBeDefined();
  });
});

/**
 * `niulang.measure` through the session (Niulang D0101, D0102; batch 16 item 5) on the demo cube: 20 mm sides with a
 * Ø6 hole through it, made through the commands. The hole's diameter, the gap between opposite faces, the body's
 * size, the edge between two faces; an agent's `show` keeps the dimension on the item (labelled AI), and clearing
 * takes it off. Measuring changes nothing in the part.
 */
import { knowledgeTextAt } from "@zhinu/kb-host";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type NiulangSessionMethods, rectangleSketch } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" };
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
const xy = { origin: [0, 0, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] };

describe("niulang.measure on the demo cube", () => {
  let dir: string;
  let url: string;
  let http: Server;
  let refs: { id: string; name: string }[] = [];
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-measure-"));
    for (const [p, t] of Object.entries(newKbFiles("Measure test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
    const b = await join_(url, ben);
    const { id: _i, kind: _k, schemaVersion: _v, ...square } = rectangleSketch({ id: "s", width: 20, height: 20, plane: xy });
    await b.call("niulang.feature.add", { item: "demo-cube", itemTitle: "Demo cube", feature: { feature: "pad", title: "Cube", sketch: square, length: 20 } });
    await b.call("niulang.feature.add", { item: "demo-cube", feature: { feature: "pocket", title: "Hole", type: "through-all", sketch: { plane: { ...xy, origin: [0, 0, 20] }, elements: [{ id: "c", type: "circle", center: [10, 10], radius: 3 }] } } as never });
    refs = (await b.call("niulang.item.get", { item: "demo-cube" })).bodies.flatMap((x) => x.refs.map((r) => ({ id: r.id, name: r.name })));
    b.close();
  }, 120_000);
  afterAll(() => {
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });
  const ref = (re: RegExp) => {
    const r = refs.find((x) => re.test(x.name));
    if (!r) throw new Error(`no ref like ${re} in ${refs.map((x) => x.name).join(", ")}`);
    return r.name;
  };

  it("measures the hole, the gap, the size and an edge, the same numbers as the viewer's code", async () => {
    const b = await join_(url, ben);
    const holeSide = ref(/hole/i);
    expect((await b.call("niulang.measure", { item: "demo-cube", a: { ref: holeSide } })).text).toBe(`${holeSide}: Ø6.00 mm cylinder · 20.00 mm long`);
    const body = (await b.call("niulang.item.get", { item: "demo-cube" })).bodies[0]!.body.id;
    expect((await b.call("niulang.measure", { item: "demo-cube", a: { body } })).text).toMatch(/is 20\.00 × 20\.00 × 20\.00 mm \(X × Y × Z\)$/);
    // The cube's end faces (the pad's start and end): 20 mm apart.
    const [start, end] = [ref(/cube start face/i), ref(/cube end face/i)] /* the pad's two end faces, by name: refs come in id order (3d.jsonl, e18) */;
    const gap = await b.call("niulang.measure", { item: "demo-cube", a: { ref: start }, b: { ref: end } });
    expect(gap.kind).toBe("gap");
    expect(gap.value).toBeCloseTo(20, 3);
    // The hole's axis to a side: 10 mm.
    const side = refs.find((x) => /cube/i.test(x.name) && !/start|end|top|bottom/i.test(x.name))!.name;
    expect((await b.call("niulang.measure", { item: "demo-cube", a: { ref: holeSide }, b: { ref: side } })).value).toBeCloseTo(10, 3);
    // The edge between the top and a side: 20 mm long.
    expect((await b.call("niulang.measure", { item: "demo-cube", a: { edge: [end, side] } })).text).toMatch(/edge 20\.00 mm long$/);
    // Batch 17 item 9.2: three points, the middle one the vertex (the cube's corners): 90°; ΔX/ΔY/ΔZ of two corners.
    const three = await b.call("niulang.measure", { item: "demo-cube", a: { point: [20, 0, 0] }, b: { point: [0, 0, 0] }, c: { point: [0, 0, 20] } });
    expect(three.kind).toBe("angle");
    expect(three.value).toBeCloseTo(90, 3);
    expect(three.via).toEqual([0, 0, 0]);
    expect((await b.call("niulang.measure", { item: "demo-cube", a: { point: [0, 0, 0] }, b: { point: [20, 0, 20] } })).delta).toEqual([20, 0, 20]);
    // Nothing was kept, and nothing in the part changed.
    expect(await b.call("niulang.measurements.get", { item: "demo-cube" })).toEqual([]);
    b.close();
  });

  it("an agent's shown dimension is kept on the item, labelled as the agent's; clearing takes it off", async () => {
    const g = await join_(url, agent);
    const tool = NIULANG_TOOLS.find((t) => t.name === "niulang_measure")!;
    const said = await tool.run({ item: "demo-cube", a: { body: (await g.call("niulang.item.get", { item: "demo-cube" })).bodies[0]!.body.id }, show: true, label: "Overall size" }, (m, p) => g.call(`niulang.${m}` as never, p as never) as never);
    expect(said).toMatch(/20\.00 × 20\.00 × 20\.00 mm .*shown on the 3D view, labelled as yours/);
    const b = await join_(url, ben);
    const kept = await b.call("niulang.measurements.get", { item: "demo-cube" });
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ kind: "size", label: "Overall size", writer: "agent", by: "claude-opus-5-5" });
    // A line of the 3D view's knowledge.jsonl (Qixi Q0012), provenance on it as `prov`.
    const file = knowledgeTextAt(join(dir, "projects/demo-cube/demo-cube/knowledge/knowledge.jsonl")).trim().split("\n").map((l) => JSON.parse(l) as { kind?: string; prov?: { origin: string } }).filter((l) => l.kind === "measurement");
    expect(file[0]!.prov!.origin).toBe("ai");
    // Ben keeps one of his own, then clears the agent's by id, then all.
    await b.call("niulang.measure", { item: "demo-cube", a: { ref: ref(/hole/i) }, show: true });
    const two = await b.call("niulang.measurements.get", { item: "demo-cube" });
    expect(two.map((k) => k.writer)).toEqual(["agent", "human"]);
    expect((await b.call("niulang.measurements.clear", { item: "demo-cube", id: kept[0]!.id })).map((k) => k.writer)).toEqual(["human"]);
    expect(await b.call("niulang.measurements.clear", { item: "demo-cube" })).toEqual([]);
    g.close();
    b.close();
  });
});

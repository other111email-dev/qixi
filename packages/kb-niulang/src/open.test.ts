/**
 * niulang.open (batch 41 v1; Ben, 2026-12-20: "(b) the server resolves the chain"): one call answers a cell and what
 * its first frame needs. Through the session: a part answers as item.get + body.get would; a three-level nested
 * assembly answers every level in the one call (depth adds no round trip). Then, on a fake knowledge base: a cell that
 * contains itself stops, and the transforms compose.
 */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyPoint, type AssemblyView, type ItemView, type NiulangSessionMethods, rectangleSketch, type Transform } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { decodeStepMesh, readStep, stepFaces } from "@qixi/step";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compose } from "@niulang/core";
import { openHandler } from "./open.ts";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";

const ben: Actor = { kind: "human", id: "Ben" };
type S = Methods & NiulangSessionMethods;
const { id: _id, ...plate } = rectangleSketch({ id: "x", width: 40, height: 20 });

describe("niulang.open through the session", () => {
  let dir: string;
  let url: string;
  let http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-open-"));
    for (const [p, t] of Object.entries(newKbFiles("Open test"))) {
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

  it("a part: its view and its body's feature tree, the same as item.get and body.get, in one call", async () => {
    const b = await connectSession<S>(url, ben, WebSocket as never);
    await b.call("niulang.pad", { item: "plate", itemTitle: "Plate", sketch: plate, length: 2 });
    const o = await b.call("niulang.open", { item: "plate" });
    const { timings: _t, ...view } = await b.call("niulang.item.get", { item: "plate" });
    expect(o.kind).toBe("item");
    expect(o.item).toEqual(view);
    const body = view.bodies[0]!.body.id;
    expect(o.trees).toEqual({ [body]: await b.call("niulang.body.get", { body }) });
    // The built body's mesh (the engine's, Niulang D0113), named by its STEP hash (batch 41 m1).
    expect(o.meshes).toEqual([{ step: view.bodies[0]!.step, mesh: true, hash: view.bodies[0]!.body.stepHash }]);
    b.close();
  }, 120_000);

  it("an imported STEP: open makes its mesh first and names it by its hash; the page then needs no STEP (batch 41 m1)", async () => {
    const b = await connectSession<S>(url, ben, WebSocket as never);
    const fixture = join(import.meta.dirname, "../../../fixtures/niulang/ecc83-kb/projects/ecc83-pp/ecc83-enclosure/views/3d/imported/lid.step");
    const { item, step } = await b.call("niulang.step.import", { title: "Lid", file: "lid.step", data: readFileSync(fixture).toString("base64") });
    const o = await b.call("niulang.open", { item });
    const hash = createHash("sha256").update(readFileSync(fixture)).digest("hex").slice(0, 16);
    expect(o.meshes).toEqual([{ step, mesh: true, hash }]);
    const m = decodeStepMesh(new Uint8Array(readFileSync(join(dir, `${step}.mesh`))));
    expect(m.version).toBe(2);
    expect(m.stepHash).toBe(hash);
    // The same faces as occt-import-js reads from the STEP: what the page drew before.
    expect(stepFaces(m.result)).toEqual(stepFaces(await readStep(new Uint8Array(readFileSync(fixture)))));
    b.close();
  }, 120_000);

  it("a three-level nested assembly: every level in the one answer, transforms in the top assembly", async () => {
    const b = await connectSession<S>(url, ben, WebSocket as never);
    await b.call("niulang.assembly.create", { title: "Inner", parts: [{ item: "plate" }, { item: "plate" }] });
    await b.call("niulang.assembly.create", { title: "Middle", parts: [{ item: "inner" }, { item: "plate" }] });
    await b.call("niulang.assembly.create", { title: "Top", parts: [{ item: "middle" }, { item: "plate" }] });
    const top = await b.call("niulang.assembly.get", { item: "top" });
    const middle = await b.call("niulang.assembly.get", { item: "middle" });
    const inner = await b.call("niulang.assembly.get", { item: "inner" });

    const o = await b.call("niulang.open", { item: "top" });
    expect(o.kind).toBe("assembly");
    expect(o.depth).toBe(3);
    expect(o.nestProblems).toBeUndefined();
    const a = o.assembly!;
    // Each sub-assembly's instance as assembly.get answers it, then its parts, `<instance>/<sub-instance>`.
    const mi = top.instances.find((i) => i.view.item.id === "middle")!;
    const ii = middle.instances.find((i) => i.view.item.id === "inner")!;
    expect(a.instances.map((i) => [i.id, i.in ?? null])).toEqual([
      [mi.id, null],
      [`${mi.id}/${ii.id}`, mi.id],
      ...inner.instances.map((x) => [`${mi.id}/${ii.id}/${x.id}`, `${mi.id}/${ii.id}`]),
      ...middle.instances.filter((x) => x !== ii).map((x) => [`${mi.id}/${x.id}`, mi.id]),
      ...top.instances.filter((x) => x !== mi).map((x) => [x.id, null]),
    ]);
    // The top level is as assembly.get answers it.
    expect(a.instances.filter((i) => !i.in).map(({ in: _in, ...i }) => i)).toEqual(top.instances);
    // A part two levels down sits where the three transforms put it.
    const deep = inner.instances[1]!;
    const got = a.instances.find((i) => i.id === `${mi.id}/${ii.id}/${deep.id}`)!;
    const want = compose(mi.transform, compose(ii.transform, deep.transform));
    expect(got.transform.translate.map((x) => +x.toFixed(9))).toEqual(want.translate.map((x) => +x.toFixed(9)));
    expect(got.view.item.id).toBe("plate");
    // The same call for agents (one command API): the tool lists every level.
    const tool = NIULANG_TOOLS.find((t) => t.name === "niulang_open")!;
    const text = await tool.run({ cell: "top" }, (m, p) => b.call(`niulang.${m}` as never, p as never) as never);
    expect(text).toContain("3 levels");
    expect(text).toContain(`${mi.id}/${ii.id}/${deep.id}`);
    b.close();
  }, 180_000);
});

describe("following the nesting (fake knowledge base)", () => {
  const T = (x: number, q: Transform["rotate"] = [0, 0, 0, 1]): Transform => ({ translate: [x, 0, 0], rotate: q });
  const cell = (id: string, kind: "assembly" | "mechanical") => ({ id, title: id, cellKind: kind, kind: "cell", children: [] }) as unknown as ItemView["item"];
  const view = (id: string, kind: "assembly" | "mechanical"): ItemView => ({ item: cell(id, kind), dir: id, bodies: [] });
  const asm = (id: string, parts: [string, "assembly" | "mechanical"][]): AssemblyView => ({
    assembly: { id: `asm-${id}`, instances: [] } as unknown as AssemblyView["assembly"], item: cell(id, "assembly"), interfaces: [],
    instances: parts.map(([p, k], n) => ({ id: `${p}-${n}`, alias: p, transform: T(10 * (n + 1)), view: view(p, k) })),
  });

  it("stops at a cell that contains itself, and says where", async () => {
    const kb: Record<string, AssemblyView> = { a: asm("a", [["b", "assembly"]]), b: asm("b", [["a", "assembly"], ["p", "mechanical"]]) };
    const h = openHandler({
      root: tmpdir(), kindOf: async (i) => (kb[i] ? "assembly" : "mechanical"), hasTree: async () => false, mates: async () => [],
      itemGet: async (p) => view(p.item, "mechanical"), assemblyGet: async (p) => kb[p.item]!, bodyGet: async () => { throw new Error("no tree"); },
      mesh: async () => undefined,
    });
    const o = await h({ item: "a" });
    expect(o.assembly!.instances.map((i) => i.id)).toEqual(["b-0", "b-0/a-0", "b-0/p-1"]);
    expect(o.nestProblems).toEqual(["a › b › a: a contains itself; followed once"]);
  });

  it("composes transforms: the outer one after the inner one", () => {
    const quarter: Transform["rotate"] = [0, 0, Math.SQRT1_2, Math.SQRT1_2]; // 90° about z
    const c = compose(T(10, quarter), T(5, quarter));
    // The inner offset (5, 0, 0) turned by the outer 90° is (0, 5, 0), then moved by (10, 0, 0).
    expect(c.translate.map((x) => +x.toFixed(9))).toEqual([10, 5, 0]);
    // Two quarter turns: a half turn; a point (1, 0, 0) goes to (-1, 0, 0).
    expect(applyPoint({ translate: [0, 0, 0], rotate: c.rotate }, [1, 0, 0]).map((x) => +x.toFixed(9))).toEqual([-1, 0, 0]);
  });
});

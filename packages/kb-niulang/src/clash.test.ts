/**
 * The clash check through the session (Niulang D0090–D0092, batch 16 item 3 "Done"): Ben makes the test
 * hinge's three parts with the commands (blade A with its stop block, blade B, the pin), they're put in an
 * assembly, and the check says: closed, blade B overlaps the stop (100 mm³, by hand); open, B lies on A face
 * to face: touching, not a clash; the pin touches both. A sweep over positions per step (what the drive
 * gives) finds where B clears the stop (2·atan(1/6) ≈ 18.92°, by hand), and the same driven by an angle
 * mate. Same hinge as the engine's test-hinge.ts, whose volumes FreeCAD checks (niulang-engine clash.test.ts).
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NiulangSessionMethods, SketchDraft } from "@niulang/core";
import { rectangleSketch } from "@niulang/core";
import { bladeB, HINGE, serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { main } from "./cli.ts";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const ben: Actor = { kind: "human", id: "Ben" };
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
const draft = (o: Parameters<typeof rectangleSketch>[0]): SketchDraft => { const { id: _i, kind: _k, schemaVersion: _v, ...s } = rectangleSketch(o); return s as SketchDraft; };
const top2 = { origin: [0, 0, 2], normal: [0, 0, 1], xDir: [1, 0, 0] } as never;

describe("the clash check through the session", () => {
  let dir: string, url: string, http: Server;
  let b: Awaited<ReturnType<typeof join_>>;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-clash-"));
    for (const [p, t] of Object.entries(newKbFiles("Clash test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
    b = await join_(url, ben);
    // The hinge's parts, made through the commands (as HINGE in @niulang/engine test-hinge.ts).
    await b.call("niulang.feature.add", { item: "blade-a", itemTitle: "Blade A", feature: { feature: "pad", title: "Plate", sketch: draft({ id: "x", width: 40, height: 10, holes: [{ center: [5, 5], diameter: 4 }] }), length: 2 } });
    await b.call("niulang.feature.add", { item: "blade-a", feature: { feature: "pad", title: "Stop", sketch: draft({ id: "x", width: 5, height: 10, at: [35, 0], plane: top2 }), length: 2 } });
    await b.call("niulang.feature.add", { item: "blade-b", itemTitle: "Blade B", feature: { feature: "pad", title: "Plate", sketch: draft({ id: "x", width: 40, height: 10, holes: [{ center: [5, 5], diameter: 4 }] }), length: 2 } });
    await b.call("niulang.feature.add", { item: "pin", itemTitle: "Pin", feature: { feature: "pad", title: "Pin", sketch: { title: "Pin", elements: [{ id: "c", type: "circle", center: [5, 5], radius: 2 }] } as SketchDraft, length: 4 } });
    // The assembly (no command makes one yet: batch 16 item 1 adds it; the coordinator may swap this for it).
    const items = await b.call("niulang.items.list", {});
    const hinge = join(dir, "projects", "hinge", "hinge");
    mkdirSync(join(hinge, "views", "assembly"), { recursive: true });
    writeFileSync(join(hinge, "README.md"), "---\nid: hinge\nkind: cell\nschemaVersion: 3\ntitle: Test hinge\n---\n");
    writeFileSync(join(hinge, "views", "assembly", "assembly.json"), JSON.stringify({
      id: "asm-hinge", kind: "assembly", schemaVersion: 1,
      instances: [
        { id: "a", item: "blade-a", alias: "Blade A", transform: { translate: [0, 0, 0], rotate: [0, 0, 0, 1] } },
        { id: "b", item: "blade-b", alias: "Blade B", transform: bladeB(60) },
        { id: "pin", item: "pin", alias: "Pin", transform: { translate: [0, 0, 0], rotate: [0, 0, 0, 1] } },
      ],
    }, null, 2));
    expect(items.map((i) => i.id).sort()).toEqual(["blade-a", "blade-b", "pin"]);
  }, 120_000);
  afterAll(() => {
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  it("open at 60°: no clashes; B on A and the pin in both holes are touching, listed apart", async () => {
    const r = await b.call("niulang.clash.check", { assembly: "hinge" });
    expect(r.clashes).toEqual([]);
    expect(r.touching.map((p) => `${p.aAlias}/${p.bAlias}`).sort()).toEqual(["Blade A/Blade B", "Blade A/Pin", "Blade B/Pin"]);
    expect(r.tolerance).toBe(0.01);
    expect(r.text).toMatch(/^No clashes\. Touching \(not clashes, within 0\.01 mm\): /);
  }, 60_000);

  it("closed (a drive's frame): blade B overlaps the stop by 100 mm³, with its overlap as triangles to draw red", async () => {
    const r = await b.call("niulang.clash.check", { assembly: "hinge", transforms: { b: bladeB(0) } });
    expect(r.clashes).toHaveLength(1);
    expect(r.clashes[0]).toMatchObject({ aAlias: "Blade A", bAlias: "Blade B", status: "clash" });
    expect(r.clashes[0]!.volume).toBeCloseTo(HINGE.closedVolume, 4);
    expect(r.clashes[0]!.depth).toBeGreaterThan(1);
    expect(r.clashes[0]!.mesh!.index.length).toBeGreaterThan(0);
    expect(r.text).toMatch(/^1 clash: Blade A and Blade B overlap by 100 mm³ \(2\.00 mm deep\)/);
    const fast = await b.call("niulang.clash.check", { assembly: "hinge", transforms: { b: bladeB(0) }, fast: true });
    expect(fast.clashes.map((p) => p.bAlias)).toEqual(["Blade B"]);
  }, 60_000);

  it("places by a part's name or id; one it doesn't know is refused, never passed over", async () => {
    const shut = await b.call("niulang.clash.check", { assembly: "hinge", transforms: { b: bladeB(0) }, mesh: false });
    expect((await b.call("niulang.clash.check", { assembly: "hinge", transforms: { "blade b": bladeB(0) }, mesh: false })).clashes).toEqual(shut.clashes);
    await expect(b.call("niulang.clash.check", { assembly: "hinge", transforms: { Blade: bladeB(0) } })).rejects.toThrow(/no part "Blade" in Test hinge \(its parts: Blade A \(a\), Blade B \(b\), Pin \(pin\)\)/);
    await expect(b.call("niulang.clash.sweep", { assembly: "hinge", steps: [{ value: 0, transforms: { B2: bladeB(0) } }] })).rejects.toThrow(/no part "B2"/);
  }, 60_000);

  it("a sweep over positions per step (as the drive gives them): the overlap per angle and where B comes clear", async () => {
    const steps = Array.from({ length: 13 }, (_, i) => ({ value: i * 5, transforms: { b: bladeB(i * 5) } }));
    const r = await b.call("niulang.clash.sweep", { assembly: "hinge", steps, label: "Blade B angle", unit: "°" });
    const p = r.pairs.find((x) => x.bAlias === "Blade B")!;
    expect(p.ranges).toEqual([[0, 15]]);
    expect(p.most).toMatchObject({ value: 0 });
    expect(p.most.volume).toBeCloseTo(100, 3);
    expect(p.clearsAt!).toBeCloseTo(HINGE.contactDeg, 0);
    expect(Math.abs(p.clearsAt! - HINGE.contactDeg)).toBeLessThan(0.3); // within the fast check's band
    expect(r.steps.filter((s) => s.exact).length).toBeLessThan(r.steps.length); // OCCT only where the mesh sees crossing (and the ends)
    expect(r.steps[r.steps.length - 1]!.touching.length).toBe(3);
    expect(r.text).toMatch(/Blade A and Blade B overlap from 0° to 15° \(most 100 mm³ at 0°\); already overlapping at 0°; clear from 18\.\d+°/);
    // closing: first contact
    const back = await b.call("niulang.clash.sweep", { assembly: "hinge", steps: [...steps].reverse(), label: "Blade B angle", unit: "°" });
    expect(back.pairs[0]!.firstContact!).toBeCloseTo(HINGE.contactDeg, 0);
    expect(back.text).toContain("first contact at 18.");
    console.log(`sweep: ${r.text}\n${back.text}`);
  }, 120_000);

  it("the tolerance is the assembly's: stored in views/assembly/clash.json", async () => {
    const s = await b.call("niulang.clash.settings", { assembly: "hinge", tolerance: 0.05 });
    expect(s.tolerance).toBe(0.05);
    const file = JSON.parse(readFileSync(join(dir, "projects", "hinge", "hinge", "views", "assembly", "clash.json"), "utf8"));
    expect(Object.values(file)[0]).toMatchObject({ kind: "clash-settings", schemaVersion: 1, tolerance: 0.05 });
    expect((await b.call("niulang.clash.check", { assembly: "hinge" })).tolerance).toBe(0.05);
    await b.call("niulang.clash.settings", { assembly: "hinge", tolerance: 0.01 });
  }, 60_000);

  it("the agent tool and the CLI say the same", async () => {
    const tool = NIULANG_TOOLS.find((t) => t.name === "niulang_clash")!;
    const words = await tool.run({ assembly: "hinge" }, (m, p) => b.call(`niulang.${m}` as never, p as never) as never);
    expect(words).toMatch(/^No clashes\./);
    const out: string[] = [];
    const log = console.log;
    console.log = (...a: unknown[]) => void out.push(a.join(" "));
    try {
      expect(await main(["clash", dir, "hinge"])).toBe(0);
    } finally {
      console.log = log;
    }
    expect(out.join("\n")).toMatch(/No clashes\./);
  }, 60_000);

  // Batch 17 item 2 (Niulang D0119), Ben's scissor test: niulang_clash_sweep couldn't sweep a free turn (only an
  // angle / distance mate), and the drive's limits weren't stored.
  it("a sweep of a free turn (no angle mate): first contact where B meets the stop; From / To from the joint's stored limits", async () => {
    const end = (instance: string, ref: string) => ({ instance, ref });
    await b.call("niulang.mate.add", { assembly: "hinge", mate: { mate: "concentric", title: "Pivot", a: end("b", "Plate side hole1"), b: end("a", "Plate side hole1") } });
    await b.call("niulang.mate.add", { assembly: "hinge", mate: { mate: "coincident", title: "B on A", a: end("b", "Plate start face"), b: end("a", "Plate end face") } });
    const m = await b.call("niulang.mates.get", { assembly: "hinge" });
    expect(m.solve.free.find((f) => f.alias === "Blade B")!.movements).toEqual([expect.stringMatching(/^turn about /)]);
    // Closing from 60° open: the free turn's value is 0 where B is now, so contact is 60 − 18.92 ≈ 41.08° away.
    const ways = await Promise.all([-60, 60].map((to) => b.call("niulang.clash.sweep", { assembly: "hinge", instance: "Blade B", from: 0, to, count: 13 })));
    const closing = ways.find((w) => w.pairs.some((p) => p.firstContact !== undefined))!;
    expect(closing).toBeDefined();
    const contact = closing.pairs.find((p) => p.bAlias === "Blade B")!.firstContact!;
    expect(Math.abs(Math.abs(contact) - (60 - HINGE.contactDeg))).toBeLessThan(0.5);
    expect(closing.label).toMatch(/^Blade B: turn about /);
    expect(closing.unit).toBe("°");
    // The other way opens it: no clash.
    expect(ways.find((w) => w !== closing)!.pairs).toEqual([]);
    // Limits given to the drive are stored on the joint, and the sweep takes them when no from / to is given.
    const lo = Math.sign(contact) * 50;
    await b.call("niulang.drive", { assembly: "hinge", instance: "Blade B", value: 0, min: Math.min(0, lo), max: Math.max(0, lo) });
    const stored = await b.call("niulang.clash.sweep", { assembly: "hinge", instance: "Blade B", count: 11 });
    expect([stored.steps[0]!.value, stored.steps[stored.steps.length - 1]!.value]).toEqual([Math.min(0, lo), Math.max(0, lo)]);
    expect(stored.pairs.length).toBe(1);
    // The agent's tool takes an instance too.
    const tool = NIULANG_TOOLS.find((t) => t.name === "niulang_clash_sweep")!;
    expect(await tool.run({ assembly: "hinge", instance: "Blade B", count: 11 }, (x, p) => b.call(`niulang.${x}` as never, p as never) as never)).toMatch(/Blade A and Blade B/);
  }, 120_000);
});

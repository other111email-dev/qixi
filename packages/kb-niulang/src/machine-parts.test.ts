/**
 * Generated machine parts through the session with the real engine (Niulang 0244, batch 43 n2): a 20 and a 30 tooth gear
 * placed from the library onto a plate's pins at their right distance, mated by gear with no teeth given: the ratio is
 * theirs, a tooth stands in a space and the clash check finds nothing, wherever they are turned; moved 0.2 mm closer it
 * does. Then a gear on its rack, two pulleys, a spring, and a gear changed by hand, whose teeth nobody trusts any more.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NiulangSessionMethods, SketchDraft, Transform } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";

const ben: Actor = { kind: "human", id: "Ben" };
type S = Methods & NiulangSessionMethods;
const spun = (t: Transform) => (2 * Math.atan2(t.rotate[2], t.rotate[3]) * 180) / Math.PI;
const end = (instance: string, ref: string) => ({ instance, ref });

describe("generated machine parts through the session", () => {
  let dir: string, http: Server, b: Awaited<ReturnType<typeof connectSession<S>>>;
  /** A plate with holes at these x (y = 0). */
  const plate = (item: string, xs: number[], more: Record<string, unknown>[] = []) =>
    b.call("niulang.feature.add", { item, itemTitle: item, feature: { feature: "pad", title: "Plate", length: 2, sketch: { title: "Plate", elements: [{ id: "bottom", type: "line", from: [-40, -40], to: [90, -40] }, { id: "right", type: "line", from: [90, -40], to: [90, 40] }, { id: "top", type: "line", from: [90, 40], to: [-40, 40] }, { id: "left", type: "line", from: [-40, 40], to: [-40, -40] }, ...xs.map((x, i) => ({ id: `hole${i + 1}`, type: "circle", center: [x, 0], radius: 1 })), ...more] } as unknown as SketchDraft } });
  const place = (cell: string, inputs: Record<string, string>, assembly: string) => b.call("niulang.library.place", { cell, inputs, assembly });
  const add = (assembly: string, mate: Record<string, unknown>) => b.call("niulang.mate.add", { assembly, mate: mate as never });
  /** Onto the plate at a hole. */
  const seat = async (assembly: string, plateId: string, inst: string, hole: string) => {
    await add(assembly, { mate: "concentric", flip: true, title: `${inst} on ${hole}`, a: end(inst, "axis"), b: end(plateId, `Plate side ${hole}`) });
    // (A hole's axis points down, a gear's up: flipped, as an arrow between them proposes by itself.)
    await add(assembly, { mate: "coincident", title: `${inst} flat`, a: end(inst, "bottom face"), b: end(plateId, "Plate end face") });
  };
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "niulang-cache-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-machine-"));
    for (const [p, t] of Object.entries(newKbFiles("Machine parts test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    b = await connectSession<S>(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, ben, WebSocket as never);
  }, 60_000);
  afterAll(() => {
    b?.close();
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  it("two gears: coupled by their teeth, meshed without overlap wherever they are turned", async () => {
    await plate("gears-plate", [0, 25]);
    await b.call("niulang.assembly.create", { title: "Gears", id: "gears", parts: [{ item: "gears-plate" }] });
    const A = await place("SpurGear", { module: "1", teeth: "20", width: "6", bore: "5" }, "gears");
    const B = await place("SpurGear", { module: "1", teeth: "30", width: "6", bore: "0" }, "gears");
    expect(A).toMatchObject({ item: "gear-m1-z20-w6-b5", built: true, pin: { cell: "SpurGear", generator: "qixi.machine-parts", version: 1, wheel: { kind: "gear", module: 1, teeth: 20 } } });
    expect(A.text).toMatch(/Pitch Ø 20 mm, outside Ø 22 mm.*gear it to another gear's axis/);
    expect(Object.keys(B.refs)).toEqual(expect.arrayContaining(["bottom face", "top face", "axis"]));
    const v = await b.call("niulang.assembly.get", { item: "gears" });
    expect(v.instances[1]!.view.wheel).toMatchObject({ kind: "gear", teeth: 20 });
    const body = v.instances[2]!.view.bodies[0]!;
    expect(body.refs.find((r) => r.name === "axis")).toMatchObject({ geometry: { type: "axis", dir: [0, 0, 1] }, faces: [], role: "datum" });
    const plateId = v.instances[0]!.id, a = A.instance!, w = B.instance!;
    await seat("gears", plateId, a, "hole1");
    await seat("gears", plateId, w, "hole2");
    const p = await b.call("niulang.mate.propose", { assembly: "gears", from: end(a, "axis"), to: end(w, "axis") });
    expect(p.mate).toMatchObject({ mate: "gear", ratio: [20, 30], phase: 0.5 });
    expect(p.question).toBeUndefined();
    expect(p.text).toMatch(/From their teeth: 20 and 30 teeth, 25 mm apart as they should be/);
    const g = await add("gears", { mate: "gear", title: "Gears", a: end(a, "axis"), b: end(w, "axis") });
    expect(g.mate).toMatchObject({ ratio: [20, 30], phase: 0.5 });
    for (const value of [0, 4.5, 31, 100]) {
      const d = await b.call("niulang.drive", { assembly: "gears", instance: a, value, keep: true });
      expect(d.frames[0]!.holds).toBe(true);
      const t = d.frames[0]!.transforms;
      // A tooth of one in a space of the other: the angle between them says it, in B's teeth.
      const off = ((spun(t[w]!) + (spun(t[a]!) * 20) / 30 - 180) / 12 - 0.5) % 1;
      expect(Math.min(Math.abs(off), 1 - Math.abs(off))).toBeLessThan(1e-3);
      const c = await b.call("niulang.clash.check", { assembly: "gears" });
      expect(c.clashes, `turned ${value}`).toEqual([]);
    }
  }, 300_000);

  it("planted: 0.2 mm too close they overlap, and the proposal says how far apart they mesh", async () => {
    await plate("close-plate", [0, 24.8]);
    await b.call("niulang.assembly.create", { title: "Close", id: "close", parts: [{ item: "close-plate" }] });
    const A = await place("SpurGear", { module: "1", teeth: "20", width: "6", bore: "5" }, "close");
    const B = await place("SpurGear", { module: "1", teeth: "30", width: "6", bore: "0" }, "close");
    expect([A.built, B.built]).toEqual([false, false]);
    const plateId = (await b.call("niulang.assembly.get", { item: "close" })).instances[0]!.id;
    await seat("close", plateId, A.instance!, "hole1");
    await seat("close", plateId, B.instance!, "hole2");
    const p = await b.call("niulang.mate.propose", { assembly: "close", from: end(A.instance!, "axis"), to: end(B.instance!, "axis") });
    expect(p.text).toMatch(/they mesh at 25 mm, now 24.8 mm/);
    await add("close", { mate: "gear", title: "Gears", a: end(A.instance!, "axis"), b: end(B.instance!, "axis") });
    const c = await b.call("niulang.clash.check", { assembly: "close" });
    expect(c.clashes).toHaveLength(1);
  }, 200_000);

  it("a pinion on its rack: one pitch circumference a turn, in mesh", async () => {
    // The rack lies on the plate with its back 10 mm + half the pinion's pitch Ø (10 mm) under the pin.
    await plate("rack-plate", [0]);
    await b.call("niulang.assembly.create", { title: "Rack", id: "rack-asm", parts: [{ item: "rack-plate" }] });
    const P = await place("SpurGear", { module: "1", teeth: "20", width: "6", bore: "5" }, "rack-asm");
    const R = await place("GearRack", { module: "1", teeth: "15", width: "6", height: "10" }, "rack-asm");
    const plateId = (await b.call("niulang.assembly.get", { item: "rack-asm" })).instances[0]!.id;
    await seat("rack-asm", plateId, P.instance!, "hole1");
    await add("rack-asm", { mate: "coincident", title: "Rack flat", a: end(R.instance!, "bottom face"), b: end(plateId, "Plate end face") });
    await add("rack-asm", { mate: "distance", title: "Rack's back", offset: -20, flip: true, a: end(R.instance!, "back face"), b: end(plateId, "Plate side bottom") });
    const p = await b.call("niulang.mate.propose", { assembly: "rack-asm", from: end(P.instance!, "axis"), to: end(R.instance!, "back face") });
    expect(p.mate).toMatchObject({ mate: "rack" });
    expect(p.mate.lead).toBeCloseTo(20 * Math.PI, 6);
    expect(p.text).toMatch(/they mesh at 10 mm|10 mm apart as they should be/);
    const m = await add("rack-asm", { mate: "rack", title: "Rack and pinion", a: end(P.instance!, "axis"), b: end(R.instance!, "back face") });
    const t0 = (await b.call("niulang.assembly.get", { item: "rack-asm" })).instances;
    const y = t0.find((i) => i.id === R.instance)!.transform.translate[1];
    expect(y).toBeCloseTo(-10, 6); // its pitch line 10 mm under the pinion's axis
    expect(m.mate.phase).toBeGreaterThanOrEqual(0);
    const from = t0.find((i) => i.id === R.instance)!.transform.translate[0], turn0 = spun(t0.find((i) => i.id === P.instance)!.transform);
    for (const value of [0, 7, 40]) {
      const d = await b.call("niulang.drive", { assembly: "rack-asm", instance: P.instance!, value, keep: true });
      const t = d.frames[0]!.transforms;
      expect(Math.abs(t[R.instance!]!.translate[0] - from)).toBeCloseTo((Math.abs(spun(t[P.instance!]!) - turn0) / 360) * 20 * Math.PI, 3);
      expect((await b.call("niulang.clash.check", { assembly: "rack-asm" })).clashes, `turned ${value}`).toEqual([]);
    }
  }, 300_000);

  it("pulleys by a belt, a spring by its axis and ground ends", async () => {
    await plate("belt-plate", [0, 60]);
    await b.call("niulang.assembly.create", { title: "Belt", id: "belt", parts: [{ item: "belt-plate" }] });
    const A = await place("TimingPulley", { pitch: "XL", teeth: "12", width: "8", bore: "5" }, "belt");
    const B = await place("TimingPulley", { pitch: "XL", teeth: "24", width: "8", bore: "5" }, "belt");
    const plateId = (await b.call("niulang.assembly.get", { item: "belt" })).instances[0]!.id;
    await seat("belt", plateId, A.instance!, "hole1");
    await seat("belt", plateId, B.instance!, "hole2");
    const p = await b.call("niulang.mate.propose", { assembly: "belt", from: end(A.instance!, "axis"), to: end(B.instance!, "axis") });
    expect(p.mate).toMatchObject({ mate: "belt", ratio: [12, 24] });
    await add("belt", { mate: "belt", title: "Belt", a: end(A.instance!, "axis"), b: end(B.instance!, "axis") });
    const t = (await b.call("niulang.drive", { assembly: "belt", instance: A.instance!, value: 90 })).frames[0]!.transforms;
    expect(spun(t[B.instance!]!) / spun(t[A.instance!]!)).toBeCloseTo(0.5, 3);

    const s = await place("CompressionSpring", { wire: "1", outside: "10", length: "30", coils: "6" }, "belt");
    expect(s.text).toMatch(/solid at 8 mm/);
    const refs = (await b.call("niulang.item.get", { item: s.item })).bodies[0]!.refs;
    expect(refs.find((r) => r.name === "bottom face")!.geometry).toMatchObject({ type: "plane" });
    expect(refs.filter((r) => r.lost && ["axis", "bottom face", "top face"].includes(r.name))).toEqual([]);
    const tree = (await b.call("niulang.body.get", { body: (await b.call("niulang.item.get", { item: s.item })).bodies[0]!.body.id })).tree;
    expect(tree.result).toMatchObject({ status: "ok" });
    // (Its box isn't asked: OCCT's is loose round a helix.)
    const level = (n: string) => (refs.find((r) => r.name === n)!.geometry as { origin: number[] }).origin[2]!;
    expect([level("bottom face"), level("top face")].map((z) => +z.toFixed(6))).toEqual([0, 30]);
    await seat("belt", plateId, s.instance!, "hole1");
  }, 200_000);

  it("a gear changed by hand is no longer trusted: its teeth are asked for again", async () => {
    const it0 = await b.call("niulang.item.get", { item: "gear-m1-z30-w6-b0" });
    expect(it0.wheel).toMatchObject({ teeth: 30 });
    const pad = (await b.call("niulang.body.get", { body: it0.bodies[0]!.body.id })).features[0]!.feature;
    await b.call("niulang.feature.edit", { feature: pad.id, set: { length: 7 } });
    const now = await b.call("niulang.item.get", { item: "gear-m1-z30-w6-b0" });
    expect(now.wheel).toBeUndefined();
    // Its axis is where it was put, not lost with the changed shape.
    expect(now.bodies[0]!.refs.find((r) => r.name === "axis")!.lost).toBeFalsy();
    // Undone, it is as it was made.
    await b.call("niulang.undo", {});
    expect((await b.call("niulang.item.get", { item: "gear-m1-z30-w6-b0" })).wheel).toMatchObject({ teeth: 30 });
  }, 120_000);

  it("the agent finds them with their inputs and rules, and places one", async () => {
    const tool = (n: string) => NIULANG_TOOLS.find((t) => t.name === n)!;
    const call = ((m: string, p: Record<string, unknown>) => b.call(`niulang.${m}` as never, p as never)) as never;
    const found = await tool("niulang_library_find").run({ text: "gear" }, call);
    expect(found).toMatch(/SpurGear: .*module 0\.3 .*teeth 9–200.*bore 0 or more .*Rules: .*root diameter/);
    expect(found).toMatch(/GearRack/);
    const placed = await tool("niulang_library_place").run({ cell: "SpurGear", inputs: { module: "1", teeth: "20", width: "6", bore: "5" }, assembly: "gears" }, call);
    expect(placed).toMatch(/already in the project, reused/);
    await expect(Promise.resolve(tool("niulang_library_place").run({ cell: "SpurGear", inputs: { teeth: "8" }, assembly: "gears" }, call))).rejects.toThrow(/at least 9/);
    const at = (await b.call("niulang.items.list", {})).find((i) => i.id === "gear-m1-z20-w6-b5")!.dir;
    expect(at).toBe("projects/gears/gear-m1-z20-w6-b5.cell"); // beside the assembly it was made for
    expect(readFileSync(join(dir, at, "views/3d/library.json"), "utf8")).toMatch(/"wheel"/);
  }, 60_000);
});

/**
 * Mechanisms through the session (Niulang 0243, batch 43 n1 "Done": turning one gear turns the other at the right ratio,
 * and the sweep finds a planted clash). Two round wheels on a plate with two pins, all made with the commands: wheel B
 * carries a peg under it and the plate a post in the peg's way. Then the same mechanism inside a machine: the gearbox's
 * own gears turn there, the machine keeps where they were left, and its sweep finds the same clash.
 *
 * By hand: the wheels are 20 and 40 mm across, 30 mm apart, 20 : 40, so A turned 90° turns B by −45°. B's peg (Ø4, 15 mm
 * from its axis) starts at 90° from +x; the post (Ø4) stands 15 mm from B's axis at 0°. They touch when the two centres
 * are 4 mm apart: 2·asin(4 / (2·15)) = 15.32° between them, so B has turned 90° − 15.32° = 74.68°, and A twice that,
 * 149.36°.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compose, inverse, type NiulangSessionMethods, type SketchDraft, type Transform } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CLASH_CACHE_TRIANGLES, clashCacheOver } from "./clash.ts";
import { endArg, main } from "./cli.ts";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";
import { readNodeMap, writeNodeMap } from "./view-store.ts";

const ben: Actor = { kind: "human", id: "Ben" };
type S = Methods & NiulangSessionMethods;
const CONTACT = 2 * (90 - (2 * Math.asin(4 / 30) * 180) / Math.PI);
const disc = (d: number, holes: [number, number, number][] = [], at: [number, number] = [0, 0]): SketchDraft => ({ title: `Disc ${d}`, elements: [{ id: "rim", type: "circle", center: at, radius: d / 2 }, ...holes.map(([x, y, h], i) => ({ id: `hole${i + 1}`, type: "circle", center: [x, y], radius: h / 2 }))] }) as unknown as SketchDraft;
const on = (z: number) => ({ origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] });
/** Degrees a part has turned about z, in the frame of `up`. */
const spun = (t: Transform, up?: Transform) => { const r = up ? compose(inverse(up), t) : t; return (2 * Math.atan2(r.rotate[2], r.rotate[3]) * 180) / Math.PI; };
const wrap = (d: number) => ((d + 540) % 360) - 180;

describe("a mechanism through the session", () => {
  let dir: string, http: Server, b: Awaited<ReturnType<typeof connectSession<S>>>;
  const asmFile = (id: string) => `projects/${id}/${id}.cell/views/assembly/assembly.jsonl`;
  const pad = (item: string, itemTitle: string | undefined, title: string, sketch: SketchDraft, length: number) =>
    b.call("niulang.feature.add", { item, ...(itemTitle ? { itemTitle } : {}), feature: { feature: "pad", title, sketch, length } });
  const end = (instance: string, ref: string) => ({ instance, ref });
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-mech-"));
    for (const [p, t] of Object.entries(newKbFiles("Mechanism test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    b = await connectSession<S>(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, ben, WebSocket as never);
    await pad("plate", "Plate", "Plate", { title: "Plate", elements: [{ id: "bottom", type: "line", from: [-20, -30], to: [60, -30] }, { id: "right", type: "line", from: [60, -30], to: [60, 30] }, { id: "top", type: "line", from: [60, 30], to: [-20, 30] }, { id: "left", type: "line", from: [-20, 30], to: [-20, -30] }, { id: "hole1", type: "circle", center: [0, 0], radius: 2 }, { id: "hole2", type: "circle", center: [30, 0], radius: 2 }] } as unknown as SketchDraft, 2);
    await pad("plate", undefined, "Post", { ...disc(4, [], [45, 0]), plane: on(2) } as SketchDraft, 10);
    await pad("wheel-a", "Wheel A", "Wheel", disc(20, [[0, 0, 4]]), 4);
    await pad("wheel-b", "Wheel B", "Wheel", disc(40, [[0, 0, 4]]), 4);
    // The peg hangs 4 mm below the wheel, which runs over the post: only the peg meets it.
    await pad("wheel-b", undefined, "Peg", { ...disc(4, [], [0, 15]), plane: on(-4) } as SketchDraft, 4);
    await b.call("niulang.assembly.create", { title: "Gearbox", id: "gearbox", parts: [{ item: "plate" }, { item: "wheel-a" }, { item: "wheel-b" }] });
  }, 180_000);
  afterAll(() => {
    b?.close();
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  let gear = "";
  it("gears: mated on their pins and coupled 20 : 40, turning A turns B half as far the other way", async () => {
    const v = await b.call("niulang.assembly.get", { item: "gearbox" });
    const [plate, a, w] = v.instances.map((i) => i.id) as [string, string, string];
    expect(v.instances[0]!.view.bodies[0]!.refs.map((r) => r.name)).toEqual(expect.arrayContaining(["Plate side hole1", "Plate side hole2", "Plate end face"]));
    const add = (mate: Record<string, unknown>) => b.call("niulang.mate.add", { assembly: "gearbox", mate: mate as never });
    await add({ mate: "concentric", title: "A's pin", a: end(a, "Wheel side hole1"), b: end(plate, "Plate side hole1") });
    await add({ mate: "coincident", title: "A on the plate", a: end(a, "Wheel start face"), b: end(plate, "Plate end face") });
    await add({ mate: "concentric", title: "B's pin", a: end(w, "Wheel side hole1"), b: end(plate, "Plate side hole2") });
    await add({ mate: "distance", title: "B over the plate", offset: 12, a: end(w, "Wheel start face"), b: end(plate, "Plate end face") });
    // Without teeth it asks, and nothing is stored.
    await expect(add({ mate: "gear", title: "Gears", a: end(a, "Wheel side hole1"), b: end(w, "Wheel side hole1") })).rejects.toThrow(/how many teeth/);
    const g = await add({ mate: "gear", title: "Gears", a: end(a, "Wheel side hole1"), b: end(w, "Wheel side hole1"), ratio: [20, 40] });
    gear = g.mate.id;
    expect(g.mate).toMatchObject({ schemaVersion: 2, ratio: [20, 40], provenance: { by: "Ben" } });
    expect(g.mate.phase).toBeGreaterThanOrEqual(0);
    expect(g.solve.coupled).toHaveLength(1);
    expect(g.solve.text).toMatch(/Together: .* turn together, 20 : 40 \(gear\)/);
    const d = await b.call("niulang.drive", { assembly: "gearbox", instance: a, value: 90 });
    expect(d.frames[0]!.holds).toBe(true);
    const turnedA = spun(d.frames[0]!.transforms[a]!), turnedB = spun(d.frames[0]!.transforms[w]!);
    expect(Math.abs(turnedA)).toBeCloseTo(90, 2);
    expect(turnedB / turnedA).toBeCloseTo(-0.5, 3);
  }, 120_000);

  it("the sweep finds the planted clash where the peg meets the post", async () => {
    // B turns from 90° down to 0° either way round; whichever way A turns towards it, the first contact is at the same turn.
    const v = await b.call("niulang.assembly.get", { item: "gearbox" });
    const a = v.instances[1]!.alias, stop = { a: v.instances[0]!.alias, b: v.instances[2]!.alias };
    const still = await b.call("niulang.clash.check", { assembly: "gearbox" });
    expect(still.clashes).toEqual([]);
    const found = [];
    for (const to of [175, -175]) {
      const r = await b.call("niulang.clash.sweep", { assembly: "gearbox", instance: a, from: 0, to, count: 36 });
      for (const p of r.pairs) if (p.firstContact !== undefined) found.push(p);
    }
    expect(found).toHaveLength(1);
    expect([found[0]!.aAlias, found[0]!.bAlias]).toEqual([stop.a, stop.b]);
    // Within the fast check's band (0.03 mm at 15 mm is 0.12° of B, 0.23° of A) and the halving's step.
    expect(Math.abs(Math.abs(found[0]!.firstContact!) - CONTACT)).toBeLessThan(0.5);
  }, 180_000);

  it("changing the teeth meshes them where they stand; tangent, width and slot refuse a missing end in words", async () => {
    const e = await b.call("niulang.mate.edit", { assembly: "gearbox", mate: gear, ratio: [30, 40] });
    expect(e.mate.ratio).toEqual([30, 40]);
    expect(e.solve.moved).toEqual([]);
    expect((await b.call("niulang.mate.edit", { assembly: "gearbox", mate: gear, ratio: [20, 40] })).solve.coupled![0]).toMatch(/20 : 40/);
    const v = await b.call("niulang.assembly.get", { item: "gearbox" });
    await expect(b.call("niulang.mate.add", { assembly: "gearbox", mate: { mate: "width", title: "", a: end(v.instances[1]!.id, "Wheel start face"), b: end(v.instances[0]!.id, "Plate end face") } as never })).rejects.toThrow(/second face/);
    await expect(b.call("niulang.mate.edit", { assembly: "gearbox", mate: "A's pin", type: "gear" })).rejects.toThrow(/teeth/);
  }, 60_000);

  it("inside a machine: the gearbox's gears turn there, the clash check and the sweep see its parts", async () => {
    await b.call("niulang.assembly.create", { title: "Machine", id: "machine", parts: [{ item: "wheel-a" }, { item: "gearbox" }] });
    const v = await b.call("niulang.assembly.get", { item: "machine" });
    const gb = v.instances[1]!.id;
    const m = await b.call("niulang.mates.get", { assembly: "machine" });
    expect(m.mates).toEqual([]);
    expect(m.nested).toHaveLength(5);
    expect(m.solve.inside!.map((f) => f.instance.split("/")[0])).toEqual([gb, gb]);
    const inA = m.solve.inside![0]!.instance, inB = m.solve.inside![1]!.instance;
    const d = await b.call("niulang.drive", { assembly: "machine", instance: inA, value: 60 });
    const t = d.frames[0]!.transforms, t0 = v.instances[1]!.transform;
    expect(t[gb]).toEqual(t0); // the gearbox stays
    expect(spun(t[inB]!, t[gb]) / spun(t[inA]!, t[gb])).toBeCloseTo(-0.5, 3);
    expect(d.text).not.toMatch(/Gearbox,/);
    const c = await b.call("niulang.clash.check", { assembly: "machine" });
    expect(c.clashes).toEqual([]);
    expect(c.skipped).toEqual([]); // a sub-assembly isn't "no STEP body"
    const found = [];
    for (const to of [175, -175]) {
      const r = await b.call("niulang.clash.sweep", { assembly: "machine", instance: inA, from: 0, to, count: 36 });
      for (const p of r.pairs) if (p.firstContact !== undefined) found.push(p);
    }
    expect(found).toHaveLength(1);
    expect(found[0]!.bAlias).toMatch(/^Gearbox › Wheel B/);
    expect(Math.abs(Math.abs(found[0]!.firstContact!) - CONTACT)).toBeLessThan(0.5);
  }, 240_000);

  it("a mate from the machine onto a part inside moves the whole gearbox; keeping a gear's turn stores it in the machine only", async () => {
    const v = await b.call("niulang.assembly.get", { item: "machine" });
    const [wheel, gb] = v.instances.map((i) => i.id) as [string, string];
    const inside = (await b.call("niulang.mates.get", { assembly: "machine" })).solve.inside!;
    const inPlate = (await b.call("niulang.open", { item: "machine" })).assembly!.instances.find((i) => i.in === gb && i.view.item.id === "plate")!.id;
    const p = await b.call("niulang.mate.add", { assembly: "machine", mate: { mate: "coincident", title: "Gearbox on the wheel", a: end(inPlate, "Plate start face"), b: end(wheel, "Wheel end face") } as never });
    expect(p.solve.status).toBe("under");
    const g = (await b.call("niulang.assembly.get", { item: "machine" })).instances.find((i) => i.id === gb)!.transform;
    expect(Math.abs(g.translate[2] - 4)).toBeLessThan(1e-6);
    const before = readFileSync(join(dir, asmFile("gearbox")), "utf8");
    await b.call("niulang.drive", { assembly: "machine", instance: inside[0]!.instance, value: 40, keep: true });
    expect(readFileSync(join(dir, asmFile("gearbox")), "utf8")).toBe(before); // the gearbox's own cell is as it was
    const node = Object.values(readNodeMap(dir, asmFile("machine"))).find((n) => n.kind === "assembly") as { instances: { id: string; poses?: Record<string, Transform> }[] };
    expect(Object.keys(node.instances.find((i) => i.id === gb)!.poses!).sort()).toEqual(inside.map((f) => f.instance.slice(gb.length + 1)).sort());
    // Opened again, it stands as it was left, and its gears still mesh.
    const o = (await b.call("niulang.open", { item: "machine" })).assembly!;
    const at = (id: string) => o.instances.find((i) => i.id === id)!.transform;
    expect(Math.abs(spun(at(inside[0]!.instance), at(gb)))).toBeCloseTo(40, 2);
    expect(Math.abs(spun(at(inside[1]!.instance), at(gb)))).toBeCloseTo(20, 2);
    // A size of the gearbox itself isn't kept from here.
    const over = (await b.call("niulang.mates.get", { assembly: "machine" })).nested!.find((m) => m.mate === "distance")!;
    await expect(b.call("niulang.drive", { assembly: "machine", mate: over.id, value: 8, keep: true })).rejects.toThrow(/Open that assembly/);
    await expect(b.call("niulang.mate.edit", { assembly: "machine", mate: over.id, offset: 8 })).rejects.toThrow(/open that assembly/);
    // Taking the gearbox out takes the mate onto its part too.
    const r = await b.call("niulang.assembly.remove", { assembly: "machine", instance: gb });
    expect(r.removed.mates).toEqual(["Gearbox on the wheel"]);
  }, 120_000);

  it("the agent's tools and the CLI do the same", async () => {
    const tool = (name: string) => NIULANG_TOOLS.find((t) => t.name === name)!;
    const call = ((m: string, p: unknown) => b.call(`niulang.${m}` as never, p as never)) as never;
    const text = String(await tool("niulang_mates").run({ assembly: "gearbox" }, call));
    expect(text).toMatch(/turn together, 20 : 40 \(gear\)/);
    const v = await b.call("niulang.assembly.get", { item: "gearbox" });
    const [plate, a, w] = v.instances.map((i) => i.id) as [string, string, string];
    const p = String(await tool("niulang_mate_propose").run({ assembly: "gearbox", from: end(a, "Wheel side rim"), to: end(w, "Wheel side rim"), mate: "belt", ratio: [18, 36] }, call));
    expect(p).toMatch(/belt, 18 : 36/);
    expect(p).toMatch(/tangent/);
    expect(endArg("gearbox/gear-a/ref:bore")).toEqual({ instance: "gearbox/gear-a", ref: "ref:bore" });
    expect(endArg("enclosure/Standoff 2#end")).toEqual({ instance: "enclosure", ref: "Standoff 2#end" });
    const out: string[] = [];
    const log = console.log;
    console.log = (...x: unknown[]) => void out.push(x.join(" "));
    try {
      await main(["mate", "propose", dir, "gearbox", `${a}/Wheel side hole1`, `${w}/Wheel side hole1`, "--type", "gear", "--ratio", "12:36"]);
    } finally {
      console.log = log;
    }
    expect(out.join("\n")).toMatch(/gear, 12 : 36/);
    expect(plate).toBeTruthy();
  }, 60_000);

  it("a v4 file with v1 mates opens the same and is written as v5 on its next change", async () => {
    const rel = asmFile("gearbox"), abs = join(dir, rel), now = readFileSync(abs, "utf8");
    const old = now.replace('"schemaVersion":5', '"schemaVersion":4').split("\n").filter((l) => !l.includes('"mate":"gear"')).map((l) => (l.includes('"kind":"mate"') ? l.replace('"schemaVersion":2', '"schemaVersion":1') : l)).join("\n");
    writeFileSync(abs, old);
    const map = readNodeMap(dir, rel);
    expect(Object.values(map).filter((n) => n.kind === "mate").every((n) => n.schemaVersion === 2)).toBe(true);
    writeNodeMap(dir, rel, map);
    const text = readFileSync(abs, "utf8");
    expect(JSON.parse(text.split("\n")[0]!)).toMatchObject({ schemaVersion: 5 });
    expect(text.split("\n").filter((l) => l.includes('"kind":"mate"')).every((l) => l.includes('"schemaVersion":2'))).toBe(true);
  });
});

describe("the clash check's memory (0243)", () => {
  it("forgets the parts longest unused past its bound, never those just checked", () => {
    const k = (key: string, triangles: number) => ({ key, triangles });
    expect(clashCacheOver([k("a", 40), k("b", 40), k("c", 40)], new Set(), 100)).toEqual(["a"]);
    expect(clashCacheOver([k("a", 40), k("b", 40), k("c", 40)], new Set(["a"]), 100)).toEqual(["b"]);
    expect(clashCacheOver([k("a", 400)], new Set(["a"]), 100)).toEqual([]);
    expect(clashCacheOver([k("a", 40)], new Set())).toEqual([]);
    expect(CLASH_CACHE_TRIANGLES).toBeLessThanOrEqual(500_000);
  });
});

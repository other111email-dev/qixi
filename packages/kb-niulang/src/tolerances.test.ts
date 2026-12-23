/**
 * Tolerances set once on the part (batch 43 n4, Niulang 0246), through the session's commands: a plate with a Ø8 hole, its
 * pattern copy, a boss and a pocket. Set by hand, the drawing shows them with nothing typed there; an agent's is a
 * proposal even where its other edits aren't, needs its reason, and waits off the drawing until kept; undo; refusals.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { NiulangSessionMethods } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "claude-opus-5-6", model: "claude-opus-5-6", provider: "anthropic" } as Actor;
const to = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
type S = Awaited<ReturnType<typeof to>>;
type P = [number, number];
type V = [number, number, number];
const on = (z: number, title: string, elements: unknown[]) => ({ title, plane: { origin: [0, 0, z] as V, normal: [0, 0, 1] as V, xDir: [1, 0, 0] as V }, elements }) as never;
const rect = (x: number, y: number, w: number, h: number) => ([[x, y, x + w, y], [x + w, y, x + w, y + h], [x + w, y + h, x, y + h], [x, y + h, x, y]] as const).map(([a, b, c, d], i) => ({ id: `s${i}`, type: "line", from: [a, b] as P, to: [c, d] as P }));
const circle = (x: number, y: number, r: number) => [{ id: "c", type: "circle", center: [x, y] as P, radius: r }];

describe("tolerances on a part's sizes", () => {
  let dir: string, url: string, http: Server, b: S, a: S, drawing: string, wall: string, copy: string;
  const id: Record<string, string> = {};
  const dims = async () => Object.fromEntries((await b.call("niulang.drawing.get", { drawing })).dims.map((d) => [d.id, d]));
  const tool = (name: string, args: Record<string, unknown>) => NIULANG_TOOLS.find((t) => t.name === name)!.run(args as never, ((m: string, p: object) => a.call(`niulang.${m}` as never, p as never)) as never);
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = `${NIULANG_ADDON_ID},niulang-drawings`;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    const base = join(homedir(), ".cache", "niulang", "tests");
    mkdirSync(base, { recursive: true });
    dir = mkdtempSync(join(base, "tolerances-"));
    for (const [p, t] of Object.entries(newKbFiles("Tolerances test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
    b = await to(url, ben);
    a = await to(url, agent);
    const add = async (title: string, feature: object) => {
      const r = await b.call("niulang.feature.add", { item: "plate", itemTitle: "Plate", feature: { title, ...feature } as never });
      expect(r.features.at(-1)!.status).toMatchObject({ status: "ok" });
      id[title] = r.changed[0]!;
      return r;
    };
    await add("Plate", { feature: "pad", sketch: on(0, "Outline", rect(0, 0, 60, 40)), length: 10 });
    await add("Boss", { feature: "pad", sketch: on(10, "Boss circle", circle(45, 30, 5)), length: 6 });
    await add("Slot", { feature: "pocket", sketch: on(10, "Slot outline", rect(25, 8, 10, 12)), length: 4 });
    await add("Bore", { feature: "hole", sketch: on(10, "Bore point", circle(10, 10, 1)), size: "M8", diameter: 8 });
    const r = await add("Bores", { feature: "pattern", pattern: "linear", features: [id.Bore], occurrences: 2, direction: [0, 1, 0], length: 20 });
    const refs = r.features.flatMap((f) => f.refs);
    wall = refs.find((x) => x === `ref-${id.Bore}-1-wall`)!;
    copy = refs.find((x) => x.startsWith(`ref-${id.Bores}-2-`) && x.endsWith("-wall"))!;
    expect([wall, copy].every(Boolean), refs.join(" ")).toBe(true);
    drawing = (await b.call("niulang.drawing.create", { item: "plate" })).drawing.id;
    const refOf = (f: string, k: string) => `ref-${id[f]}-${k}`;
    for (const d of [
      { view: "top", a: { ref: copy } },
      { view: "front", a: { ref: refOf("Plate", "start") }, b: { ref: refOf("Plate", "end") } },
      { view: "front", a: { ref: refOf("Slot", "end") }, b: { ref: refOf("Plate", "end") } },
    ]) await b.call("niulang.drawing.dimension", { drawing, ...d });
    await b.call("niulang.drawing.edit", { drawing, set: { sheet: "A3" } });
  }, 240_000);
  afterAll(() => {
    b?.close(); a?.close();
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
    rmSync(process.env.ZHINU_CONFIG_DIR!, { recursive: true, force: true });
  });

  it("H7 on the hole: every hole of it, on the drawing, with nothing typed there and no rebuild", async () => {
    expect((await dims()).d1).toMatchObject({ text: "Ø8", state: "ok" });
    const before = (await b.call("niulang.body.get", { item: "plate" })).tree.result;
    const r = await b.call("niulang.tolerance.set", { refs: [wall], tolerance: "H7" });
    expect(r.size).toMatchObject({ feature: id.Bore, key: "diameter", side: "hole", label: "Ø8 H7", tolerance: { text: "H7", limits: "8.000 to 8.015 mm", by: "Ben" } });
    expect(r.tree.result).toEqual(before);
    expect(r.pending).toEqual([]);
    const g = await b.call("niulang.drawing.get", { drawing });
    expect(g.dims[0]).toMatchObject({ text: "Ø8 H7", limits: "8.000 to 8.015 mm" });
    expect(g.dims[1]!.text).toBe("10"); // no tolerance of its own: plain
    expect(g.svg).toContain("8.000 to 8.015 mm");
    // The copy is the same size.
    expect((await b.call("niulang.tolerance.get", { refs: [copy] })).sizes[0]).toMatchObject({ feature: id.Bore, key: "diameter" });
    expect(r.features.find((f) => f.feature.id === id.Bore)!.text).toContain("Ø8 H7 (8.000 to 8.015 mm)");
  }, 60_000);

  it("the size changes: the class stays, its limits follow; undo takes a tolerance back", async () => {
    await b.call("niulang.feature.edit", { feature: id.Bore!, set: { diameter: 12 } });
    expect((await dims()).d1).toMatchObject({ text: "Ø12 H7", limits: "12.000 to 12.018 mm" });
    await b.call("niulang.feature.edit", { feature: id.Bore!, set: { diameter: 8 } });
    await b.call("niulang.tolerance.set", { feature: "Bore", tolerance: "H8" });
    const u = await b.call("niulang.undo", {});
    expect(JSON.stringify(u)).toContain("H8");
    expect((await dims()).d1!.text).toBe("Ø8 H7");
  }, 90_000);

  it("lengths: the plate's thickness is a width, the pocket's depth a step; limits by hand", async () => {
    const plate = (await b.call("niulang.tolerance.get", { feature: "Plate" })).sizes[0]!;
    expect(plate).toMatchObject({ key: "length", side: "shaft", nominal: 10 });
    await b.call("niulang.tolerance.set", { feature: "Plate", tolerance: "±0.1" });
    await expect(b.call("niulang.tolerance.set", { feature: "Slot", tolerance: "H7" })).rejects.toThrow(/depth or a height/);
    await b.call("niulang.tolerance.set", { feature: "Slot", tolerance: "+0.2/0" });
    const d = await dims();
    expect(d.d2).toMatchObject({ text: "10 ±0.1", limits: "9.90 to 10.10 mm" });
    expect(d.d3).toMatchObject({ text: "4 +0.2/0", limits: "4.00 to 4.20 mm" });
  }, 60_000);

  it("a round face of a pad is a shaft; two flat faces a width or a gap", async () => {
    const side = (n: string, e: string) => `ref-${id[n]}-side-${e}`;
    const boss = side("Boss", "c");
    expect((await b.call("niulang.tolerance.get", { refs: [boss] })).sizes[0]).toMatchObject({ key: `ref:${boss}`, side: "shaft", nominal: 10, round: true });
    await expect(b.call("niulang.tolerance.set", { refs: [boss], tolerance: "H7" })).rejects.toThrow(/hole's class/);
    expect((await b.call("niulang.tolerance.set", { refs: [boss], tolerance: "g6" })).size.tolerance!.limits).toBe("9.986 to 9.995 mm");
    expect((await b.call("niulang.tolerance.get", { refs: [side("Plate", "s1"), side("Plate", "s3")] })).sizes[0]).toMatchObject({ nominal: 60, side: "shaft" });
    const slot = (await b.call("niulang.tolerance.set", { refs: [side("Slot", "s1"), side("Slot", "s3")], tolerance: "H9" })).size;
    expect(slot).toMatchObject({ nominal: 10, side: "hole", feature: id.Slot, tolerance: { limits: "10.000 to 10.036 mm" } });
    await expect(b.call("niulang.tolerance.get", { refs: [side("Plate", "s0"), side("Plate", "s1")] })).rejects.toThrow(/parallel/);
    await expect(b.call("niulang.tolerance.get", { refs: [side("Plate", "s0")] })).rejects.toThrow(/no size of its own/);
  }, 60_000);

  it("the agent proposes, with its reason; the drawing waits; keep and drop touch only the tolerance", async () => {
    await expect(a.call("niulang.tolerance.set", { feature: "Bore", tolerance: "G7" })).rejects.toThrow(/never a guess/);
    await expect(a.call("niulang.feature.edit", { feature: id.Bore!, set: { tolerances: {} } })).rejects.toThrow(/tolerance\.set/);
    const said = await tool("niulang_tolerance", { feature: "Bore", tolerance: "G7", reason: "Ben: \"make it a running fit, G7\"" });
    expect(said).toMatch(/Proposed.*Ø8.*G7.*once the person keeps it/s);
    let d = await b.call("niulang.drawing.get", { drawing });
    expect(d.dims[0]).toMatchObject({ text: "Ø8 H7", waiting: expect.stringContaining("G7 is proposed") });
    expect(d.text).toContain("G7 is proposed");
    expect(d.svg).not.toContain("G7");
    expect((await b.call("niulang.body.get", { item: "plate" })).pending).toEqual([id.Bore]);
    // The person changes the feature meanwhile: dropping the tolerance leaves that.
    await b.call("niulang.feature.edit", { feature: id.Bore!, set: { diameter: 9 } });
    const dropped = await b.call("niulang.feature.decide", { feature: id.Bore!, keep: false });
    const bore = dropped.features.find((f) => f.feature.id === id.Bore)!.feature as { diameter?: number; tolerances?: object; proposal?: unknown; reasons: unknown[] };
    expect(bore).toMatchObject({ diameter: 9, tolerances: { diameter: { class: "H7" } }, reasons: [] });
    expect(bore.proposal).toBeUndefined();
    await b.call("niulang.feature.edit", { feature: id.Bore!, set: { diameter: 8 } });
    await tool("niulang_tolerance", { feature: "Bore", tolerance: "G7", reason: "Ben said so" });
    const kept = await b.call("niulang.feature.decide", { feature: id.Bore!, keep: true });
    expect(kept.pending).toEqual([]);
    d = await b.call("niulang.drawing.get", { drawing });
    expect(d.dims[0]).toMatchObject({ text: "Ø8 G7", limits: "8.005 to 8.020 mm" });
    expect(d.dims[0]!.waiting).toBeUndefined();
    // A person's own word settles a proposal.
    await tool("niulang_tolerance", { feature: "Bore", tolerance: null, reason: "Ben said so" });
    expect((await dims()).d1).toMatchObject({ text: "Ø8 G7", waiting: expect.stringContaining("off is proposed") });
    expect((await b.call("niulang.tolerance.set", { feature: "Bore", tolerance: "H7" })).pending).toEqual([]);
    expect(await tool("niulang_tolerance", { item: "plate" })).toMatch(/H7.*±0\.1/s);
  }, 120_000);

  it("refused, not guessed: a size the table doesn't have, a shaft's class on a hole, words", async () => {
    for (const [t, why] of [["g6", /shaft's class/], ["N1", /no N1/], ["snug", /isn't a tolerance/], ["±9", /above zero/]] as const) await expect(b.call("niulang.tolerance.set", { feature: "Bore", tolerance: t })).rejects.toThrow(why);
    await expect(b.call("niulang.tolerance.set", { feature: "Boss", size: "diameter", tolerance: "±0.1" })).rejects.toThrow(/it has: length/);
  });

  it("the general tolerance: one note on the drawing; none stated until someone says it", async () => {
    expect((await b.call("niulang.drawing.get", { drawing })).svg).not.toContain("Unless noted");
    await expect(a.call("niulang.params.set", { item: "plate", generalTolerance: "m" })).rejects.toThrow(/person's words/);
    expect((await b.call("niulang.params.set", { item: "plate", generalTolerance: "m" })).text).toContain("ISO 2768-m");
    const d = await b.call("niulang.drawing.get", { drawing });
    expect(d.svg).toContain("Unless noted: ISO 2768-m");
    expect(d.text).toContain("unless noted: ISO 2768-m");
    await b.call("niulang.params.set", { item: "plate", generalTolerance: null });
    expect((await b.call("niulang.drawing.get", { drawing })).svg).not.toContain("Unless noted");
  }, 60_000);

  it("follows its feature through a rename, a move in the tree, a suppression and a delete", async () => {
    const top = `ref-${id.Boss}-end`, floor = `ref-${id.Slot}-end`;
    await b.call("niulang.tolerance.set", { refs: [top, floor], tolerance: "±0.2" });
    const d4 = (await b.call("niulang.drawing.dimension", { drawing, view: "front", a: { ref: top }, b: { ref: floor } })).added!.id;
    expect((await dims())[d4]!.text).toBe("10 ±0.2");
    await b.call("niulang.feature.rename", { feature: id.Slot!, title: "Pocket A" });
    expect((await dims())[d4]!.text).toBe("10 ±0.2");
    // Kept with the later of its two features; that one goes before the other, and the tolerance is still the size's.
    await b.call("niulang.feature.move", { feature: id.Slot!, after: id.Plate! });
    expect((await b.call("niulang.body.get", { item: "plate" })).tree.features.indexOf(id.Slot!)).toBeLessThan((await b.call("niulang.body.get", { item: "plate" })).tree.features.indexOf(id.Boss!));
    expect((await dims())[d4]!.text).toBe("10 ±0.2");
    expect((await b.call("niulang.tolerance.set", { refs: [top, floor], tolerance: null })).size.tolerance).toBeUndefined();
    expect((await dims())[d4]!.text).toBe("10");
    // A suppressed feature's size is gone from the drawing, not its tolerance.
    await b.call("niulang.feature.suppress", { feature: id.Slot!, suppressed: true });
    expect((await dims()).d3!.state).toBe("lost");
    await b.call("niulang.feature.suppress", { feature: id.Slot!, suppressed: false });
    expect((await dims()).d3!.text).toBe("4 +0.2/0");
    await b.call("niulang.feature.delete", { feature: id.Slot! });
    expect((await dims()).d3!.state).toBe("lost");
    expect((await b.call("niulang.tolerance.get", { item: "plate" })).sizes.some((x) => x.feature === id.Slot)).toBe(false);
    await b.call("niulang.undo", {});
    expect((await dims()).d3!.text).toBe("4 +0.2/0");
    await b.call("niulang.drawing.dimension", { drawing, remove: d4 });
  }, 240_000);

  it("Manual mode: a tolerance and then another change proposed on one feature; dropping leaves what the person had", async () => {
    const bore = async () => (await b.call("niulang.body.get", { item: "plate" })).features.find((f) => f.feature.id === id.Bore)!.feature as { diameter?: number; tolerances?: Record<string, { class?: string; proposed?: boolean }>; proposal?: unknown };
    await b.call("niulang.tolerance.set", { feature: "Bore", tolerance: "H7" });
    await b.call("prefs.set", { prefs: { agentEdits: "propose" } });
    const m = await to(url, { ...agent, onBehalfOf: "Ben" } as Actor); // the mode is the person's it works for
    try {
      // The person changes the hole while a tolerance waits; an edit proposed after that goes back to theirs, not to before it.
      await tool("niulang_tolerance", { feature: "Bore", tolerance: "H8", reason: "Ben said so" });
      await b.call("niulang.feature.edit", { feature: id.Bore!, set: { diameter: 9 } });
      expect((await m.call("niulang.feature.edit", { feature: id.Bore!, set: { diameter: 11 }, reason: "test" })).pending).toEqual([id.Bore]);
      await b.call("niulang.feature.decide", { feature: id.Bore!, keep: false });
      expect(await bore()).toMatchObject({ diameter: 9, tolerances: { diameter: { class: "H7" } } });
      await b.call("niulang.feature.edit", { feature: id.Bore!, set: { diameter: 8 } });
      // A removal proposed over a waiting tolerance, dropped: no tolerance is left waiting with nothing to keep it by.
      await tool("niulang_tolerance", { feature: "Bore", tolerance: "H8", reason: "Ben said so" });
      await m.call("niulang.feature.delete", { feature: id.Bore!, withDependents: true, reason: "test" });
      await b.call("niulang.feature.decide", { body: (await b.call("niulang.body.get", { item: "plate" })).tree.body, keep: false });
      const now = await bore();
      expect(now.proposal).toBeUndefined();
      expect(now.tolerances!.diameter).toMatchObject({ class: "H7" });
      expect(now.tolerances!.diameter!.proposed).toBeUndefined();
      expect((await dims()).d1).toMatchObject({ text: "Ø8 H7" });
    } finally {
      m.close();
      await b.call("prefs.set", { prefs: { agentEdits: "direct" } });
    }
  }, 240_000);

  it("a body scaled since: the hole's feature number isn't its size, so no tolerance is shown or taken", async () => {
    await b.call("niulang.direct", { op: "scale-body", item: "plate", factor: 2 });
    await expect(b.call("niulang.tolerance.set", { refs: [wall], tolerance: "H8" })).rejects.toThrow(/Ø16 now/);
    const d = (await b.call("niulang.drawing.get", { drawing })).dims[0]!;
    expect(d.text).toBe("Ø16");
    expect(d.limits).toBeUndefined();
  }, 120_000);
});

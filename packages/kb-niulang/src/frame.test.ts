/**
 * Frames through the session's commands with the real engine (batch 44 n4, Niulang 0254): a table of eight bars whose cut
 * list is the one counted by hand and whose lengths are the ones the solids have; changed, drilled, listed in a CSV, by hand
 * and by an agent.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { BodyAnswer, FeatureView, NiulangSessionMethods } from "@niulang/core";
import { freecadAvailable, freecadRead, serverEngine } from "@niulang/engine";
import { type Actor, connectSession, frameProfile, type Methods, sectionArea } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";

const to = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
type S = Awaited<ReturnType<typeof to>>;
const line = (id: string, from: [number, number], end: [number, number]) => ({ id, type: "line", from, to: end });
const L = 1000, W = 600, H = 700;
const top = (w = W) => ({ title: "Table top", plane: { origin: [0, 0, H], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [line("front", [0, 0], [L, 0]), line("right", [L, 0], [L, w]), line("back", [L, w], [0, w]), line("left", [0, w], [0, 0])] });
const legs = (y: number) => ({ title: y ? "Back legs" : "Front legs", plane: { origin: [0, y, 0], normal: [0, -1, 0], xDir: [1, 0, 0] }, elements: [line("l", [0, 0], [0, H]), line("r", [L, 0], [L, H])] });
const table = () => [top(), legs(0), legs(W)];

describe("a table frame", () => {
  let dir: string, cfg: string, http: Server, b: S, a: S, n = 0;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    cfg = process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    const base = join(homedir(), ".cache", "niulang", "tests");
    mkdirSync(base, { recursive: true });
    dir = mkdtempSync(join(base, "frame-"));
    for (const [p, t] of Object.entries(newKbFiles("Frame test"))) { mkdirSync(join(dir, p, ".."), { recursive: true }); writeFileSync(join(dir, p), t); }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    const url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
    b = await to(url, { kind: "human", id: "Ben" });
    a = await to(url, { kind: "agent", id: "claude-opus-5-6", model: "claude-opus-5-6", provider: "anthropic" } as Actor);
  }, 60_000);
  afterAll(() => {
    b?.close(); a?.close();
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES; delete process.env.ZHINU_CONFIG_DIR;
    for (const d of [dir, cfg]) rmSync(d, { recursive: true, force: true });
  });
  const frame = (more: object = {}, item = `table-${++n}`): Promise<BodyAnswer> => b.call("niulang.feature.add", { item, itemTitle: item, feature: { feature: "frame", sketches: table(), profile: { cell: "SquareTube", size: "40x40x2.6" }, ...more } as never });
  const row = (x: BodyAnswer): FeatureView => x.features.find((f) => f.feature.feature === "frame")!;
  const list = (x: BodyAnswer) => row(x).frame!.cuts.map((c) => [c.count, c.length, ...c.angles]);
  const text = (x: BodyAnswer) => readFileSync(join(dir, x.step), "utf8");
  const solids = (x: BodyAnswer) => (text(x).match(/MANIFOLD_SOLID_BREP/g) ?? []).length;
  /** The longest flat side of a bar as the engine built it: its area over the side's flat width. */
  const builtLength = async (x: BodyAnswer, bar: string, flat: number) => {
    const refs = (await b.call("niulang.item.get", { item: x.item })).bodies.flatMap((y) => y.refs);
    const areas = ["left", "right", "top", "bottom"].map((s) => refs.find((r) => r.id === `ref-${row(x).feature.id}-side-${bar}-${s}`)!.faces.reduce((t, f) => t + f.area, 0));
    return Math.max(...areas) / flat;
  };

  it("mitred: eight solids, the cut list counted by hand, the solids as long as it says", async () => {
    const x = await frame();
    expect(row(x).status, x.text).toMatchObject({ status: "ok" });
    // By hand: rails 1000 + 40 and 600 + 40 at 45°, legs 700 − 20 square.
    expect(list(x)).toEqual([[2, 1040, 45, 45], [4, 680, 0, 0], [2, 640, 45, 45]]);
    expect(row(x).frame!.notes).toEqual([]);
    expect(solids(x)).toBe(8);
    expect(x.tree.result).toMatchObject({ status: "ok", unnamed: 0 });
    // A bar's volume is its section times its middle's length: 2 × 1000, 2 × 600 and 4 × 680.
    expect(x.tree.result!.volume!).toBeCloseTo(sectionArea(frameProfile("SquareTube").row.section) * (2 * 1000 + 2 * 600 + 4 * 680), 1);
    expect(x.tree.result!.bbox!.flat()).toEqual([-20, -20, 0, 1020, 620, 720].map((v) => expect.closeTo(v, 4)));
    const members = row(x).frame!.cuts.flatMap((c) => c.members.map((m) => [m, c.length] as const));
    expect(members).toHaveLength(8);
    for (const [m, len] of members) expect(await builtLength(x, m, 40 - 2 * 3.9), m).toBeCloseTo(len, 3);
    expect(x.text).toContain("Cut list: 2 × 1040 mm, 45° / 45°; 4 × 680 mm, square; 2 × 640 mm, 45° / 45°; 6.08 m in all");
    if (freecadAvailable()) {
      const f = freecadRead({ table: text(x) }).table!;
      expect(f).toMatchObject({ solids: 8, valid: true });
      expect(f.volume).toBeCloseTo(x.tree.result!.volume!, 0);
    }
  }, 180_000);

  it("butted and open: other lengths, the same place; a change of size, corner or sketch changes the list and the solids", async () => {
    let x = await frame({ corner: "butt" });
    const id = row(x).feature.id;
    expect(list(x)).toEqual([[2, 1040, 0, 0], [4, 680, 0, 0], [2, 560, 0, 0]]);
    expect(x.tree.result!.volume!).toBeCloseTo(sectionArea(frameProfile("SquareTube").row.section) * (2 * 1040 + 2 * 560 + 4 * 680), 1);
    x = await b.call("niulang.feature.edit", { feature: id, set: { corner: "open", profile: { size: "50x50x3.2" } } });
    expect(row(x).feature).toMatchObject({ profile: { cell: "SquareTube", size: "50x50x3.2", area: 5.88, section: { w: 50 } } });
    expect(list(x)).toEqual([[2, 950, 0, 0], [4, 675, 0, 0], [2, 550, 0, 0]]);
    expect(solids(x)).toBe(8);
    const sk = (row(x).feature as { sketches: string[] }).sketches;
    x = await b.call("niulang.feature.edit", { feature: id, set: { sketches: [top(800), sk[1], { ...legs(800) }] } });
    expect(list(x)).toEqual([[2, 950, 0, 0], [2, 750, 0, 0], [4, 675, 0, 0]]);
    expect(x.tree.result!.bbox![1]![1]).toBeCloseTo(825, 4);
    await expect(b.call("niulang.feature.edit", { feature: id, set: { profile: { size: "41x41x1" } } })).rejects.toThrow(/40x40x2.6/);
  }, 180_000);

  it("angle and T-slot build with every face named; a hole is drilled through one bar and the others stay", async () => {
    for (const cell of ["AngleBar", "TSlotProfile"]) {
      const x = await frame({ profile: { cell }, corner: cell === "AngleBar" ? "mitre" : "open" });
      expect(row(x).status, x.text).toMatchObject({ status: "ok" });
      expect(solids(x)).toBe(8);
      expect(x.tree.result!.unnamed).toBe(0);
      expect(x.refChanges).toEqual([]);
    }
    const x = await frame();
    const y = await b.call("niulang.feature.add", { item: x.item, body: x.body.id, feature: { feature: "hole", size: "M5", sketch: { plane: { origin: [0, 0, H + 20], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [{ id: "p", type: "point", at: [500, 0] }] } } as never });
    expect(y.features.at(-1)!.status, y.text).toMatchObject({ status: "ok" });
    expect(solids(y)).toBe(8);
    // Ø5.5 through two walls of 2.6 mm.
    expect(y.features.at(-1)!.status.delta!).toBeCloseTo(-Math.PI * 2.75 ** 2 * 2 * 2.6, 2);
  }, 240_000);

  it("the parts list: a table used twice asks for twice its bars, in the assembly's words and the CSV", async () => {
    const t = await frame({ title: "Table frame" }, "bench");
    const one = await b.call("niulang.export.parts", { item: "bench" });
    expect(one.lines).toMatchObject([{ cell: "bench", qty: 1, cuts: [{ count: 2, length: 1040 }, { count: 4 }, { count: 2 }] }]);
    const asm = await b.call("niulang.assembly.create", { title: "Workshop", id: "workshop", parts: [{ item: "bench" }, { item: "bench" }] } as never);
    const v = await b.call("niulang.assembly.get", { item: asm.item.id });
    expect(v.bom!.lines).toMatchObject([{ cell: "bench", qty: 2, cuts: [{ frame: "Table frame", profile: "40 × 40 × 2.6 square tube", length: 1040, angles: [45, 45], count: 2 }, {}, {}] }]);
    const p = await b.call("niulang.export.parts", { item: asm.item.id });
    const csv = readFileSync(join(dir, p.file!), "utf8");
    expect(csv.replace(/^\uFEFF/, "").split("\r\n")).toEqual([
      "Line,Name,Part number,Quantity,Profile,Length (mm),Angle 1 (°),Angle 2 (°),Note", "1,bench,,2,,,,,",
      "1.1,Table frame,,4,40 × 40 × 2.6 square tube,1040,45,45,", "1.2,Table frame,,8,40 × 40 × 2.6 square tube,680,0,0,", "1.3,Table frame,,4,40 × 40 × 2.6 square tube,640,45,45,", "",
    ]);
    // Left out: its pieces aren't on the list.
    await b.call("niulang.feature.suppress", { feature: row(t).feature.id, suppressed: true });
    expect((await b.call("niulang.export.parts", { item: "bench", write: false })).lines[0]!.cuts).toBeUndefined();
    // Deleted and made again: in the same body, not one more beside an empty one. A second frame has its own.
    await b.call("niulang.feature.delete", { feature: row(t).feature.id });
    expect((await frame({ corner: "open" }, "bench")).body.id).toBe(t.body.id);
    expect((await frame({ corner: "butt" }, "bench")).body.id).not.toBe(t.body.id);
  }, 180_000);

  it("a brace into a corner is built to its point, as long as the list says; what a later copy adds is said", async () => {
    const x = await frame({ sketches: [{ title: "Gusset", elements: [line("a", [0, 0], [500, 0]), line("b", [0, 500], [0, 0]), line("k", [0, 0], [300, 300])] }] });
    expect(row(x).status, x.text).toMatchObject({ status: "ok" });
    const k = row(x).frame!.cuts.find((c) => c.members.includes("k"))!, tip = 300 * Math.SQRT2 - 20 * Math.SQRT2;
    expect(k).toMatchObject({ count: 1, length: expect.closeTo(tip, 2), note: "one end is cut twice, to a point" });
    // Its top: 32.2 mm of flat, full length in the middle and a millimetre less for each one off it.
    const refs = (await b.call("niulang.item.get", { item: x.item })).bodies.flatMap((y) => y.refs);
    expect(refs.find((r) => r.id === `ref-${row(x).feature.id}-side-k-top`)!.faces.reduce((t, f) => t + f.area, 0)).toBeCloseTo(32.2 * tip - 16.1 ** 2, 1);
    // Said wherever the list is read, or refused: never a list that is quietly short.
    const y = await b.call("niulang.feature.add", { item: x.item, body: x.body.id, feature: { feature: "pattern", pattern: "linear", whole: true, direction: [0, 0, 1], length: 200, occurrences: 2 } as never });
    expect(row(y).frame!.notes.join()).toMatch(/what .* does to its bars isn't in the cut list/);
    expect((await b.call("niulang.export.parts", { item: x.item, write: false })).text).toMatch(/isn't in the cut list/);
  }, 180_000);

  it("no number comes from a T-slot's simplified shape: mass from the maker's area or none, no strength simulation", async () => {
    const one = (size: string, more: object = {}) => frame({ sketches: [{ title: "Bar", elements: [line("a", [0, 0], [500, 0])] }], profile: { cell: "TSlotProfile", size }, ...more });
    const x = await one("40x40");
    const m = await b.call("niulang.mass.get", { item: x.item, density: 2.7 });
    // 5.6 cm² × 50 cm × 2.7 g/cm³
    expect(m.volume).toBeCloseTo(280_000, 0);
    expect(m.mass).toBeCloseTo(756, 2);
    expect(m.centre![0]).toBeCloseTo(250, 3);
    expect([m.area, m.inertia, m.principal]).toEqual([undefined, undefined, undefined]);
    expect(m.text).toMatch(/maker's cross-section, 5.6 cm².*\n?.*aren't given/s);
    expect(m.text).not.toMatch(/inertia about/);
    const none = await one("45x45"), z = await b.call("niulang.mass.get", { item: none.item, density: 2.7 });
    expect([z.mass, z.volume, z.centre]).toEqual([undefined, undefined, undefined]);
    expect(z.text).toMatch(/mass not given[^]*gives no cross-section for T-slot 45 × 45/);
    // A mitred corner keeps the ratio: 2 × 500 along the middle lines.
    const l = await frame({ sketches: [{ title: "L", elements: [line("a", [0, 0], [500, 0]), line("b", [500, 0], [500, 500])] }], profile: { cell: "TSlotProfile", size: "30x30" } });
    expect((await b.call("niulang.mass.get", { item: l.item })).volume).toBeCloseTo(310_000, 0);
    // Changed further: what that takes from the real bar isn't known.
    await b.call("niulang.feature.add", { item: x.item, body: x.body.id, feature: { feature: "split", plane: { origin: [250, 0, 0], normal: [1, 0, 0] } } as never });
    expect((await b.call("niulang.mass.get", { item: x.item, density: 2.7 })).text).toMatch(/isn't counted: other features change/);
    const s = await b.call("niulang.strength.get", { item: none.item });
    expect(JSON.stringify(s)).toMatch(/T-slot bars, whose webs and corners are drawn simplified/);
    await expect(b.call("niulang.strength.run", { item: none.item })).rejects.toThrow(/T-slot bars/);
    // A bar from the library, alone, the same; a tube is weighed as it is drawn, with its inertia.
    const p = await b.call("niulang.library.place", { cell: "TSlotProfile", inputs: { size: "40x40", length: "500" } });
    const lib = await b.call("niulang.mass.get", { item: p.item, density: 2.7 });
    expect(lib.mass).toBeCloseTo(756, 2);
    const t = await frame({ sketches: [{ title: "Bar", elements: [line("a", [0, 0], [500, 0])] }] });
    const w = await b.call("niulang.mass.get", { item: t.item });
    expect(w.inertia).toBeDefined();
    expect(w.notes).toBeUndefined();
  }, 180_000);

  it("lines no frame can follow are refused before anything is written", async () => {
    const bad = (feature: object) => frame({ sketches: [{ title: "s", elements: [] }], ...feature }, "never");
    await expect(bad({ sketches: [{ elements: [line("a", [0, 0], [500, 0]), line("b", [250, -100], [250, 100])] }] })).rejects.toThrow(/cross/);
    await expect(bad({ sketches: table(), profile: { cell: "RoundTube" } })).rejects.toThrow(/coped/);
    await expect(bad({ sketches: table(), profile: { cell: "Beam" } })).rejects.toThrow(/SquareTube/);
    await expect(b.call("niulang.item.get", { item: "never" })).rejects.toThrow(/never/);
    await expect(b.call("niulang.sketch.list", { item: "never" })).rejects.toThrow(/never/);
  }, 60_000);

  it("an agent makes one with its tools and reads the cut list; the CSV too", async () => {
    const tool = (name: string) => NIULANG_TOOLS.find((t) => t.name === name)!;
    const call = ((m: string, p: Record<string, unknown>) => a.call(`niulang.${m}` as never, p as never)) as never;
    const said = String(await tool("niulang_feature_add").run({ item: "agent-table", itemTitle: "Agent table", feature: { feature: "frame", sketches: table(), profile: { cell: "TSlotProfile", size: "40x40" }, corner: "butt" }, reason: "asked for a table frame" }, call));
    expect(said).toContain("2 × 1040 mm, square; 4 × 680 mm, square; 2 × 560 mm, square");
    expect(String(await tool("niulang_export").run({ format: "csv", item: "agent-table" }, call))).toMatch(/2 × 1040 mm 40 × 40 T-slot aluminium, square.*Wrote .*agent-table-parts\.csv/s);
  }, 120_000);
});

/**
 * The whole BOM and the buying file (Qixi Q0115, batch 54) through the command API: the made-up rover, whose numbers are
 * worked out by hand in rover-fixture.ts, and the Knob arm example as it comes with Qixi.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type Actor, buyCsv, buyList, buyQuestions, type BuyPlan, childRows, connectSession, emptyPlan, type Methods, topRow, type TreeRow, type WholeBom } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
import { PartLibraries } from "./part-libraries.ts";
import { buildRover, writeCell } from "./rover-fixture.ts";
import { wholeBomHandlers } from "./whole-bom-host.ts";

const tmp = [mkdtempSync(join(tmpdir(), "zhinu-whole-")), mkdtempSync(join(tmpdir(), "zhinu-cfg-")), mkdtempSync(join(tmpdir(), "zhinu-cache-"))];
process.env.ZHINU_KB = tmp[0];
process.env.ZHINU_CONFIG_DIR = tmp[1];
process.env.ZHINU_CACHE_DIR = tmp[2];
process.env.ZHINU_FEATURES = "layout";
const kb = tmp[0]!;
const ben: Actor = { kind: "human", id: "Ben" };

let s: Awaited<ReturnType<typeof connectSession>>;
let close: () => void, url: string;
const call = <M extends keyof Methods>(m: M, p: Methods[M]["params"]) => s.call(m, p);
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(import.meta.dirname, "../../../fixtures/kicad") });
  close = () => http.close();
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  s = await connectSession(url, ben, WebSocket as never);
  await buildRover(call, kb);
}, 120_000);
afterAll(() => {
  s.close();
  close();
  for (const d of tmp) rmSync(d, { recursive: true, force: true });
});

const needs = (w: WholeBom, build: Record<string, number>, boards: BuyPlan["boards"] = {}) => Object.fromEntries(buyList(w, { boards }, build).lines.map((l) => [w.parts[l.part]!.name + (w.parts[l.part]!.config ? ` (${w.parts[l.part]!.config})` : ""), l.need]));
const words = (w: WholeBom, r: TreeRow) => r.cells.map((c) => (c ? `${c.qty} ${w.parts[c.part]!.name}${w.parts[c.part]!.config ? ` (${w.parts[c.part]!.config})` : ""}` : "–")).join(" | ");

it("2 Standard and 1 Explorer: every number as worked out by hand, boards bare and assembled", async () => {
  const w = await call("bom.whole", { cell: "rover" });
  expect(w.variants.map((v) => [v.name, v.depth, v.basedOn])).toEqual([["Standard", 0, undefined], ["Explorer", 1, "Standard"]]);
  const mix = { Standard: 2, Explorer: 1 };
  const loose = { Camera: 1, "Screw M3 × 8": 66, Motor: 8, "Motor, large": 4, Chassis: 3, "Drive program": 3 };
  expect(needs(w, mix)).toEqual({ "Motor board (standard)": 12, "main-board (lite)": 2, "main-board (full)": 1, ...loose });
  const bare = { "motor-board": "bare", "main-board": "bare" } as const;
  expect(needs(w, mix, bare)).toEqual({ "motor-board": 12, "main-board": 3, "MCU-32": 15, "Capacitor 22u": 66, "Resistor 10k": 27, "Connector USB-C": 3, "MAG-3": 1, ...loose });
  expect(w.nodes[w.parts[w.variants[0]!.part]!.node!]!.notes).toBeUndefined();
  // Where a number comes from: 66 screws are 6 in each rover and 4 in each wheel unit.
  const screws = buyList(w, { boards: bare }, mix).lines.find((l) => w.parts[l.part]!.partNumber === "M3X8")!;
  expect(screws.from.map((f) => [w.parts[f.in!]!.name, f.times, f.each]).sort()).toEqual([["Explorer", 1, 6], ["Standard", 2, 6], ["Wheel unit", 4, 4], ["Wheel unit", 8, 4]].map(([n, t, e]) => [n === "Explorer" || n === "Standard" ? "Rover" : n, t, e]).sort());
  // The three approved makers of the library part, the preferred one first.
  expect(Object.values(w.parts).find((p) => p.name === "Capacitor 22u")!.approved.map((a) => `${a.mpn}, ${a.maker}`)).toEqual(["CP22-0805, Maker A", "C22-0805, Maker B", "MC22UF, Maker C"]);
});

it("the tree side by side: not in a variant is a dash, not fitted is 0, another part keeps its row", async () => {
  const w = await call("bom.whole", { cell: "rover" });
  const top = childRows(w, topRow(w, ["Standard", "Explorer"]).cells);
  expect(top.map((r) => words(w, r))).toEqual(["– | 1 Camera", "1 Chassis | 1 Chassis", "1 main-board (lite) | 1 main-board (full)", "6 Screw M3 × 8 | 6 Screw M3 × 8", "4 Wheel unit (small) | 4 Wheel unit (large)"]);
  const main = childRows(w, top[2]!.cells);
  expect(main.map((r) => `${r.cells[0]!.refs.join(",")}: ${words(w, r)}`)).toEqual(["C1,C2,C3,C4,C5,C6: 6 Capacitor 22u | 6 Capacitor 22u", "J1: 1 Connector USB-C | 1 Connector USB-C", "R1: 1 Resistor 10k | 1 Resistor 10k", "U1: 1 MCU-32 | 1 MCU-32", "U4: 0 MAG-3 | 1 MAG-3", "Drive program: 1 Drive program | 1 Drive program"]);
  expect(main.map((r) => r.differs)).toEqual([false, false, false, false, true, false]);
  expect(w.parts[main[5]!.cells[0]!.part]).toMatchObject({ kind: "program", runsOn: "U1 of main-board" });
  expect(childRows(w, top[4]!.cells).filter((r) => r.differs).map((r) => words(w, r))).toEqual(["1 Motor | 1 Motor, large"]);
});

it("the buying file: beside the design, only what is named changes, told to everybody, and refused in words", async () => {
  const told: string[] = [];
  s.on("buying", (e) => told.push(e.cell));
  expect(await call("bom.plan", { cell: "rover" })).toEqual({ cell: "rover", kept: true, plan: emptyPlan() });
  await call("bom.setPlan", { cell: "rover", change: { build: { Standard: 2 }, boards: { "motor-board": "bare" } } });
  const r = await call("bom.setPlan", { cell: "rover", change: { build: { Explorer: 1 }, have: { "mpn:D-100": 3 } } });
  expect(r.plan).toEqual({ schemaVersion: 1, build: { Standard: 2, Explorer: 1 }, have: { "mpn:D-100": 3 }, ordered: {}, boards: { "motor-board": "bare" }, maker: {} });
  expect(JSON.parse(readFileSync(join(kb, "projects/rover/rover.cell/production/buying.json"), "utf8"))).toEqual(r.plan);
  expect(told).toEqual(["rover", "rover"]);
  await expect(call("bom.setPlan", { cell: "rover", change: { have: { "mpn:D-100": -1 } } })).rejects.toThrow(/whole number/);
  await expect(call("bom.setPlan", { cell: "rover", change: { price: { x: 1 } } as never })).rejects.toThrow(/no "price"/);
  const w = await call("bom.whole", { cell: "rover" }), list = buyList(w, r.plan, r.plan.build);
  expect(buyQuestions(w, r.plan, list)).toMatchObject({ boards: ["main-board"] });
  expect(list).toMatchObject({ complete: true, missing: [], said: [] });
  expect(buyCsv(w, r.plan, list)).toContain("Motor,MOT-S,Maker D,D-100,5,");
  // A file from a newer Qixi is said, and not written over.
  const file = join(kb, "projects/rover/rover.cell/production/buying.json"), was = readFileSync(file, "utf8");
  writeFileSync(file, `{"schemaVersion":2}`);
  await expect(call("bom.setPlan", { cell: "rover", change: { build: { Standard: 1 } } })).rejects.toThrow(/newer Qixi/);
  expect(readFileSync(file, "utf8")).toBe(`{"schemaVersion":2}`);
  writeFileSync(file, was);
});

it("an open cell counts as it is on screen, and a board with no variant chosen is said", async () => {
  writeCell(kb, "two-boards", "Two boards", { instances: [["Main", "main-board"], ["Gone", "never-made"]] });
  const w = await call("bom.whole", { cell: "two-boards" }), list = buyList(w, { boards: {} }, { "As drawn": 1 }), { lines } = list;
  expect(lines.map((l) => [w.parts[l.part]!.name, l.need, w.parts[l.part]!.problem])).toEqual([["main-board", 1, "No variant is chosen for main-board: full, lite"], ["Gone", 1, "The cell never-made isn't in this knowledge base"]]);
  await call("cell.open", { id: "my/main-board" });
  const u4 = Object.values((await call("state.get", {}))!.project.sheets).flatMap((x) => x.symbols).find((x) => x.fields["MPN"] === "MAG-3")!;
  await call("dispatch", { commands: { type: "symbol.setField", args: { uuid: u4.uuid, name: "MPN", value: "MAG-4" } } as never, why: "test" });
  expect(Object.keys((await call("bom.whole", { cell: "rover" })).parts)).toContain("mpn:MAG-4");
  await call("undo", {});
  // A part that names its cell in a Design field, by the cell's name, as the layout reads it; a second cell of that name is noticed.
  writeCell(kb, "lens", "Lens holder", { instances: [["L", "lens-glass"]] });
  writeCell(kb, "lens-glass", "Glass", { meta: { sourcing: { mpn: "GL-1" } } });
  for (const [name, value] of [["MPN", ""], ["Design", "Lens holder"]]) await call("dispatch", { commands: { type: "symbol.setField", args: { uuid: u4.uuid, name, value } } as never, why: "test" });
  const named = async () => await call("bom.whole", { cell: "main-board" });
  expect(Object.keys((await named()).parts)).toContain("mpn:GL-1");
  writeCell(kb, "lens-2", "Lens holder", {});
  const two = await named();
  expect(Object.keys(two.parts)).not.toContain("mpn:GL-1");
  expect(Object.values(two.nodes).flatMap((n) => n.missing ?? []).join()).toContain("2 cells are named Lens holder: put its id in the part's Design field");
  for (const id of ["lens", "lens-glass", "lens-2"]) rmSync(join(kb, `projects/rover/${id}.cell`), { recursive: true });
  await call("undo", {});
  await call("undo", {});
});

it("Knob arm: the servo is one part, the supply is said, the stand and the arm are to make", async () => {
  await call("examples.add", { id: "knob-arm" });
  const w = await call("bom.whole", { cell: "knob-arm" }), list = buyList(w, { boards: {} }, { "As drawn": 1 }), { lines } = list;
  expect(lines.map((l) => [w.parts[l.part]!.name, w.parts[l.part]!.kind, l.need])).toEqual([
    ["Arduino UNO R3", "part", 1], ["Breadboard", "part", 1], ["Potentiometer 10k", "part", 1], ["Resistor 1", "part", 1], ["Servo FS90", "part", 1],
    ["Arm", "make", 1], ["Stand", "make", 1], ["Weight", "make", 1], ["Knob arm", "program", 1],
  ]);
  expect(list.missing).toEqual(["V1 (6) is only in the simulation. What powers Servo FS90 isn't drawn, so it isn't on the list."]);
  expect(list.power).toEqual([{ cell: "knob-arm", title: "Knob arm", sources: ["V1 (6)"], feeds: ["Servo FS90"] }]);
  expect(existsSync(join(kb, "projects/knob-arm/knob-arm.cell/production"))).toBe(false); // looking writes nothing
});

it("lines added by hand: kept with the design, with who and a history, taken back, and by an agent with its model", async () => {
  const buy = async () => { const w = await call("bom.whole", { cell: "knob-arm" }), l = buyList(w, { boards: {} }, { "As drawn": 1 }); return { complete: l.complete, power: l.power.length, names: l.lines.map((x) => w.parts[x.part]!.name) }; };
  const folder = join(kb, "projects/knob-arm/knob-arm.cell/views/config"), r = await call("bom.setLines", { cell: "knob-arm", change: { set: [{ name: "Battery holder, 4 × AA", qty: 1, kind: "buy", powers: true }] } });
  expect(r.ids).toEqual(["battery-holder-4-aa"]);
  expect(await buy()).toMatchObject({ complete: true, power: 0, names: expect.arrayContaining(["Battery holder, 4 × AA"]) as never });
  expect(readFileSync(join(folder, "config.jsonl"), "utf8")).toMatch(/"schemaVersion":4[^]*"line":"battery-holder-4-aa".*"by":"Ben","at":"20/);
  await call("bom.setLines", { cell: "knob-arm", change: r.undo });
  expect(await buy()).toMatchObject({ complete: false, power: 1 });
  await call("bom.setLines", { cell: "knob-arm", change: { power: "none" } });
  expect(await buy()).toMatchObject({ complete: true, power: 0 });
  const past = readdirSync(join(folder, "history")).flatMap((f) => readFileSync(join(folder, "history", f), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { why?: string }));
  expect(past.map((x) => x.why).filter(Boolean)).toEqual(["added Battery holder, 4 × AA", "removed Battery holder, 4 × AA", "said that nothing need be bought to power it"]);
  // A made part that is really bought: the cell it is says so.
  await call("bom.setLines", { cell: "knob-arm-weight", change: { got: "buy" } });
  expect(Object.values((await call("bom.whole", { cell: "knob-arm" })).parts).find((p) => p.cell === "knob-arm-weight")).toMatchObject({ kind: "part", got: "buy" });
  await expect(call("bom.setLines", { cell: "knob-arm", change: { set: [{ name: "x", qty: 0, kind: "buy" }] } })).rejects.toThrow(/whole number from 1/);
  const bot = await connectSession(url, { kind: "agent", id: "bot", model: "test-model", provider: "none", onBehalfOf: "Ben" }, WebSocket as never);
  await bot.call("bom.setLines", { cell: "knob-arm", change: { set: [{ name: "Phone app", qty: 1, kind: "program", version: "1.0" }] } });
  bot.close();
  expect((await call("cell.table", { cell: "knob-arm" })).table!.lines).toMatchObject([{ id: "phone-app", by: "Ben", model: "test-model" }]);
});

it("two people add lines at once, and both keep theirs; a line changed since isn't taken over", async () => {
  const other = await connectSession(url, { kind: "human", id: "Olga" }, WebSocket as never);
  try {
    writeCell(kb, "lines", "Lines", { instances: [["Cam", "rover-camera"]] });
    const n = Array.from({ length: 12 }, (_, i) => i);
    await Promise.all(n.map((i) => (i % 2 ? other : s).call("bom.setLines", { cell: "lines", change: { set: [{ name: `Wire ${i}`, qty: i + 1, kind: "buy" }] } })));
    const lines = async () => (await call("cell.table", { cell: "lines" })).table!.lines!;
    expect((await lines()).map((l) => `${l.name} ${l.qty} ${l.by}`).sort()).toEqual(n.map((i) => `Wire ${i} ${i + 1} ${i % 2 ? "Olga" : "Ben"}`).sort());
    const read = (await lines()).find((l) => l.id === "wire-0")!;
    await other.call("bom.setLines", { cell: "lines", change: { set: [{ id: "wire-0", name: "Wire 0", qty: 9, kind: "buy" }] } });
    await expect(call("bom.setLines", { cell: "lines", change: { remove: ["wire-0"], was: { "wire-0": read.at! } } })).rejects.toThrow(/changed by Olga since/);
  } finally {
    other.close();
  }
});

it("two people change different lines at once, and both keep theirs", async () => {
  const other = await connectSession(url, { kind: "human", id: "Olga" }, WebSocket as never);
  try {
    writeCell(kb, "shared", "Shared", { instances: [["Cam", "rover-camera"]] });
    const n = Array.from({ length: 20 }, (_, i) => i);
    await Promise.all(n.map((i) => (i % 2 ? other : s).call("bom.setPlan", { cell: "shared", change: { have: { [`part-${i}`]: i + 1 } } })));
    expect((await call("bom.plan", { cell: "shared" })).plan.have).toEqual(Object.fromEntries(n.map((i) => [`part-${i}`, i + 1])));
  } finally {
    other.close();
  }
});

it("a file that can't be read, in part or whole, makes the list incomplete and says why", async () => {
  writeCell(kb, "holder", "Holder", { instances: [["C1", "rover-camera"], ["C2", "rover-camera"], ["C3", "rover-camera"]] });
  const file = join(kb, "projects/rover/holder.cell/views/assembly/assembly.jsonl"), good = readFileSync(file, "utf8"), lines = good.trim().split("\n");
  const look = async (text: string, cell = "holder") => {
    writeFileSync(file, text);
    const w = await call("bom.whole", { cell });
    return buyList(w, { boards: {} }, { "As drawn": 1 });
  };
  expect(await look(good)).toMatchObject({ complete: true, lines: [{ need: 3 }] });
  expect(await look([lines[0], lines[1]!.slice(0, -9), ...lines.slice(2)].join("\n"))).toMatchObject({ complete: false, lines: [{ need: 2 }], missing: ["The assembly of Holder: 1 line can't be read: what it places isn't counted."] });
  expect((await look([lines[0], "<<<<<<< a", lines[1], "=======", lines[2], ">>>>>>> b", lines[3]].join("\n"))).missing[0]).toMatch(/two versions of it were merged and not settled/);
  expect((await look(good.replace('"schemaVersion":5', '"schemaVersion":99'))).missing[0]).toMatch(/newer Qixi \(format 99; this one reads up to 5\)/);
  // The same a level up, where the cell would else be one more thing to buy.
  writeCell(kb, "above", "Above", { instances: [["H", "holder"]] });
  expect((await look("{broken", "above")).missing[0]).toMatch(/The assembly of Holder can't be read/);
  writeFileSync(file, good);
  mkdirSync(join(kb, "projects/rover/holder.cell/views/config"), { recursive: true });
  writeFileSync(join(kb, "projects/rover/holder.cell/views/config/config.jsonl"), '{"kind":"config","schemaVersion":99}\n');
  expect((await look(good, "above")).missing.join("\n")).toMatch(/The variants of Holder can't be read[^]*counted as drawn/);
  rmSync(join(kb, "projects/rover/holder.cell/views/config"), { recursive: true });
});

it("a frame's cut list isn't on the list, and that is said; what is supplied with a part isn't bought", async () => {
  writeCell(kb, "table-frame", "Table frame", { modelled: true });
  const file = join(kb, "projects/rover/table-frame.cell/views/3d/3d.jsonl");
  writeFileSync(file, `${readFileSync(file, "utf8")}{"id":"table-frame-pad-1","kind":"feature","feature":"frame"}\n`);
  writeCell(kb, "framed", "Framed", { instances: [["F", "table-frame"], ["Cam", "rover-camera"]] });
  const asm = join(kb, "projects/rover/framed.cell/views/assembly/assembly.jsonl");
  writeFileSync(asm, readFileSync(asm, "utf8").replace('"name":"Cam"', '"name":"Cam","supplied":true'));
  const w = await call("bom.whole", { cell: "framed" }), l = buyList(w, { boards: {} }, { "As drawn": 1 });
  expect(l.lines.map((x) => w.parts[x.part]!.name)).toEqual(["Table frame"]);
  expect(l.missing[0]).toMatch(/The profiles to saw for it aren't on this list/);
});

it("asked again, the answer is kept until something of it changes", async () => {
  writeCell(kb, "kept", "Kept", { instances: [["C1", "rover-camera"]] });
  const libraries = new PartLibraries(() => kb);
  const h = wholeBomHandlers({ workspace: () => kb, openCell: () => undefined, live: () => new Map(), libraries: () => libraries, changed: () => {}, linesChanged: () => {} });
  const old = new Date(Date.now() - 60_000), files = ["kept.cell/README.md", "kept.cell/views/assembly/assembly.jsonl", "rover-camera.cell/README.md"].map((f) => join(kb, "projects/rover", f));
  for (const f of files) utimesSync(f, old, new Date(Date.now() - 60_000));
  // (A file changed in the last two seconds isn't trusted by its time: read again.)
  await new Promise((ok) => setTimeout(ok, 2100));
  const ask = () => h["bom.whole"]({ cell: "kept" }, { actor: ben });
  const a = await ask();
  expect(await ask()).toBe(a);
  writeFileSync(files[2]!, readFileSync(files[2]!, "utf8").replace("CAM-1", "CAM-2"));
  const b = await ask();
  expect([Object.keys(a.parts), Object.keys(b.parts)].map((p) => p.some((x) => x === "mpn:CAM-2"))).toEqual([false, true]);
}, 20_000);

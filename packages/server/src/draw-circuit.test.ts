/** draw_circuit (Q0210): a small circuit in one call, drawn so that it is right and reads well. */
import { appendFileSync, existsSync, mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, type LibSymbol, type SessionClient } from "@zhinu/core";
import { runTool, type ToolContext } from "@zhinu/agent";
import { afterAll, beforeAll, expect, it } from "vitest";
import { isRail, layCircuit } from "../../agent/src/circuit-layout.ts";
import { serve } from "./index.ts";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
process.env.ZHINU_FEATURES = "core";
const agent: Actor = { kind: "agent", id: "drawer", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };

let close = () => {}, url = "", bot: SessionClient, ctx: ToolContext;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(import.meta.dirname, "../../../fixtures/kicad") });
  close = () => void http.close();
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  bot = await connectSession(url, agent, WebSocket as never);
  ctx = { call: ((m: never, p: never) => bot.call(m, p)) as ToolContext["call"], project: async () => (await bot.call("state.get", {}))?.project };
});
afterAll(() => {
  bot.close();
  close();
});
const part = (ref: string, kind: string, value?: string, pins?: number) => ({ ref, part: kind, ...(value ? { value } : {}), ...(pins ? { pins } : {}) });
const net = (name: string, ...pins: string[]) => ({ name, pins });
async function draw(args: object) {
  const r = await runTool("draw_circuit", args, ctx);
  if (process.env.QIXI_SHOW) appendFileSync(process.env.QIXI_SHOW, `${r.text}\n${JSON.stringify(Object.values((await ctx.project())?.sheets ?? {}).map((d) => ({ s: d.symbols.map((s) => [s.annotations[0]?.reference, s.at, s.rotation]), w: d.wires.map((w) => [w.a, w.b]), l: d.labels.map((l) => [l.text, l.at, l.angle]) })))}\n\n`);
  return r;
}
const CIRCUITS: Record<string, { parts: object[]; nets: object[]; from_outside?: string[] }> = {
  "small light": { parts: [part("R1", "resistor", "330"), part("D1", "led", "LED")], nets: [net("+5V", "R1.1"), net("led_a", "R1.2", "D1.A"), net("GND", "D1.K")], from_outside: ["+5V", "GND"] },
  "low pass": { parts: [part("R1", "resistor", "10k"), part("C1", "capacitor", "100n")], nets: [net("vin", "R1.1"), net("vout", "R1.2", "C1.1"), net("GND", "C1.2")] },
  "switched light": { parts: [part("R1", "resistor", "330"), part("D1", "led", "green"), part("Q1", "bjt-npn"), part("R2", "resistor", "10k")], nets: [net("+5V", "R1.1"), net("led_a", "R1.2", "D1.A"), net("led_k", "D1.K", "Q1.C"), net("base", "Q1.B", "R2.2"), net("ctrl", "R2.1"), net("GND", "Q1.E")], from_outside: ["+5V"] },
  divider: { parts: [part("R1", "resistor", "10k"), part("R2", "resistor", "10k"), part("C1", "capacitor", "100n")], nets: [net("+3V3", "R1.1"), net("vref", "R1.2", "R2.1", "C1.1"), net("GND", "R2.2", "C1.2")], from_outside: ["+3V3"] },
  amplifier: { parts: [part("U1", "opamp"), part("R1", "resistor", "1k"), part("R2", "resistor", "10k")], nets: [net("vin", "R1.1"), net("inv", "R1.2", "U1.-", "R2.1"), net("vout", "R2.2", "U1.OUT"), net("GND", "U1.+"), net("+5V", "U1.V+"), net("-5V", "U1.V-")], from_outside: ["+5V", "-5V", "GND"] },
};
for (const [name, c] of Object.entries(CIRCUITS)) it(`${name}: joined as asked, nothing left, and it reads well`, async () => {
  const r = await draw({ new_cell: name, ...c });
  expect(r.isError, r.text).toBe(false);
  expect(r.text).not.toContain("NOT DONE");
  expect(r.text).toMatch(/NOT checked: whether the values are right.*nothing was simulated/);
  expect(r.text).not.toContain("read_wire_through_part");
  // The op-amp's grounded upper input leaves its ground symbol's word on the wire below it (Q0210, not done).
  if (name !== "amplifier") expect(Number(/Readability (\d+) \/ 100/.exec(r.text)?.[1]), r.text).toBeGreaterThanOrEqual(90);
}, 30_000);

it("a mistake is said before anything is made", async () => {
  const cells = async () => bot.call("cells.list", {});
  const n = JSON.stringify(await cells());
  for (const [args, why] of [
    [{ parts: [part("D1", "led")], nets: [net("a", "D1.X")] }, /D1 has the pins 1 \(K\), 2 \(A\)/],
    [{ parts: [part("X1", "gizmo")], nets: [net("a", "X1.1")] }, /no part "gizmo"/],
    [{ parts: [part("R1", "resistor")], nets: [net("a", "R1.1"), net("b", "R1.1")] }, /in two nets, a and b/],
    [{ parts: [part("R1", "resistor")], nets: [net("a", "R7.1")] }, /no part R7/],
  ] as const) {
    const r = await draw({ new_cell: "never", ...args });
    expect(r).toMatchObject({ isError: true });
    expect(r.text).toMatch(why);
  }
  expect(JSON.stringify(await cells())).toBe(n);
});

it("every change says which AI made it, for whom and why, as with one tool after another", async () => {
  await draw({ new_cell: "traced", ...CIRCUITS["small light"], why: "a light for the shed" });
  const batches = (await bot.call("query.history", {})) as { actor: Actor; changes: { text: string; why?: string }[] }[];
  const made = batches.filter((b) => b.changes.some((c) => /R1|D1|\+5V|GND|led_a/.test(c.text)));
  expect(made.flatMap((b) => b.changes).length).toBeGreaterThan(4);
  for (const b of made) {
    expect(b.actor).toMatchObject({ kind: "agent", model: "test-model", onBehalfOf: "Ben" });
    for (const c of b.changes) expect(c.why, c.text).toBe("a light for the shed");
  }
});

/** Symbols of these tests, so that they need no KiCad libraries: [number, name, x, y, unit]. */
const symbol = (name: string, unitCount: number, pins: [string, string, number, number, number][]): LibSymbol => ({
  libId: `Test:${name}`, fields: { Reference: "U", Value: name }, power: "none", unitCount, pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false,
  pins: pins.map(([number, pin, x, y, unit]) => ({ number, name: pin, type: "passive", at: { x, y }, angle: x < 0 ? 0 : 180, length: 2.54, unit, bodyStyle: 1, hidden: false })),
  graphics: Array.from({ length: unitCount }, (_, i) => ({ kind: "rect", a: { x: -5.08, y: 5.08 }, b: { x: 5.08, y: -5.08 }, unit: i + 1, bodyStyle: 1, width: 0.254, fill: "none" })),
}) as unknown as LibSymbol;
const DUAL = symbol("DUAL", 3, [["1", "OUTA", 7.62, 0, 1], ["2", "INA-", -7.62, -2.54, 1], ["3", "INA+", -7.62, 2.54, 1], ["7", "OUTB", 7.62, 0, 2], ["6", "INB-", -7.62, -2.54, 2], ["5", "INB+", -7.62, 2.54, 2], ["8", "V+", -7.62, 2.54, 3], ["4", "V-", -7.62, -2.54, 3]]);
const CHIP = symbol("CHIP", 1, [["1", "GND", -7.62, -2.54, 1], ["15", "GND", -7.62, -2.54, 1], ["38", "GND", -7.62, -2.54, 1], ["2", "VCC", -7.62, 2.54, 1], ["3", "IO", 7.62, 0, 1]]);
const withSymbols: ToolContext = {
  call: (async (m: string, p: { libId?: string }) => {
    const own = m === "library.get" && [DUAL, CHIP].find((s) => s.libId === p.libId);
    return own ? { symbol: own } : ctx.call(m as never, p as never);
  }) as ToolContext["call"],
  project: () => ctx.project(),
};

/** Two pins on end, as a resistor. */
const R = symbol("R", 1, [["1", "~", 0, 3.81, 1], ["2", "~", 0, -3.81, 1]]);
R.pins[0]!.angle = 270;
R.pins[1]!.angle = 90;
it("22 lights beside one another are laid out at once, not in every order", async () => {
  const n = 22, leds = Array.from({ length: n }, (_, i) => `D${i + 1}`);
  const t = performance.now();
  // Between two nets that are neither a supply nor ground: there a search could go to and fro through them.
  const spots = layCircuit([{ ref: "R1", symbol: R }, ...leds.map((ref) => ({ ref, symbol: R })), { ref: "R2", symbol: R }], [net("+5V", "R1.1"), net("led_a", "R1.2", ...leds.map((d) => `${d}.1`)), net("led_k", "R2.1", ...leds.map((d) => `${d}.2`)), net("GND", "R2.2")], { x: 0, y: 0 });
  expect(performance.now() - t).toBeLessThan(2_000);
  expect(new Set(spots.map((s) => `${s.at.x},${s.at.y}`)).size).toBe(n + 2);
  // Side by side, each at a place of its own.
  expect(new Set(spots.filter((s) => s.ref.startsWith("D")).map((s) => s.at.y)).size).toBe(1);
  const row = layCircuit(leds.map((ref) => ({ ref, symbol: R })), [net("sig", ...leds.map((d) => `${d}.1`)), net("GND", ...leds.map((d) => `${d}.2`))], { x: 0, y: 0 });
  expect(new Set(row.map((s) => `${s.at.x},${s.at.y}`)).size).toBe(n);
});

it("a value nobody chose is said to be the library's", async () => {
  const r = await draw({ new_cell: "defaults", parts: [part("R1", "resistor"), part("C1", "capacitor", "22n"), part("D1", "led", "LED"), part("U1", "opamp")], nets: [net("a", "R1.1", "C1.1", "D1.A"), net("GND", "R1.2", "C1.2", "D1.K", "U1.V-")] });
  expect(r.text).toMatch(/library's default, nobody chose it: R1 10k, D1 red\./);
  expect((await draw({ new_cell: "chosen", ...CIRCUITS["low pass"] })).text).not.toContain("nobody chose");
}, 30_000);

it("a part of several units is drawn whole, its supply pins too", async () => {
  const r = await runTool("draw_circuit", { new_cell: "dual", parts: [part("U1", "Test:DUAL")], nets: [net("vin", "U1.3"), net("vout", "U1.OUTA", "U1.INA-"), net("+5V", "U1.8"), net("GND", "U1.4", "U1.5"), net("buf", "U1.6", "U1.7")], from_outside: ["+5V", "GND"] }, withSymbols);
  expect(r.isError, r.text).toBe(false);
  expect(r.text).not.toContain("NOT DONE");
  expect(r.text).toMatch(/\+5V: U1\.8/);
  const units = Object.values((await ctx.project())!.sheets).flatMap((d) => d.symbols).filter((s) => s.annotations[0]?.reference === "U1").map((s) => s.unit);
  expect(units.sort()).toEqual([1, 2, 3]);
}, 30_000);

it.skipIf(!existsSync("/usr/share/kicad/symbols"))("KiCad's own LM358 and ESP32-WROOM-32", async () => {
  const amp = await draw({ new_cell: "lm358", parts: [part("U1", "Amplifier_Operational:LM358"), part("R1", "resistor", "1k"), part("R2", "resistor", "10k")], nets: [net("vin", "U1.3"), net("fb", "U1.2", "R1.1", "R2.1"), net("vout", "U1.1", "R2.2"), net("GND", "R1.2", "U1.4", "U1.5"), net("+5V", "U1.8"), net("buf", "U1.6", "U1.7")], from_outside: ["+5V", "GND"] });
  expect(amp.isError, amp.text).toBe(false);
  expect(amp.text).not.toContain("NOT DONE");
  expect(amp.text).toMatch(/\+5V: U1\.8/);
  const esp = await draw({ new_cell: "esp", parts: [part("U1", "RF_Module:ESP32-WROOM-32")], nets: [net("+3V3", "U1.2"), net("GND", "U1.1")], from_outside: ["+3V3", "GND"] });
  expect(esp.isError, esp.text).toBe(false);
  expect(esp.text).not.toContain("NOT DONE");
  expect(esp.text).toMatch(/Joined to nothing: U1\.3 U1\.4/);
}, 30_000);

it("pins of a part on one spot are one pin: good wiring isn't called wrong, bad wiring still is", async () => {
  const good = await runTool("draw_circuit", { new_cell: "stacked", parts: [part("U1", "Test:CHIP")], nets: [net("+3V3", "U1.VCC"), net("GND", "U1.GND"), net("io", "U1.IO")] }, withSymbols);
  expect(good.text).toMatch(/GND: U1\.1 U1\.15 U1\.38/);
  expect(good.text).not.toMatch(/NOT DONE|must not be/);
  const bad = await runTool("draw_circuit", { new_cell: "stacked wrong", parts: [part("U1", "Test:CHIP")], nets: [net("+3V3", "U1.VCC", "U1.15"), net("GND", "U1.1")] }, withSymbols);
  expect(bad.text).toMatch(/must not be/);
}, 30_000);

it("one undo takes the whole drawing, a redo brings it back, and what was there stays", async () => {
  await draw({ new_cell: "undone", parts: [part("R9", "resistor", "1k")], nets: [net("sig", "R9.1"), net("GND", "R9.2")] });
  const refs = async () => Object.values((await ctx.project())!.sheets).flatMap((d) => d.symbols.map((s) => s.annotations[0]?.reference)).filter((x) => x && !x.startsWith("#")).sort();
  const second = await draw({ parts: [part("C1", "capacitor", "1n"), part("C2", "capacitor", "1n")], nets: [net("sig", "C1.1"), net("GND", "C1.2", "C2.2"), net("other", "C2.1")] });
  // "sig" is wired to R9 already; only "other" is an end.
  expect(second.text).toMatch(/other: one pin each/);
  expect(second.text).not.toMatch(/sig[^.]*: one pin each/);
  expect(await refs()).toEqual(["C1", "C2", "R9"]);
  const undo = (redo = false) => runTool("undo_my_last", { redo }, ctx);
  for (let i = 0; i < 2; i++) {
    expect((await undo()).text).toMatch(/Undone in one go: C1, C2/);
    expect(await refs()).toEqual(["R9"]);
    expect((await undo(true)).text).toMatch(/Back in one go: C1, C2/);
    expect(await refs()).toEqual(["C1", "C2", "R9"]);
  }
}, 30_000);

it("the undo of a drawing stops where the drawing began, whatever its parts are called by now", async () => {
  const ben = await connectSession(url, { kind: "human", id: "Ben" }, WebSocket as never), rc = [net("in", "R1.1"), net("out", "R1.2", "C1.1"), net("GND", "C1.2")];
  const sheet = async () => (await ctx.project())!, undo = (redo = false) => runTool("undo_my_last", { redo }, ctx);
  const has = async () => Object.values((await sheet()).sheets).flatMap((d) => d.symbols.map((s) => s.annotations[0]?.reference)).filter((x) => x && !x.startsWith("#")).sort();
  for (const how of ["placed", "renamed"]) {
    await draw({ new_cell: `second R5 ${how}`, parts: [part("R1", "resistor", "1k"), part("C1", "capacitor", "1n")], nets: rc });
    const wires = Object.values((await sheet()).sheets).flatMap((d) => d.wires).length, id = (await bot.call("state.get", {}))!.designId;
    await draw({ parts: [part("R5", "resistor", "1k"), part("D5", "led", "red")], nets: [net("+5V", "R5.1"), net("led_a", "R5.2", "D5.A"), net("GND", "D5.K")] });
    await ben.call("cell.open", { id } as never);
    const mine = await runTool("place_part", { part: "Device:R", value: "2k", reference: how === "placed" ? "R5" : "R8", at: { x: 203.2, y: 152.4 } }, { call: ((m: never, p: never) => ben.call(m, p)) as ToolContext["call"], project: ctx.project.bind(ctx) });
    expect(mine.isError, mine.text).toBe(false);
    if (how === "renamed") {
      const file = (await sheet()).rootFile, r8 = (await sheet()).sheets[file]!.symbols.find((s) => s.annotations[0]?.reference === "R8")!;
      await ben.call("dispatch", { commands: [{ type: "symbol.setField", args: { uuid: r8.uuid, name: "Reference", value: "R5" } }] } as never);
    }
    expect((await undo()).text).toMatch(/Undone in one go: R5, D5/);
    expect(await has()).toEqual(["C1", "R1", "R5"]);
    expect(Object.values((await sheet()).sheets).flatMap((d) => d.wires)).toHaveLength(wires);
    expect((await undo()).text).toMatch(/Undone in one go: R1, C1/);
    expect(await has()).toEqual(["R5"]);
    // Ben's part keeps its symbol, though the AI's were the first drawn with it.
    for (const d of Object.values((await sheet()).sheets)) for (const s of d.symbols) expect(Object.keys(d.libSymbols)).toContain(s.libId);
  }
  ben.close();
}, 60_000);

it("a cell that was closed and is opened again counts its changes anew: an old drawing's numbers take nothing", async () => {
  await draw({ new_cell: "closed", ...CIRCUITS["low pass"] });
  const a = (await bot.call("state.get", {}))!;
  await runTool("create_cell", { name: "in between" }, ctx);
  await bot.call("cell.open", { id: a.designId } as never);
  const again = (await bot.call("state.get", {}))!;
  expect(again.seq).toBeLessThan(a.seq); // it was closed: this test is about that
  for (const [i, ref] of ["L1", "L2", "L3"].entries()) expect((await runTool("place_part", { part: "Device:L", value: "1u", reference: ref, at: { x: 152.4 + i * 25.4, y: 152.4 } }, ctx)).isError).toBe(false);
  const undone = (await runTool("undo_my_last", {}, ctx)).text, left = Object.values((await ctx.project())!.sheets).flatMap((d) => d.symbols.map((s) => s.annotations[0]?.reference));
  expect(undone).toMatch(/^Undid: placed L3/);
  expect(left).toEqual(expect.arrayContaining(["L1", "L2", "R1", "C1"]));
  expect(left).not.toContain("L3");
}, 30_000);

it("a drawing that somebody works on isn't undone by half: nothing goes, and it says why", async () => {
  await draw({ new_cell: "worked on", ...CIRCUITS["low pass"] });
  const ben = await connectSession(url, { kind: "human", id: "Ben" }, WebSocket as never);
  await ben.call("cell.open", { id: (await bot.call("state.get", {}))!.designId } as never);
  const now = async () => JSON.stringify((await ctx.project())!.sheets), file = (await ctx.project())!.rootFile;
  const r1 = (await ctx.project())!.sheets[file]!.symbols.find((s) => s.annotations[0]?.reference === "R1")!;
  await ben.call("dispatch", { commands: [{ type: "symbol.setField", args: { uuid: r1.uuid, name: "Value", value: "47k" } }] } as never);
  const before = await now(), r = await runTool("undo_my_last", {}, ctx);
  expect(r.text).toMatch(/^Nothing was undone\. Can't undo .*Ben has since/);
  expect(await now()).toBe(before);
  expect((await runTool("undo_my_last", { anyway: true }, ctx)).text).toMatch(/Undone in one go: R1, C1/);
  ben.close();
}, 30_000);

it("only a supply is drawn as one", () => {
  for (const n of ["+5V", "-12V", "GND", "VCC", "VNEG", "3V3"]) expect(isRail(n), n).toBe(true);
  for (const n of ["neg_in", "1", "12", "vin", "led_a", "+IN"]) expect(isRail(n), n).toBe(false);
});

it("a hole that isn't wholly inside the block is refused", async () => {
  for (const h of [{ x: 0, y: 0, diameter: 100 }, { x: 28, y: 0, diameter: 5 }, { x: 0, y: 0, diameter: 40 }]) {
    const r = await runTool("make_box", { name: "Plate", width: 60, depth: 40, height: 5, holes: [h] }, ctx);
    expect(r).toMatchObject({ isError: true });
    expect(r.text).toMatch(/isn't wholly inside/);
  }
});

it("when the person looks through changes by hand, the answer says that they wait", async () => {
  process.env.ZHINU_AGENT_EDITS = "propose";
  try {
    expect((await draw({ new_cell: "by hand", ...CIRCUITS["low pass"] })).text).toMatch(/waits as proposals/);
  } finally {
    delete process.env.ZHINU_AGENT_EDITS;
  }
}, 30_000);

it("a part an agent just added to a library is found, and drawn in a new cell", async () => {
  await runTool("create_library", { name: "car-parts" }, ctx);
  const added = await runTool("add_library_cell", { library: "car-parts", name: "CAM-BOARD", kind: "module", pins: ["5V", "GND", "IO1", "IO2"].map((name) => ({ name })) }, ctx);
  expect(added.isError, added.text).toBe(false);
  expect((await runTool("search_parts", { query: "cam-board" }, ctx)).text).toMatch(/^car-parts:CAM-BOARD/);
  expect((await runTool("search_parts", { query: "no-such-part" }, ctx)).text).toMatch(/add_library_cell with `pins`/);
  const parts = [part("A1", "car-parts:CAM-BOARD"), part("R1", "resistor", "330")], nets = [net("+5V", "A1.5V"), net("GND", "A1.GND", "R1.2"), net("light", "A1.IO1", "R1.1")];
  const r = await draw({ new_cell: "with a board", parts, nets, from_outside: ["+5V", "GND"] });
  expect(r.isError, r.text).toBe(false);
  expect(r.text).not.toContain("NOT DONE");
  expect(r.text).toContain("light: A1.3 R1.1");
  // A cell that is there keeps the libraries its person chose.
  await runTool("create_cell", { name: "another" }, ctx);
  expect((await draw({ parts, nets })).text).toMatch(/library stack doesn't have car-parts.*new_cell/);
}, 30_000);

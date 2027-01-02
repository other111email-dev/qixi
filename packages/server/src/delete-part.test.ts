/**
 * Dry run 2's G43 (D0409): delete_part takes the wires, labels and power symbols that hang only on the part with
 * it, in one undo step; wires that also reach another part stay; keep_wires lists them instead.
 */
import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { runTool, type ToolContext } from "@zhinu/agent";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
import { SymbolLibraries } from "./library.ts";
const KICAD_SYMBOLS = new SymbolLibraries().available; // needs KiCad's symbol libraries on purpose: skipped without them (batch 38 b1, Q0041)
delete process.env.ZHINU_AGENT_EDITS; // Auto

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "core";
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "deleter", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };
let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, {});
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close?.());

const ctxOf = (c: SessionClient): ToolContext => ({ call: ((m: never, p: never) => c.call(m, p)) as ToolContext["call"], project: async () => (await c.call("state.get", {}))?.project });
const ok = async (name: string, args: unknown, ctx: ToolContext) => {
  const r = await runTool(name, args, ctx);
  expect(r.isError, r.text).toBe(false);
  return r.text;
};

it("delete_part takes what hangs only on the part, keeps what reaches another part", { timeout: 60_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  await s.call("cell.create", { name: "del-test" });
  const ctx = ctxOf(bot);
  await ok("place_library_part", { kind: "connector", pins: 2, at: { x: 50.8, y: 76.2 } }, ctx);
  await ok("place_library_part", { kind: "resistor", value: "1k", package: "0603", at: { x: 101.6, y: 76.2 } }, ctx);
  await ok("connect", { from: "J1.1", to: "R1.1" }, ctx);
  await ok("add_label", { pin: "J1.1", name: "VBUS" }, ctx);
  await ok("add_power", { pin: "J1.2", symbol: "GND" }, ctx);
  const sheet = async () => Object.values((await bot.call("state.get", {}))!.project.sheets)[0]!;
  const before = await sheet();
  expect(before.symbols.some((x) => x.fields.Value === "GND")).toBe(true);

  // keep_wires: the part alone, the rest listed.
  const kept = await ok("delete_part", { ref: "J1", keep_wires: true }, ctx);
  expect(kept).toMatch(/Deleted J1\. Left hanging: .*power symbol GND/);
  await bot.call("undo", {});
  expect((await sheet()).symbols.length).toBe(before.symbols.length);

  // Default: the GND symbol (only on J1.2) and its stub wire go with it; the wire to R1 (and the VBUS label on it) stay.
  const gone = await ok("delete_part", { ref: "J1" }, ctx);
  expect(gone).toMatch(/Deleted J1 and what hung only on it: .*power symbol GND/);
  expect(gone).toMatch(/Its wires also reach other parts|power symbol GND/);
  const after = await sheet();
  expect(after.symbols.map((x) => x.fields.Reference)).toEqual(["R1"]);
  expect(after.labels.map((l) => l.text)).toEqual(["VBUS"]);
  expect(after.wires.length).toBeGreaterThan(0);
  // One undo step brings it all back.
  await bot.call("undo", {});
  expect((await sheet()).symbols.length).toBe(before.symbols.length);
  expect((await sheet()).wires.length).toBe(before.wires.length);
  s.close();
  bot.close();
});

it("bind_part to a real part with other pins offers a replace, and replace: true carries the nets (G42); box pins take pad numbers (G44)", { timeout: 90_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  await s.call("cell.create", { name: "replace-test" });
  const ctx = ctxOf(bot);
  // The dry run's start: a generic 2-pin header for USB power, VBUS through R1, GND.
  await ok("place_library_part", { kind: "connector", pins: 2, at: { x: 50.8, y: 76.2 } }, ctx);
  await ok("place_library_part", { kind: "resistor", value: "1k", package: "0603", at: { x: 101.6, y: 76.2 } }, ctx);
  await ok("connect", { from: "J1.1", to: "R1.1" }, ctx);
  await ok("add_label", { pin: "J1.1", name: "VBUS" }, ctx);
  await ok("add_power", { pin: "J1.2", symbol: "GND" }, ctx);
  await ok("add_power", { pin: "R1.2", symbol: "GND" }, ctx);
  // A USB-C receptacle cell whose box pins carry the footprint's pad numbers (G44).
  await ok("create_library", { name: "jlc" }, ctx);
  const pins = [["VBUS", "A9"], ["VBUS", "B9"], ["GND", "A12"], ["GND", "B12"], ["CC1", "A5"], ["CC2", "B5"], ["SHIELD", "S1"]].map(([name, number]) => ({ name, number }));
  expect(await ok("add_library_cell", { library: "jlc", name: "USBC-6P", kind: "connector", pins, mpn: "TYPE-C 6P", lcsc: "C456012" }, ctx)).toMatch(/USBC-6P/);
  const cell = (await bot.call("libraries.cell", { library: "jlc", cell: "USBC-6P" })).cell;
  expect(cell.symbol.pins.map((p) => p.number).sort()).toEqual(["A12", "A5", "A9", "B12", "B5", "B9", "S1"]);

  // Bind: the pins differ, so it says how it would replace instead.
  const offer = await ok("bind_part", { ref: "J1", library: "jlc", cell: "USBC-6P" }, ctx);
  expect(offer).toMatch(/^Not bound: .*has 2 pins/);
  expect(offer).toMatch(/\/VBUS: J1 pin 1 → new pins A9, B9 \(by net name; label VBUS\)/);
  expect(offer).toMatch(/GND: J1 pin 2 → new pins A12, B12 \(by (net name|ground); power symbol GND\)/);
  expect(offer).toMatch(/left unconnected on the new part: A5 CC1, B5 CC2, S1 SHIELD/);

  const done = await ok("bind_part", { ref: "J1", library: "jlc", cell: "USBC-6P", replace: true, why: "USB-C power instead of the header" }, ctx);
  expect(done).toMatch(/^Replaced J1 by jlc:USBC-6P/);
  expect(done).toMatch(/Nets checked: every carried net/);
  const { computeNetlist } = await import("@zhinu/core");
  const nets = computeNetlist((await bot.call("state.get", {}))!.project).nets;
  const members = (name: string) => nets.find((n) => n.name === name)!.nodes.map((x) => `${x.ref}.${x.pin}`).sort();
  expect(members("/VBUS")).toEqual(["J1.A9", "J1.B9", "R1.1"]);
  expect(members("GND")).toEqual(["J1.A12", "J1.B12", "R1.2"]);
  s.close();
  bot.close();
});

it.skipIf(!KICAD_SYMBOLS)("a datasheet PDF behind an expiring link is kept in the workspace when the cell is added, the part's page as its source (G41)", { timeout: 60_000 }, async () => {
  const { createServer } = await import("node:http");
  const { readFileSync, existsSync } = await import("node:fs");
  const pdf = readFileSync(join(import.meta.dirname, "../../../fixtures/datasheets/ZL3301.pdf"));
  // Stands in for JLC's signed link: only this token works (the real one expires in minutes).
  const web = createServer((req, res) => (req.url?.includes("token=ok") ? (res.writeHead(200, { "content-type": "application/pdf" }), res.end(pdf)) : (res.writeHead(403), res.end())));
  await new Promise<void>((r) => web.listen(0, "127.0.0.1", () => r()));
  const port = (web.address() as AddressInfo).port;
  try {
    const s = await connectSession(url, ben, WebSocket as never);
    const bot = await connectSession(url, agent, WebSocket as never);
    await s.call("cell.create", { name: "datasheet-keep" });
    const ctx = ctxOf(bot);
    await ok("create_library", { name: "jlc2" }, ctx);
    const page = "https://jlcpcb.com/partdetail/ZL3301-made-up";
    const r = await ok("add_library_cell", { library: "jlc2", name: "ZL3301", symbol: "Device:R", mpn: "ZL3301", datasheet: page, datasheet_pdf: `http://127.0.0.1:${port}/pdf/ZL3301.pdf?token=ok`, footprint: "Resistor_SMD:R_0603_1608Metric" }, ctx);
    expect(r).toMatch(/Datasheet PDF kept at common\/datasheets\/[^ ]+\.pdf \(from https:\/\/jlcpcb\.com\/partdetail\/ZL3301-made-up\)/);
    const cell = (await bot.call("libraries.cell", { library: "jlc2", cell: "ZL3301" })).cell;
    expect(cell.datasheet).toBe(page);
    // Kept in common/datasheets/ first, then (the cell kept, Qixi Q0023 m1) moved into the cell's datasheet view.
    expect(cell.datasheetFile).toMatchObject({ url: page, path: "libraries/jlc2/ZL3301.cell/views/datasheet/source/ZL3301.pdf" });
    expect(existsSync(join(process.env.ZHINU_KB!, cell.datasheetFile!.path))).toBe(true);
    s.close();
    bot.close();
  } finally {
    web.close();
  }
});

/**
 * Agents and people make libraries and add real parts (batch 10 item 6, D0231). Ben, 2026-11-26:
 * "can you create a quick library of actual parts, you can do one with just a real xo and opamp";
 * the agent then had no tool and wrote a script. Here a scripted agent (no model) does it with
 * create_library and add_library_cell through the command API, and a person saves a placed part
 * as a cell with the same method. The parts' sourcing is written in by hand (no distributor keys
 * in tests); MPNs are real parts, the LCSC numbers are TEST DATA.
 */
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, loadLibrary, type SessionClient } from "@zhinu/core";
import { readLibraryFolderFiles } from "@zhinu/kb-host";
import { runTool, type ToolContext } from "@zhinu/agent";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const WS = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "core";
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "lib-author", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };
const KICAD = (lib: string) => existsSync(join(process.env.KICAD_SYMBOL_DIR ?? "/usr/share/kicad/symbols", `${lib}.kicad_sym`));

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

const ctxOf = (c: SessionClient): ToolContext => ({ call: ((m: never, p: never) => c.call(m, p)) as ToolContext["call"], project: async () => (await c.call("state.get", {}))?.project });
const ok = async (name: string, args: unknown, ctx: ToolContext) => {
  const r = await runTool(name, args, ctx);
  expect(r.isError, r.text).toBe(false);
  return r.text;
};

it("an agent makes a library with a real XO and op amp in three tool calls; a person saves a placed part as a cell", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  try {
    await s.call("cell.create", { name: "real-parts-test" });
    const ctx = ctxOf(bot);
    expect(await ok("create_library", { name: "real-parts", title: "Real parts" }, ctx)).toMatch(/^Made library real-parts \(libraries\/real-parts\)\. Added to this cell's stack: real-parts \(prefer\) → generic \(prefer\)/);

    // The op amp: a KiCad symbol when KiCad's libraries are installed, else a box with its pins.
    const opamp = await ok("add_library_cell", {
      library: "real-parts", kind: "opamp", ...(KICAD("Amplifier_Operational") ? { symbol: "Amplifier_Operational:AD817" } : { pins: [{ name: "+IN", type: "input" }, { name: "-IN", type: "input" }, { name: "OUT", type: "output" }, { name: "V+", type: "power_in" }, { name: "V-", type: "power_in" }] }),
      footprint: "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", package: "SOIC-8", manufacturer: "Analog Devices", mpn: "AD817ARZ", lcsc: "C0000817",
      description: "AD817 high-speed op amp, SOIC-8", datasheet: "https://www.analog.com/media/en/technical-documentation/data-sheets/AD817.pdf",
    }, ctx);
    expect(opamp).toMatch(/^Added real-parts:AD817ARZ \(opamp\) AD817 high-speed op amp, SOIC-8 · symbol real-parts:AD817ARZ/);
    expect(opamp).toMatch(/package SOIC-8 → Package_SO:SOIC-8_3\.9x4\.9mm_P1\.27mm · Analog Devices MPN AD817ARZ · LCSC C0000817 · unverified/);
    // The XO: a box from its four pins.
    const xo = await ok("add_library_cell", {
      library: "real-parts", kind: "ic", pins: [{ name: "OE", type: "input" }, { name: "GND", type: "power_in" }, { name: "OUT", type: "output" }, { name: "VDD", type: "power_in" }],
      footprint: "Oscillator:Oscillator_SMD_SiTime_SiT8008-2.0x1.6mm", package: "2016", manufacturer: "SiTime", mpn: "SiT8008BI-12-33E-1.000000", value: "1 MHz XO",
      description: "SiT8008 MEMS oscillator 1 MHz, 3.3 V (check the rail it sits on)",
    }, ctx);
    expect(xo).toMatch(/^Added real-parts:SiT8008BI-12-33E-1\.000000 \(ic\) .* 4 pins .* unverified/);
    expect(xo).toMatch(/Note: |unverified until the person checks it/);

    // In the Library view's data: two cells, unverified, the agent as their maker, nothing else on disk.
    const cells = (await s.call("libraries.cells", { library: "real-parts" })).cells;
    expect(cells.map((c) => [c.name, c.kind, c.mpn, c.verification]).sort()).toEqual([
      ["AD817ARZ", "opamp", "AD817ARZ", "unverified"],
      ["SiT8008BI-12-33E-1.000000", "ic", "SiT8008BI-12-33E-1.000000", "unverified"],
    ]);
    const xoCell = (await s.call("libraries.cell", { library: "real-parts", cell: "SiT8008BI-12-33E-1.000000" })).cell;
    expect(xoCell.provenance.createdBy).toMatchObject({ kind: "agent", id: "lib-author" });
    expect(xoCell.parameters["value"]).toMatchObject({ default: "1 MHz XO", fixed: true, field: "Value" });
    expect(xoCell.symbol.pins.map((p) => `${p.number}:${p.name}`)).toEqual(["1:OE", "2:GND", "3:OUT", "4:VDD"]);
    expect(loadLibrary(readLibraryFolderFiles(join(WS, "libraries/real-parts"))).cells["AD817ARZ"]!.sourcing).toMatchObject({ mpn: "AD817ARZ", lcsc: "C0000817" });
    expect(readFileSync(join(WS, "libraries/real-parts/AD817ARZ.cell/README.md"), "utf8")).toMatch(/lcsc: C0000817/); // the cell's identity in its README (Q0009)

    // The stack has it, so place_library_part finds the real op amp by kind.
    expect(await ok("find_library_part", { kind: "opamp" }, ctx)).toMatch(/1\. real-parts:AD817ARZ \(opamp\)/);
    // A second add of the same name is refused unless replace.
    expect((await runTool("add_library_cell", { library: "real-parts", pins: [{ name: "A" }], name: "AD817ARZ" }, ctx)).text).toMatch(/already has a cell AD817ARZ/);
    // The generic library can't take cells.
    expect((await runTool("add_library_cell", { library: "generic", pins: [{ name: "A" }], name: "X" }, ctx)).text).toMatch(/generic library can't be changed/);

    // A person saves a placed part as a cell ("save R1 as a cell"): its symbol, footprint and value.
    await s.call("libraries.place", { library: "generic", cell: "R", parameters: { value: "4k7" }, package: "0603", at: { x: 50.8, y: 50.8 } });
    const check = await s.call("libraries.addPart", { library: "real-parts", part: "R1", name: "R-4k7-0603", check: true });
    expect(check.saved).toBe(false);
    expect((await s.call("libraries.cells", { library: "real-parts" })).cells).toHaveLength(2);
    const saved = await s.call("libraries.addPart", { library: "real-parts", part: "R1", name: "R-4k7-0603", sourcing: { manufacturer: "Yageo", mpn: "RC0603FR-074K7L" } });
    expect(saved.saved).toBe(true);
    expect(saved.cell).toMatchObject({ name: "R-4k7-0603", kind: "resistor", views: { footprint: { byPackage: { "0603": { footprint: "Resistor_SMD:R_0603_1608Metric" } } } }, sourcing: { mpn: "RC0603FR-074K7L" } });
    expect(saved.cell.provenance.createdBy).toMatchObject(ben);
    // A generic resistor's value is inferred by the simulator (no Sim fields): the cell has none either.
    expect(saved.cell.model).toBeUndefined();
  } finally {
    s.close();
    bot.close();
  }
});

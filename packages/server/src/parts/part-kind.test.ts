/**
 * Find part on R1 `330` offered MUN5330DW1, a transistor array, from the KiCad
 * libraries (batch 6 item 1; D0206 rule 9, D0209). Through the session's
 * `parts.search` with `part`: only results of R1's kind and pin count; the rest
 * come back as hidden, with why. Two tiny made-up libraries shaped like
 * KiCad 9's (Device, Transistor_BJT with a derived symbol), not KiCad's own files.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession } from "@zhinu/core";
import { runTool, SessionLink } from "@zhinu/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SymbolLibraries } from "../library.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const pin = (n: string) => `\t\t\t(pin passive line\n\t\t\t\t(at 0 0 0)\n\t\t\t\t(length 1.27)\n\t\t\t\t(name "~"\n\t\t\t\t\t(effects (font (size 1.27 1.27)))\n\t\t\t\t)\n\t\t\t\t(number "${n}"\n\t\t\t\t\t(effects (font (size 1.27 1.27)))\n\t\t\t\t)\n\t\t\t)\n`;
const prop = (k: string, v: string) => `\t\t(property "${k}" "${v}"\n\t\t\t(at 0 0 0)\n\t\t\t(effects (font (size 1.27 1.27)))\n\t\t)\n`;
const sym = (name: string, ref: string, desc: string, pins: string[], ext?: string) =>
  `\t(symbol "${name}"\n${ext ? `\t\t(extends "${ext}")\n` : ""}${prop("Reference", ref)}${prop("Value", name)}${prop("Description", desc)}${prop("ki_keywords", "")}` +
  (pins.length ? `\t\t(symbol "${name}_1_1"\n${pins.map(pin).join("")}\t\t)\n` : "") + "\t)\n";
const lib = (syms: string[]) => `(kicad_symbol_lib\n\t(version 20241209)\n\t(generator "zhinu-test")\n${syms.join("")})\n`;

const dir = mkdtempSync(join(tmpdir(), "zhinu-kind-libs-"));
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "Device.kicad_sym"), lib([sym("R", "R", "Resistor", ["1", "2"]), sym("C", "C", "Unpolarized capacitor", ["1", "2"]), sym("R_Pack04", "RN", "4 resistor network, 330 or any value", ["1", "2", "3", "4", "5", "6", "7", "8"])]));
writeFileSync(join(dir, "Transistor_BJT.kicad_sym"), lib([
  sym("Q_Dual_NPN_PNP_BRT_E1B1C2E2B2C1", "Q", "Dual NPN/PNP bias resistor transistors", ["1", "2", "3", "4", "5", "6"]),
  sym("MUN5330DW1", "Q", "Complementary Bias Resistor Transistors, R1 = 1kohms, SOT-363", [], "Q_Dual_NPN_PNP_BRT_E1B1C2E2B2C1"),
]));

describe("the library index knows kinds and pins (D0209)", () => {
  it("reference prefix and pins, a derived symbol with its parent's", () => {
    const hits = new SymbolLibraries(dir).search("", 0);
    expect(hits).toEqual([]);
    const all = new SymbolLibraries(dir).search("mun5330dw1");
    expect(all.map((h) => [h.libId, h.reference, h.pins])).toEqual([["Transistor_BJT:MUN5330DW1", "Q", 6]]);
    expect(new SymbolLibraries(dir).search("resistor").map((h) => [h.libId, h.reference, h.pins])).toContainEqual(["Device:R", "R", 2]);
  });
});

describe("Find part for R1 330 (batch 6 item 1, D0209)", () => {
  const ben: Actor = { kind: "human", id: "Ben" };
  const agent: Actor = { kind: "agent", id: "kind-agent", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };
  let url = "";
  let http: Server;
  beforeAll(async () => {
    process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-kind-ws-"));
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-kind-cfg-"));
    process.env.ZHINU_PART_ENDPOINTS = JSON.stringify({ digikey: "http://127.0.0.1:9", mouser: "http://127.0.0.1:9", nexar: "http://127.0.0.1:9", lcsc: "http://127.0.0.1:9" });
    process.env.KICAD_SYMBOL_DIR = dir;
    const { serve } = await import("../index.ts");
    http = await serve(0, { fixtures: join(import.meta.dirname, "../../../../fixtures/kicad") });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  });
  afterAll(() => http?.close());

  it("a search for R1 shows no transistor array; without part it still does; the agent tool says what it left out", async () => {
    const human = await connectSession(url, ben, WebSocket as never);
    await human.call("cell.open", { id: "fixture/rc_filter" });
    // Before: text only, the transistor array matches "330".
    const plain = await human.call("parts.search", { query: "330", offline: true });
    expect(plain.results.map((r) => r.libId)).toContain("Transistor_BJT:MUN5330DW1");
    expect(plain.for).toBeUndefined();

    const r = await human.call("parts.search", { query: "330", offline: true, part: "R1" });
    expect(r.for).toEqual({ ref: "R1", kind: "resistor", pins: 2, label: "resistor, 2 pins" });
    expect(r.results.map((x) => x.libId)).not.toContain("Transistor_BJT:MUN5330DW1");
    expect(r.results.map((x) => x.libId)).not.toContain("Device:R_Pack04");
    expect(r.providers.find((p) => p.id === "library")!.count).toBe(r.results.filter((x) => x.sources.includes("library")).length);
    expect(r.hidden!.map((h) => h.why)).toEqual(expect.arrayContaining([
      "MUN5330DW1 is a transistor, R1 is a resistor; MUN5330DW1 has 6 pins, R1 has 2",
      "R_Pack04 is a resistor array, R1 is a resistor; R_Pack04 has 8 pins, R1 has 2",
    ]));
    // A resistor of the library is still found for R1.
    expect((await human.call("parts.search", { query: "resistor", offline: true, part: "R1" })).results.map((x) => x.libId)).toContain("Device:R");
    await expect(human.call("parts.search", { query: "330", part: "R99" })).rejects.toThrow(/No part R99/);
    // Loose words (batch 7 item E, D0219): kind words select, value words don't filter symbols, the rest rank.
    expect((await human.call("parts.search", { query: "10k resistor", offline: true, part: "R1" })).results.map((x) => x.libId)).toContain("Device:R");
    const caps = (await human.call("parts.search", { query: "100n 0603 cap", offline: true })).results.filter((x) => x.sources.includes("library")).map((x) => x.libId);
    expect(caps).toEqual(["Device:C"]);
    const r330 = (await human.call("parts.search", { query: "R 330", offline: true })).results.filter((x) => x.sources.includes("library")).map((x) => x.libId);
    expect(r330[0]).toBe("Device:R");
    expect(r330).not.toContain("Transistor_BJT:MUN5330DW1");

    const link = new SessionLink(() => connectSession(url, agent, WebSocket as never));
    const t = await runTool("search_distributors", { query: "330", offline: true, part: "R1" }, link);
    expect(t.text).toMatch(/that fit R1 \(resistor, 2 pins\)/);
    expect(t.text).toMatch(/Left out, not the same kind of part: .*MUN5330DW1 is a transistor, R1 is a resistor/);
    expect(t.text).not.toMatch(/^\d+\. MUN5330DW1/m);
    link.close();
    human.close();
  }, 30_000);
});

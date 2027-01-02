/** Part libraries through the session (D0206, D0207): the generic library, a workspace library, the stack, placing and binding. */
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, genericLibrary, LIBRARY_SCHEMA_VERSION, readLibraryReadme, standardHardwareLibrary } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defaultSymbolDir } from "./library.ts";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const WS = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "core";
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "lib-agent", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

it("lists, finds, places and binds library parts through the stack", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  try {
    await s.call("cell.create", { name: "libs" });
    // A new design: the generic library only.
    const first = await s.call("libraries.list", {});
    // KiCad's installed libraries come last, as a fallback, where KiCad is installed (D0335).
    const kicad = first.libraries.some((l) => l.name === "kicad9");
    const k9 = kicad ? [{ library: "kicad9", policy: "fallback" }] : [];
    expect(first.stack).toEqual([{ library: "generic", policy: "prefer" }, ...k9]);
    expect(first.libraries.map((l) => [l.name, l.builtin, l.policy])).toEqual([["generic", true, "prefer"], ["standard-hardware", true, undefined], ...(kicad ? [["kicad9", true, "fallback"]] : [])]);
    expect((await s.call("libraries.cells", { library: "generic", kind: "resistor" })).cells.map((c) => c.name)).toEqual(["R"]);
    // The library view's cell icons (D0216): the symbol only when asked for.
    expect((await s.call("libraries.cells", { library: "generic", kind: "resistor" })).cells[0]!.symbol).toBeUndefined();
    expect((await s.call("libraries.cells", { library: "generic", kind: "resistor", symbols: true })).cells[0]!.symbol?.pins.map((p) => p.number)).toEqual(["1", "2"]);
    expect((await s.call("libraries.cell", { library: "generic", cell: "LED" })).cell.views.footprint!.byPackage["0603"]!.footprint).toBe("LED_SMD:LED_0603_1608Metric");

    // Ben places a generic 330 Ω resistor.
    const r = await s.call("libraries.place", { library: "generic", cell: "R", parameters: { value: "330" }, package: "0603", at: { x: 50.8, y: 50.8 } });
    expect(r).toMatchObject({ reference: "R1", library: "generic", cell: "R", fallback: false });
    const st = await s.call("state.get", {});
    const r1 = Object.values(st!.project.sheets).flatMap((d) => d.symbols).find((x) => x.uuid === r.uuid)!;
    expect(r1.fields).toMatchObject({ Value: "330", Footprint: "Resistor_SMD:R_0603_1608Metric" });
    expect((await s.call("libraries.stack", {})).bindings[r.uuid!]).toMatchObject({ library: "generic", cell: "R", package: "0603", by: "Ben" });

    // A JLC-style library in the workspace with one real part, at the top of the stack.
    await s.call("libraries.create", { name: "jlc", title: "JLC basic parts" });
    const g = genericLibrary().cells["R"]!;
    const real = { ...g, name: "0603WAF3300T5E", description: "330 Ω 0603", symbol: { ...g.symbol, libId: "Zhinu_JLC:0603WAF3300T5E" }, parameters: { value: { default: "330", fixed: true, field: "Value" } }, packages: { "0603": g.views.footprint!.byPackage["0603"] }, defaultPackage: "0603", // v1 shape: putCell reads it as v2 (D0368)
      sourcing: { manufacturer: "UNI-ROYAL", mpn: "0603WAF3300T5E", lcsc: "C23138", jlc: "basic" } };
    const { provenance: _p, ...noProvenance } = real;
    const put = await bot.call("libraries.putCell", { library: "jlc", cell: { ...noProvenance, provenance: { ...g.provenance, verification: { level: "verified", stale: false, history: [] } } } });
    expect(put.cell.provenance.verification.level).toBe("unverified"); // an agent can't save a verified part
    // Library format v5 (Qixi Q0009): a folder per cell, the library's README.
    expect(existsSync(join(WS, "libraries/jlc/0603WAF3300T5E.cell/README.md"))).toBe(true);
    expect(readLibraryReadme(readFileSync(join(WS, "libraries/jlc/README.md"), "utf8"))).toMatchObject({ format: "zhinu-library", schemaVersion: LIBRARY_SCHEMA_VERSION, name: "jlc" });

    // An agent may not place from a library the stack doesn't have.
    await expect(bot.call("libraries.place", { library: "jlc", cell: "0603WAF3300T5E", at: { x: 76.2, y: 50.8 } })).rejects.toThrow(/doesn't include jlc/);
    await s.call("dispatch", { commands: { type: "libraries.setStack", args: { stack: [{ library: "jlc", policy: "prefer" }] } } });
    expect((await s.call("libraries.stack", {})).stack).toEqual([{ library: "jlc", policy: "prefer" }, { library: "generic", policy: "fallback" }, ...k9]);

    const found = await bot.call("libraries.find", { kind: "resistor", parameters: { value: "330", package: "0603" } });
    expect(found.matches.map((m) => [m.library, m.cell, m.fallback])).toEqual([["jlc", "0603WAF3300T5E", false], ["generic", "R", true]]);
    expect((await bot.call("libraries.find", { kind: "resistor", parameters: { value: "4k7" } })).matches.map((m) => m.library)).toEqual(["generic"]);

    // Binding R1 to the real part keeps where it came from.
    await s.call("dispatch", { commands: { type: "libraries.bind", args: { uuid: r.uuid!, binding: { library: "jlc", cell: "0603WAF3300T5E", package: "0603", parameters: {} } } } });
    expect((await s.call("libraries.stack", {})).bindings[r.uuid!]).toMatchObject({ library: "jlc", from: { library: "generic", cell: "R" } });

    // Generic parts simulate: the op-amp's subcircuit comes from the generic library's models (${ZHINU_GENERIC}).
    await s.call("libraries.place", { library: "generic", cell: "OpAmp", at: { x: 101.6, y: 50.8 } });
    await s.call("libraries.place", { library: "generic", cell: "LED", at: { x: 127, y: 50.8 } });
    const n = await s.call("sim.netlist", {});
    expect(n.missing.map((m) => m.ref)).not.toContain("U1");
    expect(n.text).toMatch(/^XU1 .* zhinu_opamp$/m);
    expect(n.text).toMatch(/^\.include ".*generic-models\/zhinu_opamp\.lib"$/m);
    expect(n.text).toMatch(/^D1 /m);

    await expect(s.call("libraries.putCell", { library: "generic", cell: real })).rejects.toThrow(/can't be changed/);
    expect((await s.call("libraries.list", {})).libraries.filter((l) => l.name !== "kicad9").map((l) => [l.name, l.cells, l.policy])).toEqual([["generic", Object.keys(genericLibrary().cells).length, "fallback"], ["standard-hardware", Object.keys(standardHardwareLibrary().cells).length, undefined], ["jlc", 1, "prefer"]]);
  } finally {
    s.close();
    bot.close();
  }
});

describe.skipIf(!existsSync(defaultSymbolDir()))("KiCad 9 as a library (batch 14 item 22, D0335)", () => {
  it("lists KiCad's libraries as categories, its symbols as cells, binds placed KiCad parts it finds (inferred)", async () => {
    const s = await connectSession(url, ben, WebSocket as never);
    try {
      await s.call("cell.create", { name: "kicad9" });
      const cats = (await s.call("libraries.categories", { library: "kicad9" })).categories;
      expect(cats.find((c) => c.name === "Oscillator")?.count).toBeGreaterThan(10);
      const cells = (await s.call("libraries.cells", { library: "kicad9", category: "Oscillator", symbols: true })).cells;
      const xo = cells.find((c) => c.name === "Oscillator:XO32")!;
      expect(xo).toMatchObject({ library: "kicad9", category: "Oscillator" });
      expect(xo.symbol?.libId).toBe("Oscillator:XO32");
      const cell = (await s.call("libraries.cell", { library: "kicad9", cell: "Oscillator:XO32" })).cell;
      expect(Object.values(cell.views.footprint?.byPackage ?? {})[0]?.footprint).toMatch(/^Oscillator:Oscillator_SMD_EuroQuartz_XO32/);
      // A part placed the old way (its symbol only, no binding): found and bound, marked inferred.
      const k = (await s.call("library.get", { libId: "Oscillator:XO32" }));
      await s.call("dispatch", { commands: [{ type: "symbol.place", args: { sheet: (await s.call("state.get", {}))!.project.rootFile, libSymbol: k.symbol, kicad: k.kicad, at: { x: 50.8, y: 50.8 } } }] as never });
      const dry = await s.call("libraries.inferSources", { check: true });
      expect(dry.found.map((f) => [f.reference, f.library, f.cell])).toEqual([["Y1", "kicad9", "Oscillator:XO32"]]);
      await s.call("libraries.inferSources", {});
      const b = Object.values((await s.call("libraries.stack", {})).bindings);
      expect(b).toEqual([expect.objectContaining({ library: "kicad9", cell: "Oscillator:XO32", why: expect.stringMatching(/^Inferred/) })]);
    } finally {
      s.close();
    }
  });
});

it("libraries.place with its stub wires is one undo step (batch 17 item 7, D0359)", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    await s.call("cell.create", { name: "stub-undo" });
    const sheet = (await s.call("state.get", {}))!.project.rootFile;
    const wires = () => s.call("state.get", {}).then((st) => st!.project.sheets[sheet]!.wires.length);
    const parts = () => s.call("state.get", {}).then((st) => st!.project.sheets[sheet]!.symbols.length);
    const r = await s.call("libraries.place", { library: "generic", cell: "R", parameters: { value: "1k" }, at: { x: 50.8, y: 55.88 }, wires: [{ a: { x: 50.8, y: 48.26 }, b: { x: 50.8, y: 50.8 } }] });
    expect(r.uuid).toBeTruthy();
    expect([await parts(), await wires()]).toEqual([1, 1]);
    await s.call("undo", {});
    expect([await parts(), await wires()]).toEqual([0, 0]);
  } finally {
    s.close();
  }
});

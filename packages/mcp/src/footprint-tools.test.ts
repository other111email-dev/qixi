/**
 * Footprint assignment through the agent tools (D0176–D0178): the made-up
 * fixture library (runs without KiCad), then a 25-part USB 2.0 hub built from
 * KiCad's own symbol and footprint libraries, every part given a footprint, a
 * wrong one flagged, and the KiCad export carrying all 25 (kicad-cli check).
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTool, SessionLink } from "@zhinu/agent";
import { connectSession } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));

const REPO = join(import.meta.dirname, "../../..");
const SYMBOLS = process.env.KICAD_SYMBOL_DIR ?? "/usr/share/kicad/symbols";
const FOOTPRINTS = process.env.KICAD9_FOOTPRINT_DIR ?? "/usr/share/kicad/footprints";
const hasKicadCli = (() => {
  try {
    execFileSync("kicad-cli", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

/** A session server whose footprint library is `dir` (read when the session starts). */
async function server(dir: string) {
  const before = process.env.KICAD9_FOOTPRINT_DIR;
  process.env.KICAD9_FOOTPRINT_DIR = dir;
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  if (before === undefined) delete process.env.KICAD9_FOOTPRINT_DIR;
  else process.env.KICAD9_FOOTPRINT_DIR = before;
  const url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  const link = new SessionLink(() => connectSession(url, { kind: "agent", id: "t", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" }, WebSocket as never));
  const run = async (name: string, args: unknown) => {
    const r = await runTool(name, args, link);
    if (r.isError) throw new Error(`${name}: ${r.text}`);
    return r.text;
  };
  return { link, run, close: () => (link.close(), http.close()) };
}

describe("footprint tools on the fixture library (no KiCad needed)", () => {
  let s: Awaited<ReturnType<typeof server>>;
  beforeAll(async () => {
    s = await server(join(REPO, "fixtures/footprints"));
  });
  afterAll(() => s.close());

  it("searches with the part's pin count, assigns, and flags a pad/pin mismatch", async () => {
    await s.run("open_cell", { id: "fixture/rc_filter" });
    // R1 is a 2-pin Device:R: with its pin count only 2-pad footprints come back.
    const found = await s.run("search_footprints", { query: "test", ref: "R1", use_filters: false });
    expect(found).toMatch(/2 footprints match "test" \(2 pads\)/);
    expect(found).toContain("Zhinu_Test:R_0603_Test · 2 pads");
    expect(found).not.toContain("SOT-23");

    expect(await s.run("assign_footprint", { refs: ["R1"], footprint: "Zhinu_Test:R_0603_Test" })).toMatch(/Every pin has a pad and every pad a pin/);
    // The wrong one: a 3-pad SOT-23 on a resistor leaves pad 3 with no pin.
    expect(await s.run("assign_footprint", { refs: ["R1"], footprint: "Zhinu_Test:SOT-23_Test" })).toMatch(/warning: R1: Pad 3 of Zhinu_Test:SOT-23_Test has no symbol pin/);
    // Not in the library: refused.
    const r = await runTool("assign_footprint", { refs: ["R1"], footprint: "Zhinu_Test:Nope" }, s.link);
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/No footprint Zhinu_Test:Nope/);

    const check = await s.run("check_footprints", { show: true });
    expect(check).toMatch(/1 with a pad\/pin mismatch/);
    expect(check).toMatch(/C1 \(.*\): No footprint assigned/);
    const marks = Object.values((await s.link.project())!.overlays).filter((o) => o.group === "footprints");
    expect(marks.length).toBeGreaterThanOrEqual(2);
  });

  it("the server's chooser methods: preview and a candidate checked against the part", async () => {
    const r = await s.link.call("footprint.get", { libId: "Zhinu_Test:SOT-23-5_Test", ref: "R1" });
    expect(r.footprint.pads).toHaveLength(5);
    expect(r.issues?.map((x) => x.kind)).toContain("pad_without_pin");
    expect((await s.link.call("footprint.libraries", {})).libraries).toEqual(["Zhinu_Test"]);
  });
});

describe("no footprint library here", () => {
  it("says so instead of failing", async () => {
    const s = await server("/no/such/footprints");
    try {
      await s.run("open_cell", { id: "fixture/rc_filter" });
      expect(await s.run("search_footprints", { query: "0603" })).toMatch(/footprint libraries aren't here/);
      expect(await s.run("assign_footprint", { refs: ["R1"], footprint: "Resistor_SMD:R_0603_1608Metric" })).toMatch(/Pads weren't compared/);
      expect(await s.run("check_footprints", {})).toMatch(/isn't installed here/);
    } finally {
      s.close();
    }
  });
});

/** The hub of Test 1 (apps/zhinu/docs/hardware-tests.md): CH334F, USB-C up, four USB-A down, ESD, LDO, crystal, fuse, LED. */
const HUB: { part: string; value: string; footprint: string; n?: number }[] = [
  { part: "Interface_USB:CH334F", value: "CH334F", footprint: "Package_DFN_QFN:QFN-24-1EP_4x4mm_P0.5mm_EP2.7x2.7mm" },
  { part: "Regulator_Linear:AMS1117-3.3", value: "AMS1117-3.3", footprint: "Package_TO_SOT_SMD:SOT-223-3_TabPin2" },
  { part: "Power_Protection:USBLC6-2SC6", value: "USBLC6-2SC6", footprint: "Package_TO_SOT_SMD:SOT-23-6", n: 3 },
  { part: "Connector:USB_C_Receptacle_USB2.0_16P", value: "USB_C", footprint: "Connector_USB:USB_C_Receptacle_GCT_USB4105-xx-A_16P_TopMnt_Horizontal" },
  { part: "Connector:USB_A", value: "USB_A", footprint: "Connector_USB:USB_A_Molex_67643_Horizontal", n: 4 },
  { part: "Device:Crystal_GND24", value: "12MHz", footprint: "Crystal:Crystal_SMD_3225-4Pin_3.2x2.5mm" },
  { part: "Device:Polyfuse", value: "2A", footprint: "Fuse:Fuse_1206_3216Metric" },
  { part: "Device:R", value: "5.1k", footprint: "Resistor_SMD:R_0603_1608Metric", n: 2 },
  { part: "Device:R", value: "1k", footprint: "Resistor_SMD:R_0603_1608Metric" },
  { part: "Device:LED", value: "green", footprint: "LED_SMD:LED_0603_1608Metric" },
  { part: "Device:C", value: "100n", footprint: "Capacitor_SMD:C_0603_1608Metric", n: 6 },
  { part: "Device:C", value: "10u", footprint: "Capacitor_SMD:C_0805_2012Metric", n: 3 },
];

describe.skipIf(!existsSync(SYMBOLS) || !existsSync(FOOTPRINTS))("a 25-part USB hub gets its footprints (KiCad's libraries)", () => {
  let s: Awaited<ReturnType<typeof server>>;
  beforeAll(async () => {
    s = await server(FOOTPRINTS);
  });
  afterAll(() => s.close());

  it("every part gets a footprint; a wrong one is flagged; the export carries them all", async () => {
    await s.run("create_cell", { name: "USB hub footprints" });
    const refsOf = new Map<string, string[]>();
    let i = 0;
    for (const p of HUB) {
      for (let k = 0; k < (p.n ?? 1); k++) {
        const out = await s.run("place_part", { part: p.part, value: p.value, at: { x: 30 + (i % 6) * 40, y: 30 + Math.floor(i / 6) * 40 } });
        i++;
        refsOf.set(p.footprint + p.value, [...(refsOf.get(p.footprint + p.value) ?? []), out.match(/^Placed (\S+)/)![1]!]);
      }
    }
    const all = [...refsOf.values()].flat();
    expect(all).toHaveLength(25);

    // A wrong footprint first: SOT-23 (3 pads) on the 6-pin ESD array.
    const esd = refsOf.get("Package_TO_SOT_SMD:SOT-23-6USBLC6-2SC6")!;
    const wrong = await s.run("assign_footprint", { refs: [esd[0]!], footprint: "Package_TO_SOT_SMD:SOT-23" });
    expect(wrong).toMatch(new RegExp(`error: ${esd[0]}: Pins 4, 5, 6 have no pad on Package_TO_SOT_SMD:SOT-23`));
    // The chooser's narrowing finds the right one: its filters (SOT?23*) and 6 pads.
    expect(await s.run("search_footprints", { query: "SOT-23-6", ref: esd[0]! })).toContain("Package_TO_SOT_SMD:SOT-23-6 · 6 pads");

    // Search ranks whole parts of the name first: "0603" is the size, not part of a part number.
    expect((await s.run("search_footprints", { query: "0603 resistor" })).split("\n")[1]).toMatch(/^- Resistor_SMD:R_0603_1608Metric ·/);
    expect((await s.run("search_footprints", { query: "0603" })).split("\n")[1]).not.toMatch(/Mounting/);

    for (const p of HUB) await s.run("assign_footprint", { refs: refsOf.get(p.footprint + p.value)!, footprint: p.footprint });
    const rows = (await s.link.call("footprint.check", {})).parts;
    expect(rows).toHaveLength(25);
    expect(rows.filter((r) => !r.footprint)).toEqual([]);
    // Every symbol pin has a pad on its footprint (the errors KiCad's DRC would raise).
    expect(rows.flatMap((r) => r.issues.filter((x) => x.severity === "error").map((x) => `${r.ref}: ${x.message}`))).toEqual([]);

    if (!hasKicadCli) return;
    const exported = await s.run("export_kicad", {});
    expect(exported).toMatch(/✓ KiCad reads the same \d+ nets as Zhinü and the same 25 footprints/);
  }, 180_000);
});

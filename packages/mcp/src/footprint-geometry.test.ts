/**
 * The agent's footprint tools through the command API (D0306–D0308), on Ben's test LED from
 * 2026-11-27 rebuilt with KiCad 9's libraries: J1 a PinHeader_1x02_P2.54mm_Vertical_SMD_Pin1Left,
 * R1 an 0805 resistor, D1 an 0805 LED, laid out from the schematic. The tools read the pads, the
 * compare says identical to the library (also after a rotation and a flip), the Pin1Left header's
 * summary says staggered with the common alternatives, and show_footprint returns a picture.
 * Shape summaries on 0805, SOIC-8, the Pin1Left header and a JST. Skips without KiCad's libraries.
 */
import { existsSync, mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTool, SessionLink } from "@zhinu/agent";
import { type Actor, connectSession } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "layout";

const SYMBOLS = process.env.KICAD_SYMBOL_DIR ?? "/usr/share/kicad/symbols";
const FOOTPRINTS = process.env.KICAD9_FOOTPRINT_DIR ?? "/usr/share/kicad/footprints";
const have = existsSync(SYMBOLS) && existsSync(join(FOOTPRINTS, "Connector_PinHeader_2.54mm.pretty/PinHeader_1x02_P2.54mm_Vertical_SMD_Pin1Left.kicad_mod"));
const HEADER = "Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical_SMD_Pin1Left";
const ben: Actor = { kind: "human", id: "Ben" };

let url = "";
let close = () => {};
let link: SessionLink;
const run = async (name: string, args: unknown) => {
  const r = await runTool(name, args, link);
  if (r.isError) throw new Error(`${name}: ${r.text}`);
  return r;
};
const text = async (name: string, args: unknown) => (await run(name, args)).text;

beforeAll(async () => {
  if (!have) return;
  process.env.KICAD9_FOOTPRINT_DIR = FOOTPRINTS;
  const http = await serve(0, {});
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  link = new SessionLink(() => connectSession(url, { kind: "agent", id: "t", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" }, WebSocket as never));
  close = () => (link.close(), http.close());
});
afterAll(() => close());

describe.skipIf(!have)("footprint geometry, compare, summary and picture (KiCad 9's libraries)", () => {
  it("test LED: reads J1's pads, compares with the library, says it's staggered, shows it", { timeout: 180_000 }, async () => {
    const made = await text("create_cell", { name: "test LED footprints" });
    const designId = /\(([^)]+)\)/.exec(made)![1]!;
    const refs: string[] = [];
    for (const [part, value, x] of [["Connector_Generic:Conn_01x02", "PWR", 30], ["Device:R", "1k", 60], ["Device:LED", "red", 90]] as const) {
      refs.push(/^Placed (\S+)/.exec(await text("place_part", { part, value, at: { x, y: 40 } }))![1]!);
    }
    const [j, r, d] = refs as [string, string, string];

    // Assigning the staggered header: the result says what kind it is and the usual alternatives.
    const assigned = await text("assign_footprint", { refs: [j], footprint: HEADER });
    expect(assigned).toMatch(/Shape: 2 pads, staggered left\/right \(pads alternate sides, pin 1 on the left\), 2\.54 mm pitch, fab outline 5\.08 × 5\.08 mm, SMD\. Note: unusual variant \(Pin1Left\)/);
    expect(assigned).toContain("Common alternatives (in the library): Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical, Connector_JST:JST_PH_S2B-PH-SM4-TB_1x02-1MP_P2.00mm_Horizontal");
    expect(await text("assign_footprint", { refs: [r], footprint: "Resistor_SMD:R_0805_2012Metric" })).toMatch(/Shape: 2 pads, in line \(left to right\), [\d.]+ mm apart, fab outline 2 × 1\.25 mm, SMD\./);
    await text("assign_footprint", { refs: [d], footprint: "LED_SMD:LED_0805_2012Metric" });
    await text("connect", { from: `${j}.1`, to: `${r}.1` });
    await text("connect", { from: `${r}.2`, to: `${d}.2` });

    // Before a board: the library footprint, said so.
    expect(await text("get_footprint", { ref: j })).toMatch(new RegExp(`${j} isn't on a board yet; its footprint ${HEADER}`));

    // Ben lays it out from the schematic.
    const c = await connectSession(url, ben, WebSocket as never);
    await c.call("cell.open", { id: designId });
    await c.call("layout.start", { from: "schematic", size: { w: 40, h: 30 } });

    // The geometry: pad numbers and positions as in KiCad's library file (pad 1 at −1.655, −1.27; pad 2 at 1.655, 1.27).
    const g = await text("get_footprint", { ref: j });
    expect(g).toMatch(new RegExp(`^${j}: ${HEADER}, at \\(`));
    expect(g).toMatch(/- pad 1 net \S+: smd rect 2\.51 × 1, board \([\d.-]+, [\d.-]+\), footprint \(-1\.655, -1\.27\), layers F\.Cu/);
    expect(g).toMatch(/- pad 2 net \S+: smd rect 2\.51 × 1, board \([\d.-]+, [\d.-]+\), footprint \(1\.655, 1\.27\), layers F\.Cu/);
    expect(g).toMatch(/Courtyard: x -3\.41 to 3\.41, y -3\.04 to 3\.04/);
    expect(g).toMatch(/- F\.Fab: \d+ drawings, x -2\.54 to 2\.54, y -2\.54 to 2\.54/);
    expect(g).toMatch(/- F\.SilkS: /);

    // Did something happen to the footprints? Every one is the library's.
    const same = await text("compare_footprint", {});
    expect(same).toMatch(/^3 of 3 footprints are identical to their library footprints\./);
    expect(same).toContain(`${j}'s footprint is identical to ${HEADER} in the installed KiCad footprint library.`);
    expect(same).toMatch(/Checked: 2 pads: number, position in the footprint, size, angle, shape, SMD\/THT, drill, copper layers; drawings on .*F\.CrtYd.*: the box each layer spans/);

    // Turned and flipped, still the library's (read back through the rotation and the flip).
    const edited = await c.call("layout.edit", { ops: [{ op: "rotate", names: [j], by: 90 }, { op: "flip", names: [r] }], why: "test" });
    expect(edited.text).toBeTruthy();
    const after = await text("compare_footprint", { refs: [j, r] });
    expect(after).toMatch(/^2 of 2 footprints are identical/);
    expect(after).toMatch(new RegExp(`${r}'s footprint is identical to Resistor_SMD:R_0805_2012Metric in the installed KiCad footprint library \\(on the bottom side`));
    expect(await text("get_footprint", { ref: j })).toMatch(/rotated 90°, top side[\s\S]*footprint \(-1\.655, -1\.27\)/);

    // Looking at it: a picture (PNG) of the placed part and of a library footprint, with words for models that can't see.
    const shown = await run("show_footprint", { ref: j });
    expect(shown.images).toHaveLength(1);
    expect(shown.images![0]!.mediaType).toBe("image/png");
    expect(Buffer.from(shown.images![0]!.data, "base64").subarray(1, 4).toString()).toBe("PNG");
    expect(shown.text).toMatch(new RegExp(`Picture of ${j}: ${HEADER} as placed \\(top side, rotated 90° on the board`));
    expect(shown.text).toMatch(/Shape: 2 pads, staggered/);
    expect(shown.text).toMatch(/Pads \(footprint frame, mm\): 1=\S+ at \(-1\.655, -1\.27\), 2=\S+ at \(1\.655, 1\.27\)/);
    const lib = await run("show_footprint", { footprint: "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm" });
    expect(lib.images?.[0]?.mediaType).toBe("image/png");
    c.close();
  });

  it("shape summaries: 0805, SOIC-8, the Pin1Left header, a JST", { timeout: 60_000 }, async () => {
    const shape = async (id: string) => /\nShape: (.*)$/.exec(await text("get_footprint", { footprint: id }))![1]!;
    expect(await shape("Resistor_SMD:R_0805_2012Metric")).toMatch(/^2 pads, in line \(left to right\), 1\.\d+ mm apart, fab outline 2 × 1\.25 mm, SMD\.$/);
    expect(await shape("Package_SO:SOIC-8_3.9x4.9mm_P1.27mm")).toMatch(/^8 pads, two rows \(left\/right\) of 4, 1\.27 mm pitch, fab outline 3\.9 × 4\.9 mm, SMD\.$/);
    expect(await shape(HEADER)).toMatch(/^2 pads, staggered left\/right .* Note: unusual variant \(Pin1Left\).*staggered pads/);
    expect(await shape("Connector_JST:JST_PH_S2B-PH-SM4-TB_1x02-1MP_P2.00mm_Horizontal")).toMatch(/^2 pads, in line \(left to right\), 2 mm apart, fab outline .* SMD\. Note: horizontal \(right-angle\).*; 2 mounting pads\/holes besides the pins\.$/);
    // The search gives the same summary per hit.
    const found = await text("search_footprints", { query: "PinHeader_1x02 SMD", library: "Connector_PinHeader_2.54mm" });
    expect(found).toMatch(/PinHeader_1x02_P2\.54mm_Vertical_SMD_Pin1Left · 2 pads, staggered left\/right/);
  });
});

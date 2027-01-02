/**
 * Zhinü's 3D model generators (batch 22 H2, D0430) against KiCad's footprints (installed KiCad 9; skipped otherwise):
 * each family's model passes H1's checks (D0428) on its footprint, comes back with its colours when read (occt-import-js),
 * repeats byte for byte (same footprint, same model, same record), sits within a few tenths of KiCad's own model's box,
 * and is chosen for a part through the parts policy (D0427). The board's 3D view finds it (models3d.chosenFor).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readStep } from "@qixi/step";
import { type Actor, generateModel, parseOhms, resistorCode } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { FootprintLibraries } from "./footprints.ts";
import { modelRecordHandlers } from "./model-records.ts";

const MODELS = "/usr/share/kicad/3dmodels", FOOTPRINTS = "/usr/share/kicad/footprints";
const have = existsSync(join(FOOTPRINTS, "Resistor_SMD.pretty")) && existsSync(join(MODELS, "Resistor_SMD.3dshapes"));
const agent = { actor: { kind: "agent", model: "claude-opus-5-5" } as Actor };

describe("resistor codes", () => {
  it("prints the usual EIA codes", () => {
    expect(["1k", "4k7", "4.7k", "10R", "100", "2M2", "1 kΩ", "0R", "4R7", "1.02k"].map((v) => resistorCode(parseOhms(v)!))).toEqual(["102", "472", "472", "100", "101", "225", "102", "000", "4R7", "1021"]);
  });
});

describe.skipIf(!have)("generated models on KiCad's footprints (installed KiCad 9)", () => {
  const ws = mkdtempSync(join(tmpdir(), "zhinu-model-gen-"));
  const libs = new FootprintLibraries([FOOTPRINTS]);
  const h = modelRecordHandlers({ workspace: () => ws, footprint: (id) => libs.get(id), changed: () => {}, installedDir: () => MODELS, download: () => Promise.reject(new Error("no network in this test")) });

  const cases: [string, { value?: string; colour?: "red" }][] = [
    ["Resistor_SMD:R_0603_1608Metric", { value: "1k" }],
    ["Capacitor_SMD:C_0805_2012Metric", {}],
    ["LED_SMD:LED_0603_1608Metric", { colour: "red" }],
    ["Diode_SMD:D_0805_2012Metric", {}],
    ["Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", { value: "NE555" }],
    ["Package_SO:TSSOP-20_4.4x6.5mm_P0.65mm", {}],
    ["Package_QFP:LQFP-48_7x7mm_P0.5mm", { value: "STM32" }],
    ["Package_DFN_QFN:QFN-16-1EP_3x3mm_P0.5mm_EP1.7x1.7mm", { value: "LM" }],
    ["Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical", {}],
    ["Connector_PinHeader_2.54mm:PinHeader_2x05_P2.54mm_Vertical", {}],
    ["Capacitor_SMD:CP_Elec_6.3x5.4", { value: "100uF 16V" }],
    ["Capacitor_THT:CP_Radial_D5.0mm_P2.00mm", {}],
  ];

  for (const [fp, o] of cases) {
    it(`${fp}: generated, recorded, passes the checks, coloured, close to KiCad's`, async () => {
      const r = await h["models3d.generate"]({ footprint: fp, ...o }, agent);
      expect(r.check.ok, r.text).toBe(true);
      expect(r.record.source.kind).toBe("zhinu-generator");
      expect(r.record.source.generator?.inputsHash).toMatch(/^[0-9a-f]{64}$/);
      expect(r.record.status).toBe("candidate");
      expect(r.record.provenance).toMatchObject({ origin: "ai", verification: { level: "unverified" } });
      // Same footprint, same options: the same bytes, the same record.
      const again = await h["models3d.generate"]({ footprint: fp, ...o }, agent);
      expect(again.reused).toBe(true);
      expect(again.record.id).toBe(r.record.id);
      // Colours come back from the STEP (body and terminals differ).
      const bytes = new Uint8Array(readFileSync(join(ws, r.record.file)));
      const read = await readStep(bytes);
      const colours = new Set(read.meshes.flatMap((m) => [m.color, ...(m.brep_faces ?? []).map((f) => f.color)]).filter((c): c is [number, number, number] => !!c).map((c) => c.map((x) => x.toFixed(2)).join(",")));
      expect(colours.size, [...colours].join(" ")).toBeGreaterThanOrEqual(2);
      // Within a few tenths of KiCad's own model, where KiCad has one (its box, placed by its footprint line).
      const k = await Promise.resolve(h["models3d.fetchKicad"]({ footprint: fp, from: "installed" }, agent)).catch(() => undefined);
      if (k) {
        const kc = await h["models3d.check"]({ footprint: fp, model: k.record.id }, agent);
        const tolXY = fp.includes("PinHeader") || fp.includes("CP_") ? 0.6 : 0.35;
        for (let d = 0; d < 2; d++) {
          expect(Math.abs(r.check.box.min[d]! - kc.check.box.min[d]!), `${fp} min ${d}: ${r.check.box.min} vs KiCad ${kc.check.box.min}`).toBeLessThan(tolXY);
          expect(Math.abs(r.check.box.max[d]! - kc.check.box.max[d]!), `${fp} max ${d}: ${r.check.box.max} vs KiCad ${kc.check.box.max}`).toBeLessThan(tolXY);
        }
        // Heights where KiCad picked another real part than our table: its LED_0603 is 1.1 mm (ours 0.6, the thin
        // 0603 LEDs), its CP_Radial_D5 a 5 mm can (ours 11, the common 5 × 11). The datasheet's height settles it.
        const sameHeight = !fp.startsWith("LED_SMD:") && !fp.includes("CP_Radial");
        const tolZ = fp.includes("PinHeader") ? 0.6 : 0.4;
        if (sameHeight) expect(Math.abs(r.check.box.max[2] - kc.check.box.max[2]), `${fp} height ${r.check.box.max[2]} vs KiCad ${kc.check.box.max[2]}`).toBeLessThan(tolZ);
      }
    }, 60_000);
  }

  it("a marked model is chosen for one part only, the policy's order asks why, and the 3D view finds it", async () => {
    const fp = "Resistor_SMD:R_0603_1608Metric";
    await expect(h["models3d.generate"]({ footprint: fp, value: "1k", choose: { reason: "no maker's model" } }, agent)).rejects.toThrow(/for one part \(mpn\)/);
    // KiCad's model was recorded above and passes: choosing the generator needs a reason to differ.
    await expect(h["models3d.generate"]({ footprint: fp, value: "1k", mpn: "C21190", choose: { reason: "shows the 102 marking" } }, agent)).rejects.toThrow(/say why you differ/);
    const r = await h["models3d.generate"]({ footprint: fp, value: "1k", mpn: "C21190", choose: { reason: "shows the 102 marking", differsBecause: "KiCad's model has no printed code" } }, agent);
    expect(r.chosen).toMatchObject({ mpn: "C21190", model: r.record.id, differsBecause: "KiCad's model has no printed code" });
    expect(r.record.name).toBe("R_0603_1608Metric_102.step");
    const v = await h["models3d.chosenFor"]({ parts: [{ footprint: fp, mpns: ["C21190"] }, { footprint: fp, mpns: ["C99"] }, { footprint: "Resistor_SMD:R_0402_1005Metric" }] }, agent);
    expect(v.chosen[0]).toMatchObject({ path: r.record.file, mpn: "C21190", placement: { offset: { x: 0, y: 0, z: 0 } } });
    expect(v.chosen[1]).toBeNull(); // no footprint-wide choice yet
    expect(v.chosen[2]).toBeNull();
  }, 60_000);

  it("with nothing chosen, a part's own shape from its library cell is drawn, only when made for this footprint (0550)", async () => {
    const fp = "LED_SMD:LED_0603_1608Metric", file = "libraries/shared/X/views/3d/imported/X-3d.step";
    mkdirSync(join(ws, dirname(file)), { recursive: true });
    writeFileSync(join(ws, file), generateModel(fp, libs.get(fp)!, { colour: "green" }).step);
    const own = modelRecordHandlers({ workspace: () => ws, footprint: (id) => libs.get(id), changed: () => {}, cellModel: (ref) => (ref === "D1" ? file : undefined) });
    const ask = async (footprint: string, ref: string) => (await own["models3d.chosenFor"]({ parts: [{ footprint, ref }] }, agent)).chosen[0];
    expect(await ask("LED_SMD:LED_0805_2012Metric", "D1")).toBeNull();
    expect(await ask(fp, "D2")).toBeNull();
    expect(await ask(fp, "D1")).toMatchObject({ path: file, placement: { offset: { x: 0, y: 0, z: 0 } } });
    // A STEP nobody can read: the part shows what it showed before, and the answer says why (Q0593).
    writeFileSync(join(ws, file), "ISO-10303-21; a maker's");
    const r = await own["models3d.chosenFor"]({ parts: [{ footprint: fp, ref: "D1" }] }, agent);
    expect(r.chosen[0]).toBeNull();
    expect(r.unplaced).toMatchObject([{ ref: "D1", why: expect.stringContaining("can't be read") }]);
  });

  it("refuses footprints no generator covers, saying which exist", () => {
    const fp = libs.get("Package_TO_SOT_SMD:SOT-23")!;
    expect(() => generateModel("Package_TO_SOT_SMD:SOT-23", fp)).toThrow(/No Zhinü generator covers .*chip/);
  });
});

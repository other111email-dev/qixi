/**
 * The model checks (D0428) on KiCad's own models and footprints, where KiCad 9 is installed (skipped otherwise):
 * each model placed by its footprint's (model …) line passes; the same model turned half a turn fails pin 1 on an
 * asymmetric package. Recorded from the installed models (no network).
 */
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Actor } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { FootprintLibraries } from "./footprints.ts";
import { modelRecordHandlers } from "./model-records.ts";

const MODELS = "/usr/share/kicad/3dmodels", FOOTPRINTS = "/usr/share/kicad/footprints";
const have = existsSync(join(MODELS, "Package_TO_SOT_SMD.3dshapes", "SOT-23.step")) && existsSync(join(FOOTPRINTS, "Package_TO_SOT_SMD.pretty"));
const me = { actor: { kind: "human", id: "Ben" } as Actor };

describe.skipIf(!have)("KiCad's models against KiCad's footprints (installed KiCad 9)", () => {
  const ws = mkdtempSync(join(tmpdir(), "zhinu-kicad-models-"));
  const libs = new FootprintLibraries([FOOTPRINTS]);
  let turn = false;
  const h = modelRecordHandlers({
    workspace: () => ws,
    footprint: (id) => {
      const f = libs.get(id);
      // The footprint's own model line, half a turn more (a model drawn the other way round).
      return f && turn ? { ...f, models: f.models?.map((m) => ({ ...m, rotate: { ...m.rotate, z: m.rotate.z + 180 } })) } : f;
    },
    changed: () => {},
    installedDir: () => MODELS,
    download: () => Promise.reject(new Error("no network in this test")),
  });

  for (const fp of ["Resistor_SMD:R_0603_1608Metric", "LED_SMD:LED_0603_1608Metric", "Package_TO_SOT_SMD:SOT-23", "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", "Package_DFN_QFN:QFN-16-1EP_3x3mm_P0.5mm_EP1.7x1.7mm", "Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal", "Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical", "Capacitor_THT:CP_Radial_D5.0mm_P2.00mm"]) {
    it(`${fp}: KiCad's model passes`, async () => {
      turn = false;
      const r = await h["models3d.fetchKicad"]({ footprint: fp, from: "installed" }, me);
      expect(r.fetched).toBe(false);
      expect(r.record.source).toMatchObject({ kind: "kicad", ref: "installed" });
      const c = await h["models3d.check"]({ footprint: fp, model: r.record.id }, me);
      expect(c.text, c.text).toMatch(/checks pass/);
    }, 60_000);
  }

  it("SOT-23 turned half a turn fails pin 1 and is rejected", async () => {
    turn = true;
    const fp = "Package_TO_SOT_SMD:SOT-23";
    const r = await h["models3d.fetchKicad"]({ footprint: fp, from: "installed" }, me);
    const c = await h["models3d.check"]({ footprint: fp, model: r.record.id }, me);
    expect(c.check.items.find((i) => i.id === "pin1")?.ok).toBe(false);
    expect(c.record.status).toBe("rejected");
    turn = false;
  }, 60_000);
});

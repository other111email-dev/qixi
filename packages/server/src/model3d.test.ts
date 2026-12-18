/** Footprint 3D model files (D0304): resolved locally like KiCad's FILENAME_RESOLVER, STEP preferred, never outside the allowed folders. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyMat4, footprintModelMatrix } from "@zhinu/core";
import { parseFootprint } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";
import { kicad3dModelDir, ModelFiles } from "./model3d.ts";

const root = mkdtempSync(join(tmpdir(), "zhinu-models-"));
const modelDir = join(root, "3dmodels"), project = join(root, "proj"), outside = join(root, "elsewhere");
for (const d of [join(modelDir, "R.3dshapes"), join(project, "models"), outside]) mkdirSync(d, { recursive: true });
writeFileSync(join(modelDir, "R.3dshapes", "R1.step"), "ISO-10303-21; step");
writeFileSync(join(modelDir, "R.3dshapes", "R1.wrl"), "#VRML");
writeFileSync(join(modelDir, "R.3dshapes", "OnlyVrml.wrl"), "#VRML");
writeFileSync(join(project, "models", "mine.stp"), "ISO-10303-21; mine");
writeFileSync(join(outside, "x.step"), "ISO-10303-21; x");

const text = (r: ReturnType<ModelFiles["resolve"]>) => (r.found ? Buffer.from(r.base64, "base64").toString() : r.reason);

describe("footprint model files", () => {
  const files = new ModelFiles();
  const roots = { modelDir, project };

  it("expands KiCad's 3D model variables to the model folder and prefers the .step next to a .wrl", () => {
    for (const v of ["KICAD9_3DMODEL_DIR", "KICAD8_3DMODEL_DIR", "KICAD7_3DMODEL_DIR"]) {
      const r = files.resolve(`\${${v}}/R.3dshapes/R1.wrl`, roots);
      expect(r.found && r.file).toBe(join(modelDir, "R.3dshapes", "R1.step"));
    }
    expect(text(files.resolve("$(KICAD9_3DMODEL_DIR)/R.3dshapes/R1.step", roots))).toBe("ISO-10303-21; step");
  });

  it("resolves ${KIPRJMOD} and relative paths to the project first", () => {
    expect(text(files.resolve("${KIPRJMOD}/models/mine.stp", roots))).toBe("ISO-10303-21; mine");
    expect(text(files.resolve("models/mine.stp", roots))).toBe("ISO-10303-21; mine");
    expect(text(files.resolve("R.3dshapes/R1.wrl", roots))).toBe("ISO-10303-21; step");
  });

  it("says why when there's no model to show", () => {
    const vrml = files.resolve("${KICAD9_3DMODEL_DIR}/R.3dshapes/OnlyVrml.wrl", roots);
    expect(vrml.found).toBe(false);
    expect(text(vrml)).toMatch(/VRML/);
    const none = files.resolve("${KICAD9_3DMODEL_DIR}/R.3dshapes/Nope.wrl", roots);
    expect(!none.found && none.tried[0]).toBe(join(modelDir, "R.3dshapes", "Nope.step"));
    expect(text(files.resolve("${KIPRJMOD}/x.step", { modelDir }))).toMatch(/Can't resolve/);
    expect(text(files.resolve("", roots))).toMatch(/names no 3D model/);
  });

  it("never reads a file outside the model folder and the design's folders", () => {
    const r = files.resolve(join(outside, "x.step"), roots);
    expect(r.found).toBe(false);
    expect(text(r)).toMatch(/outside/);
    expect(files.resolve(join(modelDir, "..", "elsewhere", "x.step"), roots).found).toBe(false);
  });

  it("caches per path", () => {
    const a = files.resolve("${KICAD9_3DMODEL_DIR}/R.3dshapes/R1.wrl", roots);
    writeFileSync(join(modelDir, "R.3dshapes", "R1.step"), "changed");
    expect(files.resolve("${KICAD9_3DMODEL_DIR}/R.3dshapes/R1.wrl", roots)).toEqual(a);
  });

  // KiCad's installed models (this machine: /usr/share/kicad/3dmodels).
  const installed = kicad3dModelDir();
  it.skipIf(!installed || !existsSync(join(installed, "Resistor_THT.3dshapes")))("finds KiCad's own resistor model", () => {
    const r = new ModelFiles().resolve("${KICAD9_3DMODEL_DIR}/Resistor_THT.3dshapes/R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal.wrl");
    expect(r.found && r.file).toMatch(/R_Axial_DIN0207_L6\.3mm_D2\.5mm_P10\.16mm_Horizontal\.step$/);
  });

  // KiCad's own footprint library (kicad-io can't read files: portable, D0019): a footprint rotating its model 90° about z (D0303).
  const DIP = "/usr/share/kicad/footprints/Button_Switch_SMD.pretty/SW_DIP_SPSTx05_Slide_6.7x14.26mm_W6.73mm_P2.54mm_LowProfile_JPin.kicad_mod";
  it.skipIf(!existsSync(DIP))("reads an installed KiCad footprint's model (rotate 0 0 90)", () => {
    const f = parseFootprint(readFileSync(DIP, "utf8"))!;
    expect(f.models).toHaveLength(1);
    expect(f.models![0]!.path).toMatch(/^\$\{KICAD9_3DMODEL_DIR\}\/Button_Switch_SMD\.3dshapes\/.*\.(wrl|step)$/);
    expect(f.models![0]!.rotate).toEqual({ x: 0, y: 0, z: 90 });
    // rotZ(−90): the model's +x lies along the viewer's −y, i.e. the board's +y (down the footprint).
    const p = applyMat4(footprintModelMatrix(f.models![0]!), { x: 1, y: 0, z: 0 });
    expect([p.x, p.y, p.z].map((v) => Math.round(v * 1e9) / 1e9 + 0)).toEqual([0, -1, 0]);
  });
});

/**
 * Footprint 3D models (D0303): the `(model …)` entries kept by the footprint reader, and placed as KiCad
 * 9.0.8's 3D viewer places them (render_3d_opengl.cpp get3dModelsFromFootprint:
 * translate(offset) · rotZ(−z) · rotY(−y) · rotX(−x) · scale), core model3d.ts footprintModelMatrix.
 */
import { applyMat4, footprintModelMatrix, modelFileCandidates } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { parseFootprint } from "./footprint.ts";

// Written as KiCad 9 writes a footprint (made-up part): one model with an offset, a rotation and a scale,
// a second in the pre-v5 `(at …)` form (inches), and a hidden one.
const MOD = `(footprint "Test_Model"
  (version 20241229) (generator "pcbnew")
  (layer "F.Cu")
  (attr smd)
  (fp_rect (start -2 -1) (end 2 1) (stroke (width 0.05) (type default)) (fill no) (layer "F.CrtYd"))
  (pad "1" smd roundrect (at -1 0) (size 1 1.2) (layers "F.Cu" "F.Mask" "F.Paste"))
  (pad "2" smd roundrect (at 1 0) (size 1 1.2) (layers "F.Cu" "F.Mask" "F.Paste"))
  (model "\${KICAD9_3DMODEL_DIR}/Test.3dshapes/Test_Model.wrl"
    (offset (xyz 1 2 3))
    (scale (xyz 2 2 2))
    (rotate (xyz 90 0 90))
  )
  (model "old.wrl" (at (xyz 0.1 0 0)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 0)))
  (model "hidden.step" hide (offset (xyz 0 0 0)))
  (model "hidden2.step" (hide yes))
)`;

const close = (p: { x: number; y: number; z: number }, q: { x: number; y: number; z: number }) => {
  expect(p.x).toBeCloseTo(q.x, 9);
  expect(p.y).toBeCloseTo(q.y, 9);
  expect(p.z).toBeCloseTo(q.z, 9);
};

describe("footprint 3D models", () => {
  const fp = parseFootprint(MOD)!;

  it("keeps each shown model's path, offset, scale and rotation; old (at) offsets are inches", () => {
    expect(fp.models).toEqual([
      { path: "${KICAD9_3DMODEL_DIR}/Test.3dshapes/Test_Model.wrl", offset: { x: 1, y: 2, z: 3 }, scale: { x: 2, y: 2, z: 2 }, rotate: { x: 90, y: 0, z: 90 } },
      { path: "old.wrl", offset: { x: 2.54, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, rotate: { x: 0, y: 0, z: 0 } },
    ]);
    expect(parseFootprint(`(footprint "X" (layer "F.Cu") (model "a.step"))`)!.models).toEqual([{ path: "a.step", offset: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, rotate: { x: 0, y: 0, z: 0 } }]);
  });

  it("places the model as KiCad's 3D viewer does: scale, then x, y, z rotations (negated), then the offset", () => {
    const m = footprintModelMatrix(fp.models![0]!);
    // (1,0,0): ×2 → (2,0,0); rotX(−90) leaves it; rotZ(−90) → (0,−2,0); + offset → (1,0,3).
    close(applyMat4(m, { x: 1, y: 0, z: 0 }), { x: 1, y: 0, z: 3 });
    // (0,1,0): ×2 → (0,2,0); rotX(−90) → (0,0,−2); rotZ leaves it; + offset → (1,2,1).
    close(applyMat4(m, { x: 0, y: 1, z: 0 }), { x: 1, y: 2, z: 1 });
    // (0,0,1): ×2 → (0,0,2); rotX(−90) → (0,2,0); rotZ(−90) → (2,0,0); + offset → (3,2,3).
    close(applyMat4(m, { x: 0, y: 0, z: 1 }), { x: 3, y: 2, z: 3 });
    // The origin goes to the offset (mm, the viewer's y-up frame).
    close(applyMat4(m, { x: 0, y: 0, z: 0 }), { x: 1, y: 2, z: 3 });
  });

  it("a non-uniform scale and a plain offset (KiCad's Oscillator_SMD_TCXO_G158 has scale 0.95 1.08 1)", () => {
    const m = footprintModelMatrix({ offset: { x: 0, y: 0, z: 0.5 }, scale: { x: 0.95, y: 1.08, z: 1 }, rotate: { x: 0, y: 0, z: 0 } });
    close(applyMat4(m, { x: 1, y: 1, z: 1 }), { x: 0.95, y: 1.08, z: 1.5 });
  });

  it("looks for a .step next to a .wrl first", () => {
    expect(modelFileCandidates("/m/R.wrl").slice(0, 2)).toEqual(["/m/R.step", "/m/R.stp"]);
    expect(modelFileCandidates("/m/R.wrl").at(-1)).toBe("/m/R.wrl");
    expect(modelFileCandidates("/m/R.step")[0]).toBe("/m/R.step");
  });
});

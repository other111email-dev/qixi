// Board-side model placement (D0379) against KiCad 9.0.8's own composition (render_3d_opengl.cpp,
// RENDER_3D_OPENGL::get3dModelsFromFootprint): a tiny glm-style reference that applies glm::translate /
// glm::rotate(axis, angle) / glm::scale in the source's order, with general axis-angle rotations (Rodrigues),
// so the hand-picked half turns in model3d.ts are checked against the literal sequence.
import { describe, expect, it } from "vitest";
import { applyMat4, boardModelMatrix, footprintModelMatrix, footprintPlacementMatrix, mulMat4, type Mat4 } from "./model3d.ts";

const I = (): Mat4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const glm = {
  translate: (m: Mat4, v: [number, number, number]) => {
    const t = I();
    [t[12], t[13], t[14]] = v;
    return mulMat4(m, t);
  },
  rotate: (m: Mat4, a: number, [x, y, z]: [number, number, number]) => {
    const c = Math.cos(a), s = Math.sin(a), k = 1 - c;
    // Column-major rotation about a unit axis.
    const r: Mat4 = [
      c + x * x * k, y * x * k + z * s, z * x * k - y * s, 0,
      x * y * k - z * s, c + y * y * k, z * y * k + x * s, 0,
      x * z * k + y * s, y * z * k - x * s, c + z * z * k, 0,
      0, 0, 0, 1,
    ];
    return mulMat4(m, r);
  },
  scale: (m: Mat4, v: [number, number, number]) => {
    const t = I();
    [t[0], t[5], t[10]] = v;
    return mulMat4(m, t);
  },
};
const rad = (d: number) => (d * Math.PI) / 180;

/** get3dModelsFromFootprint, step by step (units already mm, so the unit scale is 1). */
function kicad(fp: { x: number; y: number; deg: number; flipped: boolean }, zpos: number, m: { offset: [number, number, number]; rotation: [number, number, number]; scale: [number, number, number] }): Mat4 {
  let fpMatrix = glm.translate(I(), [fp.x, -fp.y, zpos]);
  if (fp.deg !== 0) fpMatrix = glm.rotate(fpMatrix, rad(fp.deg), [0, 0, 1]);
  if (fp.flipped) {
    fpMatrix = glm.rotate(fpMatrix, Math.PI, [0, 1, 0]);
    fpMatrix = glm.rotate(fpMatrix, Math.PI, [0, 0, 1]);
  }
  let mtx = glm.translate(I(), m.offset);
  mtx = glm.rotate(mtx, rad(-m.rotation[2]), [0, 0, 1]);
  mtx = glm.rotate(mtx, rad(-m.rotation[1]), [0, 1, 0]);
  mtx = glm.rotate(mtx, rad(-m.rotation[0]), [1, 0, 0]);
  mtx = glm.scale(mtx, m.scale);
  return mulMat4(fpMatrix, mtx);
}

const close = (a: Mat4, b: Mat4) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 9));
const v3 = (p: { x: number; y: number; z: number }) => [p.x, p.y, p.z].map((n) => Math.round(n * 1e9) / 1e9 + 0);

describe("board model placement (D0379, KiCad get3dModelsFromFootprint)", () => {
  const T = 1.6;
  const cases = [
    { fp: { x: 10, y: 5, deg: 0, flipped: false }, m: { offset: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] } },
    { fp: { x: 10, y: 5, deg: 0, flipped: true }, m: { offset: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] } },
    { fp: { x: 12.5, y: -3, deg: 90, flipped: true }, m: { offset: [1, 0.5, 0.2], rotation: [0, 0, 90], scale: [1, 1, 1] } },
    { fp: { x: 40, y: 30, deg: -135, flipped: true }, m: { offset: [0, 0, -0.3], rotation: [-90, 0, 180], scale: [1, 2, 1] } },
    { fp: { x: 3, y: 7, deg: 30, flipped: false }, m: { offset: [0.1, 0, 0], rotation: [10, 20, 30], scale: [1, 1, 1] } },
  ] as const;
  for (const c of cases) {
    it(`${c.fp.flipped ? "bottom" : "top"} at (${c.fp.x}, ${c.fp.y}) ${c.fp.deg}°, model rotate ${c.m.rotation.join(" ")}`, () => {
      const ours = boardModelMatrix(
        { at: { x: c.fp.x, y: c.fp.y }, rotation: c.fp.deg, side: c.fp.flipped ? "bottom" : "top" },
        T,
        { offset: { x: c.m.offset[0], y: c.m.offset[1], z: c.m.offset[2] }, rotate: { x: c.m.rotation[0], y: c.m.rotation[1], z: c.m.rotation[2] }, scale: { x: c.m.scale[0], y: c.m.scale[1], z: c.m.scale[2] } },
      );
      close(ours, kicad(c.fp, (c.fp.flipped ? -1 : 1) * (T / 2), { offset: [...c.m.offset], rotation: [...c.m.rotation], scale: [...c.m.scale] }));
    });
  }

  it("a bottom part hangs under the board, mirrored front to back", () => {
    const m = boardModelMatrix({ at: { x: 10, y: 5 }, rotation: 0, side: "bottom" }, T, { offset: { x: 0, y: 0, z: 0 }, rotate: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } });
    // The model's top (z = 3) goes below the bottom face; its +x stays +x, its +y (north) turns south.
    expect(v3(applyMat4(m, { x: 1, y: 2, z: 3 }))).toEqual([11, -7, -3.8]);
    const r90 = boardModelMatrix({ at: { x: 10, y: 5 }, rotation: 90, side: "bottom" }, T, { offset: { x: 0, y: 0, z: 0 }, rotate: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } });
    expect(v3(applyMat4(r90, { x: 1, y: 2, z: 3 }))).toEqual([12, -4, -3.8]);
  });

  it("a top part with no rotation is the model matrix on the top face", () => {
    const model = { offset: { x: 1, y: 0, z: 0 }, rotate: { x: 0, y: 0, z: 90 }, scale: { x: 1, y: 1, z: 1 } };
    close(boardModelMatrix({ at: { x: 0, y: 0 }, rotation: 0, side: "top" }, T, model), mulMat4(footprintPlacementMatrix({ at: { x: 0, y: 0 }, rotation: 0, side: "top" }, 0.8), footprintModelMatrix(model)));
    expect(v3(applyMat4(boardModelMatrix({ at: { x: 10, y: 5 }, rotation: 90, side: "top" }, T, model), { x: 1, y: 0, z: 0 }))).toEqual([11, -4, 0.8]);
  });
});

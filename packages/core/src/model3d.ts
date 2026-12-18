/**
 * Where a footprint's 3D model sits (D0303), as KiCad 9.0.8's 3D viewer places it:
 * 3d-viewer/3d_rendering/opengl/render_3d_opengl.cpp, RENDER_3D_OPENGL::get3dModelsFromFootprint.
 *
 * The viewer's frame is x right, y up (board y negated), z out of the board's top. For a footprint at
 * the origin, unrotated and on the top side, each model's matrix is
 *
 *   translate(offset) · rotateZ(−rz) · rotateY(−ry) · rotateX(−rx) · scale(s)
 *
 * (offset in mm, angles in degrees: the file's rotation turns the model clockwise seen from above).
 * The footprint's own position, orientation and flip come before it (fpMatrix there), and the model's
 * units are mm (VRML models in KiCad's 0.1 inch units are scaled by the model loader, not here; we read
 * STEP, which occt-import-js gives in mm). Reimplemented from reading the source, not copied (D0023).
 *
 * Portable (D0019): numbers in, numbers out.
 */
import type { FootprintModel } from "./footprints.ts";

/** A 4×4 matrix, column-major (three.js `Matrix4.fromArray`, glm). */
export type Mat4 = number[];

const identity = (): Mat4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** a · b, both column-major. */
export function mulMat4(a: Mat4, b: Mat4): Mat4 {
  const out = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
  return out;
}

const rot = (axis: "x" | "y" | "z", deg: number): Mat4 => {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  // Column-major: columns are the images of the unit vectors.
  if (axis === "z") return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  if (axis === "y") return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
  return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
};

/** The model's matrix in the footprint's 3D frame (x right, y up, z up from the top of the board). */
export function footprintModelMatrix(m: Pick<FootprintModel, "offset" | "rotate" | "scale">): Mat4 {
  const t = identity();
  t[12] = m.offset.x;
  t[13] = m.offset.y;
  t[14] = m.offset.z;
  const s = identity();
  s[0] = m.scale.x;
  s[5] = m.scale.y;
  s[10] = m.scale.z;
  return [rot("z", -m.rotate.z), rot("y", -m.rotate.y), rot("x", -m.rotate.x), s].reduce(mulMat4, t);
}

/**
 * A placed footprint's frame on the board (D0379), as KiCad 9.0.8 builds `fpMatrix` in
 * 3d-viewer/3d_rendering/opengl/render_3d_opengl.cpp, RENDER_3D_OPENGL::get3dModelsFromFootprint:
 *
 *   translate(x, −y, zpos) · rotateZ(orientation) · [flipped: rotateY(π) · rotateZ(π)]
 *
 * `at` in board mm (y down), `rotation` the footprint's orientation in degrees as the board file writes it
 * (KiCad's FOOTPRINT::GetOrientation, also for bottom-side parts), `z` the face it sits on:
 * BOARD_ADAPTER::GetFootprintZPos (3d-viewer/3d_canvas/board_adapter.cpp) gives the F_Paste top z for a top
 * part and the B_Paste z for a flipped one, both at the outer copper surface; callers pass ± half the board
 * thickness (the 3D views draw no copper or paste thickness). rotateY(π)·rotateZ(π) is a half turn about x:
 * the model's y and z are negated, so it hangs under the board, mirrored front to back as the footprint is.
 * Reimplemented from reading the source (D0023).
 */
export function footprintPlacementMatrix(fp: { at: { x: number; y: number }; rotation: number; side: "top" | "bottom" }, z: number): Mat4 {
  const t = identity();
  t[12] = fp.at.x;
  t[13] = -fp.at.y;
  t[14] = z;
  const turns = [rot("z", fp.rotation)];
  if (fp.side === "bottom") turns.push(rot("y", 180), rot("z", 180));
  return turns.reduce(mulMat4, t);
}

/** A model of a placed footprint in the board's 3D frame: footprintPlacementMatrix · footprintModelMatrix (D0379). */
export function boardModelMatrix(fp: { at: { x: number; y: number }; rotation: number; side: "top" | "bottom" }, boardThickness: number, m: Pick<FootprintModel, "offset" | "rotate" | "scale">): Mat4 {
  return mulMat4(footprintPlacementMatrix(fp, (fp.side === "bottom" ? -1 : 1) * (boardThickness / 2)), footprintModelMatrix(m));
}

/** A point through a matrix. */
export function applyMat4(m: Mat4, p: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
  return {
    x: m[0]! * p.x + m[4]! * p.y + m[8]! * p.z + m[12]!,
    y: m[1]! * p.x + m[5]! * p.y + m[9]! * p.z + m[13]!,
    z: m[2]! * p.x + m[6]! * p.y + m[10]! * p.z + m[14]!,
  };
}

/** Candidate files for a model path: KiCad's `.wrl` names often have a `.step` next to them; STEP first (D0304). */
export function modelFileCandidates(file: string): string[] {
  const m = file.match(/^(.*)\.(wrl|vrml|step|stp|wrz)$/i);
  if (!m) return [file];
  const base = m[1]!;
  return [...new Set([`${base}.step`, `${base}.stp`, `${base}.STEP`, `${base}.STP`, file])];
}

import { describe, expect, it } from "vitest";
import { type OrientOp, orientationOf, reorient, symbolTransform } from "./geometry.ts";
import type { Rotation } from "./model.ts";

const apply = (ops: OrientOp[], start: { rotation: Rotation; mirror: "x" | "y" | null } = { rotation: 0, mirror: null }) =>
  ops.reduce((o, op) => reorient(o.rotation, o.mirror, op), start);

describe("symbol orientation ops (KiCad 9.0.8 SCH_SYMBOL::SetOrientation / GetOrientation)", () => {
  it("R rotates counter-clockwise in 90° steps; four times is back to the start", () => {
    expect(apply(["rotateCCW"])).toEqual({ rotation: 90, mirror: null });
    expect(apply(["rotateCCW", "rotateCCW", "rotateCCW"])).toEqual({ rotation: 270, mirror: null });
    expect(apply(["rotateCCW", "rotateCCW", "rotateCCW", "rotateCCW"])).toEqual({ rotation: 0, mirror: null });
    expect(apply(["rotateCW"])).toEqual({ rotation: 270, mirror: null });
  });

  it("mirroring twice undoes it; both mirrors are a 180° turn", () => {
    expect(apply(["mirrorX", "mirrorX"])).toEqual({ rotation: 0, mirror: null });
    expect(apply(["mirrorX", "mirrorY"])).toEqual({ rotation: 180, mirror: null });
  });

  it("writes mirror X at 180° as mirror Y at 0°, like KiCad's orientation list", () => {
    expect(orientationOf(symbolTransform(180, "x"))).toEqual({ rotation: 0, mirror: "y" });
  });

  it("every orientation decodes to one with the same matrix", () => {
    for (const r of [0, 90, 180, 270] as Rotation[]) {
      for (const m of [null, "x", "y"] as const) {
        const o = orientationOf(symbolTransform(r, m));
        const norm = (t: ReturnType<typeof symbolTransform>) => [t.x1 + 0, t.y1 + 0, t.x2 + 0, t.y2 + 0]; // -0 → 0
        expect(norm(symbolTransform(o.rotation, o.mirror))).toEqual(norm(symbolTransform(r, m)));
      }
    }
  });
});

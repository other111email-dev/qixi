// Datum planes from a support's offset and angle (batch 19 item 2, Niulang D0151).
import { describe, expect, it } from "vitest";
import { DATUM_PLANES, datumPlane, parseSketch } from "./sketch.ts";

const close = (a: number[], b: number[]) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i]!, 9));

describe("datumPlane", () => {
  it("no offset or angle: the base plane", () => {
    expect(datumPlane(DATUM_PLANES.XY, {})).toEqual(DATUM_PLANES.XY);
  });
  it("XY turned 30° about its x axis, then 10 mm out along the turned normal", () => {
    const p = datumPlane(DATUM_PLANES.XY, { angle: 30, about: "x", offset: 10 });
    close(p.normal, [0, -0.5, Math.sqrt(3) / 2]);
    close(p.xDir, [1, 0, 0]);
    close(p.origin, [0, -5, 5 * Math.sqrt(3)]);
  });
  it("about y (the default) turns x towards −z for a positive angle", () => {
    const p = datumPlane(DATUM_PLANES.XY, { angle: 90 });
    close(p.normal, [1, 0, 0]);
    close(p.xDir, [0, 0, -1]);
  });
  it("a v3 sketch reads as v4; a support with offset and angle parses", () => {
    expect(parseSketch({ id: "s", schemaVersion: 3, elements: [] }).schemaVersion).toBe(6); // and on to v6 (D0160, D0162, D0196)
    expect(parseSketch({ id: "s", elements: [], support: { kind: "datum", plane: "XY", angle: 30, about: "x", offset: 10 } }).support).toMatchObject({ angle: 30, about: "x", offset: 10 });
  });
});

/** A KiCad demo's 4-layer stackup read by kicad-io (D0321). Node-only: it reads a file from the KiCad install, so it lives here, not in the portable kicad-io package (D0019). */
import { existsSync, readFileSync } from "node:fs";
import { readStackup } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";

const mm = (v: number) => Math.round(v * 1e6);
const demo = "/usr/share/kicad/demos/tiny_tapeout/tinytapeout-demo.kicad_pcb";

describe("stackup from a KiCad demo (D0321)", () => {
  it.skipIf(!existsSync(demo))("reads a KiCad demo's 4-layer stackup with prepreg sublayers added up", () => {
    const s = readStackup(readFileSync(demo, "utf8"))!;
    expect(s.dielectrics.map((d) => [d.above, d.below, d.kind])).toEqual([["F.Cu", "In1.Cu", "prepreg"], ["In1.Cu", "In2.Cu", "core"], ["In2.Cu", "B.Cu", "prepreg"]]);
    expect(s.dielectrics[0]!.thickness).toBe(2 * mm(0.06813));
    expect(s.dielectrics[0]!.material).toBe("R-1551(W)");
  });
});

/** Probes on the layout are placed as on the schematic (D0490): the test LED case, R1's two pads. */
import { Board, BOARD_SCHEMA_VERSION } from "@zhinu/board";
import { CROSS_COST } from "@zhinu/render";
import { describe, expect, it } from "vitest";
import { boardProbeObstacles, placeBoardProbes } from "./probe-obstacles.ts";

/** An 0603 R1 at 100,100 (pads at ±0.8 mm), its courtyard and silk reference, tracks out to the left and right, as in `test LED`. */
function testLed(): Board {
  const pad = (n: string, x: number, net: string) => ({ number: n, net, kind: "smd", shape: "roundrect", at: { x, y: 100 }, size: { w: 0.8, h: 0.95 }, layers: ["F.Cu"] });
  const seg = (ax: number, ay: number, bx: number, by: number) => ({ layer: "F.CrtYd", shape: { type: "segment", a: { x: ax, y: ay }, b: { x: bx, y: by }, width: 0.05 } });
  return Board.parse({
    boardSchemaVersion: BOARD_SCHEMA_VERSION,
    source: { format: "other", files: [] },
    outline: [],
    layers: [
      { id: "F.Cu", name: "F.Cu", kind: "copper", side: "top", order: 0 },
      { id: "F.SilkS", name: "F.SilkS", kind: "silkscreen", side: "top", order: 1 },
      { id: "F.CrtYd", name: "F.CrtYd", kind: "courtyard", side: "top", order: 2 },
    ],
    footprints: [{
      id: "r1", refdes: "R1", value: "330", at: { x: 100, y: 100 }, side: "top",
      pads: [pad("1", 99.2, "VIN"), pad("2", 100.8, "LED_A")],
      graphics: [seg(98.5, 99.27, 101.5, 99.27), seg(101.5, 99.27, 101.5, 100.73), seg(101.5, 100.73, 98.5, 100.73), seg(98.5, 100.73, 98.5, 99.27), { layer: "F.SilkS", shape: { type: "text", at: { x: 100, y: 98.6 }, text: "R1", size: 1, rotation: 0 } }],
    }],
    tracks: [{ layer: "F.Cu", net: "VIN", width: 0.25, a: { x: 99.2, y: 100 }, b: { x: 94, y: 100 } }, { layer: "F.Cu", net: "LED_A", width: 0.25, a: { x: 100.8, y: 100 }, b: { x: 106, y: 100 } }],
  });
}

describe("probes on the layout: the test LED case (D0490)", () => {
  const board = testLed();
  // The 2D view from the top, and from the bottom (mirrored), and a turned 3D camera: placement is in screen px.
  const views = {
    top: (p: { x: number; y: number }) => ({ x: 400 + (p.x - 100) * 20, y: 300 + (p.y - 100) * 20 }),
    bottom: (p: { x: number; y: number }) => ({ x: 400 - (p.x - 100) * 20, y: 300 + (p.y - 100) * 20 }),
    turned: (p: { x: number; y: number }) => ({ x: 400 - (p.y - 100) * 20, y: 300 + (p.x - 100) * 20 }),
  };
  for (const [name, project] of Object.entries(views)) {
    it(`${name}: red on R1 pad 1 and black on pad 2 don't cross, don't cover R1, and lean away from it`, () => {
      const at1 = { x: 99.2, y: 100 }, at2 = { x: 100.8, y: 100 };
      const [r, b] = placeBoardProbes(board, project, 20, [
        { at: at1, screen: project(at1), polarity: "red", labelWidth: 60, part: "R1" },
        { at: at2, screen: project(at2), polarity: "black", labelWidth: 30, part: "R1" },
      ]);
      expect(r!.crosses).toBe(false);
      expect(b!.crosses).toBe(false);
      expect(r!.score).toBeLessThan(CROSS_COST);
      const mid = project({ x: 100, y: 100 });
      for (const [p, at] of [[r!, at1], [b!, at2]] as const) {
        const tip = project(at);
        const toMid = { x: mid.x - tip.x, y: mid.y - tip.y };
        // Away from R1's middle, and not lying along its track (which runs straight out from the pad).
        expect(Math.cos(p.angle) * toMid.x + Math.sin(p.angle) * toMid.y).toBeLessThanOrEqual(1e-9);
        expect(Math.abs(Math.cos(p.angle) * toMid.x + Math.sin(p.angle) * toMid.y) / Math.hypot(toMid.x, toMid.y)).toBeLessThan(0.99);
      }
    });
  }

  it("the obstacles: R1's body, both pads, its silk text and the two tracks", () => {
    const obs = boardProbeObstacles(board, views.top, [{ x: 99.2, y: 100 }], 5);
    expect(obs.filter((o) => o.kind === "body")).toHaveLength(1);
    expect(obs.filter((o) => o.kind === "pin")).toHaveLength(2);
    expect(obs.filter((o) => o.kind === "text")).toHaveLength(1);
    expect(obs.filter((o) => o.kind === "wire")).toHaveLength(2);
  });

  it("a lean set on a marker is kept", () => {
    const at = { x: 99.2, y: 100 };
    const [p] = placeBoardProbes(board, views.top, 20, [{ at, screen: views.top(at), polarity: "red", labelWidth: 0, angle: -Math.PI / 4 }]);
    expect(p!.angle).toBeCloseTo(-Math.PI / 4);
  });
});

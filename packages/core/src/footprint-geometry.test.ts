/**
 * Footprint geometry for the agent (D0306–D0308) on hand-made data (no KiCad needed): a placed part
 * read back into its library frame (top, rotated, bottom), the compare, a pad against its body
 * outline, the shape summary's arrangements, and the picture is a real PNG.
 */
import { Board, BOARD_SCHEMA_VERSION, type Footprint as BoardFootprint } from "@zhinu/board";
import { describe, expect, it } from "vitest";
import { comparePlacedFootprint, footprintShape, padRelativeText, placedAsFootprint, placedGeometry, shapeSummary } from "./footprint-geometry.ts";
import { footprintPicture } from "./footprint-image.ts";
import type { Footprint, FootprintPad } from "./footprints.ts";

const pad = (number: string, x: number, y: number, w: number, h: number, extra: Partial<FootprintPad> = {}): FootprintPad => ({ number, type: "smd", shape: "rect", x, y, w, h, angle: 0, layers: ["F.Cu", "F.Mask", "F.Paste"], drill: 0, copper: true, ...extra });

/** KiCad 9's PinHeader_1x02_P2.54mm_Vertical_SMD_Pin1Left, pads and fab body as in the library file. */
const PIN1LEFT: Footprint = {
  name: "PinHeader_1x02_P2.54mm_Vertical_SMD_Pin1Left",
  description: "surface-mounted straight pin header, 1x02, 2.54mm pitch, single row, style 1 (pin 1 left)",
  tags: "",
  attr: ["smd"],
  pads: [pad("1", -1.655, -1.27, 2.51, 1), pad("2", 1.655, 1.27, 2.51, 1)],
  graphics: [
    { kind: "line", layer: "F.Fab", width: 0.1, a: { x: -1.27, y: -2.54 }, b: { x: 1.27, y: -2.54 } },
    { kind: "line", layer: "F.Fab", width: 0.1, a: { x: 1.27, y: -2.54 }, b: { x: 1.27, y: 2.54 } },
    { kind: "line", layer: "F.Fab", width: 0.1, a: { x: 1.27, y: 2.54 }, b: { x: -1.27, y: 2.54 } },
    { kind: "line", layer: "F.Fab", width: 0.1, a: { x: -1.27, y: 2.54 }, b: { x: -1.27, y: -2.54 } },
    { kind: "rect", layer: "F.CrtYd", width: 0.05, a: { x: -3.45, y: -3.05 }, b: { x: 3.45, y: 3.05 }, fill: false },
  ],
  bounds: { x0: -3.45, y0: -3.05, x1: 3.45, y1: 3.05 },
};

/** Place a library footprint as boardFromLayout / the KiCad reader do: rotate (RotatePoint), translate; bottom: mirror y first, layers swapped. */
function place(fp: Footprint, ref: string, at: { x: number; y: number }, rotation: number, side: "top" | "bottom"): BoardFootprint {
  const rot = (p: { x: number; y: number }) => {
    const a = (rotation * Math.PI) / 180, s = Math.round(Math.sin(a) * 1e12) / 1e12, c = Math.round(Math.cos(a) * 1e12) / 1e12;
    return { x: p.x * c + p.y * s + at.x, y: p.y * c - p.x * s + at.y };
  };
  const m = (p: { x: number; y: number }) => rot(side === "bottom" ? { x: p.x, y: -p.y } : p);
  const L = (l: string) => (side === "bottom" ? l.replace(/^F\./, "B.") : l);
  return Board.parse({
    boardSchemaVersion: BOARD_SCHEMA_VERSION,
    source: { format: "kicad_pcb", files: ["t.kicad_pcb"] },
    outline: [],
    layers: [],
    footprints: [{
      id: ref, refdes: ref, libId: `Connector_PinHeader_2.54mm:${fp.name}`, at, rotation, side,
      pads: fp.pads.map((p) => ({ number: p.number, net: p.number === "1" ? "VIN" : "GND", kind: "smd", shape: p.shape, at: m(p), rotation: (side === "bottom" ? -p.angle : p.angle) + rotation, size: { w: p.w, h: p.h }, layers: p.layers.filter((l) => l.endsWith(".Cu")).map(L) })),
      graphics: fp.graphics.map((g) => (g.kind === "line" ? { layer: L(g.layer), shape: { type: "segment", a: m(g.a), b: m(g.b), width: g.width } } : g.kind === "rect" ? { layer: L(g.layer), shape: { type: "polygon", points: [g.a, { x: g.b.x, y: g.a.y }, g.b, { x: g.a.x, y: g.b.y }].map(m), width: g.width, filled: false } } : (() => { throw new Error("not in this fixture"); })())),
    }],
  }).footprints[0]!;
}

describe("a placed footprint against its library (D0306)", () => {
  it("reads pads back into the library frame and finds them identical, top, rotated and on the bottom", () => {
    for (const [rotation, side] of [[0, "top"], [90, "top"], [30, "top"], [180, "bottom"], [90, "bottom"]] as const) {
      const placed = place(PIN1LEFT, "J1", { x: 20, y: 15 }, rotation, side);
      const g = placedGeometry(placed);
      expect(g.pads.map((p) => [p.number, p.fp.x, p.fp.y])).toEqual([["1", -1.655, -1.27], ["2", 1.655, 1.27]]);
      const c = comparePlacedFootprint(PIN1LEFT, placed);
      expect(c.differences).toEqual([]);
      expect(c.identical).toBe(true);
    }
  });

  it("says what differs, with numbers", () => {
    const placed = place(PIN1LEFT, "J1", { x: 20, y: 15 }, 0, "top");
    placed.pads[1]!.at = { x: placed.pads[1]!.at.x + 0.5, y: placed.pads[1]!.at.y };
    placed.pads[0]!.size = { w: 2, h: 1 };
    const c = comparePlacedFootprint(PIN1LEFT, placed);
    expect(c.identical).toBe(false);
    expect(c.differences).toContain("pad 2 is at (2.155, 1.27) in the footprint, the library has (1.655, 1.27) (0.5 mm off)");
    expect(c.differences).toContain("pad 1 is 2 × 1 mm, the library's 2.51 × 1");
  });

  it("says where a pad is against the body outline, and the ink note uses it", () => {
    const placed = place(PIN1LEFT, "J1", { x: 20, y: 15 }, 0, "top");
    // Pad 1 spans x −2.91 … −0.4 from the anchor; the fab body −1.27 … 1.27: 1.64 mm past it on the left.
    expect(padRelativeText(placed, "1")).toBe("J1.1 is at (18.345, 13.73) mm, 2.51 × 1 smd rect, net VIN, on the upper left of J1; it extends past the body outline (F.Fab, 2.54 × 5.08 mm) by 1.64 mm on the left.");
    expect(padRelativeText(placed, "3")).toBeUndefined();
  });

  it("turns a placed part back into a library footprint for the picture", () => {
    const back = placedAsFootprint(place(PIN1LEFT, "J1", { x: 20, y: 15 }, 90, "bottom"));
    expect(back.pads.map((p) => [p.number, p.x, p.y, p.layers])).toEqual([["1", -1.655, -1.27, ["F.Cu"]], ["2", 1.655, 1.27, ["F.Cu"]]]);
    expect(back.graphics.filter((g) => g.layer === "F.Fab")).toHaveLength(4);
  });
});

describe("shape summary (D0307)", () => {
  it("staggered SMD header: says so, and that it's the unusual variant", () => {
    const s = footprintShape(PIN1LEFT, "Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical_SMD_Pin1Left");
    expect(s.arrangement).toMatch(/^staggered left\/right/);
    expect(s.pitch).toBe(2.54);
    expect(shapeSummary(s)).toMatch(/^2 pads, staggered left\/right \(pads alternate sides, pin 1 on the left\), 2\.54 mm pitch, fab outline 2\.54 × 5\.08 mm, SMD\. Note: unusual variant \(Pin1Left\)/);
  });

  it("in line, two rows, four sides with a centre pad, a grid", () => {
    const chip: Footprint = { ...PIN1LEFT, name: "R_0805_2012Metric", pads: [pad("1", -0.9125, 0, 1.025, 1.4, { shape: "roundrect" }), pad("2", 0.9125, 0, 1.025, 1.4, { shape: "roundrect" })], graphics: [] };
    expect(shapeSummary(footprintShape(chip))).toBe("2 pads, in line (left to right), 1.825 mm apart, courtyard 6.9 × 6.1 mm, SMD.");
    const soic: Footprint = { ...chip, name: "SOIC-8", pads: [1, 2, 3, 4].map((i) => pad(String(i), -2.475, -1.905 + (i - 1) * 1.27, 1.95, 0.6)).concat([5, 6, 7, 8].map((i) => pad(String(i), 2.475, 1.905 - (i - 5) * 1.27, 1.95, 0.6))) };
    expect(footprintShape(soic)).toMatchObject({ pads: 8, arrangement: "two rows (left/right) of 4", pitch: 1.27, mount: "SMD" });
    const qfn: Footprint = { ...chip, name: "QFN-8", pads: [pad("1", -1, -0.25, 0.6, 0.2), pad("2", -1, 0.25, 0.6, 0.2), pad("3", -0.25, 1, 0.2, 0.6), pad("4", 0.25, 1, 0.2, 0.6), pad("5", 1, 0.25, 0.6, 0.2), pad("6", 1, -0.25, 0.6, 0.2), pad("7", 0.25, -1, 0.2, 0.6), pad("8", -0.25, -1, 0.2, 0.6), pad("9", 0, 0, 1, 1)] };
    const q = footprintShape(qfn);
    expect(q.arrangement).toBe("four sides, with a centre pad");
    expect(q.notes.join()).toMatch(/centre \(exposed\) pad 9/);
    const bga: Footprint = { ...chip, name: "BGA-4", pads: [pad("A1", 0, 0, 0.3, 0.3, { shape: "circle" }), pad("A2", 0.8, 0, 0.3, 0.3), pad("B1", 0, 0.8, 0.3, 0.3), pad("B2", 0.8, 0.8, 0.3, 0.3)] };
    expect(footprintShape(bga).arrangement).toMatch(/^(grid 2 × 2|two rows)/);
  });
});

describe("footprint picture (D0308)", () => {
  it("is a PNG of the size it says, with a legend for nets", () => {
    const pic = footprintPicture(PIN1LEFT, { title: "J1: Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical_SMD_Pin1Left", nets: { "1": "VIN", "2": "GND" }, size: 320 });
    expect(pic.mediaType).toBe("image/png");
    const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const bits = [...pic.data.replace(/=+$/, "")].map((ch) => B64.indexOf(ch).toString(2).padStart(6, "0")).join("");
    const bytes = Uint8Array.from({ length: Math.floor(bits.length / 8) }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8), 2));
    expect([...bytes.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const u32 = (o: number) => ((bytes[o]! << 24) | (bytes[o + 1]! << 16) | (bytes[o + 2]! << 8) | bytes[o + 3]!) >>> 0;
    expect(String.fromCharCode(...bytes.slice(12, 16))).toBe("IHDR");
    expect([u32(16), u32(20)]).toEqual([pic.width, pic.height]);
    expect(pic.width).toBeLessThanOrEqual(320);
    expect(pic.height).toBeGreaterThan(Math.round(320 * 0) + 100);
    expect(String.fromCharCode(...bytes.slice(-8, -4))).toBe("IEND");
  });
});

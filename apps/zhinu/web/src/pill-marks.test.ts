/** A find pill's marks keep a size on screen at any zoom (batch 27 e1, Q0002); its layout markers come from the pills. */
import { describe, expect, it } from "vitest";
import { pillMarkers, pillPadKeys } from "./board/pill-markers.ts";
import { PROBE_BLACK } from "@zhinu/render";
import { arrowOnScreen, MIN_MARK_PX, ringOnScreen } from "./overlays.ts";

const view = (scale: number) => ({ scale, ox: 0, oy: 0 }) as Parameters<typeof ringOnScreen>[0];
const pin = { segments: [], points: [{ x: 10, y: 10 }] };
const part = { box: { min: { x: 0, y: 0 }, max: { x: 10, y: 4 } }, segments: [], points: [] };

describe("schematic ring and arrow", () => {
  it("a pin's ring is at least MIN_MARK_PX across at any zoom", () => {
    for (const s of [0.05, 1, 40]) {
      const r = ringOnScreen(view(s), pin);
      expect(2 * r.rx).toBeGreaterThanOrEqual(MIN_MARK_PX);
      expect(r.cx).toBeCloseTo(10 * s);
    }
  });
  it("a part's ring goes round its box with padding, and never below the minimum", () => {
    const big = ringOnScreen(view(20), part);
    expect(big.rx).toBeGreaterThan(100);
    expect(big.ry).toBeGreaterThan(40);
    const small = ringOnScreen(view(0.1), part);
    expect(2 * small.rx).toBeGreaterThanOrEqual(MIN_MARK_PX);
  });
  it("an arrow is at least its minimum long; the head stays on the target", () => {
    const it0 = { at: { segments: [], points: [{ x: -12, y: 1 }] }, to: { segments: [], points: [{ x: 0, y: 10 }] }, minPx: 40 };
    const a = arrowOnScreen(view(0.05), it0);
    expect(Math.hypot(a.q.x - a.p.x, a.q.y - a.p.y)).toBeCloseTo(40);
    expect(a.q).toEqual({ x: 0, y: 0.5 });
    const b = arrowOnScreen(view(10), it0);
    expect(Math.hypot(b.q.x - b.p.x, b.q.y - b.p.y)).toBeCloseTo(150);
  });
});

describe("layout markers from pills", () => {
  const board = { footprints: [{ refdes: "R2", side: "top" as const, pads: [{ number: "1", at: { x: 0, y: 0 }, size: { w: 1, h: 1 } }, { number: "2", at: { x: 4, y: 0 }, size: { w: 1, h: 1 } }] }] };
  const pill = (p: Partial<Parameters<typeof pillMarkers>[1][number]>) => ({ id: "a", target: "R2.2", kind: "pin" as const, marker: "probe" as const, color: "info" as const, text: "R2 pin 2", layout: true, ...p });
  const colors = { info: "#00f", attention: "#f00" };
  it("a pin's Probe, Circle and Arrow sit on its pad in the pill's colour", () => {
    expect(pillMarkers(board, [pill({})], colors)).toMatchObject([{ id: "pill:a", at: { pad: "R2.2" }, style: "probe", glyphColor: "#00f", label: "R2 pin 2" }]);
    expect(pillMarkers(board, [pill({ marker: "circle" })], colors)).toMatchObject([{ at: { pad: "R2.2" }, style: "ring" }]);
    expect(pillMarkers(board, [pill({ marker: "arrow", label: "here" })], colors)).toMatchObject([{ style: "arrow", label: "here" }]);
  });
  it("a part's ring goes round its pads; a net with no pads and Layout off draw no marker", () => {
    const [m] = pillMarkers(board, [pill({ target: "R2", kind: "part", marker: "circle" })], colors);
    expect(m).toMatchObject({ at: { point: { x: 2, y: 0 }, side: "top" }, style: "ring" });
    expect(m!.radiusMm).toBeCloseTo(2.5);
    expect(pillMarkers(board, [pill({ target: "net:GND", kind: "net", marker: "circle" }), pill({ layout: false })], colors)).toEqual([]);
  });
  // Batch 35 n3 (D0518): highlights are thick outlines round each pad, in the mark's own colour.
  it("a highlight outlines each pad of a pin, a part or a net in its colour", () => {
    const netBoard = { footprints: [{ refdes: "R2", side: "top" as const, pads: [{ number: "1", net: "VIN", at: { x: 0, y: 0 }, size: { w: 1, h: 2 }, rotation: 90 }, { number: "2", net: "GND", at: { x: 4, y: 0 }, size: { w: 1, h: 1 } }] }] };
    expect(pillMarkers(netBoard, [pill({ marker: "highlight" })], colors)).toMatchObject([{ style: "pad", color: "#00f", at: { point: { x: 4, y: 0 } } }]);
    expect(pillMarkers(netBoard, [pill({ target: "R2", kind: "part", marker: "highlight", color: "attention" })], colors).map((m) => [m.style, m.color])).toEqual([["pad", "#f00"], ["pad", "#f00"]]);
    const [v] = pillMarkers(netBoard, [pill({ target: "net:VIN", kind: "net", marker: "highlight" })], colors);
    expect(v).toMatchObject({ style: "pad", padBox: { w: 1, h: 2, rotation: 90 }, at: { point: { x: 0, y: 0 } } });
    // Two marks on two nets, each its own colour.
    const two = pillMarkers(netBoard, [pill({ id: "a", target: "net:VIN", kind: "net", marker: "highlight", color: "info" }), pill({ id: "b", target: "net:GND", kind: "net", marker: "highlight", color: "attention" })], colors);
    expect(two.map((m) => m.color)).toEqual(["#00f", "#f00"]);
  });
  it("a black probe is black and its net stays plain; a note is a dot with its words", () => {
    expect(pillMarkers(board, [pill({ polarity: "black" })], colors)).toMatchObject([{ style: "probe", polarity: "black", color: PROBE_BLACK }]);
    expect(pillMarkers(board, [pill({ polarity: "black" })], colors)[0]!.glyphColor).toBeUndefined();
    expect(pillMarkers(board, [pill({ target: "net:GND", kind: "net", polarity: "black" })], colors)).toEqual([]);
    expect(pillMarkers(board, [pill({ marker: "note", label: "check me" })], colors)).toMatchObject([{ style: "dot", label: "check me", at: { pad: "R2.2" } }]);
  });
  // Batch 35 fix C: the pads a layout window tints (viewer.highlight) leave a black probe's net out, as the sheet does.
  it("pad tints: every pill shown on the layout but a black probe", () => {
    const netBoard = { footprints: [{ refdes: "R2", pads: [{ number: "1", net: "VIN" }, { number: "2", net: "GND" }] }] };
    expect(pillPadKeys(netBoard, [pill({ target: "net:VIN", kind: "net", marker: "highlight" }), pill({ target: "net:GND", kind: "net", polarity: "black" })])).toEqual(["R2.1"]);
    expect(pillPadKeys(netBoard, [pill({ polarity: "red" }), pill({ target: "R2.1", layout: false })])).toEqual(["R2.2"]);
    expect(pillPadKeys(netBoard, [])).toEqual([]);
  });
});

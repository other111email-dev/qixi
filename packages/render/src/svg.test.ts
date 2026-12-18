/** A library symbol drawn on its own (the library view's preview, D0216): cropped to the symbol, no paper. */
import { genericLibrary } from "@zhinu/core";
import { expect, it } from "vitest";
import { libSymbolPrims } from "./scene.ts";
import { primsBounds, primsToSvg } from "./svg.ts";

it("draws a generic resistor cropped to itself", () => {
  const r = genericLibrary().cells["R"]!.symbol;
  const prims = libSymbolPrims(r, { x: 0, y: 0 }, 0, null);
  const b = primsBounds(prims)!;
  // The generic R is vertical: taller than wide, centred near its origin.
  expect(b.y1 - b.y0).toBeGreaterThan(b.x1 - b.x0);
  expect(Math.abs((b.y0 + b.y1) / 2)).toBeLessThan(2);
  const svg = primsToSvg(prims);
  expect(svg).toMatch(/^<svg [^>]*viewBox="-?[\d.]+ -?[\d.]+ [\d.]+ [\d.]+"/);
  expect(svg).not.toContain("<rect x=\"0\" y=\"0\""); // no paper background
  expect(svg).toContain("<polyline");
});

it("gives no box for nothing", () => {
  expect(primsBounds([])).toBeUndefined();
  expect(primsToSvg([])).toContain('viewBox="-1.27 -1.27 3.54 3.54"');
});

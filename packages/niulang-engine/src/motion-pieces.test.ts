/** The convex pieces parts touch with (Niulang 0258): their number, and how much air is in them, against shapes known by hand. */
import Manifold from "manifold-3d/manifold.js";
import { expect, it } from "vitest";
import { convexPieces } from "./motion-pieces.ts";

const wasm = await Manifold();
wasm.setup();
const { CrossSection } = wasm;
const triangles = (s: InstanceType<typeof wasm.Manifold>) => {
  const m = s.getMesh(), position: number[] = [];
  for (let i = 0; i < m.vertProperties.length; i += m.numProp) position.push(...m.vertProperties.slice(i, i + 3));
  return { position, index: [...m.triVerts] };
};
const ell = new CrossSection([[[0, 0], [30, 0], [30, 5], [5, 5], [5, 30], [0, 30]]]).extrude(10);

it("a block is one piece without air", () => {
  const p = convexPieces(wasm, triangles(wasm.Manifold.cube([10, 20, 30])));
  expect(p.points).toHaveLength(1);
  expect(p.air).toBeLessThan(1e-6);
});

it("an L is two pieces without air: its inside corner stays open", () => {
  const p = convexPieces(wasm, triangles(ell));
  expect(p.points).toHaveLength(2);
  expect(p.air).toBeLessThan(1e-4);
});

it("a plate with a round hole is cut round its hole, keeps some air, and says how much", () => {
  const plate = wasm.Manifold.cube([40, 40, 5], true).subtract(wasm.Manifold.cylinder(20, 10, 10, 48, true)), p = convexPieces(wasm, triangles(plate));
  expect(p.points.length).toBeGreaterThan(4);
  expect(p.points.length).toBeLessThanOrEqual(32);
  expect(p.air).toBeLessThan(0.1); // one skin around all of it would be 20 % air
  // The hole stays open: no piece holds its middle.
  expect(p.points.every((q) => { const xs = q.filter((_, i) => i % 3 === 0), ys = q.filter((_, i) => i % 3 === 1); return !(Math.min(...xs) < -1 && Math.max(...xs) > 1 && Math.min(...ys) < -1 && Math.max(...ys) > 1); })).toBe(true);
});

it("a skin that isn't closed is one piece, and its air isn't known", () => {
  const t = triangles(ell), p = convexPieces(wasm, { position: t.position, index: t.index.slice(3) });
  expect(p.open).toBe(true);
  expect(p.points).toHaveLength(1);
});

/** Free orbit (Q0002, batch 27 e2): a vertical drag keeps turning past both poles, no jump; horizontal as before. */
import { describe, expect, it } from "vitest";
import { levelUp, orbitBy, polarAngle, type SettableVec3 } from "./orbit.ts";

const vec = (x: number, y: number, z: number): SettableVec3 => ({ x, y, z, set(a, b, c) { this.x = a; this.y = b; this.z = c; } });
const camera = (x: number, y: number, z: number) => ({ position: vec(x, y, z), up: vec(0, 0, 1), lookAt() {} });
const target = { x: 0, y: 0, z: 0 };
const angleBetween = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) =>
  Math.acos(Math.max(-1, Math.min(1, (a.x * b.x + a.y * b.y + a.z * b.z) / (Math.hypot(a.x, a.y, a.z) * Math.hypot(b.x, b.y, b.z)))));

describe("orbitBy", () => {
  it("turns more than a full circle vertically: over the top, under the board, round again, smoothly", () => {
    const c = camera(0, -10, 5);
    const r0 = Math.hypot(0, -10, 5);
    const step = 0.02; // radians per move (a drag of a few px)
    const n = Math.ceil((2.2 * Math.PI) / step);
    let minPolar = Infinity, maxPolar = 0, turned = 0;
    let prev = { ...c.position };
    for (let i = 0; i < n; i++) {
      orbitBy(c, target, 0, step);
      const p = { ...c.position };
      const d = angleBetween(prev, p);
      // No jump between frames: each move turns the camera by the step, never a flip.
      expect(d).toBeLessThan(step * 1.01);
      expect(d).toBeGreaterThan(step * 0.99);
      turned += d;
      prev = p;
      const pol = polarAngle(c, target);
      minPolar = Math.min(minPolar, pol);
      maxPolar = Math.max(maxPolar, pol);
      // Up stays square to the view and unit.
      expect(Math.hypot(c.up.x, c.up.y, c.up.z)).toBeCloseTo(1, 9);
      expect((c.up.x * p.x + c.up.y * p.y + c.up.z * p.z) / r0).toBeCloseTo(0, 9);
      // Distance kept.
      expect(Math.hypot(p.x, p.y, p.z)).toBeCloseTo(r0, 9);
    }
    expect(turned).toBeGreaterThan(2 * Math.PI);
    // Passed the top (polar 0) and the bottom (polar π).
    expect(minPolar).toBeLessThan(0.02);
    expect(maxPolar).toBeGreaterThan(Math.PI - 0.02);
  });

  it("a drag down brings the camera up over the model (OrbitControls' direction)", () => {
    const c = camera(0, -10, 0);
    orbitBy(c, target, 0, 0.1);
    expect(c.position.z).toBeGreaterThan(0);
  });

  it("horizontal: about the world's up, as OrbitControls (drag right: camera goes clockwise seen from above)", () => {
    const c = camera(0, -10, 5);
    orbitBy(c, target, 0.1, 0);
    expect(c.position.z).toBeCloseTo(5, 9);
    // (0, -10) turned by -0.1 about +z.
    expect(c.position.x).toBeCloseTo(-10 * Math.sin(0.1), 9);
    expect(c.position.y).toBeCloseTo(-10 * Math.cos(0.1), 9);
    expect(c.up.z).toBeGreaterThan(0);
  });

  it("upside down, horizontal turns the other way round the axis, so the model still follows the cursor", () => {
    const a = camera(0, -10, 5);
    const b = camera(0, -10, 5);
    // b goes over the top: now on the far side, upside down.
    orbitBy(b, target, 0, Math.PI);
    expect(b.up.z).toBeLessThan(0);
    const ax = Math.atan2(a.position.y, a.position.x), bx = Math.atan2(b.position.y, b.position.x);
    orbitBy(a, target, 0.1, 0);
    orbitBy(b, target, 0.1, 0);
    const da = Math.atan2(a.position.y, a.position.x) - ax, db = Math.atan2(b.position.y, b.position.x) - bx;
    expect(Math.sign(da)).toBe(-Math.sign(db));
  });

  it("levelUp stands the camera up, or eases towards it without passing through nothing", () => {
    const c = camera(0, -10, 5);
    orbitBy(c, target, 0, Math.PI);
    levelUp(c, 0.5);
    expect(Math.hypot(c.up.x, c.up.y, c.up.z)).toBeCloseTo(1, 9);
    levelUp(c);
    expect(c.up).toMatchObject({ x: 0, y: 0, z: 1 });
    c.up.set(0, 0, -1);
    levelUp(c, 0.5);
    expect(Number.isFinite(c.up.x) && Math.hypot(c.up.x, c.up.y, c.up.z) > 0.99).toBe(true);
  });

  it("at a pole the horizontal turn keeps the side it had, no flip between moves (review fix)", () => {
    // Coming over the top from upright: up·Z goes to 0 at the pole; the turn keeps the upright sign there.
    const c = camera(0, -10, 0.001);
    orbitBy(c, target, 0, 0.01);
    orbitBy(c, target, 0, Math.PI / 2 - 0.01 - 1e-4);
    expect(Math.abs(c.up.z)).toBeLessThan(0.05);
    const signs: number[] = [];
    for (let i = 0; i < 6; i++) {
      const before = Math.atan2(c.up.y, c.up.x);
      orbitBy(c, target, 0.05, 0);
      signs.push(Math.sign(Math.atan2(c.up.y, c.up.x) - before));
    }
    // Every move turned the same way.
    expect(new Set(signs).size).toBe(1);
  });
});

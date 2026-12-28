/**
 * A mesh made exact (Niulang 0248), on shapes whose exact form is known: built by the engine, turned into triangles and
 * back, and the volume, faces, hole sizes and places compared; and shapes that must be refused.
 */
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { type BuildStep, parseSketch, rectangleSketch, type Sketch, type Vec3 } from "@niulang/core";
import { bracketSteps, serverEngine } from "@niulang/engine";
import { type MeshBody, readMeshSource } from "@zhinu/server/mesh-source";
import { box, moved, noisy, stlBinary, type Tri, turnedShape } from "@qixi/step/testing/meshes";
import { afterAll, describe, expect, it } from "vitest";
import { CantMakeExact, type ExactResult, makeExact } from "./mesh-exact.ts";

const e = serverEngine();
afterAll(() => e.close());

type Move = (p: Vec3) => Vec3;
const turn = (ax: number, ay: number, az: number, t: Vec3): Move => ([x, y, z]) => {
  [y, z] = [y * Math.cos(ax) - z * Math.sin(ax), y * Math.sin(ax) + z * Math.cos(ax)];
  [x, z] = [x * Math.cos(ay) + z * Math.sin(ay), -x * Math.sin(ay) + z * Math.cos(ay)];
  [x, y] = [x * Math.cos(az) - y * Math.sin(az), x * Math.sin(az) + y * Math.cos(az)];
  return [x + t[0], y + t[1], z + t[2]];
};
const ASKEW = turn(0.37, -0.61, 1.13, [31.7, -12.9, 55.3]);
const at = (z: number, id: string, els: unknown[]): Sketch => parseSketch({ id, title: id, plane: { origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: els });
const circle = (id: string, x: number, y: number, radius: number) => ({ id, type: "circle", center: [x, y], radius });

async function trianglesOf(steps: BuildStep[], lin: number, ang: number): Promise<{ tris: Tri[]; volume: number; area: number; faces: number }> {
  await e.call("forget", {}); // or the triangles of an earlier, finer cut would be given again
  const r = await e.call("build", { steps });
  const bad = r.steps.find((s) => s.status !== "ok");
  if (bad || !r.shape) throw new Error(`the test's own part didn't build: ${bad?.error}`);
  const m = await e.call("tessellate", { shape: r.shape, linearDeflection: lin, angularDeflection: ang });
  const p = (i: number): Vec3 => [m.position[3 * i]!, m.position[3 * i + 1]!, m.position[3 * i + 2]!];
  const tris: Tri[] = [];
  for (let i = 0; i < m.index.length; i += 3) tris.push([p(m.index[i]!), p(m.index[i + 1]!), p(m.index[i + 2]!)]);
  // One face where the engine has two halves of the same (as the reader of a STEP does).
  const text = (await e.call("exportStep", { shape: r.shape })).step;
  const l = await e.call("load", { step: text });
  return { tris, volume: l.props.volume, area: l.props.area, faces: l.props.faces };
}
const body = (tris: Tri[], unit: "mm" | "inch" = "mm"): MeshBody => readMeshSource(stlBinary(tris), { format: "stl", unit });
const exact = (b: MeshBody, within?: number): Promise<ExactResult> => makeExact(b as never, e, { by: "test", ...(within ? { within } : {}) });


const PLATE: BuildStep[] = [
  { id: "p", op: "pad", sketch: rectangleSketch({ id: "s", width: 60, height: 40 }), length: 10 },
  { id: "h1", op: "pocket", sketch: at(10, "h1", [circle("a", 12, 12, 3.99), circle("b", 45, 25, 2.5)]), length: 0, type: "through-all" },
  { id: "h2", op: "pocket", sketch: at(10, "h2", [circle("c", 28, 28, 6)]), length: 4 },
];
const BOSS: BuildStep[] = [
  { id: "p", op: "pad", sketch: at(0, "s", [circle("o", 0, 0, 25)]), length: 8 },
  { id: "b", op: "pad", sketch: at(8, "b", [circle("o", 5, 3, 9)]), length: 15 },
  { id: "h", op: "pocket", sketch: at(23, "h", [circle("o", 5, 3, 4.013)]), length: 0, type: "through-all" },
];
const CROSS: BuildStep[] = [
  { id: "p", op: "pad", sketch: at(0, "s", [circle("o", 0, 0, 12)]), length: 40 },
  { id: "x", op: "pocket", sketch: parseSketch({ id: "x", title: "x", plane: { origin: [0, -20, 20], normal: [0, -1, 0], xDir: [1, 0, 0] }, elements: [circle("o", 0, 0, 5)] }), length: 40 },
];
const SINK: BuildStep[] = [
  { id: "p", op: "pad", sketch: rectangleSketch({ id: "s", width: 50, height: 30 }), length: 12 },
  { id: "h", op: "hole", at: [[15, 15, 12]], dir: [0, 0, -1], diameter: 5, countersink: { diameter: 11, angle: 90 } },
  { id: "g", op: "hole", at: [[36, 14, 12]], dir: [0, 0, -1], diameter: 6, depth: 7 },
];
const line = (id: string, a: number[], b: number[]) => ({ id, type: "line", from: a, to: b });
const arc = (id: string, a: number[], b: number[], center: number[]) => ({ id, type: "arc", from: a, to: b, center });
const turned = (els: unknown[]): BuildStep[] => [{ id: "r", op: "revolve", sketch: parseSketch({ id: "r", title: "r", plane: { origin: [0, 0, 0], normal: [0, -1, 0], xDir: [1, 0, 0] }, elements: els }), axis: { origin: [0, 0, 0], dir: [0, 0, 1] }, angle: 360 } as never];
const poly = (ps: number[][]) => ps.map((p, i) => line(`l${i}`, p, ps[(i + 1) % ps.length]!));
/** A stepped shaft with a taper, a chamfer and a blind hole with a drill's point. */
const SHAFT = turned(poly([[0, 12], [3, 14], [3, 30], [8, 30], [10, 28], [10, 15], [14, 5], [14, 0], [0, 0]]));
/** A plate askew to its own hole: the hole's ends are ellipses. */
const LEAN: BuildStep[] = [
  { id: "p", op: "pad", sketch: rectangleSketch({ id: "s", width: 40, height: 30 }), length: 10 },
  { id: "h", op: "hole", at: [[14, 15, 10]], dir: [Math.sin(0.4), 0, -Math.cos(0.4)], diameter: 7 },
];
/** A slot: two half rounds run into two flats, and a D-shaped boss beside it. */
const SLOT: BuildStep[] = [
  { id: "p", op: "pad", sketch: rectangleSketch({ id: "s", width: 60, height: 30 }), length: 8 },
  { id: "h", op: "pocket", sketch: at(8, "h", [line("a", [12, 10], [24, 10]), arc("b", [24, 10], [24, 18], [24, 14]), line("c", [24, 18], [12, 18]), arc("d", [12, 18], [12, 10], [12, 14])]), length: 5 },
];
const PARTS: Record<string, BuildStep[]> = { plate: PLATE, boss: BOSS, cross: CROSS, sink: SINK, bracket: bracketSteps(), shaft: SHAFT, lean: LEAN, slot: SLOT };

/** Every hole and round outside: its radius, and a point on its axis; compared with what came back, whatever its order. */
const ROUNDS: Record<string, [number, Vec3][]> = {
  plate: [[3.99, [12, 12, 5]], [2.5, [45, 25, 5]], [6, [28, 28, 5]]],
  boss: [[25, [0, 0, 4]], [9, [5, 3, 15]], [4.013, [5, 3, 10]]],
  cross: [[12, [0, 0, 5]], [5, [0, -10, 20]]],
  sink: [[2.5, [15, 15, 5]], [3, [36, 14, 8]]],
  lean: [[3.5, [14, 15, 10]]],
  slot: [[4, [24, 14, 5]], [4, [12, 14, 5]]],
};
function roundsIn(step: string): { r: number; at: Vec3; axis: Vec3 }[] {
  const line = new Map([...step.matchAll(/#(\d+)\s*=\s*([^;]*);/g)].map((m) => [m[1]!, m[2]!] as const));
  const nums = (id: string) => line.get(id)!.match(/\(([^()]*)\)\)?$/)![1]!.split(",").map(Number) as Vec3;
  return [...line.values()].flatMap((l) => { const m = /^CYLINDRICAL_SURFACE\('',#(\d+),([^)]*)\)/.exec(l); if (!m) return []; const [, p, d] = /#(\d+),#(\d+)/.exec(line.get(m[1]!)!)!; return [{ r: Number(m[2]), at: nums(p!), axis: nums(d!) }]; });
}
/** The largest error of a radius and of an axis's place, mm. */
function roundsOff(step: string, want: [number, Vec3][], move: Move): { radius: number; place: number } {
  const got = roundsIn(step), off = { radius: 0, place: 0 };
  expect(got.length).toBe(want.length);
  for (const [r, p0] of want) {
    const p = move(p0), near = got.map((g) => { const d = p.map((x, k) => x - g.at[k]!), t = d.reduce((s, x, k) => s + x * g.axis[k]!, 0); return { i: got.indexOf(g), radius: Math.abs(g.r - r), place: Math.hypot(...d.map((x, k) => x - t * g.axis[k]!)) }; }).sort((a, b) => a.radius + a.place - b.radius - b.place)[0]!;
    got.splice(near.i, 1);
    off.radius = Math.max(off.radius, near.radius); off.place = Math.max(off.place, near.place);
  }
  return off;
}

/** Two rounds crossing at right angles, by integral: the engine's own volume of its own cut is a little off. */
const CROSS_VOLUME = 16252.464159;

describe("known parts to triangles and back", () => {
  for (const [name, steps] of Object.entries(PARTS)) for (const [how, lin, ang] of [["fine", 0.005, 0.1], ["coarse", 0.3, 0.6]] as const) for (const askew of [false, true]) {
    it(`${name}, ${how}${askew ? ", askew" : ""}`, async () => {
      const t = await trianglesOf(steps, lin, ang);
      let line = `${name} ${how}${askew ? " askew" : ""}: `;
      try {
        const r = await exact(body(askew ? moved(t.tris, ASKEW) : t.tris));
        line += `ok max ${r.max.toPrecision(2)} usual ${r.usual.toPrecision(2)} points ${r.points.toPrecision(2)} coarse ${r.coarse.toPrecision(2)} within ${r.within.toPrecision(2)} dV ${((r.volume - t.volume) / t.volume).toPrecision(2)} faces ${JSON.stringify(r.faces)} was ${t.faces}`;
        const real = name === "cross" ? CROSS_VOLUME : t.volume;
        line += ` against the real volume ${((r.volume - real) / real).toPrecision(2)}`;
        // The engine adds up a volume along the crossing's curve numerically; the radii and places below are the sharper test.
        expect(Math.abs(r.volume - real) / real).toBeLessThan(name === "cross" ? 2e-5 : 1e-5);
        expect(r.faces.flat + r.faces.round + r.faces.cone + r.faces.ball).toBe(t.faces);
        const want = ROUNDS[name];
        if (want) {
          const off = roundsOff(r.step, want, askew ? ASKEW : (p) => p);
          line += ` radius ${off.radius.toPrecision(2)} place ${off.place.toPrecision(2)} V ${r.volume} was ${t.volume}`;
          expect(off.radius).toBeLessThan(2e-5);
          expect(off.place).toBeLessThan(2e-5);
        }
      } catch (x) { line += (x as Error).message; throw x; } finally { if (process.env.M2_LOG) appendFileSync(process.env.M2_LOG, line + "\n"); }
    }, 120_000);
  }
});
const log = (l: string) => { if (process.env.M2_LOG) appendFileSync(process.env.M2_LOG, l + "\n"); };
const say = (r: ExactResult) => `ok max ${r.max.toPrecision(2)} usual ${r.usual.toPrecision(2)} points ${r.points.toPrecision(2)} coarse ${r.coarse.toPrecision(2)} within ${r.within.toPrecision(2)} V ${r.volume} faces ${JSON.stringify(r.faces)}`;

describe("other meshes of known parts", () => {
  const tried = async (name: string, b: () => MeshBody): Promise<ExactResult> => {
    try { const r = await exact(b()); log(`${name}: ${say(r)}`); return r; } catch (x) { log(`${name}: ${(x as Error).message}`); throw x; }
  };
  it("in inches", async () => {
    const t = await trianglesOf(PLATE, 0.01, 0.2);
    const r = await tried("plate in inches", () => body(moved(t.tris, (p) => p.map((x) => x / 25.4) as Vec3), "inch"));
    expect(r.volume / t.volume).toBeCloseTo(1, 5);
  }, 240_000);
  it("with noise too large to say where its rounds are, 0.005 mm: refused", async () => {
    const t = await trianglesOf(PLATE, 0.02, 0.2);
    // Some of it is recognised, wrongly placed: the distance says so, and what wasn't recognised with it (0256).
    await expect(exact(body(noisy(t.tris, 5e-3)))).rejects.toThrow(/from the mesh .*allowed is .*of the surface would stay as \d+ flat triangles/);
  }, 240_000);
  for (const sd of [1e-5, 1e-4, 3e-4, 1e-3]) it(`with noise, ${sd} mm`, async () => {
    const t = await trianglesOf(PLATE, 0.02, 0.2);
    const r = await tried(`plate, noise ${sd}`, () => body(noisy(t.tris, sd)));
    expect(r.volume / t.volume).toBeCloseTo(1, 3);
  }, 240_000);
  it("written to 0.001 mm, as many programs do", async () => {
    for (const [name, steps] of Object.entries(PARTS)) for (const askew of [false, true]) {
      const t = await trianglesOf(steps, 0.01, 0.15), to = (p: Vec3) => p.map((x) => Math.round(x * 1000) / 1000) as Vec3;
      const r = await tried(`${name}${askew ? " askew" : ""}, to 0.001 mm`, () => body(moved(askew ? moved(t.tris, ASKEW) : t.tris, to)));
      expect(r.faces.flat + r.faces.round + r.faces.cone + r.faces.ball).toBe(t.faces);
      expect(Math.abs(r.volume - t.volume) / t.volume).toBeLessThan(1e-3);
      if (!ROUNDS[name]) continue;
      const off = roundsOff(r.step, ROUNDS[name], askew ? ASKEW : (p) => p);
      log(`  radius ${off.radius.toPrecision(2)} place ${off.place.toPrecision(2)} dV ${((r.volume - t.volume) / t.volume).toPrecision(2)}`);
      expect(Math.max(off.radius, off.place)).toBeLessThan(0.002);
    }
  }, 240_000);
  for (const tol of [0.002, 0.02, 0.1]) it(`made simpler within ${tol} mm`, async () => {
    for (const [name, steps] of Object.entries({ plate: PLATE, bracket: bracketSteps(), cross: CROSS })) {
      const t = await trianglesOf(steps, 0.005, 0.1), s = await simpler(t.tris, tol);
      const r = await tried(`${name}, simplified ${tol} (${t.tris.length} to ${s.length} triangles)`, () => body(s)).catch((x: Error) => x);
      // Simplifying may take away what says where a small round is: refused then, never wrong.
      if (r instanceof Error) { expect(name).toBe("bracket"); expect(r).toBeInstanceOf(CantMakeExact); continue; }
      // Or it stays flat triangles (0256): then the volume is that of the simplified mesh, which has lost some of the part's
      // own, with its rounds that were recognised made round again (the bracket's hole and corners).
      if (r.kept) expect(name).toBe("bracket");
      const round = -madeRound(s, [30, 20], 4) + [[3, 3], [57, 3], [57, 37], [3, 37]].reduce((v, c) => v + madeRound(s, c as [number, number], 3), 0);
      expect(r.volume / (r.kept ? volumeOf(s) + round : t.volume)).toBeCloseTo(1, 3);
    }
  }, 240_000);
  it("cut by Manifold, as a mesh Niulang has edited", async () => {
    const m = await manifold();
    const s = m.Manifold.cylinder(40, 12, 12, 64).subtract(m.Manifold.cylinder(60, 5, 5, 48, true).rotate([90, 0, 0]).translate([1, 0, 20])).subtract(m.Manifold.cube([30, 30, 4], true).translate([0, 0, 40]));
    const r = await tried("cross-drilled by Manifold", () => body(soup(s.getMesh())));
    expect(r.faces).toEqual({ flat: 2, round: 2, cone: 0, ball: 0 });
  }, 240_000);
  it("turned shapes: tips, balls; a shallow cone is never taken for a ball, whose two rings it shares", async () => {
    const quarter = Array.from({ length: 13 }, (_, i): [number, number] => [i === 12 ? 0 : 10 * Math.cos((i * Math.PI) / 24), 10 * Math.sin((i * Math.PI) / 24)]);
    const full = Array.from({ length: 25 }, (_, i): [number, number] => [i === 0 || i === 24 ? 0 : 10 * Math.sin((i * Math.PI) / 24), -10 * Math.cos((i * Math.PI) / 24)]);
    const shapes: [string, [number, number][], number, ExactResult["faces"], number][] = [
      ["cone", [[10, 0], [0, 15]], 48, { flat: 1, round: 0, cone: 1, ball: 0 }, (Math.PI * 100 * 15) / 3],
      ["shallow cone", [[10, 0], [0, 0.5]], 48, { flat: 1, round: 0, cone: 1, ball: 0 }, (Math.PI * 100 * 0.5) / 3],
      ["cone cut short", [[10, 0], [8, 1]], 48, { flat: 2, round: 0, cone: 1, ball: 0 }, (Math.PI * (100 + 80 + 64)) / 3],
      ["bullet", [[0, 0], [5, 4], [5, 20], [2, 24]], 40, { flat: 1, round: 1, cone: 2, ball: 0 }, Math.PI * ((25 * 4) / 3 + 25 * 16 + ((25 + 10 + 4) * 4) / 3)],
      ["dome", quarter, 48, { flat: 1, round: 0, cone: 0, ball: 1 }, (2000 * Math.PI) / 3],
      ["ball", full, 48, { flat: 0, round: 0, cone: 0, ball: 1 }, (4000 * Math.PI) / 3],
    ];
    for (const [name, p, n, faces, volume] of shapes) for (const askew of [false, true]) {
      const t = turnedShape(p, n), r = await tried(`${name}${askew ? " askew" : ""}`, () => body(askew ? moved(t, ASKEW) : t));
      expect(r.faces).toEqual(faces);
      expect(Math.abs(r.volume - volume) / volume).toBeLessThan(1e-4);
    }
  }, 240_000);
});

/** A closed mesh's own volume, mm³. */
const volumeOf = (ts: Tri[]) => ts.reduce((v, [a, b, c]) => v + (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6, 0);
/**
 * The volume, mm³, between a mesh's flat sides on an upright round (every corner on it) and the round itself: summed over
 * small pieces of each side, a piece being its angle × its height × how much of the radius is missing there.
 */
function madeRound(ts: Tri[], [x, y]: [number, number], radius: number): number {
  const N = 40, off = (p: Vec3) => Math.abs(Math.hypot(p[0] - x, p[1] - y) - radius);
  let sum = 0;
  for (const t of ts) {
    if (t.some((p) => off(p) > 1e-4) || t.every((p) => Math.abs(p[2] - t[0][2]) < 1e-9)) continue;
    const p = (i: number, j: number): Vec3 => [0, 1, 2].map((k) => t[0][k]! + ((t[1][k]! - t[0][k]!) * i + (t[2][k]! - t[0][k]!) * j) / N) as Vec3;
    const piece = (a: Vec3, b: Vec3, c: Vec3) => {
      const from = Math.atan2(a[1] - y, a[0] - x), turnTo = (q: Vec3) => { const d = Math.atan2(q[1] - y, q[0] - x) - from; return d - 2 * Math.PI * Math.round(d / (2 * Math.PI)); };
      const area = Math.abs(turnTo(b) * (c[2] - a[2]) - turnTo(c) * (b[2] - a[2])) / 2;
      sum += area * (radius ** 2 - ((a[0] + b[0] + c[0]) / 3 - x) ** 2 - ((a[1] + b[1] + c[1]) / 3 - y) ** 2) / 2;
    };
    for (let i = 0; i < N; i++) for (let j = 0; i + j < N; j++) {
      piece(p(i, j), p(i + 1, j), p(i, j + 1));
      if (i + j < N - 1) piece(p(i + 1, j), p(i + 1, j + 1), p(i, j + 1));
    }
  }
  return sum;
}
describe("parts nobody chose", () => {
  // Plates and rounds with holes, slots, bosses and rounded edges where a fixed list of numbers puts them, some running into
  // each other or out of the side: each is made right or refused in words, never wrong.
  let k = Number(process.env.M2_SEED ?? 7); // another number tries forty others
  const any = (a: number, b: number) => { k = (k * 1103515245 + 12345) % 2147483648; return Math.round((a + ((b - a) * k) / 2147483648) * 100) / 100; };
  const part = (): BuildStep[] => {
    const w = any(30, 80), h = any(20, 60), z = any(4, 15), out: BuildStep[] = [any(0, 1) < 0.7 ? { id: "p", op: "pad", sketch: rectangleSketch({ id: "s", width: w, height: h }), length: z } : { id: "p", op: "pad", sketch: at(0, "s", [circle("o", w / 2, h / 2, any(15, 30))]), length: z }];
    const n = Math.floor(any(1, 5));
    for (let i = 0; i < n; i++) {
      const x = any(2, w - 2), y = any(2, h - 2), r = any(1, 6), what = any(0, 5);
      if (what < 1.5) out.push({ id: `h${i}`, op: "pocket", sketch: at(z, `h${i}`, [circle("o", x, y, r)]), length: 0, type: "through-all" });
      else if (what < 2.5) out.push({ id: `b${i}`, op: "pocket", sketch: at(z, `b${i}`, [circle("o", x, y, r)]), length: any(1, z - 1) });
      else if (what < 3.2) out.push({ id: `c${i}`, op: "hole", at: [[x, y, z]], dir: [0, 0, -1], diameter: r, countersink: { diameter: 2 * r, angle: 90 } });
      else if (what < 4) out.push({ id: `o${i}`, op: "pad", sketch: at(z, `o${i}`, [circle("o", x, y, r)]), length: any(2, 12) });
      else out.push({ id: `x${i}`, op: "pocket", sketch: parseSketch({ id: `x${i}`, title: "x", plane: { origin: [0, -100, 0], normal: [0, -1, 0], xDir: [1, 0, 0] }, elements: [circle("o", x, z / 2, Math.min(r, z / 2 - 0.5))] }), length: 0, type: "through-all" });
    }
    return out;
  };
  it("a dozen of them (M2_PARTS=40 for forty)", async () => {
    let made = 0, tried = 0;
    for (let i = 0; i < Number(process.env.M2_PARTS ?? 12); i++) {
      const steps = part(), coarse = i % 2 === 1, askew = i % 3 === 2;
      const t = await trianglesOf(steps, coarse ? 0.1 : 0.01, coarse ? 0.4 : 0.15).catch(() => undefined);
      if (!t) continue; // not a part the engine makes
      tried++;
      const what = `part ${i}${coarse ? " coarse" : ""}${askew ? " askew" : ""} (${steps.map((x) => x.id).join(" ")})`;
      const r = await exact(body(askew ? moved(t.tris, ASKEW) : t.tris)).catch((x: Error) => x);
      if (r instanceof Error) { log(`${what}: ${r.message}`); expect(r).toBeInstanceOf(CantMakeExact); continue; }
      made++;
      const n = r.faces.flat + r.faces.round + r.faces.cone + r.faces.ball, dV = (r.volume - t.volume) / t.volume;
      log(`${what}: made, dV ${dV.toPrecision(2)} max ${r.max.toPrecision(2)} faces ${n} was ${t.faces}`);
      // The engine's volume sum is up to 2e-4 off on a round face that another round grazes (seen on part 37, whose surfaces
      // are right to 1e-6 mm), so there both shapes are cut into fine triangles and those compared.
      if (Math.abs(dV) > 1e-6) {
        await e.call("forget", {});
        const o = await e.call("load", { step: r.step }), q = await e.call("tessellate", { shape: o.shape, linearDeflection: 0.004, angularDeflection: 0.08 });
        const P = (j: number): Vec3 => [q.position[3 * q.index[j]!]!, q.position[3 * q.index[j]! + 1]!, q.position[3 * q.index[j]! + 2]!];
        const ours = volumeOf(Array.from({ length: q.index.length / 3 }, (_, j) => [P(3 * j), P(3 * j + 1), P(3 * j + 2)] as Tri));
        const theirs = volumeOf((await trianglesOf(steps, 0.004, 0.08)).tris);
        log(`  in fine triangles ${((ours - theirs) / theirs).toPrecision(2)}`);
        expect(Math.abs(ours - theirs) / theirs, what).toBeLessThan(1e-5);
      }
      expect(Math.abs(dV), what).toBeLessThan(5e-4);
      expect(Math.abs(n - t.faces), what).toBeLessThanOrEqual(1);
    }
    log(`${made} of ${tried} made`);
    expect(made).toBeGreaterThan(tried / 2);
  }, 900_000);
});

describe("refused", () => {
  const no = async (name: string, tris: Tri[], why: RegExp, within?: number) => { const x = await exact(body(tris), within).then((r) => new Error(`made: ${say(r)}`), (x: Error) => x); log(`${name}: refused: ${x.message}`); expect(x.message).toMatch(why); return x; };
  it("what isn't flat, round, a cone or a ball; open; two solids; a hollow", async () => {
    const egg = turnedShape(Array.from({ length: 25 }, (_, i) => [i === 0 || i === 24 ? 0 : 10 * Math.sin((i * Math.PI) / 24), -15 * Math.cos((i * Math.PI) / 24)]), 48);
    await no("egg", egg, /area/);
    const b = box([0, 0, 0], [10, 10, 10]);
    await no("open box", b.slice(1), /isn't closed/);
    await no("two boxes", [...b, ...box([20, 0, 0], [30, 10, 10])], /more than one closed shell/);
    await no("hollow box", [...b, ...box([3, 3, 3], [6, 6, 6]).map(([p, q, r]) => [p, r, q] as Tri)], /more than one closed shell|hollow/);
  }, 240_000);
  it("crafted files: no volume, a crumpled surface, thousands of small steps, too many triangles, too long", async () => {
    await no("two triangles back to back", [[[0, 0, 0], [10, 0, 0], [0, 10, 0]], [[0, 0, 0], [0, 10, 0], [10, 0, 0]]], /no volume/);
    await no("a box of 0.000001 mm", box([0, 0, 0], [1e-6, 1e-6, 1e-6]), /./);
    await no("crumpled", noisy(box([0, 0, 0], [10, 10, 10], 30), 0.3), /area|separate/);
    await no("steps", moved(box([0, 0, 0], [100, 100, 100], 80), ([x, y, z]) => [x, y, z > 99.9 ? 100 + (Math.floor(x / 1.3) % 2) * 0.5 + (Math.floor(y / 1.3) % 2) * 0.25 : z]), /separate|area|too few points/);
    const b = body(box([0, 0, 0], [10, 10, 10]));
    await expect(makeExact({ meshes: b.meshes, about: { ...b.about, triangles: 200_001 } } as never, e, { by: "test" })).rejects.toThrow(/the most is 200000/);
    await expect(makeExact(b as never, e, { by: "test", ms: 1 })).rejects.toThrow(/was stopped/);
  }, 240_000);
  it("a flat a round was cut with stays flat (a D), and a drawn six- or eight-sided bar is not made round", async () => {
    for (const n of [6, 8]) expect((await exact(body(turnedShape([[10, 0], [10, 5]], n)))).faces).toEqual({ flat: n + 2, round: 0, cone: 0, ball: 0 });
    const D: BuildStep[] = [
      { id: "p", op: "pad", sketch: at(0, "s", [circle("o", 0, 0, 10)]), length: 20 },
      { id: "c", op: "pocket", sketch: { ...rectangleSketch({ id: "c", width: 20, height: 20, at: [8, -10] }), plane: { origin: [0, 0, 20], normal: [0, 0, 1], xDir: [1, 0, 0] } }, length: 12 },
    ];
    for (const [lin, ang] of [[0.005, 0.1], [0.2, 0.5]] as const) {
      const t = await trianglesOf(D, lin, ang), r = await exact(body(t.tris));
      log(`D shaft: ${say(r)}`);
      expect(r.faces.flat + r.faces.round).toBe(t.faces);
      expect(Math.abs(r.volume - t.volume) / t.volume).toBeLessThan(1e-5);
    }
  }, 240_000);
  it("an inside-out box is turned the right way first, and comes out right", async () => {
    const r = await exact(body(box([0, 0, 0], [10, 10, 10]).map(([p, q, s]) => [p, s, q] as Tri)));
    expect(r.volume).toBeCloseTo(1000, 6);
  });
});

/** Manifold itself, from the engine's own dependencies. */
async function manifold() {
  const req = createRequire(createRequire(import.meta.url).resolve("@niulang/engine"));
  const w = await ((await import(req.resolve("manifold-3d/manifold.js"))) as { default: () => Promise<any> }).default();
  w.setup();
  return w;
}
const soup = (m: { vertProperties: Float32Array; triVerts: Uint32Array; numProp: number }): Tri[] => {
  const p = (i: number): Vec3 => [0, 1, 2].map((k) => m.vertProperties[m.numProp * i + k]!) as Vec3, out: Tri[] = [];
  for (let i = 0; i < m.triVerts.length; i += 3) out.push([p(m.triVerts[i]!), p(m.triVerts[i + 1]!), p(m.triVerts[i + 2]!)]);
  return out;
};
async function simpler(t: Tri[], tol: number): Promise<Tri[]> {
  const w = await manifold(), mesh = new w.Mesh({ numProp: 3, vertProperties: Float32Array.from(t.flat(2)), triVerts: Uint32Array.from({ length: 3 * t.length }, (_, i) => i) });
  mesh.merge();
  return soup(w.Manifold.ofMesh(mesh).simplify(tol).getMesh());
}

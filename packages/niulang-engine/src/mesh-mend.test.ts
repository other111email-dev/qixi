/** Mending a mesh and making its triangles fewer (batch 43 m1b, Niulang 0249), at the mesh thread itself: against shapes worked out by hand. */
import { MeshBvh } from "@niulang/core";
import { describe, expect, it } from "vitest";
import { editMesh, lookAtMesh, type MeshAct, type Triangles } from "./mesh-edit.ts";
import { apart, mendMesh } from "./mesh-mend.ts";

type V = [number, number, number];
type Tri = [V, V, V];
const box = (lo: V, hi: V): Tri[] => {
  const p = (i: number): V => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]];
  return ([[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]] as const).flatMap(([a, b, c, d]): Tri[] => [[p(a), p(b), p(c)], [p(a), p(c), p(d)]]);
};
const back = ([a, b, c]: Tri): Tri => [a, c, b];
/** Every triangle with points of its own, as in an STL. */
const mesh = (t: Tri[]): Triangles => ({ position: t.flat(2), index: t.flatMap((_, i) => [3 * i, 3 * i + 1, 3 * i + 2]) });
const volume = (m: Triangles) => { let v = 0; for (let i = 0; i < m.index.length; i += 3) { const [a, b, c] = [0, 1, 2].map((k) => { const j = 3 * m.index[i + k]!; return [m.position[j]!, m.position[j + 1]!, m.position[j + 2]!] as V; }) as [V, V, V]; v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6; } return v; };
/** A ball of `n` rings, r 10, with the poles; `bump` moves its points off the round. */
const ball = (n: number, r = 10, bump = 0): Tri[] => {
  const at = (i: number, j: number): V => { const a = (Math.PI * i) / n, b = (Math.PI * (j % (2 * n))) / n, q = r + bump * Math.sin(37 * i + 11 * (j % (2 * n))); return i === 0 ? [0, 0, r] : i === n ? [0, 0, -r] : [q * Math.sin(a) * Math.cos(b), q * Math.sin(a) * Math.sin(b), q * Math.cos(a)]; };
  const out: Tri[] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < 2 * n; j++) { if (i > 0) out.push([at(i, j), at(i + 1, j), at(i, j + 1)]); if (i < n - 1) out.push([at(i, j + 1), at(i + 1, j), at(i + 1, j + 1)]); }
  return out;
};
const act = (m: Triangles, a: MeshAct) => editMesh(m, [{ id: "a", cut: false, what: "it", tools: [], act: a }]);
const P = box([0, 0, 0], [40, 20, 5]);

describe("mending", () => {
  it("a triangle gone, one facing in, one doubled, one with no area, a loose flap: found, said, and the plate is whole again", async () => {
    const broken: Tri[] = [...P.slice(1).map((t, i) => (i === 4 ? back(t) : t)), P[6]!, [[0, 0, 0], [0, 0, 0], [40, 0, 0]], [[10, 0, 5], [20, 0, 5], [15, 0, 9]]];
    // The flap stands on a side only if the side is there: give the plate one there.
    const m = mesh(broken.filter((t) => t[2][2] !== 9));
    const f = await lookAtMesh(m, { hole: 50 });
    expect(f).toMatchObject({ doubled: 1, turned: 1, closed: true, left: [] });
    expect(f.broken).toBeGreaterThanOrEqual(1);
    expect(f.holes).toMatchObject([{ sides: 3, filled: true }]);
    expect(f.holes[0]!.size).toBeCloseTo(Math.hypot(40, 20), 6);
    const r = await act(m, { do: "mend", hole: 50 });
    expect(r.steps[0]!.error).toBeUndefined();
    expect(r.steps[0]!.volume).toBeCloseTo(4000, 3);
    expect(r.steps[0]!.note).toMatch(/1 doubled triangle dropped, 1 triangle turned to face out, 1 hole filled \(the largest 44\.8 mm across\)/);
  }, 60_000);

  it("a hole wider than asked is not closed: said with its size and place, and nothing is kept", async () => {
    const m = mesh(P.slice(2));
    const f = await lookAtMesh(m, { hole: 44 });
    expect(f.closed).toBe(false);
    expect(f.holes).toMatchObject([{ sides: 4, filled: false, at: [20, 10, 0] }]);
    const r = await act(m, { do: "mend", hole: 44 });
    expect(r.steps[0]!.error).toMatch(/can't be closed: a hole 44\.8 mm across: wider than the largest hole to fill, near \(20, 10, 0\)/);
    expect(r.index.length).toBe(m.index.length);
    expect((await act(m, { do: "mend", hole: 45 })).steps[0]!.volume).toBeCloseTo(4000, 3);
  }, 60_000);

  it("a flap on a side goes; a wall that shares a side with the body for good can't be told, and is said", () => {
    const flap: Tri = [[0, 0, 5], [40, 0, 5], [20, 0, 9]];
    const a = mendMesh(mesh([...P, flap]), { hole: 0 });
    expect(a.found).toMatchObject({ flaps: 1, closed: true });
    expect(volume(a.mesh)).toBeCloseTo(4000, 6);
    const b = mendMesh(mesh([...P, ...box([0, -20, 5], [40, 0, 10])]), { hole: 0 }); // two boxes touching along one side
    expect(b.found.closed).toBe(false);
    expect(b.found.left[0]!.what).toMatch(/4 triangles meet/);
  });

  it("points nearly on each other are joined only as far as asked; a side met by two is a crack, closed whatever the hole size", () => {
    const off = P.map((t, i) => (i < 2 ? (t.map(([x, y, z]) => [x, y, z - 0.03]) as Tri) : t));
    expect(mendMesh(mesh(off), { hole: 0 }).found.closed).toBe(false);
    const j = mendMesh(mesh(off), { hole: 0, join: 0.05 });
    expect(j.found).toMatchObject({ closed: true, joined: 4 });
    expect(volume(j.mesh)).toBeCloseTo(4000, -2);
    // The top's front side has a point in its middle; the front's hasn't.
    const mid: V = [20, 0, 5], top = P[2]!, k = [0, 1, 2].find((i) => [top[i]!, top[(i + 1) % 3]!].every((p) => p[1] === 0 && p[2] === 5))!;
    const [a, b, c] = [top[k]!, top[(k + 1) % 3]!, top[(k + 2) % 3]!];
    const t = mendMesh(mesh([...P.filter((x) => x !== top), [a, mid, c], [mid, b, c]]), { hole: 0 });
    expect(t.found).toMatchObject({ closed: true, cracks: 1, holes: [] });
    expect(volume(t.mesh)).toBeCloseTo(4000, 6);
  });

  it("inside out as a whole is turned; a hollow stays a hollow", () => {
    expect(volume(mendMesh(mesh(P.map(back)), { hole: 0 }).mesh)).toBeCloseTo(4000, 6);
    const hollow = mendMesh(mesh([...P.slice(1), ...box([5, 5, 1], [10, 10, 4]).map(back)]), { hole: 50 });
    expect(volume(hollow.mesh)).toBeCloseTo(4000 - 75, 6);
  });

  it("a hole on a round surface, tilted: closed nearly flat, the volume between the ball's and the ball less its cap", () => {
    const b = ball(24), whole = volume(mesh(b)), cap = mendMesh(mesh(b.slice(48)), { hole: 6 }); // the first ring round the pole is gone
    expect(cap.found.holes).toMatchObject([{ sides: 48, filled: true }]);
    expect(cap.found.closed).toBe(true);
    expect(volume(cap.mesh)).toBeLessThan(whole);
    expect(volume(cap.mesh)).toBeGreaterThan(whole - 1.3 ** 2 * Math.PI * 0.09);
  });

  it("many holes: every one is counted, past the 200 that are listed", () => {
    const many = Array.from({ length: 230 }, (_, i) => P.slice(1).map((t) => t.map(([x, y, z]) => [x! + 50 * i, y!, z!]) as (typeof P)[number])).flat();
    const f = mendMesh(mesh(many), { hole: 45 }).found;
    expect(f).toMatchObject({ closed: true, filled: 230 });
    expect(f.holes).toHaveLength(200);
  }, 60_000);

  it("nothing to mend is refused", async () => {
    expect((await act(mesh(P), { do: "mend", hole: 5 })).steps[0]!.error).toMatch(/nothing to mend/);
  }, 60_000);
});

/** Two round walls about z, `n` sides, no ends: the outer facing out, the inner in. */
const tube = (n: number, R: number, r: number, h: number): Tri[] => {
  const q = (i: number, s: number, z: number): V => [s * Math.cos((2 * Math.PI * (i % n)) / n), s * Math.sin((2 * Math.PI * (i % n)) / n), z];
  const wall = (s: number): Tri[] => Array.from({ length: n }, (_, i): Tri[] => [[q(i, s, 0), q(i + 1, s, 0), q(i + 1, s, h)], [q(i, s, 0), q(i + 1, s, h), q(i, s, h)]]).flat();
  return [...wall(R), ...wall(r).map(back)];
};

describe("wrong shapes a mend must not make in silence (review)", () => {
  const hollow = [...P, ...box([5, 5, 1], [10, 10, 4]).map(back)]; // 4000 - 75
  it("a hollow part inside out as a whole: the outer skin and the inner one are both turned", () => {
    const a = mendMesh(mesh(hollow.map(back)), { hole: 0 });
    expect(volume(a.mesh)).toBeCloseTo(3925, 6);
    expect(a.found).toMatchObject({ closed: true, turned: 24 });
    const three = mendMesh(mesh([...hollow, ...box([6, 6, 2], [7, 7, 3])].map(back)), { hole: 0 }); // a loose block in the hollow
    expect(volume(three.mesh)).toBeCloseTo(3926, 6);
  });
  it("an inside-out block beside the body, though in its box, is turned; many of them too", () => {
    const o: [number, number][] = [[0, 0], [30, 0], [30, 10], [10, 10], [10, 20], [0, 20]], cut = [[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 5]] as const;
    const ell: Tri[] = [...cut.map(([a, b, c]): Tri => [[...o[a]!, 0], [...o[c]!, 0], [...o[b]!, 0]]), ...cut.map(([a, b, c]): Tri => [[...o[a]!, 5], [...o[b]!, 5], [...o[c]!, 5]]), ...o.flatMap((p, i): Tri[] => { const q = o[(i + 1) % 6]!; return [[[...p, 0], [...q, 0], [...q, 5]], [[...p, 0], [...q, 5], [...p, 5]]]; })];
    expect(volume(mendMesh(mesh([...ell, ...box([20, 15, 1], [22, 17, 3]).map(back)]), { hole: 0 }).mesh)).toBeCloseTo(2008, 6);
    const lots = Array.from({ length: 2100 }, (_, i) => box([3 * (i % 50), 3 * Math.floor(i / 50), 0], [3 * (i % 50) + 2, 3 * Math.floor(i / 50) + 2, 2]).map(back)).flat();
    expect(volume(mendMesh(mesh(lots), { hole: 0 }).mesh)).toBeCloseTo(2100 * 8, 4);
  }, 60_000);
  it("a block inside another that faces out counts as solid: said", () => {
    expect(mendMesh(mesh([...P, ...box([5, 5, 1], [10, 10, 4])]), { hole: 0 }).found.inside).toBe(1);
    expect(mendMesh(mesh(hollow), { hole: 0 }).found.inside).toBeUndefined();
  });
  it("a tube without its ends isn't lidded twice over: the outer opening has the inner one's rim in it", () => {
    const f = mendMesh(mesh(tube(48, 10, 8, 30)), { hole: 25 }).found;
    expect(f.closed).toBe(false);
    expect(f.left[0]!.what).toMatch(/20\.?\d* mm across: closing it would run into the part/);
  });
  it("a distance to join as large as the part's own detail is refused; how far points were moved is said", async () => {
    for (const n of [12, 48]) { const f = mendMesh(mesh(tube(n, 10, 8, 30)), { hole: 0, join: 2.1 }).found; expect(f.closed).toBe(false); expect(f.left[0]!.what).toMatch(/own detail.*smaller/); }
    // Two rows of triangles high, so that none vanishes: the walls would meet in a knife edge at each end.
    const up = (t: Tri[]) => t.map((x) => x.map(([a, b, c]) => [a, b, c + 30]) as Tri), square = (r: number) => box([-r, -r, 0], [r, r, 30]).slice(4);
    for (const w of [tube(12, 10, 8, 30), [...square(10), ...square(9).map(back)]]) { const f = mendMesh(mesh([...w, ...up(w)]), { hole: 0, join: 2.1 }).found; expect(f.closed).toBe(false); expect(f.left[0]!.what).toMatch(/own detail/); }
    const off = P.map((t, i) => (i < 2 ? (t.map(([x, y, z]) => [x, y, z - 0.03]) as Tri) : t));
    expect((await act(mesh(off), { do: "mend", hole: 0, join: 0.05 })).steps[0]!.note).toMatch(/4 doubled points joined \(moved up to 0\.03 mm\)/);
  }, 60_000);
  it("thousands of triangles on one side take no time to speak of", () => {
    const fan = Array.from({ length: 20_000 }, (_, i): Tri => [[0, 0, 0], [0, 0, 1], [Math.cos(i), Math.sin(i), i / 20_000]]), t0 = performance.now();
    expect(mendMesh(mesh(fan), { hole: 0 }).found.closed).toBe(false);
    expect(performance.now() - t0).toBeLessThan(6000); // was over 20 s, with the square of their number
  }, 60_000);
});

describe("cut by a plane, and the overlap: small pieces of large bodies (review)", () => {
  const big = box([0, 0, 0], [400, 400, 400]);
  const spans = (m: Triangles) => [0, 1, 2].map((k) => { let lo = Infinity, hi = -Infinity; for (let i = k; i < m.position.length; i += 3) { lo = Math.min(lo, m.position[i]!); hi = Math.max(hi, m.position[i]!); } return +(hi - lo).toFixed(2); });
  it("a pin cut off a block along the block's own face: no skin of the block's top stays on it, straight or askew", async () => {
    const [c1, s1, c2, s2] = [Math.cos(0.5), Math.sin(0.5), Math.cos(0.35), Math.sin(0.35)];
    const turn = ([x, y, z]: V): V => { const u = c1 * x - s1 * y, w = s1 * x + c1 * y; return [u, c2 * w - s2 * z, s2 * w + c2 * z]; };
    const join = (a: Tri[], b: Tri[]) => editMesh(mesh(a), [{ id: "j", cut: false, what: "it", tools: [mesh(b)] }]);
    const pin = await join(big, box([5, 5, 390], [6, 6, 402])), top = await act(pin, { do: "half", normal: [0, 0, 1], offset: 400 });
    expect(top.steps[0]!.volume).toBeCloseTo(2, 2);
    expect(spans(top)).toEqual([1, 1, 2]);
    const rest = await act(pin, { do: "half", normal: [0, 0, -1], offset: -400 });
    expect(rest.steps[0]!.error).toBeUndefined();
    expect(rest.steps[0]!.delta).toBeCloseTo(-2, 1);
    const step = await join(P.map((t) => t.map(turn) as Tri), box([5, 5, 4], [15, 15, 20]).map((t) => t.map(turn) as Tri)), up = await act(step, { do: "half", normal: turn([0, 0, 1]), offset: 5 });
    expect(up.steps[0]!.volume).toBeCloseTo(1500, 1);
    expect(Math.hypot(...spans(up))).toBeLessThan(30); // the skin was 40 long
  }, 60_000);
  it("a cut or a join of 1 mm³ on a 400 mm block is one, however large the other body; beside it, or only touching, it is not", async () => {
    const go = async (cut: boolean, u: Tri[]) => (await editMesh(mesh(big), [{ id: "a", cut, what: "it", tools: [mesh(u)] }])).steps[0]!;
    expect((await go(true, box([399, 399, 399], [800, 800, 800]))).delta).toBeCloseTo(-1, 3);
    expect((await go(false, [...box([399, 399, 399], [401, 400, 400])])).delta).toBeCloseTo(1, 3);
    expect((await go(true, box([400, 0, 0], [800, 400, 400]))).error).toMatch(/doesn't reach/);
    expect((await go(false, box([1, 1, 1], [399, 399, 399]))).error).toMatch(/adds nothing/);
  }, 60_000);
  it("a file inside out as a whole is cut and joined as if it faced out, a hollow one too; so is a tool", async () => {
    const hollow = [...P, ...box([5, 5, 1], [10, 10, 4]).map(back)], t = box([20, 5, 3], [25, 10, 9]);
    for (const [b, u, cut, v] of [[P.map(back), t, true, 3950], [P.map(back), t, false, 4100], [hollow.map(back), t, true, 3875], [P, t.map(back), true, 3950]] as const) {
      const r = await editMesh(mesh([...b]), [{ id: "a", cut, what: "it", tools: [mesh([...u])] }]);
      expect(r.steps[0]!.error).toBeUndefined();
      expect(volume(r)).toBeCloseTo(v, 2);
      expect(r.steps[0]!.delta).toBeCloseTo(cut ? -50 : 100, 2);
    }
  }, 60_000);
  it("an overlap of 1 mm³ of two 400 mm blocks is one; so is 1 mm³ left out", async () => {
    const over = (t: Tri[], u: Tri[]) => editMesh(mesh(t), [{ id: "a", cut: false, what: "it", tools: [mesh(u)], act: { do: "overlap" } }]);
    expect((await over(big, box([399, 399, 399], [800, 800, 800]))).steps[0]!.volume).toBeCloseTo(1, 3);
    expect((await over([...big, ...box([500, 0, 0], [501, 1, 1])], box([-1, -1, -1], [401, 401, 401]))).steps[0]!.delta).toBeCloseTo(-1, 1);
    expect((await over(big, box([400, 0, 0], [500, 400, 400]))).steps[0]!.error).toMatch(/at most they touch/);
  }, 60_000);
});

describe("an open mesh over what can be cut (batch 44 M, Niulang 0253)", () => {
  it("229 440 triangles, one gone: mended first, then made fewer; anything else says to make it fewer", async () => {
    const m = mesh(ball(240, 30).slice(1)), mend = { id: "m", cut: false, what: "it", tools: [], act: { do: "mend", hole: 5 } as MeshAct };
    const next = (a: MeshAct) => editMesh(m, [mend, { id: "n", cut: false, what: "it", tools: [], act: a }]);
    expect(await lookAtMesh(m, { hole: 5 })).toMatchObject({ closed: true, filled: 1 });
    const r = await next({ do: "thin", within: 0.05 });
    expect(r.steps.map((x) => x.error)).toEqual([undefined, undefined]);
    expect(r.index.length / 3).toBeLessThan(200_000);
    const no = await next({ do: "half", normal: [0, 0, 1], offset: 0 });
    expect(no.steps[0]!.error).toBeUndefined();
    expect(no.steps[1]!.error).toMatch(/229440 triangles; the most that can be cut or joined is 200000\. Make them fewer first/);
    await expect(act(m, { do: "half", normal: [0, 0, 1], offset: 0 })).rejects.toThrow(/229439 triangles; the most/);
  }, 120_000);
});

describe("placed whole: details finer than a mesh is kept there (batch 44 M, Niulang 0253)", () => {
  const move = (x: number): MeshAct => ({ do: "place", matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, x, 0, 0] });
  // A plate 100 x 20 x 5 with a side 0.0015 mm long at one corner, as real files have.
  const o: [number, number][] = [[0, 0], [100, 0], [100, 20], [99.9985, 20], [0, 20]], n = o.length;
  const plate = [...[1, 2, 3].flatMap((i): Tri[] => [[[...o[0]!, 0], [...o[i + 1]!, 0], [...o[i]!, 0]], [[...o[0]!, 5], [...o[i]!, 5], [...o[i + 1]!, 5]]]),
    ...o.flatMap((p, i): Tri[] => { const q = o[(i + 1) % n]!; return [[[...p, 0], [...q, 0], [...q, 5]], [[...p, 0], [...q, 5], [...p, 5]]]; })];
  it("a few points very near each other don't stop an ordinary move; made one, that is said", async () => {
    const near = (await act(mesh(plate), move(3))).steps[0]!;
    expect(near.error).toBeUndefined();
    expect(near.note).toBeUndefined();
    const r = await act(mesh(plate), move(60)), s = r.steps[0]!;
    expect(s.error).toBeUndefined();
    expect(s.note).toMatch(/^2 points less than 0\.0018 mm from another made one with it/);
    expect(s.volume).toBeCloseTo(10000, 1);
    expect(r.index.length / 3).toBe(12);
  });
  it("is refused when it is much by the body's size, or a gap would close", async () => {
    expect((await act(mesh(plate), move(10_000))).steps[0]!.error).toMatch(/finer than a mesh is kept that far/);
    const two = [...box([0, 0, 0], [50, 20, 5]), ...box([50.0015, 0, 0], [100, 20, 5])];
    expect((await act(mesh(two), move(3))).steps[0]!.error).toBeUndefined();
    const r = (await act(mesh([...two, ...plate.map((t) => t.map(([x, y, z]): V => [x, y + 30, z]) as Tri)]), move(60))).steps[0]!;
    expect(r.error).toMatch(/finer than a mesh is kept that far/);
  });
});

describe("fewer triangles", () => {
  it("a bump of the new surface between any points one might ask at is found; many small flats under one large are nothing off", () => {
    const N = 40, grid = (up: number): Tri[] => Array.from({ length: N * N }, (_, m): Tri[] => { const at = (a: number, b: number): V => [(40 * a) / N, (20 * b) / N, a === 17 && b === 23 ? 5 + up : 5], i = m % N, j = Math.floor(m / N); return [[at(i, j), at(i + 1, j), at(i + 1, j + 1)], [at(i, j), at(i + 1, j + 1), at(i, j + 1)]]; }).flat();
    const flat: Tri[] = [[[0, 0, 5], [40, 0, 5], [40, 20, 5]], [[0, 0, 5], [40, 20, 5], [0, 20, 5]]];
    expect(apart(mesh(grid(0)), mesh(flat), 0.01)).toBeLessThan(1e-6);
    expect(apart(mesh(flat), mesh(grid(0)), 0.01)).toBeLessThan(1e-6);
    expect(apart(mesh(grid(0.03)), mesh(flat), 0.05)).toBeCloseTo(0.03, 5);
    expect(apart(mesh(flat), mesh(grid(0.03)), 0.05)).toBeGreaterThanOrEqual(0.02999);
    expect(apart(mesh(flat), mesh(grid(0.03)), 0.02)).toBe(Infinity);
  });

  it("the distance between two surfaces: known ones, in the middle of a side too", () => {
    const up = P.map((t) => t.map(([x, y, z]) => [x, y, z === 5 ? 5.02 : z]) as Tri);
    expect(apart(mesh(P), mesh(up), 0.1)).toBeCloseTo(0.02, 6);
    expect(apart(mesh(P), mesh(up), 0.019)).toBe(Infinity);
    // A roof over a flat top, highest halfway along: no corner of the plate is off.
    const roof = [...P.slice(0, 2), ...P.slice(4), ...([[0, 0], [40, 0], [40, 20], [0, 20]] as const).map(([x, y], i, l): Tri => [[x, y, 5], [...l[(i + 1) % 4]!, 5] as V, [20, 10, 5.05]])];
    expect(apart(mesh(P), mesh(roof), 0.1)).toBeCloseTo(0.05, 3);
    expect(apart(mesh(roof), mesh(P), 0.1)).toBeCloseTo(0.05, 6);
  });

  it("a ball within 0.05 mm: fewer, inside the distance by another measure, and the number is said", async () => {
    const m = mesh(ball(60)), r = await act(m, { do: "thin", within: 0.05 }), s = r.steps[0]!;
    expect(s.error).toBeUndefined();
    const [, from, to, off] = /^(\d+) triangles made (\d+); no point is more than ([\d.]+) mm from the shape before/.exec(s.note!)!;
    expect(Number(from)).toBe(m.index.length / 3);
    expect(Number(to)).toBeLessThan(Number(from) / 3);
    expect(Number(off)).toBeLessThanOrEqual(0.05);
    // By the formula of a ball: every point of the result within 0.05 mm of radius 10 (and the first ball's own 0.02).
    const bvh = new MeshBvh(r);
    let low = Infinity;
    for (let t = 0; t < bvh.triangles; t++) { const [a, b, c] = bvh.tri(t); low = Math.min(low, Math.hypot(...a.map((x, k) => (x + b[k]! + c[k]!) / 3))); }
    expect(low).toBeGreaterThan(10 - 0.05 - 0.02);
  }, 60_000);

  it("refused: nothing goes; a thin part would vanish", async () => {
    expect((await act(mesh(P), { do: "thin", within: 0.01 })).steps[0]!.error).toMatch(/no triangle can go/);
    const thin = await act(mesh([...ball(20), ...box([20, 0, 0], [40, 20, 0.02])]), { do: "thin", within: 0.5 });
    expect(thin.steps[0]!.error ?? "").toMatch(/would vanish|could not be shown/);
  }, 60_000);
});

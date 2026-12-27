/** The strength simulation's arithmetic without any program (Niulang 0251): loads, holds, what is loose, the deck, the verdict, the words. */
import { describe, expect, it } from "vitest";
import type { Vec3 } from "./format.ts";
import { MATERIALS } from "./params.ts";
import { areaOf, checkElements, endlessPoints, type Holds, holdNodes, looseWays, looseWords, matchSurfaces, nodeAt, orientOutward, parseFrd, parseMsh, pieces, spreadForce, spreadPressure, spreadWeight, type TetMesh, totalOf, unaveraged, vonMises, within, writeDeck } from "./strength-fem.ts";
import { fitFaces, stepFaces, type StepMesh } from "./faces.ts";
import { mechanicalOf, parseStrength, resultLines, safetyWords, type StrengthPass, StrengthSetup, verdictOf } from "./strength.ts";

/** A box of n³ cubes (each six tetrahedra), as Gmsh would write it; its six sides are surfaces 1 (x0), 2 (x1), 3 (y0), 4, 5 (z0), 6. `cut`: cubes left out. */
function boxMsh(size: Vec3, n: number, cut: (i: number, j: number, k: number) => boolean = () => false): string {
  const pts: string[] = [], ids = new Map<string, number>();
  const node = (p: Vec3) => { const k = p.map((x) => x.toFixed(6)).join(","); let i = ids.get(k); if (!i) { ids.set(k, (i = ids.size + 1)); pts.push(`${i} ${p.join(" ")}`); } return i; };
  const mid = (a: Vec3, b: Vec3): Vec3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const els: string[] = [], faces = new Map<string, Vec3[]>();
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) {
    if (cut(i, j, k)) continue;
    const v = (a: number, b: number, c: number): Vec3 => [((i + a) * size[0]) / n, ((j + b) * size[1]) / n, ((k + c) * size[2]) / n];
    // The six tetrahedra round the cube's long diagonal; neighbouring cubes agree on their shared faces.
    for (const [p, q] of [[[1, 0, 0], [1, 1, 0]], [[1, 1, 0], [0, 1, 0]], [[0, 1, 0], [0, 1, 1]], [[0, 1, 1], [0, 0, 1]], [[0, 0, 1], [1, 0, 1]], [[1, 0, 1], [1, 0, 0]]] as const) {
      const t = [v(0, 0, 0), v(...(p as [number, number, number])), v(...(q as [number, number, number])), v(1, 1, 1)];
      const e = [[0, 1], [1, 2], [2, 0], [0, 3], [2, 3], [1, 3]].map(([a, b]) => mid(t[a!]!, t[b!]!)); // Gmsh's order of the middles
      els.push(`11 2 1 1 ${[...t, ...e].map(node).join(" ")}`);
      for (const f of [[0, 1, 2], [0, 1, 3], [1, 2, 3], [0, 2, 3]]) {
        const c = f.map((x) => t[x]!), key = c.map((x) => node(x)).sort((a, b) => a - b).join();
        if (faces.has(key)) faces.delete(key); else faces.set(key, c);
      }
    }
  }
  for (const c of faces.values()) {
    const ax = [0, 1, 2].find((a) => c.every((p) => Math.abs(p[a]! - c[0]![a]!) < 1e-9))!;
    const at = c[0]![ax]!;
    const s = at < 1e-9 ? 2 * ax + 1 : Math.abs(at - size[ax]!) < 1e-9 ? 2 * ax + 2 : 7 + ax;
    els.push(`9 2 1 ${s} ${[...c, mid(c[0]!, c[1]!), mid(c[1]!, c[2]!), mid(c[2]!, c[0]!)].map(node).join(" ")}`);
  }
  return `$MeshFormat\n2.2 0 8\n$EndMeshFormat\n$Nodes\n${pts.length}\n${pts.join("\n")}\n$EndNodes\n$Elements\n${els.length}\n${els.map((e, i) => `${i + 1} ${e}`).join("\n")}\n$EndElements\n`;
}
const on = (m: TetMesh, s: number) => [...m.triSurface.keys()].filter((t) => m.triSurface[t] === s);
const mesh = (size: Vec3 = [4, 2, 2], n = 2, cut?: Parameters<typeof boxMsh>[2]) => { const m = parseMsh(boxMsh(size, n, cut)); orientOutward(m); return m; };

describe("the mesh", () => {
  it("is read whole, unfolded, with its sides outward", () => {
    const m = mesh();
    expect(checkElements(m)).toEqual({ volume: expect.closeTo(16, 9), bad: 0 });
    expect(areaOf(m, on(m, 2))).toBeCloseTo(4, 9);
    // A pressure of 1 all round adds up to nothing; on one side it pushes in, by its area.
    const f = new Float64Array(m.nodes.length);
    spreadPressure(m, [...m.triSurface.keys()], 1, f);
    for (const x of totalOf(f)) expect(x).toBeCloseTo(0, 9);
    const g = new Float64Array(m.nodes.length);
    spreadPressure(m, on(m, 2), 3, g);
    expect(totalOf(g)).toEqual([expect.closeTo(-12, 9), expect.closeTo(0, 9), expect.closeTo(0, 9)]);
  });
  it("shares a weight out over the points, all of it", () => {
    const m = mesh(), f = new Float64Array(m.nodes.length);
    spreadWeight(m, [0, 0, -2], f);
    expect(totalOf(f)).toEqual([0, 0, expect.closeTo(-32, 9)]);
  });
  it("refuses more points than it may have, a mesh with no solid, and one cut off", () => {
    expect(() => parseMsh(boxMsh([1, 1, 1], 2), 20)).toThrow(/the most taken is 20/);
    expect(() => parseMsh("$Nodes\n1\n1 0 0 0\n$EndNodes\n$Elements\n0\n$EndElements\n")).toThrow(/isn't a closed solid/);
    expect(() => parseMsh(boxMsh([1, 1, 1], 1).slice(0, 200))).toThrow(/cut off|no Elements/);
  });
  it("finds a folded element", () => {
    const m = mesh();
    const i = m.tets[0]!;
    m.nodes[3 * i] = 50;
    expect(checkElements(m).bad).toBeGreaterThan(0);
  });
  it("counts separate pieces", () => {
    expect(pieces(mesh()).count).toBe(1);
    expect(pieces(mesh([3, 1, 1], 3, (i) => i === 1)).count).toBe(2);
  });
});

describe("loads", () => {
  it("a force is spread by the element's own shape: nothing on the corners, a third on each middle", () => {
    const m = mesh([2, 2, 2], 1);
    const f = new Float64Array(m.nodes.length);
    spreadForce(m, on(m, 2), [0, 0, -12], f);
    expect(totalOf(f)).toEqual([expect.closeTo(0, 9), expect.closeTo(0, 9), expect.closeTo(-12, 9)]);
    // Two triangles of 6 N each: their shared edge's middle gets 4, the others 2, the corners nothing.
    const z = [...new Set(on(m, 2).flatMap((t) => [...m.tris.subarray(6 * t, 6 * t + 6)]))].map((i) => +f[3 * i + 2]!.toFixed(6) + 0).sort((a, b) => a - b);
    expect(z).toEqual([-4, -2, -2, -2, -2, 0, 0, 0, 0]);
  });
});

describe("what is loose", () => {
  const pts: Vec3[] = [[0, 0, 0], [0, 2, 0], [0, 0, 2], [0, 2, 2]];
  const held = (dirs: Vec3[], at = pts) => looseWays(at.map((p) => ({ at: p, dirs })));
  const all: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  it("a face held still: nothing; no hold: everything", () => {
    expect(held(all)).toEqual([]);
    expect(looseWords(looseWays([]))).toBe("nothing holds it: it can slide and turn every way");
  });
  it("a face that may slide in its plane: two slides and a turn, named", () => {
    const l = held([[1, 0, 0]]);
    expect(l.map((x) => x.kind).sort()).toEqual(["slide", "slide", "turn"]);
    expect(looseWords(l)).toMatch(/^it can still slide along Y and Z, and turn about X through/);
  });
  it("two sliding faces: along the line they share", () => {
    const l = looseWays([...pts.map((p) => ({ at: p, dirs: [[1, 0, 0]] as Vec3[] })), ...([[0, 0, 0], [5, 0, 0], [0, 0, 2], [5, 0, 2]] as Vec3[]).map((p) => ({ at: p, dirs: [[0, 1, 0]] as Vec3[] }))]);
    expect(looseWords(l)).toBe("it can still slide along Z");
  });
  it("one edge held still: it turns about that edge", () => {
    const l = held(all, [[3, 0, 1], [3, 5, 1], [3, 9, 1]]);
    expect(l).toHaveLength(1);
    expect(looseWords(l)).toMatch(/^it can still turn about Y through \(3, .*, 1\)$/);
  });
  it("the same whatever the part's size and place", () => {
    for (const s of [0.01, 1000]) expect(held([[1, 0, 0]], pts.map((p) => [p[0] * s + 1e4 * s, p[1] * s, p[2] * s] as Vec3)).map((x) => x.kind).sort()).toEqual(["slide", "slide", "turn"]);
  });
});

describe("the deck", () => {
  it("holds: still, along an axis, and on a slant as an equation led by its own direction", () => {
    const m = mesh([2, 2, 2], 1);
    const holds: Holds = new Map();
    holdNodes(m, on(m, 1), "fixed", holds);
    holdNodes(m, on(m, 5), "slide", holds, [0, 0, -1]);
    const deck = writeDeck({ mesh: m, holds, forces: new Float64Array(m.nodes.length), youngs: 200000, poisson: 0.3 });
    expect(deck).toMatch(/\n\d+,1,3\n/);
    expect(deck).toMatch(/\n\d+,3,3\n/);
    expect(deck).not.toMatch(/EQUATION|CLOAD|GRAV/);
    const slant: Holds = new Map([[0, [[0.6, 0.8, 0]]]]);
    const d2 = writeDeck({ mesh: m, holds: slant, forces: new Float64Array(m.nodes.length), youngs: 1, poisson: 0, gravity: { dir: [0, 0, -1], density: 7.9e-9 } });
    expect(d2).toContain("*EQUATION\n2\n1,2,1.000000000e+0,1,1,7.500000000e-1\n");
    expect(d2).toContain("EALL,GRAV,9.806650000e+3,0.000000000e+0,0.000000000e+0,-1.000000000e+0");
  });
  it("two sliding faces in one plane, but for the last digits of their reading, hold it once", () => {
    const m = mesh([2, 2, 2], 1), holds: Holds = new Map();
    holdNodes(m, on(m, 1), "slide", holds, [-1, 0, 0]);
    holdNodes(m, on(m, 1), "slide", holds, [-1, 2e-6, 0]);
    expect(Math.max(...[...holds.values()].map((x) => x.length))).toBe(1);
  });
  it("a point on two sliding faces is held twice, not once", () => {
    const m = mesh([2, 2, 2], 1);
    const holds: Holds = new Map();
    holdNodes(m, on(m, 1), "slide", holds, [-1, 0, 0]);
    holdNodes(m, on(m, 3), "slide", holds, [0, -1, 0]);
    expect(Math.max(...[...holds.values()].map((x) => x.length))).toBe(2);
  });
});

describe("reading the answer", () => {
  it("takes numbers that touch, and refuses a missing or broken one", () => {
    const l = (i: number, v: number[]) => ` -1${String(i).padStart(10)}${v.map((x) => x.toExponential(5).replace(/e([+-])(\d)$/, "E$10$2").toUpperCase().padStart(12)).join("")}`;
    const frd = (s: string) => ` -4  DISP        4    1\n${l(1, [-0.1, -0.2, -0.3])}\n -3\n -4  STRESS      6    1\n${s}\n -3\n 9999\n`;
    const r = parseFrd(frd(l(1, [-1, -2, -3, -4, -5, -6])), 1);
    expect([...r.move]).toEqual([-0.1, -0.2, -0.3]);
    expect([...r.stress]).toEqual([-1, -2, -3, -4, -5, -6]);
    expect(() => parseFrd(frd(` -1         1${"NaN".padStart(12).repeat(6)}`), 1)).toThrow(/isn't whole/);
    expect(() => parseFrd(frd(l(1, [1, 2, 3, 4, 5, 6])), 2)).toThrow(/isn't whole/);
  });
  it("von Mises: pulled one way it is the pull; the same all round it is nothing; shear counts √3", () => {
    expect(vonMises([7, 0, 0, 0, 0, 0])).toBe(7);
    expect(vonMises([5, 5, 5, 0, 0, 0])).toBe(0);
    expect(vonMises([0, 0, 0, 1, 0, 0])).toBeCloseTo(Math.sqrt(3), 12);
  });
  it("carries a straight-line stress out to an element's corners exactly", () => {
    const m = parseMsh(boxMsh([1, 1, 1], 1));
    const a = 0.585410196624969, b = 0.138196601125011;
    // σxx = 10·x: at the places inside, by their weights on the four corners.
    let dat = " stresses (elem, integ.pnt.,sxx,syy,szz,sxy,sxz,syz) for set EALL and time  0.1000000E+01\n\n";
    for (let t = 0; t < 6; t++) {
      const x = [0, 1, 2, 3].map((k) => nodeAt(m, m.tets[10 * t + k]!)[0]);
      for (let g = 0; g < 4; g++) dat += `${t + 1} ${g + 1} ${x.reduce((s, v, k) => s + 10 * v * (k === g ? a : b), 0)} 0 0 0 0 0\n`;
    }
    const r = unaveraged(dat, m);
    for (let i = 0; i < r.length; i++) expect(r[i]).toBeCloseTo(10 * nodeAt(m, i)[0], 9);
  });
});

describe("faces on a new mesh", () => {
  /** The box's six sides as the STEP reader gives them, in an order of our own. */
  const step = (size: Vec3, order: number[]): StepMesh[] => {
    const position: number[] = [], index: number[] = [], brep_faces: { first: number; last: number }[] = [];
    for (const s of order) {
      const ax = Math.floor((s - 1) / 2), hi = s % 2 === 0, [u, v] = [(ax + 1) % 3, (ax + 2) % 3], n = position.length / 3;
      for (const [p, q] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { const x = [0, 0, 0]; x[ax] = hi ? size[ax]! : 0; x[u] = p! * size[u]!; x[v] = q! * size[v]!; position.push(...x); }
      index.push(...(hi ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]).map((x) => x + n));
      brep_faces.push({ first: index.length / 3 - 2, last: index.length / 3 - 1 });
    }
    return [{ attributes: { position: { array: position } }, index: { array: index }, brep_faces }];
  };
  it("are told by where they are, whatever the numbers and however fine the mesh", () => {
    const order = [4, 1, 6, 2, 5, 3], s = step([4, 2, 2], order);
    for (const n of [1, 2, 4]) {
      const map = matchSurfaces(mesh([4, 2, 2], n), s, stepFaces(s), fitFaces(s));
      for (const [gmsh, face] of map) expect(order[face]).toBe(gmsh);
      expect(map.size).toBe(6);
    }
  });
  it("a face that isn't there, or isn't the same size, is an error, not a guess", () => {
    const s = step([4, 2, 3], [1, 2, 3, 4, 5, 6]);
    expect(() => matchSurfaces(mesh(), s, stepFaces(s), fitFaces(s))).toThrow(/isn't on any face|mm² on the mesh/);
  });
});

describe("where a stress has no end", () => {
  it("an inside corner is found, outside ones aren't; the rim of a held face is", () => {
    // An L: the box without its upper right quarter (x > half, z > half).
    const m = mesh([2, 2, 2], 2, (i, _j, k) => i === 1 && k === 1);
    const e = endlessPoints(m, new Set(on(m, 5)));
    expect(e.corners.length).toBeGreaterThan(0);
    for (const i of e.corners) expect(nodeAt(m, i)).toEqual([1, expect.any(Number), 1]);
    for (const i of e.rims) expect(nodeAt(m, i)[2]).toBe(0);
    expect(endlessPoints(mesh(), new Set())).toEqual({ corners: new Int32Array(0), rims: new Int32Array(0) });
    const w = within(m, e.corners, 0.6);
    for (let i = 0; i < w.length; i++) { const p = nodeAt(m, i); expect(!!w[i]).toBe(Math.hypot(p[0] - 1, p[2] - 1) <= 0.6); }
  });
});

describe("where a stress has no end, at a hold", () => {
  // The L again: its inner floor is the surface 9 (z = 1), the wall above it 7 (x = 1).
  const m = mesh([2, 2, 2], 2, (i, _j, k) => i === 1 && k === 1);
  it("held right up to an inside corner, it is still the part's own corner", () => {
    const e = endlessPoints(m, new Set(on(m, 9)));
    expect([...e.corners].filter((i) => { const p = nodeAt(m, i); return p[0] === 1 && p[2] === 1; }).length).toBeGreaterThan(0);
  });
  it("a sliding face's rim counts only where the material goes on past a right angle", () => {
    expect(endlessPoints(m, new Set(), new Set(on(m, 5))).rims).toHaveLength(0);
    // Half of the top held so it may slide: its edge across the top is one, those round the outside aren't.
    const b = mesh([4, 2, 2]), half = on(b, 6).filter((t) => [0, 1, 2].every((k) => nodeAt(b, b.tris[6 * t + k]!)[0] <= 2));
    for (const t of half) b.triSurface[t] = 77;
    const { rims, corners } = endlessPoints(b, new Set(), new Set(half));
    expect(rims.length).toBeGreaterThan(0);
    for (const i of rims) expect(nodeAt(b, i)[0]).toBe(2);
    expect(corners).toHaveLength(0);
  });
  it("a mesh with Windows' line ends reads the same", () => {
    const t = boxMsh([1, 1, 1], 1);
    expect(parseMsh(t.replaceAll("\n", "\r\n"))).toEqual(parseMsh(t));
  });
});

const pass = (peak: number, near?: "corner" | "rim", away = 50): StrengthPass => ({ size: 1, points: 1, elements: 1, peak: { stress: peak, at: [0, 0, 0], raw: peak, ...(near ? { near } : {}) }, away: { stress: away, at: [9, 0, 0], raw: away }, move: { most: 0.1, at: [9, 0, 0] } });
describe("how sure it is", () => {
  it("settled: a factor from the largest stress", () => expect(verdictOf([pass(98), pass(100)], 250)).toMatchObject({ stress: 100, settled: true, safety: 2.5 }));
  it("not settled: no factor", () => {
    const v = verdictOf([pass(80), pass(100)], 250);
    expect(v).toMatchObject({ settled: false, noSafety: expect.stringMatching(/hasn't settled/) });
    expect(v.safety).toBeUndefined();
  });
  it("one mesh only: not settled", () => expect(verdictOf([pass(100)], 250)).toMatchObject({ settled: false, noSafety: "the stress wasn't checked on a finer mesh" }));
  it("one mesh only, largest at a hold's edge: where it is, is said", () => {
    const lines = (p: StrengthPass) => resultLines({ passes: [p], verdict: verdictOf([p], 250), notes: [] } as never).join("\n");
    expect(lines(pass(100, "rim"))).toMatch(/Largest stress: 100 MPa.*\nThat is at the edge of a held face.*[^]*No safety factor: the stress wasn't checked on a finer mesh\./);
    expect(lines(pass(100))).not.toMatch(/edge of a held face/);
    expect(verdictOf([pass(100, "corner")], 250).noSafety).toMatch(/sharp inside corner/);
  });
  it("a sharp inside corner: named, never a factor, even when it grew little", () => {
    const v = verdictOf([pass(100, "corner"), pass(140, "corner")], 250);
    expect(v).toMatchObject({ stress: 50, endless: { kind: "corner", stresses: [100, 140], growing: true }, noSafety: expect.stringMatching(/sharp inside corner/) });
    expect(v.safety).toBeUndefined();
    expect(verdictOf([pass(100, "corner"), pass(101, "corner")], 250).safety).toBeUndefined();
  });
  it("the rim of a held face that grows isn't counted; one that settles is", () => {
    expect(verdictOf([pass(100, "rim"), pass(120, "rim")], 250)).toMatchObject({ stress: 50, safety: 5 });
    expect(verdictOf([pass(100, "rim"), pass(101, "rim")], 202)).toMatchObject({ stress: 101, safety: 2 });
  });
  it("a sharp corner isn't passed over because a held edge, or anything else, is larger on this mesh", () => {
    const at: Vec3 = [5, 5, 5], corner = (stress: number) => ({ stress, at, raw: stress, of: at });
    const behindRim = verdictOf([{ ...pass(100, "rim"), corner: corner(60) }, { ...pass(130, "rim"), corner: corner(75) }], 250);
    expect(behindRim).toMatchObject({ stress: 50, endless: { kind: "corner", at, stresses: [60, 75], growing: true } });
    expect(behindRim.safety).toBeUndefined();
    // Just under the largest: one mesh finer and it would be above (100 / 1.24 = 80.6).
    expect(verdictOf([{ ...pass(99), corner: corner(66) }, { ...pass(100), corner: corner(81) }], 250).safety).toBeUndefined();
    expect(verdictOf([{ ...pass(99), corner: corner(65) }, { ...pass(100), corner: corner(80) }], 250).safety).toBe(2.5);
  });
  it("no yield strength: no factor", () => expect(verdictOf([pass(100), pass(100)], undefined).noSafety).toMatch(/no yield strength/));
  it("a factor is rounded down, never up", () => expect([1.99, 0.999, 2, 150, 0.3].map(safetyWords)).toEqual(["1.9", "0.9", "2", "over 100", "0.3"]));
});

describe("materials", () => {
  it("each value has a source; a yield strength is never above what the card says it breaks at", () => {
    for (const [k, m] of Object.entries(MATERIALS)) {
      if (!m.elastic) continue;
      expect(m.elastic.source, k).toMatch(/FCMat|none/);
      if (m.elastic.poisson !== undefined) expect(m.elastic.poisson).toBeLessThan(0.5);
      if (m.elastic.youngs !== undefined) expect(m.elastic.youngs, `${k} in MPa`).toBeGreaterThan(100);
    }
    expect(MATERIALS.aluminium!.elastic).toMatchObject({ youngs: 68900, poisson: 0.33, yield: 276 });
  });
  it("nothing is filled in", () => {
    expect(mechanicalOf({ material: "petg" })).toMatchObject({ gaps: [expect.stringMatching(/stiffness/), expect.stringMatching(/Poisson/), expect.stringMatching(/yield/)], printed: expect.stringMatching(/weaker between its layers/) });
    expect(mechanicalOf({ material: "pla" }).yield).toBeUndefined();
    expect(mechanicalOf({}).gaps).toEqual(["no material is set"]);
  });
  it("a stiffness given for the part leaves the table's yield strength behind", () => {
    expect(mechanicalOf({ material: "aluminium" }, { youngs: 70000 }).yield).toBeUndefined();
    expect(mechanicalOf({ material: "aluminium" }, { yield: 100, from: "a data sheet" })).toMatchObject({ youngs: 68900, yield: 100, source: expect.stringMatching(/given for this part \(a data sheet\); FreeCAD/) });
  });
});

describe("the words and the file", () => {
  const r = (passes: StrengthPass[], y?: number) => resultLines({ schemaVersion: 1, body: "b", at: "", by: "", madeFrom: { step: "", setup: "" }, passes, verdict: verdictOf(passes, y), material: { source: "", gaps: [], ...(y ? { yield: y } : {}) }, load: [0, 0, 0], field: "", programs: "", notes: [] }).join("\n");
  it("always says it is an estimate, and when it is past its yield strength", () => {
    expect(r([pass(99), pass(100)], 250)).toMatch(/Safety factor: 2\.5 .*\nAn estimate, not a proof the part is safe\.$/);
    expect(r([pass(99), pass(100)], 50)).toMatch(/Safety factor: 0\.5 .*\nIt is past its yield strength/);
    expect(r([pass(100, "corner"), pass(140, "corner")], 250)).toMatch(/Sharp inside corner .*100, then 140 MPa.*isn't a strength[\s\S]*No safety factor/);
  });
  it("refuses another version and numbers that aren't", () => {
    expect(() => parseStrength({ schemaVersion: 2 })).toThrow(/isn't known here/);
    const s = { id: "strength-b", kind: "strength", schemaVersion: 1, body: "b" };
    expect(parseStrength(s).holds).toEqual([]);
    expect(StrengthSetup.safeParse({ ...s, loads: [{ id: "load-1", kind: "force", refs: ["r"], force: [0, 0, Infinity] }] }).success).toBe(false);
    expect(StrengthSetup.safeParse({ ...s, material: { poisson: 0.5 } }).success).toBe(false);
  });
});

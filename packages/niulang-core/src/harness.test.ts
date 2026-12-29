/** The flattened harness drawing (batch 36 Y, Niulang 0235): the tree laid flat at true lengths, the sheet, the words. */
import { describe, expect, it } from "vitest";
import type { Vec3 } from "./format.ts";
import { drawingSvg, readDxf, writeDxf } from "./drawing-out.ts";
import { migrateDrawing } from "./drawing.ts";
import { fanAngles, flattenRoute, harnessWires, harnessWords, polyLength, renderHarness, type HarnessConnector } from "./harness.ts";
import { Route, routeGeometry, type ResolveOn } from "./route.ts";

const planes: ResolveOn = (on) => ({ kind: "plane", p: on.ref.split(",").map(Number) as Vec3, n: [0, 0, 1] });
const TRUNK = ["v12", "gnd_pwr", "v3v3", "gnd", "sda", "scl", "int_n", "rst_n"];
/** A Y: J1 (8 contacts) → breakout → J2 (the first two) and J3 (the other six), over waypoints in 3D. */
const Y = Route.parse({
  id: "asm.route-w1", kind: "route", title: "Y demo harness", ref: "W1", cable: "y-demo-harness",
  ends: [{ id: "J1", at: { instance: "a", ref: "0,0,0" } }, { id: "J2", at: { instance: "b", ref: "200,80,0" } }, { id: "J3", at: { instance: "c", ref: "220,-60,10" } }],
  points: [{ id: "over", at: [60, 0, 40] }, { id: "split", at: [120, 10, 40] }, { id: "up", at: [180, 70, 50] }],
  branches: [{ id: "trunk", path: ["J1", "over", "split"] }, { id: "b2", path: ["split", "up", "J2"] }, { id: "b3", path: ["J3", "split"] }],
  bendRadius: 8,
  slack: { mm: 25 },
});
const CONNECTORS: HarnessConnector[] = [
  { id: "J1", contacts: TRUNK.map((net, i) => ({ pin: String(i + 1), net })) },
  { id: "J2", contacts: TRUNK.slice(0, 2).map((net, i) => ({ pin: String(i + 1), net })) },
  { id: "J3", contacts: TRUNK.slice(2).map((net, i) => ({ pin: String(i + 1), net })) },
];
const cable = { conductors: TRUNK.map((name, i) => ({ name, connectors: i < 2 ? ["J1", "J2"] : ["J1", "J3"] })), source: "test" };
const g = routeGeometry(Y, planes, cable);
const node = (angles: "straight" | "kept" = "straight") => migrateDrawing({ id: "harness-w1", kind: "drawing", title: "W1 harness", item: "asm", of: "harness", harness: { assembly: "asm", route: Y.id, angles }, sheet: "A3", views: [], titleBlock: { title: "W1 harness" } });

describe("laying a route flat (Niulang 0235)", () => {
  it("the fan at a breakout: straight on for one, ±30° for two, 0 ±45° for three", () => {
    expect(fanAngles(1)).toEqual([0]);
    expect(fanAngles(2)).toEqual([30, -30]);
    expect(fanAngles(3)).toEqual([0, 45, -45]);
    expect(Math.max(...fanAngles(9))).toBe(75);
  });

  for (const angles of ["straight", "kept"] as const) {
    it(`${angles}: every branch is drawn at route.get's length, joined at the breakout`, () => {
      const f = flattenRoute(Y, g, angles);
      expect(f.branches.map((b) => b.id).sort()).toEqual(["b2", "b3", "trunk"]);
      for (const b of f.branches) expect(polyLength(b.pts)).toBeCloseTo(g.branches.find((x) => x.id === b.id)!.length, 6);
      expect(f.nodes.split!.kind).toBe("breakout");
      expect(Object.entries(f.nodes).filter(([, n]) => n.kind === "end").map(([id]) => id).sort()).toEqual(["J1", "J2", "J3"]);
      // Each branch starts where the one before it ended (a tree, walked from J1; b3 is walked from the breakout).
      const trunk = f.branches.find((b) => b.id === "trunk")!;
      const b3 = f.branches.find((b) => b.id === "b3")!;
      expect(b3.from).toBe("split");
      expect(b3.pts[0]).toEqual(trunk.pts[trunk.pts.length - 1]);
      if (angles === "straight") expect(f.branches.every((b) => b.pts.length === 2)).toBe(true);
      else expect(trunk.pts.length).toBeGreaterThan(2);
    });
  }

  it("a route that isn't one tree is refused in words", () => {
    const g2 = { branches: [...g.branches, { ...g.branches[0]!, id: "lost", from: "X", to: "Y" }] };
    expect(() => flattenRoute(Y, g2)).toThrow(/isn't one tree: lost/);
  });
});

describe("the wire list", () => {
  it("one wire per net, the contacts it joins, its run from the route", () => {
    const w = harnessWires(CONNECTORS, g.length.conductors);
    expect(w.map((x) => x.net)).toEqual(["v12", "gnd_pwr", "v3v3", "gnd", "sda", "scl", "int_n", "rst_n"]);
    expect(w[0]).toEqual({ net: "v12", ends: ["J1.1", "J2.1"], length: g.length.conductors.find((c) => c.name === "v12")!.length });
    expect(w[2]!.ends).toEqual(["J1.3", "J3.1"]);
  });
});

describe("the sheet", () => {
  it("draws each branch, dimensions it with its length, the faces and the wire list; DXF keeps the lines", () => {
    const r = renderHarness(node(), { route: Y, geometry: g, assemblyTitle: "Y harness demo", wiring: { connectors: CONNECTORS, wires: harnessWires(CONNECTORS, g.length.conductors), source: "test" } });
    expect(r.sheet).toEqual([420, 297]);
    expect(r.fits).toBe(true);
    expect(r.lines).toHaveLength(3);
    // On the sheet each branch is its length × the scale.
    for (const [i, b] of r.flat.branches.entries()) expect(polyLength(r.lines[i]!.pts)).toBeCloseTo(b.length * r.scale, 6);
    expect(r.dims.map((d) => [d.id, d.value])).toEqual(r.flat.branches.map((b) => [`L-${b.id}`, b.length]));
    const svg = drawingSvg(r);
    expect(svg).toContain("WIRE LIST");
    expect(svg).toContain("J1 face, 8 contacts");
    expect(svg).toContain("J3 face, 6 contacts");
    expect(svg).toContain(">J2.1<");
    expect(svg).toMatch(/Cut length [\d.]+ mm/);
    const dxf = readDxf(writeDxf(r));
    expect(dxf.entities.filter((e) => e.layer === "VISIBLE")).toHaveLength(3);
    expect(r.answer.wires).toHaveLength(8);
    expect(harnessWords(node(), r)).toMatch(/flattened harness of W1, A3, scale [\d:.]+, branches straightened; trunk J1→split [\d.]+ mm; .*wire list \(8\): v12 J1\.1–J2\.1/);
  });

  it("with no wiring read, the wire list says why", () => {
    const r = renderHarness(node("kept"), { route: Y, geometry: g, assemblyTitle: "Y harness demo", wiresMissing: "the zhinu-link add-on is off, so the cable cell's schematic wasn't read" });
    const svg = drawingSvg(r);
    expect(svg).toContain("Not read: the zhinu-link add-on is off");
    expect(r.answer.wires).toBeNull();
    expect(harnessWords(node("kept"), r)).toMatch(/turned as routed; .*no wire list \(the zhinu-link add-on is off/);
  });

  it("a v3 node reads as it was; a newer format than this one's is refused", () => {
    const v3 = migrateDrawing({ id: "d", kind: "drawing", schemaVersion: 3, title: "Box", item: "box", of: "3d", views: [{ id: "front", kind: "front" }], titleBlock: { title: "Box" } });
    expect(v3.schemaVersion).toBe(5);
    expect(v3.of).toBe("3d");
    expect(v3.harness).toBeUndefined();
    expect(node().harness).toEqual({ assembly: "asm", route: Y.id, angles: "straight" });
    expect(() => migrateDrawing({ ...v3, schemaVersion: 6 })).toThrow(/format v6; this Niulang reads up to v5/);
  });
});

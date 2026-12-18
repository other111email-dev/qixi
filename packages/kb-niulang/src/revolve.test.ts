/**
 * Revolve and groove (batch 19 item 2, Niulang D0143) through the session's commands: a turned shaft (a 5 × 40 mm
 * rectangle turned a full turn about the sketch's vertical axis) with an O-ring groove (1 mm deep, 2 mm wide), and a
 * half turn. Shell (item 3, D0144): a 40 × 30 × 20 box hollowed to a 2 mm wall with its top open. Volumes against
 * the formulas; loft (D0145): a ruled frustum against its formula, a rectangle-to-circle duct, a subtractive loft.
 * Patterns (D0146): a row of three holes, six holes round a disc, a mirrored boss. Sweep (D0147): a Ø4 rod along a
 * straight line, then along a line and a quarter bend (Pappus: area × path length). Draft (D0148): a block's four sides
 * at 5° from the bottom: a square frustum. Booleans between bodies (D0149): a pin subtracted from a block, then
 * intersected with it. Holes (D0150): two M3 clearance holes through a plate, then counterbored, then countersunk.
 * Not yet checked against FreeCAD headless (left in docs/batch-19.md).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NiulangSessionMethods } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
type P = [number, number];
const rect = (title: string, [x0, y0]: P, [x1, y1]: P, z = 0) => ({
  title,
  plane: { origin: [0, 0, z] as [number, number, number], normal: [0, 0, 1] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] },
  elements: [
    { id: "a", type: "line" as const, from: [x0, y0] as P, to: [x1, y0] as P },
    { id: "b", type: "line" as const, from: [x1, y0] as P, to: [x1, y1] as P },
    { id: "c", type: "line" as const, from: [x1, y1] as P, to: [x0, y1] as P },
    { id: "d", type: "line" as const, from: [x0, y1] as P, to: [x0, y0] as P },
  ],
});

describe("revolve and groove (FreeCAD PartDesign Revolution / Groove)", () => {
  let dir: string, url: string, http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-revolve-"));
    for (const [p, t] of Object.entries(newKbFiles("Revolve test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  }, 60_000);
  afterAll(() => {
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  it("a turned shaft with an O-ring groove: volumes as the formulas say; the groove's faces are named", async () => {
    const b = await join_(url, ben);
    const shaft = await b.call("niulang.feature.add", { item: "shaft", itemTitle: "Shaft", feature: { feature: "revolve", title: "Shaft", sketch: rect("Half section", [0, 0], [5, 40]), axis: { sketchAxis: "v" } } });
    expect(shaft.features.map((f) => f.status.status)).toEqual(["ok"]);
    expect(shaft.tree.result?.volume).toBeCloseTo(Math.PI * 25 * 40, 3);
    const g = await b.call("niulang.feature.add", { item: "shaft", feature: { feature: "groove", title: "O-ring groove", sketch: rect("Groove section", [4, 18], [5, 20]), axis: { sketchAxis: "v" } } });
    expect(g.features.map((f) => `${f.feature.title}:${f.status.status}`)).toEqual(["Shaft:ok", "O-ring groove:ok"]);
    expect(g.tree.result?.volume).toBeCloseTo(Math.PI * 25 * 40 - Math.PI * (25 - 16) * 2, 3);
    // The groove's floor is its sketch's line d (x = 4), named after it.
    expect(g.features[1]!.refs).toEqual(expect.arrayContaining(["ref-shaft-groove-1-side-d"]));
    expect(g.text).toMatch(/360° about the sketch's vertical axis/);
    b.close();
  }, 180_000);

  it("a half turn has start and end faces; symmetric splits it either side", async () => {
    const b = await join_(url, ben);
    const half = await b.call("niulang.feature.add", { item: "half", itemTitle: "Half", feature: { feature: "revolve", title: "Half", sketch: rect("Section", [2, 0], [6, 10]), axis: { sketchAxis: "v" }, angle: 180 } });
    expect(half.tree.result?.volume).toBeCloseTo((Math.PI * (36 - 4) * 10) / 2, 3);
    expect(half.features[0]!.refs).toEqual(expect.arrayContaining(["ref-half-revolve-1-start", "ref-half-revolve-1-end"]));
    const sym = await b.call("niulang.feature.edit", { feature: "half-revolve-1", set: { sideType: "symmetric", angle: 90 } });
    expect(sym.tree.result?.volume).toBeCloseTo((Math.PI * (36 - 4) * 10) / 4, 3);
    b.close();
  }, 180_000);

  it("shell: a box hollowed to a 2 mm wall, top open; a wall too thick fails in words and the box stays", async () => {
    const b = await join_(url, ben);
    await b.call("niulang.feature.add", { item: "box", itemTitle: "Box", feature: { feature: "pad", title: "Block", sketch: rect("Footprint", [-20, -15], [20, 15]), length: 20 } });
    const sh = await b.call("niulang.feature.add", { item: "box", feature: { feature: "shell", title: "Hollow", faces: ["ref-box-pad-1-end"], thickness: 2 } });
    expect(sh.features.map((f) => `${f.feature.title}:${f.status.status}`)).toEqual(["Block:ok", "Hollow:ok"]);
    expect(sh.tree.result?.volume).toBeCloseTo(40 * 30 * 20 - 36 * 26 * 18, 2);
    expect(sh.text).toMatch(/2 mm wall inward, 1 face open/);
    // The inside faces are named after the faces they came from (D0144): the inside of side a, the inside floor.
    expect(sh.features[1]!.refs).toEqual(expect.arrayContaining(["ref-box-shell-1-in-box-pad-1-side-a", "ref-box-shell-1-in-box-pad-1-start"]));
    const bad = await b.call("niulang.feature.edit", { feature: "box-shell-1", set: { thickness: 20 } });
    const st = bad.features.find((f) => f.feature.id === "box-shell-1")!.status;
    expect(st.status).toBe("failed");
    expect(st.error).toMatch(/Shell failed: a 20 mm wall doesn't fit/);
    expect(bad.tree.result?.volume).toBeCloseTo(40 * 30 * 20, 2);
    b.close();
  }, 180_000);

  it("loft: a ruled frustum is the formula's volume; a rectangle-to-circle duct builds; a subtractive loft cuts", async () => {
    const b = await join_(url, ben);
    const fr = await b.call("niulang.feature.add", { item: "frustum", itemTitle: "Frustum", feature: { feature: "loft", title: "Frustum", sections: [rect("Bottom", [-10, -10], [10, 10]), rect("Top", [-5, -5], [5, 5], 30)], ruled: true } });
    expect(fr.features.map((f) => f.status.status)).toEqual(["ok"]);
    expect(fr.tree.result?.volume).toBeCloseTo((30 / 3) * (400 + 100 + Math.sqrt(400 * 100)), 2); // h/3 (A1 + A2 + √(A1A2))
    expect(fr.features[0]!.refs).toEqual(expect.arrayContaining(["ref-frustum-loft-1-start", "ref-frustum-loft-1-end", "ref-frustum-loft-1-side-a"]));
    const circle = { title: "Round end", plane: { origin: [0, 0, 30] as [number, number, number], normal: [0, 0, 1] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] }, elements: [{ id: "o", type: "circle" as const, center: [0, 0] as P, radius: 6 }] };
    const duct = await b.call("niulang.feature.add", { item: "duct", itemTitle: "Duct", feature: { feature: "loft", title: "Duct", sections: [rect("Square end", [-10, -5], [10, 5]), circle] } });
    expect(duct.features.map((f) => f.status.status)).toEqual(["ok"]);
    const v = duct.tree.result!.volume!;
    expect(v).toBeGreaterThan(Math.PI * 36 * 30 * 0.9);
    expect(v).toBeLessThan(200 * 30);
    // A subtractive loft through a block: the block loses about the frustum's volume.
    await b.call("niulang.feature.add", { item: "cut", itemTitle: "Cut", feature: { feature: "pad", title: "Block", sketch: rect("Footprint", [-20, -20], [20, 20]), length: 40 } });
    const cut = await b.call("niulang.feature.add", { item: "cut", feature: { feature: "loft", title: "Tapered pocket", sections: [rect("Low", [-10, -10], [10, 10], 10), rect("High", [-5, -5], [5, 5], 40)], ruled: true, subtractive: true } });
    expect(cut.tree.result?.volume).toBeCloseTo(40 * 40 * 40 - (30 / 3) * (400 + 100 + 200), 2);
    b.close();
  }, 180_000);

  it("patterns: a row of 3 holes, 6 holes round a disc, a mirrored boss; volumes as counted", async () => {
    const b = await join_(url, ben);
    const xy = (z: number) => ({ origin: [0, 0, z] as [number, number, number], normal: [0, 0, 1] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] });
    const circ = (title: string, c: P, r: number, z: number) => ({ title, plane: xy(z), elements: [{ id: "o", type: "circle" as const, center: c, radius: r }] });
    // A row: plate 60 × 40 × 5, one Ø4 hole at x = −20, three along x over 40 mm.
    await b.call("niulang.feature.add", { item: "row", itemTitle: "Row", feature: { feature: "pad", title: "Plate", sketch: rect("Plate", [-30, -20], [30, 20]), length: 5 } });
    await b.call("niulang.feature.add", { item: "row", feature: { feature: "pocket", title: "Hole", sketch: circ("Hole", [-20, 0], 2, 5), type: "through-all" } });
    const row = await b.call("niulang.feature.add", { item: "row", feature: { feature: "pattern", title: "Three holes", pattern: "linear", features: ["row-pocket-1"], occurrences: 3, direction: [1, 0, 0], length: 40 } });
    expect(row.features.map((f) => f.status.status)).toEqual(["ok", "ok", "ok"]);
    expect(row.tree.result?.volume).toBeCloseTo(60 * 40 * 5 - 3 * Math.PI * 4 * 5, 2);
    // Each copy's hole wall is named after the original's (D0146): copies 2 and 3.
    expect(row.features[2]!.refs).toEqual(expect.arrayContaining(["ref-row-pattern-1-2-row-pocket-1-side-o", "ref-row-pattern-1-3-row-pocket-1-side-o"]));
    // Edited (the build resumes from its cache before the patterned hole, so the hole's solid is there again): four holes.
    const four = await b.call("niulang.feature.edit", { feature: "row-pattern-1", set: { occurrences: 4 } });
    expect(four.tree.result?.volume).toBeCloseTo(60 * 40 * 5 - 4 * Math.PI * 4 * 5, 2);
    // Round: a Ø60 disc 5 thick, one Ø6 hole at r = 20, six round the z axis.
    await b.call("niulang.feature.add", { item: "disc", itemTitle: "Disc", feature: { feature: "pad", title: "Disc", sketch: circ("Disc", [0, 0], 30, 0), length: 5 } });
    await b.call("niulang.feature.add", { item: "disc", feature: { feature: "pocket", title: "Hole", sketch: circ("Hole", [20, 0], 3, 5), type: "through-all" } });
    const disc = await b.call("niulang.feature.add", { item: "disc", feature: { feature: "pattern", title: "Six holes", pattern: "polar", features: ["disc-pocket-1"], occurrences: 6, axis: { origin: [0, 0, 0], dir: [0, 0, 1] } } });
    expect(disc.tree.result?.volume).toBeCloseTo(Math.PI * 900 * 5 - 6 * Math.PI * 9 * 5, 2);
    // Mirror: a Ø6 × 5 boss at (10, 10) on a plate, mirrored across x = 0.
    await b.call("niulang.feature.add", { item: "mir", itemTitle: "Mirror", feature: { feature: "pad", title: "Plate", sketch: rect("Plate", [-30, -20], [30, 20]), length: 5 } });
    await b.call("niulang.feature.add", { item: "mir", feature: { feature: "pad", title: "Boss", sketch: circ("Boss", [10, 10], 3, 5), length: 5 } });
    const mir = await b.call("niulang.feature.add", { item: "mir", feature: { feature: "pattern", title: "Mirrored boss", pattern: "mirror", features: ["mir-pad-2"], plane: { origin: [0, 0, 0], normal: [1, 0, 0] } } });
    expect(mir.tree.result?.volume).toBeCloseTo(60 * 40 * 5 + 2 * Math.PI * 9 * 5, 2);
    expect(mir.text).toMatch(/mirror of mir-pad-2/);
    b.close();
  }, 180_000);

  it("sweep: a Ø4 circle along a 30 mm line, then along a line and a quarter bend: area × path length", async () => {
    const b = await join_(url, ben);
    const xy = { origin: [0, 0, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] };
    // The path drawn in the XZ plane (normal +y, x along x: its v axis points down −z, planeFrame), so v = −z.
    const xz = { origin: [0, 0, 0] as [number, number, number], normal: [0, 1, 0] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] };
    const profile = { title: "Rod section", plane: xy, elements: [{ id: "o", type: "circle" as const, center: [0, 0] as P, radius: 2 }] };
    const straight = { title: "Straight", plane: xz, elements: [{ id: "l", type: "line" as const, from: [0, 0] as P, to: [0, -30] as P }] };
    const rod = await b.call("niulang.feature.add", { item: "rod", itemTitle: "Rod", feature: { feature: "sweep", title: "Rod", profile, path: straight } });
    expect(rod.features.map((f) => f.status.status)).toEqual(["ok"]);
    expect(rod.tree.result?.volume).toBeCloseTo(Math.PI * 4 * 30, 2);
    expect(rod.features[0]!.refs).toEqual(expect.arrayContaining(["ref-rod-sweep-1-start", "ref-rod-sweep-1-end", "ref-rod-sweep-1-side-o"]));
    const bent = { title: "Bent", plane: xz, elements: [{ id: "l", type: "line" as const, from: [0, 0] as P, to: [0, -20] as P }, { id: "a", type: "arc" as const, from: [0, -20] as P, to: [10, -30] as P, center: [10, -20] as P, ccw: true }] };
    const pipe = await b.call("niulang.feature.add", { item: "pipe", itemTitle: "Pipe", feature: { feature: "sweep", title: "Bent rod", profile, path: bent } });
    expect(pipe.features.map((f) => f.status.status)).toEqual(["ok"]);
    expect(pipe.tree.result?.volume).toBeCloseTo(Math.PI * 4 * (20 + (Math.PI * 10) / 2), 1);
    b.close();
  }, 180_000);

  it("draft: a 20 × 20 × 10 block's four sides at 5° from its bottom taper in going up: a square frustum", async () => {
    const b = await join_(url, ben);
    await b.call("niulang.feature.add", { item: "cup", itemTitle: "Cup", feature: { feature: "pad", title: "Block", sketch: rect("Footprint", [-10, -10], [10, 10]), length: 10 } });
    const dr = await b.call("niulang.feature.add", { item: "cup", feature: { feature: "draft", title: "Draft", faces: ["a", "b", "c", "d"].map((x) => `ref-cup-pad-1-side-${x}`), angle: 5, neutral: { origin: [0, 0, 0], normal: [0, 0, 1] } } });
    expect(dr.features.map((f) => f.status.status)).toEqual(["ok", "ok"]);
    const top = 20 - 2 * 10 * Math.tan((5 * Math.PI) / 180);
    expect(dr.tree.result?.volume).toBeCloseTo((10 / 3) * (400 + top * top + 20 * top), 1);
    b.close();
  }, 180_000);

  it("boolean with another body: a Ø6 pin subtracted from a block, then (edited) intersected with it", async () => {
    const b = await join_(url, ben);
    const circ = { title: "Pin", plane: { origin: [0, 0, -10] as [number, number, number], normal: [0, 0, 1] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] }, elements: [{ id: "o", type: "circle" as const, center: [0, 0] as P, radius: 3 }] };
    await b.call("niulang.feature.add", { item: "pin", itemTitle: "Pin", feature: { feature: "pad", title: "Pin", sketch: circ, length: 30 } });
    await b.call("niulang.feature.add", { item: "blk", itemTitle: "Block", feature: { feature: "pad", title: "Block", sketch: rect("Footprint", [-10, -10], [10, 10]), length: 10 } });
    const sub = await b.call("niulang.feature.add", { item: "blk", feature: { feature: "boolean", title: "Pin hole", operation: "subtract", bodies: ["pin-body"] } });
    expect(sub.features.map((f) => f.status.status)).toEqual(["ok", "ok"]);
    expect(sub.tree.result?.volume).toBeCloseTo(4000 - Math.PI * 9 * 10, 2);
    const common = await b.call("niulang.feature.edit", { feature: "blk-boolean-1", set: { operation: "intersect" } });
    expect(common.tree.result?.volume).toBeCloseTo(Math.PI * 9 * 10, 2);
    b.close();
  }, 180_000);

  it("holes: two M3 clearance holes (ISO 273 Ø3.4) through a 5 mm plate, then counterbored, then countersunk", async () => {
    const b = await join_(url, ben);
    await b.call("niulang.feature.add", { item: "holes", itemTitle: "Holes", feature: { feature: "pad", title: "Plate", sketch: rect("Plate", [-30, -20], [30, 20]), length: 5 } });
    const pts = { title: "Hole centres", plane: { origin: [0, 0, 5] as [number, number, number], normal: [0, 0, 1] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] }, elements: [{ id: "p1", type: "point" as const, at: [-20, 0] as P }, { id: "p2", type: "point" as const, at: [20, 0] as P }] };
    const plate = 60 * 40 * 5, r = 1.7;
    const h = await b.call("niulang.feature.add", { item: "holes", feature: { feature: "hole", title: "M3 holes", sketch: pts, size: "M3" } });

    expect(h.features.map((f) => f.status.status)).toEqual(["ok", "ok"]);
    expect(h.tree.result?.volume).toBeCloseTo(plate - 2 * Math.PI * r * r * 5, 2);
    expect(h.text).toMatch(/M3 clearance \(normal\), through all/);
    // Each hole's wall is named, an axis of radius 1.7 (D0150): what a screw mates to.
    expect(h.features[1]!.refs).toEqual(expect.arrayContaining(["ref-holes-hole-1-1-wall", "ref-holes-hole-1-2-wall"]));
    // Counterbored for an ISO 4762 head: Ø6.5 × (k 3 + 0.4).
    const cb = await b.call("niulang.feature.edit", { feature: "holes-hole-1", set: { hole: "counterbore" } });
    expect(cb.tree.result?.volume).toBeCloseTo(plate - 2 * (Math.PI * r * r * (5 - 3.4) + Math.PI * 3.25 * 3.25 * 3.4), 2);
    // Countersunk 90° to Ø6.6: a cone from r 3.3 down to the hole's r over 1.6 mm, on top of the hole.
    const cs = await b.call("niulang.feature.edit", { feature: "holes-hole-1", set: { hole: "countersink" } });
    const ch = 3.3 - r, cone = (Math.PI * ch / 3) * (3.3 * 3.3 + 3.3 * r + r * r);
    expect(cs.tree.result?.volume).toBeCloseTo(plate - 2 * (cone + Math.PI * r * r * (5 - ch)), 2);
    b.close();
  }, 180_000);

  it("sweep along a helix: a 10-turn spring of Ø1 wire, radius 5, pitch 3 (area × path length, within 2 %)", async () => {
    const b = await join_(url, ben);
    // The wire's section at the helix's start (5, 0, 0), across its path (which runs mostly along +y there).
    const section = { title: "Wire", plane: { origin: [0, 0, 0] as [number, number, number], normal: [0, 1, 0] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] }, elements: [{ id: "o", type: "circle" as const, center: [5, 0] as P, radius: 0.5 }] };
    const sp = await b.call("niulang.feature.add", { item: "spring", itemTitle: "Spring", feature: { feature: "sweep", title: "Spring", profile: section, helix: { pitch: 3, height: 30, radius: 5 } } });
    expect(sp.features.map((f) => `${f.status.status}${f.status.error ? `: ${f.status.error}` : ""}`)).toEqual(["ok"]);
    const len = 10 * Math.hypot(2 * Math.PI * 5, 3);
    expect(sp.tree.result!.volume! / (Math.PI * 0.25 * len)).toBeGreaterThan(0.98);
    expect(sp.tree.result!.volume! / (Math.PI * 0.25 * len)).toBeLessThan(1.02);
    expect(sp.text).toMatch(/right-hand helix, pitch 3 mm, 30 mm tall \(10 turns\)/);
    b.close();
  }, 180_000);

  it("opening an item says how long it took and whether the knowledge base was kept (batch 19 item 8)", async () => {
    const b = await join_(url, ben);
    const first = await b.call("niulang.item.get", { item: "shaft" });
    expect(first.timings?.ms).toBeGreaterThanOrEqual(0);
    const again = await b.call("niulang.item.get", { item: "shaft" });
    expect(again.timings).toMatchObject({ kb: "kept" });
    b.close();
  }, 60_000);

  it("a sketch on a datum plane 30° from XY and 10 mm out: padded 5 mm, its end face where the turned plane says (D0151)", async () => {
    const b = await join_(url, ben);
    const sq = [[-5, -5], [5, -5], [5, 5], [-5, 5]] as P[];
    const ops = sq.map((p, i) => ({ op: "add", element: { id: `e${i}`, type: "line", from: p, to: sq[(i + 1) % 4]! } }));
    const e = await b.call("niulang.sketch.edit", { sketch: "tilt-sk", item: "tilt", itemTitle: "Tilted", title: "On a 30° datum", support: { kind: "datum", plane: "XY", angle: 30, about: "x", offset: 10 }, ops, fullyConstrain: false } as never) as { sketch: { plane: { normal: number[]; origin: number[] } } };
    const n = [0, -0.5, Math.sqrt(3) / 2];
    e.sketch.plane.normal.forEach((x, i) => expect(x).toBeCloseTo(n[i]!, 9));
    const pad = await b.call("niulang.feature.add", { item: "tilt", feature: { feature: "pad", title: "Block", sketch: "tilt-sk", length: 5 } });
    expect(pad.tree.result?.volume).toBeCloseTo(500, 6);
    const view = await b.call("niulang.item.get", { item: "tilt" });
    const end = view.bodies[0]!.refs.find((r) => r.id === "ref-tilt-pad-1-end")!;
    expect(end.geometry.type).toBe("plane");
    const g = end.geometry as { origin: number[]; normal: number[] };
    g.normal.forEach((x, i) => expect(x).toBeCloseTo(n[i]!, 6));
    // 10 + 5 mm out along the turned normal from the origin.
    g.origin.forEach((x, i) => expect(x).toBeCloseTo(15 * n[i]!, 6));
    b.close();
  }, 120_000);

  it("datum axes (D0152): a revolve about an axis through two points; six holes round a centre hole's axis, by its ref", async () => {
    const b = await join_(url, ben);
    const r = await b.call("niulang.feature.add", { item: "ax-shaft", itemTitle: "Shaft on points", feature: { feature: "revolve", title: "Shaft", sketch: rect("Half section", [0, 0], [5, 40]), axis: { points: [[0, 0, 0], [0, 1, 0]] } } });
    expect(r.tree.result?.volume).toBeCloseTo(Math.PI * 25 * 40, 3);
    const xy = (z: number) => ({ origin: [0, 0, z] as [number, number, number], normal: [0, 0, 1] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] });
    const circ = (title: string, c: P, rr: number, z: number) => ({ title, plane: xy(z), elements: [{ id: "o", type: "circle" as const, center: c, radius: rr }] });
    await b.call("niulang.feature.add", { item: "ax", itemTitle: "Disc", feature: { feature: "pad", title: "Disc", sketch: circ("Disc", [0, 0], 30, 0), length: 5 } });
    await b.call("niulang.feature.add", { item: "ax", feature: { feature: "pocket", title: "Centre hole", sketch: circ("Centre", [0, 0], 5, 5), type: "through-all" } });
    await b.call("niulang.feature.add", { item: "ax", feature: { feature: "pocket", title: "Hole", sketch: circ("Hole", [20, 0], 3, 5), type: "through-all" } });
    const p = await b.call("niulang.feature.add", { item: "ax", feature: { feature: "pattern", title: "Six round the centre", pattern: "polar", features: ["ax-pocket-2"], occurrences: 6, axisRef: "ref-ax-pocket-1-side-o" } });
    expect(p.features.map((f) => f.status.status)).toEqual(["ok", "ok", "ok", "ok"]);
    expect(p.tree.result?.volume).toBeCloseTo(Math.PI * 900 * 5 - Math.PI * 25 * 5 - 6 * Math.PI * 9 * 5, 2);
    b.close();
  }, 180_000);

  it("splines (D0153): an arch (a line closed by a spline) padded 5 mm, its curved face named; a rod swept along a spline", async () => {
    const b = await join_(url, ben);
    const xy = { origin: [0, 0, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] };
    const arch = { title: "Arch", plane: xy, elements: [{ id: "base", type: "line" as const, from: [10, 0] as P, to: [-10, 0] as P }, { id: "curve", type: "spline" as const, from: [-10, 0] as P, poles: [[-5, 8], [5, 8]] as P[], to: [10, 0] as P }] };
    const pad = await b.call("niulang.feature.add", { item: "arch", itemTitle: "Arch", feature: { feature: "pad", title: "Arch", sketch: arch, length: 5 } });
    expect(pad.features.map((f) => `${f.status.status}${f.status.error ? ` ${f.status.error}` : ""}`)).toEqual(["ok"]);
    expect(pad.tree.result?.volume).toBeCloseTo(84 * 5, 6); // ∫y dx of the Bézier = 84 mm² (spline.test.ts)
    expect(pad.features[0]!.refs).toEqual(expect.arrayContaining(["ref-arch-pad-1-side-curve", "ref-arch-pad-1-side-base"]));
    // A Ø2 rod along an S-shaped spline in the XZ plane, starting up the z axis from the origin.
    const xz = { origin: [0, 0, 0] as [number, number, number], normal: [0, 1, 0] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] };
    const path = { title: "S path", plane: xz, elements: [{ id: "s", type: "spline" as const, from: [0, 0] as P, poles: [[0, -10], [10, -10], [10, -20]] as P[], to: [10, -30] as P }] };
    const rod = await b.call("niulang.feature.add", { item: "srod", itemTitle: "S rod", feature: { feature: "sweep", title: "Rod", profile: { title: "Section", plane: xy, elements: [{ id: "o", type: "circle" as const, center: [0, 0] as P, radius: 1 }] }, path } });
    expect(rod.features.map((f) => `${f.status.status}${f.status.error ? ` ${f.status.error}` : ""}`)).toEqual(["ok"]);
    const { splineMeasure } = await import("@niulang/core");
    const len = splineMeasure(path.elements[0]!).length;
    expect(rod.tree.result!.volume! / (Math.PI * len)).toBeGreaterThan(0.99);
    expect(rod.tree.result!.volume! / (Math.PI * len)).toBeLessThan(1.01);
    b.close();
  }, 180_000);
});

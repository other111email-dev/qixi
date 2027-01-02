import { describe, expect, it } from "vitest";
import { applyLayoutCommand, type LayoutCommand, validateLayout } from "./commands.ts";
import { decodeReal8, encodeReal8, readGds, writeGds } from "./gds.ts";
import { arcCircle, flattenArc, instanceXform, inverseXform } from "./geometry.ts";
import { Layout, migrateLayout, type NmPoint } from "./model.ts";
import { gf180DemoLayout } from "./sample-cells.ts";
import { GF180MCU, JLC_2LAYER, TECHNOLOGIES } from "./tech.ts";

const prov = { by: "test", origin: "ai" as const, at: "2026-11-26T00:00:00Z" };

describe("layout database model (D0247)", () => {
  it("technology files parse and name every rule's layer", () => {
    for (const t of TECHNOLOGIES) {
      expect(t.layers.length).toBeGreaterThan(5);
      const ids = new Set(t.layers.map((l) => l.id));
      expect(ids.size).toBe(t.layers.length);
      for (const r of t.rules) if (r.layer && !r.layer.includes("*") && r.layer !== "npth" && r.layer !== "pth" && r.layer !== "inner" && r.layer !== "outer") expect(ids.has(r.layer), r.id).toBe(true);
    }
    expect(JLC_2LAYER.layers.filter((l) => l.role === "conductor").map((l) => l.id)).toEqual(["F.Cu", "B.Cu"]);
    expect(JLC_2LAYER.rules.find((r) => r.id === "track-width")!.min).toBe(100_000);
    expect(GF180MCU.layers.find((l) => l.id === "Metal1")!.gds).toEqual({ layer: 34, datatype: 0 });
  });

  it("is versioned: v11 reads, v1 to v10 are migrated, anything else is refused (D0013)", () => {
    const db = gf180DemoLayout();
    expect(db.layoutSchemaVersion).toBe(11);
    expect(migrateLayout(JSON.parse(JSON.stringify(db)))).toEqual(db);
    expect(migrateLayout({ ...JSON.parse(JSON.stringify(db)), layoutSchemaVersion: 2 })).toEqual(db);
    expect(migrateLayout({ ...JSON.parse(JSON.stringify(db)), layoutSchemaVersion: 3 })).toEqual(db);
    expect(migrateLayout({ ...JSON.parse(JSON.stringify(db)), layoutSchemaVersion: 4 })).toEqual(db);
    expect(() => migrateLayout({ ...db, layoutSchemaVersion: 12 })).toThrow(/reads 1 to 11/);
    expect(migrateLayout({ ...JSON.parse(JSON.stringify(db)), layoutSchemaVersion: 10 })).toEqual(db);
    expect(migrateLayout({ ...JSON.parse(JSON.stringify(db)), layoutSchemaVersion: 7 })).toEqual(db);
    expect(migrateLayout({ ...JSON.parse(JSON.stringify(db)), layoutSchemaVersion: 8 })).toEqual(db);
    expect(migrateLayout({ ...JSON.parse(JSON.stringify(db)), layoutSchemaVersion: 5 })).toEqual(db);
    expect(migrateLayout({ ...JSON.parse(JSON.stringify(db)), layoutSchemaVersion: 6 })).toEqual(db);
    expect(() => Layout.parse({ ...db, top: undefined })).toThrow();
  });

  it("migrates a v1 zone (one layer, fill only) to a v2 zone with the same fill and no settings (D0271)", () => {
    const sq = [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }];
    const v1 = {
      layoutSchemaVersion: 1,
      technology: JLC_2LAYER,
      top: "board",
      cells: [{ name: "board", shapes: [], instances: [], zones: [{ layer: "F.Cu", net: "GND", polygons: [sq, sq] }] }],
      source: { format: "kicad_pcb", files: ["x.kicad_pcb"] },
      warnings: [],
    };
    const db = migrateLayout(v1);
    expect(db.layoutSchemaVersion).toBe(11);
    expect(db.cells[0]!.zones).toEqual([{ net: "GND", layers: ["F.Cu"], fills: [{ layer: "F.Cu", points: sq }, { layer: "F.Cu", points: sq }] }]);
  });

  it("keeps integer nanometres", () => {
    const db = gf180DemoLayout();
    const bad = { ...db, cells: [{ name: "x", shapes: [{ layer: "Metal1", purpose: "drawing", geom: { type: "circle", center: { x: 0.5, y: 0 }, radius: 10, width: 0, filled: true } }], instances: [] }] };
    expect(() => Layout.parse(bad)).toThrow();
  });
});

describe("geometry", () => {
  it("instance transform and its inverse agree, mirror first then rotate", () => {
    const inst = { at: { x: 1000, y: -500 }, rotation: 90, mirror: true, mag: 1 };
    const t = instanceXform(inst), inv = inverseXform(inst);
    // (10, 20) → mirror (10, −20) → rotate 90° as KiCad's RotatePoint (x' = y, y' = −x) → (−20, −10) → + at.
    expect(t({ x: 10, y: 20 })).toEqual({ x: 980, y: -510 });
    for (const p of [{ x: 0, y: 0 }, { x: 123, y: -77 }, { x: 5000, y: 1 }]) expect(inv(t(p))).toEqual(p);
  });

  it("flattens an arc within the tolerance, keeping its ends", () => {
    const start = { x: 1_000_000, y: 0 }, mid = { x: 707_107, y: 707_107 }, end = { x: 0, y: 1_000_000 };
    const pts = flattenArc(start, mid, end, 5000);
    expect(pts[0]).toEqual(start);
    expect(pts.at(-1)).toEqual(end);
    const c = arcCircle(start, mid, end)!;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!, b = pts[i]!;
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      expect(c.r - Math.hypot(m.x - c.cx, m.y - c.cy)).toBeLessThanOrEqual(5000 + 2);
    }
    // Quarter circle, r = 1 mm, 5 µm: n = ⌈(π/2) / (2·acos(1 − 0.005))⌉ = 8.
    expect(pts.length).toBe(9);
    // Passes through the mid point's side: every point is in the first quadrant.
    expect(pts.every((p: NmPoint) => p.x >= 0 && p.y >= 0)).toBe(true);
  });
});

describe("layout commands (D0004)", () => {
  it("every command's inverse gives the database back", () => {
    let db = gf180DemoLayout();
    const before = JSON.parse(JSON.stringify(db)) as typeof db;
    const cmds: LayoutCommand[] = [
      { op: "add_shape", cell: "gf180_demo", shape: { layer: "Metal1", purpose: "drawing", geom: { type: "circle", center: { x: 0, y: 0 }, radius: 500, width: 0, filled: true } } },
      { op: "move_instance", cell: "gf180_demo", name: "M2", at: { x: 7000, y: 100 }, rotation: 180 },
      { op: "remove_instance", cell: "gf180_demo", name: "M3" },
      { op: "set_shape", cell: "nmos_demo", id: "s1", layer: "Poly2" },
      { op: "add_cell", cell: { name: "empty", shapes: [], instances: [] } },
    ];
    const undo: LayoutCommand[] = [];
    for (const c of cmds) {
      const r = applyLayoutCommand(db, c, prov);
      expect(r.provenance).toEqual(prov);
      db = r.db;
      undo.unshift(r.inverse);
    }
    expect(db).not.toEqual(before);
    for (const c of undo) db = applyLayoutCommand(db, c, prov).db;
    expect(db).toEqual(before);
    expect(validateLayout(db)).toEqual([]);
  });

  it("refuses what doesn't fit, never guessing", () => {
    const db = gf180DemoLayout();
    expect(() => applyLayoutCommand(db, { op: "place_instance", cell: "nmos_demo", instance: { name: "loop", cell: "gf180_demo", at: { x: 0, y: 0 }, rotation: 0, mirror: false, mag: 1 } }, prov)).toThrow(/contain itself/);
    expect(() => applyLayoutCommand(db, { op: "add_shape", cell: "nmos_demo", shape: { layer: "F.Cu", purpose: "drawing", geom: { type: "circle", center: { x: 0, y: 0 }, radius: 1, width: 0, filled: true } } }, prov)).toThrow(/F\.Cu/);
    expect(() => applyLayoutCommand(db, { op: "remove_cell", name: "nmos_demo" }, prov)).toThrow(/placed in gf180_demo/);
    expect(() => applyLayoutCommand(db, { op: "move_instance", cell: "gf180_demo", name: "M9", at: { x: 0, y: 0 } }, prov)).toThrow(/No instance/);
  });
});

describe("GDS (D0249)", () => {
  it("8-byte reals round-trip", () => {
    for (const v of [1e-3, 1e-9, 1, 0.5, 90, -270, 3.5, 1234.5678, 1e-12]) expect(decodeReal8(encodeReal8(v))).toBeCloseTo(v, 12 - Math.max(0, Math.log10(Math.abs(v))));
    // UNITS 1e-3: the bytes every GDS writer uses (0x3E 0x41 0x89 0x37 0x4B 0xC6 0xA7 0xF0).
    expect([...encodeReal8(1e-3)]).toEqual([0x3e, 0x41, 0x89, 0x37, 0x4b, 0xc6, 0xa7, 0xf0]);
  });

  it("writes and reads back the GF180 demo cell: same cells, layers, shapes and hierarchy", () => {
    const db = gf180DemoLayout();
    const { bytes, warnings } = writeGds(db);
    expect(warnings).toEqual(["Nets on shapes aren't written to GDS (it has no nets)"]);
    expect(writeGds(db).bytes).toEqual(bytes); // deterministic
    const back = readGds(bytes, { technology: GF180MCU, fileName: "demo.gds" });
    expect(back.warnings).toEqual([]);
    expect(back.top).toBe("gf180_demo");
    expect(back.cells.map((c) => c.name).sort()).toEqual(["contact", "gf180_demo", "nmos_demo"]);
    for (const c of db.cells) {
      const b = back.cells.find((x) => x.name === c.name)!;
      expect(b.instances).toEqual(c.instances);
      expect(b.shapes.length).toBe(c.shapes.length);
      c.shapes.forEach((s, i) => {
        const g = b.shapes[i]!;
        expect(g.layer).toBe(s.layer);
        if (s.geom.type === "arc") {
          // Arcs come back as paths: same ends, round, within the tolerance.
          expect(g.geom.type).toBe("path");
          if (g.geom.type === "path") {
            expect(g.geom.points[0]).toEqual(s.geom.start);
            expect(g.geom.points.at(-1)).toEqual(s.geom.end);
            expect(g.geom.ends).toBe("round");
          }
        } else expect(g.geom).toEqual(s.geom);
      });
    }
  });

  it("names unknown layers instead of dropping them", () => {
    const db = gf180DemoLayout();
    const back = readGds(writeGds(db).bytes);
    expect(back.technology.layers.map((l) => l.id)).toContain("L34/0");
    expect(back.cells.find((c) => c.name === "contact")!.shapes[0]!.layer).toBe("L33/0");
  });
});

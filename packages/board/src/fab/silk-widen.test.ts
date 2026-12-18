/** G48 (dry run 2, D0409): silk below the technology's minimum widened for the fab, the layout unchanged. */
import { describe, expect, it } from "vitest";
import { JLC_2LAYER } from "../layout/tech.ts";
import { LAYOUT_SCHEMA_VERSION, type Layout } from "../layout/model.ts";
import { silkMinWidth, widenSilk } from "./silk-widen.ts";
import { parseGerber } from "./gerber.ts";
import { writeFabFiles } from "./write.ts";

const mm = (v: number) => Math.round(v * 1e6);
const P = (x: number, y: number) => ({ x: mm(x), y: mm(y) });

const db = (): Layout => ({
  layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
  technology: JLC_2LAYER,
  top: "board",
  cells: [
    {
      name: "LED_0603", instances: [], pads: [],
      shapes: [
        { layer: "F.SilkS", purpose: "drawing", geom: { type: "path", points: [P(-1, -0.5), P(1, -0.5)], width: mm(0.12), ends: "round" } },
        { layer: "F.SilkS", purpose: "drawing", geom: { type: "circle", center: P(-1.2, 0), radius: mm(0.1), width: 0, filled: true } },
        { layer: "F.Fab", purpose: "drawing", geom: { type: "path", points: [P(-1, 0), P(1, 0)], width: mm(0.1), ends: "round" } },
      ],
    },
    {
      name: "board", vias: [],
      shapes: [
        { layer: "Edge.Cuts", purpose: "outline", geom: { type: "polygon", points: [P(0, 0), P(10, 0), P(10, 10), P(0, 10)], width: mm(0.05), filled: false } },
        { layer: "B.SilkS", purpose: "drawing", geom: { type: "polygon", points: [P(1, 1), P(2, 1), P(2, 2)], width: mm(0.2), filled: false } },
      ],
      instances: [{ name: "D1", cell: "LED_0603", at: P(5, 5), rotation: 0, mirror: false, mag: 1, pcb: { side: "top", value: "", nets: [], labels: [], models: [], dnp: false, testPoint: false } }],
    },
  ],
  source: { format: "zhinu", files: [] },
  warnings: [],
});

describe("silk widened on fab export (G48)", () => {
  it("JLC's 0.15 mm: the 0.12 mm footprint line goes to 0.15, filled dots, fab layer and wide lines stay", () => {
    expect(silkMinWidth(JLC_2LAYER)).toBe(mm(0.15));
    const before = db();
    const r = widenSilk(before);
    expect(r).toMatchObject({ count: 1, owners: ["LED_0603"], min: mm(0.15) });
    const led = r.db.cells.find((c) => c.name === "LED_0603")!;
    expect(led.shapes.map((s) => ("width" in s.geom ? s.geom.width : undefined))).toEqual([mm(0.15), 0, mm(0.1)]);
    // The person's layout is unchanged.
    expect(before.cells[0]!.shapes[0]!.geom).toMatchObject({ width: mm(0.12) });
    // The Gerber has the 0.15 mm aperture, not 0.12.
    const gbr = writeFabFiles(r.db, { name: "t", date: "2026-12-01T00:00:00Z", layers: ["F.Silkscreen"] }).files.find((f) => /F_Silkscreen/.test(f.name))!;
    expect(gbr.text).toMatch(/%ADD\d+C,0\.150000\*%/);
    expect(gbr.text).not.toMatch(/C,0\.120000/);
  });

  it("silk texts whose pen is under the minimum are counted and drawn at the minimum (D0417); the layout keeps its texts", () => {
    const d = db();
    const board = d.cells.find((c) => c.name === "board")!;
    // A 0.8 mm reference with no thickness: KiCad's pen is 0.8 / 8 = 0.1 mm, under JLC's 0.15. A 1 mm one at 0.15 is fine.
    board.instances[0]!.pcb!.labels = [{ layer: "F.SilkS", purpose: "label", geom: { type: "text", at: P(5, 4), text: "D1", size: mm(0.8), rotation: 0, mirrored: false } }];
    board.shapes.push({ layer: "F.SilkS", purpose: "drawing", geom: { type: "text", at: P(2, 8), text: "REV A", size: mm(1), rotation: 0, mirrored: false, thickness: mm(0.15) } });
    const r = widenSilk(d);
    expect(r.texts).toBe(1);
    expect(r.db.cells.find((c) => c.name === "board")!.instances[0]!.pcb!.labels[0]!.geom).toMatchObject({ size: mm(0.8) });
    const gbr = writeFabFiles(r.db, { name: "t", layers: ["F.Silkscreen"], silkMinPen: r.min! / 1e6 }).files[0]!;
    expect(gbr.text).toMatch(/%ADD\d+C,0\.150000\*%/);
    // No straight stroke under 0.15 (the 0.1 mm aperture left is the filled dot's two arcs).
    const g = parseGerber(gbr.text!);
    expect(g.objects.filter((o) => o.kind === "draw" && !o.mid && o.aperture.params[0]! < 0.15 - 1e-9)).toEqual([]);
    expect(g.objects.filter((o) => o.kind === "draw" && !o.mid).length).toBeGreaterThan(5);
  });

  it("a technology without a silk-width rule: nothing changes", () => {
    const d = db();
    d.technology = { ...JLC_2LAYER, rules: JLC_2LAYER.rules.filter((x) => x.id !== "silk-width") };
    const r = widenSilk(d);
    expect(r.count).toBe(0);
    expect(r.db).toBe(d);
  });
});

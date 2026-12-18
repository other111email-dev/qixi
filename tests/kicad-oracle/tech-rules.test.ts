/**
 * JLC's rules carried to KiCad (batch 21 item H, D0408): a board on JLC_2LAYER exported with the technology's
 * `.kicad_pro` minimums and `.kicad_dru` rules, checked by `kicad-cli pcb drc`, against Zhinü's DRC on the same
 * board. Each rule KiCad can express fires in both: an NPTH hole under 0.5 mm and a plated slot under 0.5 mm
 * (hole_size / drill_out_of_range), silkscreen 0.1 mm from a pad (silk_over_copper on the mask layer); a board
 * without them is clean in both. Skips without kicad-cli.
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JLC_2LAYER, LAYOUT_SCHEMA_VERSION, type Layout, resolveRules, runDrc } from "@zhinu/board";
import { druWithTechnology, technologyKicadRules, writeKicadPcb } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";
import { hasKicadCli, kicadCliSync } from "./kicad-cli.ts";

const tmp = mkdtempSync(join(tmpdir(), "zhinu-tech-rules-oracle-"));
const mm = (v: number) => Math.round(v * 1e6);
const P = (x: number, y: number) => ({ x: mm(x), y: mm(y) });

/** Two 0603-ish parts on a 30 × 20 mm JLC board; `extra` breaks rules. */
function board(extra: { npth?: number; slot?: number; silkGap?: number } = {}): Layout {
  const pads = [
    { number: "1", kind: "smd" as const, shape: "rect" as const, at: P(-0.8, 0), rotation: 0, size: { w: mm(0.8), h: mm(0.9) }, layers: ["F.Cu"], otherLayers: ["F.Mask", "F.Paste"] },
    { number: "2", kind: "smd" as const, shape: "rect" as const, at: P(0.8, 0), rotation: 0, size: { w: mm(0.8), h: mm(0.9) }, layers: ["F.Cu"], otherLayers: ["F.Mask", "F.Paste"] },
  ];
  const shapes = extra.silkGap !== undefined ? [{ layer: "F.SilkS", purpose: "drawing" as const, geom: { type: "path" as const, points: [P(-1.2, 0.45 + extra.silkGap + 0.075), P(1.2, 0.45 + extra.silkGap + 0.075)], width: mm(0.15), ends: "round" as const } }] : [];
  const holes = [];
  if (extra.npth) holes.push({ number: "", kind: "npth" as const, shape: "circle" as const, at: P(0, 4), rotation: 0, size: { w: mm(extra.npth), h: mm(extra.npth) }, drill: { w: mm(extra.npth), h: mm(extra.npth) }, layers: ["F.Cu", "B.Cu"], otherLayers: ["F.Mask", "B.Mask"] });
  if (extra.slot) holes.push({ number: "3", kind: "tht" as const, shape: "oval" as const, at: P(0, -4), rotation: 0, size: { w: mm(extra.slot + 0.8), h: mm(2.8) }, drill: { w: mm(extra.slot), h: mm(2) }, layers: ["F.Cu", "B.Cu"], otherLayers: ["F.Mask", "B.Mask"] });
  return {
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
    technology: JLC_2LAYER,
    top: "board",
    cells: [
      { name: "R0603", shapes, instances: [], pads: [...pads, ...holes] as never },
      {
        name: "board", vias: [],
        shapes: [{ layer: "Edge.Cuts", purpose: "outline", geom: { type: "polygon", points: [P(0, 0), P(30, 0), P(30, 20), P(0, 20)], width: mm(0.05), filled: false } }],
        instances: [
          { name: "R1", cell: "R0603", at: P(8, 10), rotation: 0, mirror: false, mag: 1, pcb: { side: "top", value: "1k", nets: ["A", "B", "C", "D"], labels: [], models: [], dnp: false, testPoint: false } },
          { name: "R2", cell: "R0603", at: P(22, 10), rotation: 0, mirror: false, mag: 1, pcb: { side: "top", value: "1k", nets: ["E", "F", "G", "H"], labels: [], models: [], dnp: false, testPoint: false } },
        ],
      },
    ],
    source: { format: "zhinu", files: [] },
    warnings: [],
  };
}

type KDrc = { violations: { type: string; severity: string; description: string }[]; unconnected_items: unknown[] };
function kicadDrc(name: string, db: Layout): KDrc {
  const dir = mkdtempSync(join(tmp, `${name}-`));
  writeFileSync(join(dir, `${name}.kicad_pcb`), writeKicadPcb(db, { title: name }).text);
  const t = technologyKicadRules(db.technology);
  writeFileSync(join(dir, `${name}.kicad_pro`), JSON.stringify({ board: { design_settings: { rules: t.setup } }, meta: { filename: `${name}.kicad_pro`, version: 3 } }, null, 2));
  writeFileSync(join(dir, `${name}.kicad_dru`), druWithTechnology(undefined, t.dru));
  kicadCliSync(["pcb", "drc", "--format", "json", "--severity-all", "-o", join(dir, "drc.json"), join(dir, `${name}.kicad_pcb`)]);
  return JSON.parse(readFileSync(join(dir, "drc.json"), "utf8")) as KDrc;
}
const count = (k: KDrc, type: string) => k.violations.filter((v) => v.type === type).length;

describe.skipIf(!hasKicadCli)("JLC rules in KiCad's DRC (D0408)", () => {
  it("the technology's rules as .kicad_pro minimums and .kicad_dru rules", () => {
    const t = technologyKicadRules(JLC_2LAYER);
    // The largest of KiCad's default and JLC's, as Zhinü's DRC takes them.
    expect(t.setup).toMatchObject({ min_via_annular_width: 0.18, min_copper_edge_clearance: 0.5, min_hole_clearance: 0.25, min_track_width: 0.1 });
    expect(t.dru).toMatch(/\(rule "jlc-2layer-1.6mm npth-drill"\n {2}\(constraint hole_size \(min 0.5mm\)\)\n {2}\(condition "A.Type == 'Pad' && !A.isPlated\(\)"\)\)/);
    expect(t.dru).toMatch(/silk_clearance \(min 0.15mm\)\)\n {2}\(layer "F.Mask"\)/);
    expect(t.notCarried.join("\n")).toMatch(/smd-pad-size \(pad-size on \*\.Cu\): KiCad has no such constraint/);
  });

  it("clean board: no errors in either", () => {
    const db = board();
    const k = kicadDrc("clean", db);
    const ours = runDrc(db, resolveRules(db));
    console.log(`tech-rules oracle clean: KiCad ${JSON.stringify(k.violations.map((v) => `${v.severity} ${v.type}`))}; Zhinü ${JSON.stringify(ours.counts)}`);
    expect(k.violations.filter((v) => v.severity === "error")).toEqual([]);
    expect(ours.errors).toBe(0);
  }, 120_000);

  it("NPTH 0.4 mm and a 0.4 mm plated slot: drill_out_of_range in both, from the exported rules", () => {
    const db = board({ npth: 0.4, slot: 0.4 });
    const k = kicadDrc("holes", db);
    const ours = runDrc(db, resolveRules(db));
    console.log(`tech-rules oracle holes: KiCad ${JSON.stringify(k.violations.map((v) => `${v.type}: ${v.description}`))}; Zhinü ${JSON.stringify(ours.findings.map((f) => f.message))}`);
    // KiCad reports a hole_size rule as drill_out_of_range too, naming the .kicad_dru rule.
    expect(count(k, "drill_out_of_range")).toBe(4); // two parts, each an NPTH hole and a slot
    expect(k.violations.filter((v) => /rule 'jlc-2layer-1.6mm (npth-drill|plated-slot)'/.test(v.description)).length).toBe(4);
    expect(ours.counts.drill_out_of_range).toBe(4);
  }, 120_000);

  it("silkscreen 0.1 mm from a pad: silk_over_copper in both (JLC's pad to silkscreen 0.15 mm)", () => {
    const near = board({ silkGap: 0.1 });
    const k = kicadDrc("silk-near", near);
    const ours = runDrc(near, resolveRules(near));
    console.log(`tech-rules oracle silk: KiCad ${JSON.stringify(k.violations.map((v) => `${v.type}: ${v.description}`))}; Zhinü ${JSON.stringify(ours.counts)}`);
    expect(count(k, "silk_over_copper")).toBeGreaterThan(0);
    expect(ours.counts.silk_over_copper ?? 0).toBeGreaterThan(0);
    const far = board({ silkGap: 0.25 });
    expect(count(kicadDrc("silk-far", far), "silk_over_copper")).toBe(0);
    expect(runDrc(far, resolveRules(far)).counts.silk_over_copper ?? 0).toBe(0);
  }, 120_000);
});

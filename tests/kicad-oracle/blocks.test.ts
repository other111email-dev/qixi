/**
 * A board with another cell's layout in it as a block (D0541) against kicad-cli: the `.kicad_pcb` Zhinü writes of it is
 * checked and plotted by KiCad, and Zhinü's own answers must be the same.
 *
 * - The design check: no errors on the good board, and a short with a track inside the block found by both.
 * - The Gerbers and drill files: every flash, draw, region and hole has a partner within 1 µm (silkscreen texts apart:
 *   the stroke fonts differ, D0417).
 *
 * Skips without kicad-cli.
 */
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyPlaceOps, boardWithFilter, compareDrills, compareGerberImages, type Layout, parseExcellon, parseGerber, resolveRules, runDrc, writeFabFiles } from "@zhinu/board";
import { writeKicadPcb } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";
import { hasKicadCli, kicadCliSync } from "./kicad-cli.ts";

const mm = (v: number) => Math.round(v * 1e6);
const tmp = mkdtempSync(join(tmpdir(), "zhinu-blocks-oracle-"));
type KDrc = { violations: { type: string; severity: string; description: string }[]; unconnected_items: unknown[] };
function written(name: string, db: Layout) {
  const dir = mkdtempSync(join(tmp, `${name}-`)), pcb = join(dir, `${name}.kicad_pcb`);
  const w = writeKicadPcb(db, { title: name });
  expect(w.warnings.filter((x) => /A1/.test(x))).toEqual([]);
  writeFileSync(pcb, w.text);
  return { dir, pcb };
}
function kicadDrc(name: string, db: Layout): KDrc {
  const { dir, pcb } = written(name, db);
  kicadCliSync(["pcb", "drc", "--format", "json", "--severity-all", "-o", join(dir, "drc.json"), pcb]);
  return JSON.parse(readFileSync(join(dir, "drc.json"), "utf8")) as KDrc;
}
const kErrors = (k: KDrc) => k.violations.filter((v) => v.severity === "error").map((v) => `${v.type}: ${v.description}`);
/** Errors but the connections still to make: the fixture is not routed, and those are compared by count. */
const errors = (db: Layout) => runDrc(db, resolveRules(db)).findings.filter((f) => f.severity === "error" && f.check !== "unconnected_items").map((f) => `${f.check}: ${f.message}`);

describe.skipIf(!hasKicadCli)("a cell's layout as a block vs kicad-cli (D0541)", () => {
  for (const rotation of [0, 90, 30]) {
    it(`turned by ${rotation}°: KiCad finds no errors either, and plots the same copper and holes`, () => {
      const db = boardWithFilter({ rotation });
      expect(errors(db)).toEqual([]);
      const k = kicadDrc(`filter-${rotation}`, db);
      expect(kErrors(k)).toEqual([]);
      expect(runDrc(db, resolveRules(db)).counts.unconnected_items ?? 0).toBe(k.unconnected_items.length);
      const { dir, pcb } = written(`plot-${rotation}`, db);
      kicadCliSync(["pcb", "export", "gerbers", "-o", `${dir}/`, pcb]);
      kicadCliSync(["pcb", "export", "drill", "-o", `${dir}/`, "--excellon-separate-th", "--excellon-oval-format", "alternate", pcb]);
      const kicad = readdirSync(dir).filter((n) => /\.(g..|gbr|drl)$/i.test(n)).map((n) => ({ name: n, text: readFileSync(join(dir, n), "utf8") }));
      const fn = (t: string) => /TF\.FileFunction,([^*\n]*)/.exec(t)?.[1];
      let compared = 0, holes = 0;
      for (const f of writeFabFiles(db, { name: "zhinu" }).files) {
        const other = kicad.find((x) => fn(x.text) === fn(f.text!));
        if (!other) continue;
        if (f.kind === "gerber" && !/Silk/.test(f.what)) {
          const c = compareGerberImages(parseGerber(other.text, other.name), parseGerber(f.text!, f.name));
          expect([f.what, c.onlyReference.map((o) => o.text), c.onlyCandidate.map((o) => o.text)]).toEqual([f.what, [], []]);
          compared += c.matched;
        } else if (/\.drl$/.test(f.name)) {
          const c = compareDrills([parseExcellon(other.text, other.name)], [parseExcellon(f.text!, f.name)]);
          expect([c.onlyReference, c.onlyCandidate]).toEqual([[], []]);
          holes += c.matched;
        }
      }
      console.log(`blocks oracle ${rotation}°: ${compared} Gerber objects and ${holes} holes the same; KiCad ${JSON.stringify(k.violations.map((v) => v.type))}, ${k.unconnected_items.length} unconnected`);
      expect(compared).toBeGreaterThan(20);
      expect(holes).toBe(5); // three vias inside, the header's two pads
    }, 120_000);
  }

  it("a track across the block's inner net: a short for both", () => {
    // From J1's pad: KiCad gives a track without a pad the net of what it touches (CN_CONNECTIVITY_ALGO::propagateConnections).
    const db = applyPlaceOps(boardWithFilter({ pour: false }), [{ op: "add_shape", shape: { layer: "F.Cu", net: "VIN", purpose: "track", geom: { type: "path", points: [{ x: mm(5), y: mm(18.73) }, { x: mm(27), y: mm(18.73) }, { x: mm(27), y: mm(22) }], width: mm(0.25), ends: "round" } } }], { by: "blocks-oracle", origin: "ai", at: "2026-12-25T00:00:00Z" }).db;
    expect(errors(db).join("\n")).toMatch(/A1\/SENSE/);
    expect(kErrors(kicadDrc("short", db)).join("\n")).toMatch(/short|clearance|crossing/i);
  }, 120_000);
});

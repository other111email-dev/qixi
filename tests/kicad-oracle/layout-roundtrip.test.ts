/**
 * Layout database round trip against kicad-cli (D0236 step 1, D0249): a KiCad board read into the
 * database (pcb.ts → layoutFromBoard) and written back (writeKicadPcb) must be the same board to KiCad:
 *
 * - KiCad reads it (any kicad-cli export succeeds);
 * - `kicad-cli pcb drc` runs on it and finds the same unconnected items and the same violations, by
 *   type, as on the original (nothing new broken, nothing hidden);
 * - `kicad-cli pcb export ipcd356` lists the same pads and vias with the same nets, positions, sizes
 *   and drills (export_d356.cpp; the header lines with dates are left out).
 *
 * The board's design rules are in its `.kicad_pro` and `.kicad_dru`, which the database doesn't hold yet: the original's
 * are put next to the written board, so both are checked with the same rules.
 *
 * Since layout format v2 (D0271–D0273) zones and padstacks are kept: all 22 demo boards give the same DRC errors,
 * 19 the same warnings too (layout-database-limits.md lists the 3 left).
 *
 * Boards: ecc83 (both versions) from KiCad's demos, and fixtures/board. ZHINU_LAYOUT_ALL_DEMOS=1 runs
 * every demo board (slow: vme-wren alone is minutes). Skipped without kicad-cli or the demos.
 */
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { importKicadLayout, writeKicadPcb } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";
import { hasKicadCli, kicadCliSync } from "./kicad-cli.ts";

const DEMOS = process.env.KICAD_DEMOS_DIR ?? "/usr/share/kicad/demos";
const FIXTURES = join(import.meta.dirname, "../../fixtures/board");
const find = (dir: string): string[] =>
  !existsSync(dir) ? [] : readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? find(join(dir, n)) : n.endsWith(".kicad_pcb") ? [join(dir, n)] : [])).sort();
const boards = !hasKicadCli
  ? []
  : process.env.ZHINU_LAYOUT_ALL_DEMOS
    ? [...find(FIXTURES), ...find(DEMOS)]
    : [...find(FIXTURES), join(DEMOS, "ecc83/ecc83-pp.kicad_pcb"), join(DEMOS, "ecc83/ecc83-pp_v2.kicad_pcb")].filter(existsSync);

const tmp = mkdtempSync(join(tmpdir(), "zhinu-layout-oracle-"));

interface Drc { unconnected_items: unknown[]; violations: { type: string; severity: string }[] }
function drc(pcb: string, out: string): Drc {
  kicadCliSync(["pcb", "drc", "--format", "json", "--severity-all", "-o", out, pcb]);
  return JSON.parse(readFileSync(out, "utf8")) as Drc;
}
const byType = (d: Drc) => {
  const m: Record<string, number> = {};
  for (const v of d.violations) m[`${v.severity} ${v.type}`] = (m[`${v.severity} ${v.type}`] ?? 0) + 1;
  return m;
};
/** D-356 records (pads 317/327, vias, outline), header and comment lines (C, P) left out. */
function d356(pcb: string, out: string): string[] {
  kicadCliSync(["pcb", "export", "ipcd356", "-o", out, pcb]);
  return readFileSync(out, "utf8").split(/\r?\n/).filter((l) => l && !/^[CP]/.test(l)).sort();
}

describe.skipIf(!boards.length)("layout database round trip through kicad-cli (D0249)", () => {
  for (const file of boards) {
    it(`${basename(file)}: written from the database, KiCad sees the same board`, () => {
      const db = importKicadLayout(readFileSync(file, "utf8"), basename(file));
      const { text } = writeKicadPcb(db);
      const dir = mkdtempSync(join(tmp, "b-"));
      const back = join(dir, basename(file));
      writeFileSync(back, text);
      // The design rules live in the project file, which the database doesn't hold yet (D0236 step 3):
      // the round-tripped board is checked with the original's rules.
      for (const ext of [".kicad_pro", ".kicad_dru"]) {
        const rules = file.replace(/\.kicad_pcb$/, ext);
        if (existsSync(rules)) copyFileSync(rules, back.replace(/\.kicad_pcb$/, ext));
      }
      const id = Math.random().toString(36).slice(2);
      // Same pads, vias, nets, positions, sizes, drills.
      expect(d356(back, join(tmp, `${id}-rt.d356`))).toEqual(d356(file, join(tmp, `${id}-orig.d356`)));
      // DRC runs and finds what it finds on the original.
      const a = drc(file, join(tmp, `${id}-orig.json`)), b = drc(back, join(tmp, `${id}-rt.json`));
      expect(b.unconnected_items.length).toBe(a.unconnected_items.length);
      expect(byType(b)).toEqual(byType(a));
    });
  }
});

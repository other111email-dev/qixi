/**
 * Sheet boxes get A1… designators at KiCad import (batch 27 e22, D0469 / D0452; Ben, 2026-12-05: "yes"): numbered in
 * KiCad's page order, skipping designators the cell uses; re-import keeps them; the KiCad export is byte-for-byte what
 * it was without them (KiCad has no sheet designator). Uses KiCad's demos ($KICAD_DEMOS_DIR or /usr/share/kicad/demos);
 * the netlists against kicad-cli are oracle.test.ts's round trip, unchanged.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { mergeKicad, numberSheetBoxes, pageList, type Project } from "@zhinu/core";
import { exportKicadSchematic, importKicadSchematic } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";

const DEMOS = process.env.KICAD_DEMOS_DIR ?? "/usr/share/kicad/demos";
const CASES = ["complex_hierarchy/complex_hierarchy", "vme-wren/vme-wren"];

async function importFile(schFile: string): Promise<Project> {
  const dir = schFile.slice(0, schFile.lastIndexOf("/"));
  return importKicadSchematic(schFile.slice(dir.length + 1), async (p) => readFileSync(join(dir, p), "utf8"));
}
const boxes = (p: Project) => Object.values(p.sheets).flatMap((d) => d.sheets);
const strip = (p: Project): Project => structuredClone({ ...p, sheets: Object.fromEntries(Object.entries(p.sheets).map(([f, d]) => [f, { ...d, sheets: d.sheets.map(({ ref: _r, ...b }) => b) }])) }) as Project;

describe.skipIf(!existsSync(DEMOS))("KiCad import: sheet boxes A1… (batch 27 e22)", () => {
  for (const c of CASES) {
    const sch = join(DEMOS, `${c}.kicad_sch`);
    it.skipIf(!existsSync(sch))(`${c}: A1…An in page order, one each, export unchanged`, async () => {
      const p = await importFile(sch);
      const all = boxes(p);
      expect(all.length).toBeGreaterThan(0);
      // Every box has one, all different, A1…An with no gap (the demos' parts use no A designators).
      const refs = all.map((b) => b.ref);
      expect(refs.every((r) => /^A\d+$/.test(r ?? ""))).toBe(true);
      expect(new Set(refs).size).toBe(refs.length);
      expect([...refs].sort((a, b) => Number(a!.slice(1)) - Number(b!.slice(1)))).toEqual(refs.map((_, i) => `A${i + 1}`));
      // In page order: the first page of each box (by its uuid, the path's last part), ascending designators.
      const first = new Map<string, number>();
      for (const e of pageList(p)) {
        const seg = e.path.slice(e.path.lastIndexOf("/") + 1);
        if (!first.has(seg)) first.set(seg, e.number ?? 0);
      }
      const byPage = [...all].filter((b) => first.has(b.uuid)).sort((a, b) => first.get(a.uuid)! - first.get(b.uuid)!);
      expect(byPage.map((b) => b.ref)).toEqual(byPage.map((_, i) => `A${i + 1}`));
      // KiCad's sheet name stays the name.
      expect(all.every((b) => !!b.name)).toBe(true);
      // Export: byte-for-byte the same as without designators.
      const withRefs = exportKicadSchematic(p);
      const without = exportKicadSchematic(strip(p));
      expect(Object.keys(withRefs).sort()).toEqual(Object.keys(without).sort());
      for (const f of Object.keys(without)) expect(withRefs[f], f).toBe(without[f]);
    });

    it.skipIf(!existsSync(sch))(`${c}: re-import keeps the designators the cell has`, async () => {
      const cur = await importFile(sch);
      // The person renamed one box and another got a number past the rest: both survive.
      const [b0, b1] = boxes(cur);
      b0!.ref = "A942";
      if (b1) b1.ref = "A977";
      const incoming = await importFile(sch);
      const { sheets } = mergeKicad(cur, incoming);
      const merged = Object.values(sheets).flatMap((d) => d.sheets);
      expect(merged.find((b) => b.uuid === b0!.uuid)?.ref).toBe("A942");
      if (b1) expect(merged.find((b) => b.uuid === b1.uuid)?.ref).toBe("A977");
      const refs = merged.map((b) => b.ref);
      expect(new Set(refs).size).toBe(refs.length);
      // Nothing new to number: numbering again changes nothing.
      expect(numberSheetBoxes({ ...cur, sheets })).toEqual([]);
    });
  }
});

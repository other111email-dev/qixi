/**
 * Connectivity on big layouts (batch 29 f1, D0496), the code the agent's tools run on the server:
 * - the same pieces and DRC findings with the edge index as with the plain loops, on KiCad's demos (skips without them);
 * - performance: vme-wren's connectivity within a budget (skips when the demo isn't installed), and again after an edit
 *   faster still (the memo: only what the edit touches is tested again); a large generated IC layout within a budget.
 * Budgets are for this laptop class (4 cores, safe-run's 2-core cap); before f1 vme-wren didn't finish in 400 s.
 */
import { existsSync, readFileSync } from "node:fs";
import { collectDrcItems, copperPieces, type Layout, newPieceMemo, poly, resolveRules, runDrc, topCell } from "@zhinu/board";
import { bigIcLayout } from "@zhinu/board/testing";
import { importKicadLayout } from "@zhinu/kicad-io";
import { afterEach, describe, expect, it } from "vitest";

const DEMOS = "/usr/share/kicad/demos";
const demo = (p: string) => `${DEMOS}/${p}`;
const read = (p: string): Layout => importKicadLayout(readFileSync(p, "utf8"), p.split("/").pop()!, { fills: true });

const plain = <T,>(f: () => T): T => {
  const was = poly.setEdgeIndexMin(Infinity);
  try {
    return f();
  } finally {
    poly.setEdgeIndexMin(was);
  }
};
afterEach(() => void poly.setEdgeIndexMin(64));

function partition(db: Layout, memo: ReturnType<typeof newPieceMemo> | false = false): string[][] {
  const { pieceOf } = copperPieces(db, collectDrcItems(db), memo);
  const groups = new Map<string, string[]>();
  for (const [id, p] of pieceOf) (groups.get(p) ?? groups.set(p, []).get(p)!).push(id);
  return [...groups.values()].map((g) => g.sort()).sort((a, b) => a[0]!.localeCompare(b[0]!));
}

const SAME = [
  ["ecc83/ecc83-pp.kicad_pcb", true],
  ["custom_pads_test/custom_pads_test.kicad_pcb", true],
  ["test_pads_inside_pads/test_pads_inside_pads.kicad_pcb", true],
  ["pic_programmer/pic_programmer.kicad_pcb", false],
  ["interf_u/interf_u.kicad_pcb", false],
  ["complex_hierarchy/complex_hierarchy.kicad_pcb", false],
] as const;

describe("connectivity with the edge index is the same as before (KiCad demos, D0496)", () => {
  it.each(SAME)("%s", (file, drc) => {
    if (!existsSync(demo(file))) return void console.warn(`skipped: ${file} not installed`);
    const db = read(demo(file));
    poly.setEdgeIndexMin(1);
    const indexed = partition(db), memo = newPieceMemo(), m1 = partition(db, memo), m2 = partition(db, memo);
    poly.setEdgeIndexMin(64);
    const before = plain(() => partition(db));
    expect(indexed).toEqual(before);
    expect(m1).toEqual(before);
    expect(m2).toEqual(before);
    if (drc) {
      const rules = resolveRules(db);
      const now = runDrc(db, rules).findings.map((f) => `${f.id} ${f.message}`).sort();
      const was = plain(() => runDrc(db, rules).findings.map((f) => `${f.id} ${f.message}`).sort());
      expect(now).toEqual(was);
    }
  }, 300_000);
});

describe("connectivity performance (D0496)", () => {
  const VME = demo("vme-wren/vme-wren.kicad_pcb");
  it.skipIf(!existsSync(VME))("vme-wren: connectivity within 60 s, and an edit redone within 15 s", () => {
    const db = read(VME);
    const memo = newPieceMemo();
    let t0 = performance.now();
    const first = copperPieces(db, collectDrcItems(db), memo);
    const ms = performance.now() - t0;
    console.log(`vme-wren: ${first.items.length} copper items, ${new Set(first.pieceOf.values()).size} pieces, connectivity ${Math.round(ms)} ms`);
    expect(ms).toBeLessThan(60_000);
    // An edit: one track moved 1 mm. Everything else is in the memo.
    const top = topCell(db);
    const k = top.shapes.findIndex((s) => s.geom.type === "path");
    const s = top.shapes[k]!;
    const moved: Layout = { ...db, cells: db.cells.map((c) => (c === top ? { ...c, shapes: c.shapes.map((x, i) => (i === k && s.geom.type === "path" ? { ...x, geom: { ...s.geom, points: s.geom.points.map((p) => ({ x: p.x + 1_000_000, y: p.y })) } } : x)) } : c)) };
    t0 = performance.now();
    copperPieces(moved, collectDrcItems(moved), memo);
    const again = performance.now() - t0;
    console.log(`vme-wren after an edit: ${Math.round(again)} ms`);
    expect(again).toBeLessThan(15_000);
  }, 300_000);

  it("a large generated IC layout (a 20,000-edge polygon, 20,000 contacts): connectivity within 20 s, right pieces", () => {
    const db = bigIcLayout();
    const t0 = performance.now();
    const { pieceOf } = copperPieces(db, collectDrcItems(db), false);
    const ms = performance.now() - t0;
    console.log(`big IC: connectivity ${Math.round(ms)} ms`);
    expect(ms).toBeLessThan(20_000);
    // The comb and the 10,000 touching contacts are one piece; the 10,000 floating ones are each their own.
    expect(new Set(pieceOf.values()).size).toBe(1 + 10_000);
  }, 120_000);
});

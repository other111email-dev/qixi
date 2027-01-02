/**
 * KLayout as the GDS oracle (D0236 §4, D0249): what Zhinü writes, KLayout reads with the same cells,
 * layers, shapes and hierarchy; and what KLayout writes back, Zhinü reads the same way.
 *
 * The cell is `gf180DemoLayout` (GF180MCU layers: SREF, AREF, mirror, rotation, paths, an arc, a label).
 * KLayout runs headless (`klayout -b -r klayout/dump.rb`) and prints every shape and instance; the test
 * prints the same from Zhinü's own reading and compares. Polygons are compared by bounding box, point
 * count and area (KLayout normalises a polygon's start point and orientation).
 *
 * Skipped without `klayout` on PATH (installed on 2026-11-26: KLayout 0.30.13 in ~/.local/opt, batch 12).
 * Lives with the kicad-cli oracles until the oracle folder is renamed. Set ZHINU_KLAYOUT to a binary.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GF180MCU, type Layout, readGds, writeGds } from "@zhinu/board";
import { gf180DemoLayout } from "@zhinu/board/testing";
import { describe, expect, it } from "vitest";

const KLAYOUT = process.env.ZHINU_KLAYOUT ?? "klayout";
const hasKlayout = (() => {
  try {
    execFileSync(KLAYOUT, ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const SCRIPT = join(import.meta.dirname, "klayout/dump.rb");
const tmp = mkdtempSync(join(tmpdir(), "zhinu-klayout-"));

function klayoutDump(gds: string, regds = ""): string[] {
  const out = join(tmp, `${Math.random().toString(36).slice(2)}.txt`);
  execFileSync(KLAYOUT, ["-b", "-r", SCRIPT, "-rd", `input=${gds}`, "-rd", `output=${out}`, "-rd", `regds=${regds}`], { stdio: "pipe", timeout: 60_000 });
  return lines(readFileSync(out, "utf8").split("\n"));
}
const lines = (l: string[]) => l.filter((x) => x.trim()).map((x) => x.trim()).sort();

/** The same listing from Zhinü's reading of a GDS file (y negated back to GDS's y up). */
function zhinuDump(db: Layout): string[] {
  const tag = (layer: string) => {
    const g = db.technology.layers.find((l) => l.id === layer)!.gds!;
    return `${g.layer}/${g.datatype}`;
  };
  const out = ["dbu 1"];
  for (const c of db.cells) {
    out.push(`cell ${c.name}`);
    for (const s of c.shapes) {
      const g = s.geom;
      if (g.type === "text") out.push(`T ${c.name} ${tag(s.layer)} ${g.text} ${g.at.x} ${-g.at.y}`);
      else if (g.type === "path") out.push(`W ${c.name} ${tag(s.layer)} ${g.width} ${g.ends} ${g.points.map((p) => `${p.x},${-p.y}`).join(" ")}`);
      else if (g.type === "polygon") {
        const xs = g.points.map((p) => p.x), ys = g.points.map((p) => -p.y);
        let a2 = 0;
        g.points.forEach((p, i) => { const q = g.points[(i + 1) % g.points.length]!; a2 += p.x * -q.y - q.x * -p.y; });
        out.push(`P ${c.name} ${tag(s.layer)} ${Math.min(...xs)},${Math.min(...ys)},${Math.max(...xs)},${Math.max(...ys)} ${g.points.length} ${Math.abs(a2)}`);
      }
    }
    for (const i of c.instances) {
      // Arrays as sorted element origins (see dump.rb: KLayout normalises one-row / one-column arrays).
      const a = i.array ?? { cols: 1, rows: 1, col: { x: 0, y: 0 }, row: { x: 0, y: 0 } };
      const at: [number, number][] = [];
      for (let ci = 0; ci < a.cols; ci++) for (let ri = 0; ri < a.rows; ri++) at.push([i.at.x + ci * a.col.x + ri * a.row.x, -(i.at.y + ci * a.col.y + ri * a.row.y)]);
      at.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
      out.push(`I ${c.name} ${i.cell} ${i.rotation} ${i.mirror ? 1 : 0} ${i.mag} ${at.map(([x, y]) => `${x},${y}`).join(" ")}`);
    }
  }
  return lines(out.map((x) => x.replace(/ -0\b/g, " 0")));
}

describe.skipIf(!hasKlayout)("KLayout reads Zhinü's GDS, Zhinü reads KLayout's (D0249)", () => {
  const db = gf180DemoLayout();
  const file = join(tmp, "gf180_demo.gds");
  writeFileSync(file, writeGds(db).bytes);
  const ours = readGds(readFileSync(file), { technology: GF180MCU });

  it("KLayout sees the same cells, layers, shapes and hierarchy", () => {
    expect(klayoutDump(file)).toEqual(zhinuDump(ours));
  });

  it("a GDS file KLayout wrote reads back the same", () => {
    const again = join(tmp, "klayout-written.gds");
    klayoutDump(file, again);
    const back = readGds(readFileSync(again), { technology: GF180MCU });
    expect(back.warnings).toEqual([]);
    expect(zhinuDump(back)).toEqual(zhinuDump(ours));
  });
});

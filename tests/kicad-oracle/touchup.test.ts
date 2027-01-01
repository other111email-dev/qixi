/**
 * Teardrops and stitching vias (D0551) against KiCad:
 * 1. KiCad's demo boards that carry teardrops: ours, made with KiCad's defaults on the same board without them, have the
 *    same outlines (the area where the two differ, as a part of KiCad's).
 * 2. A demo board written with teardrops, a fence and a grid of ground vias, and a denser one with teardrops: `kicad-cli pcb drc` finds no more than on the
 *    same board without them, and KiCad's file reads back with all of them.
 * Skips without KiCad's demos or kicad-cli.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hasKicadCli, kicadCliSync } from "./kicad-cli.ts";

const DEMOS = process.env.KICAD_DEMOS_DIR ?? "/usr/share/kicad/demos";
const demo = (f: string) => join(DEMOS, f);
const node = (script: string, ...args: string[]) => JSON.parse(execFileSync(process.execPath, ["--no-warnings", join(import.meta.dirname, "touchup", script), ...args], { encoding: "utf8", maxBuffer: 64e6, timeout: 240_000 }));

describe("teardrops as KiCad makes them (D0551)", () => {
  // Demo, settings it was made with, how many of KiCad's we have, how far one may be off, how many we make (KiCad 9.0.9's demos, 2026-12-31).
  // flat_hierarchy: the one we leave out has no width in KiCad's file (its track runs across the pad).
  for (const [file, settings, matched, off, ours] of [
    ["complex_hierarchy/complex_hierarchy.kicad_pcb", {}, 165, 0.06, 165],
    ["flat_hierarchy/flat_hierarchy.kicad_pcb", {}, 175, 0.06, 175],
    ["custom_pads_test/custom_pads_test.kicad_pcb", { curved: true }, 6, 0.15, 6],
  ] as const) {
    it.skipIf(!existsSync(demo(file)))(file, { timeout: 240_000 }, () => {
      const r = node("compare-teardrops.ts", demo(file), JSON.stringify(settings)) as { matched: number; worst: number; ours: number; only: string[] };
      expect(r.matched, r.only.join("\n")).toBe(matched);
      expect(r.ours).toBe(ours);
      expect(r.worst, r.only.join("\n")).toBeLessThan(off);
    });
  }
});

describe.skipIf(!hasKicadCli)("a touched-up board in KiCad (D0551)", () => {
  // Stitching only on the small one: ground over both sides of the other takes minutes to fill.
  for (const [file, stitch] of [["ecc83/ecc83-pp.kicad_pcb", true], ["complex_hierarchy/complex_hierarchy.kicad_pcb", false]] as const) {
    it.skipIf(!existsSync(demo(file)))(`${file}: kicad-cli's design check finds no more than before`, { timeout: 480_000 }, () => {
      const name = file.split("/")[1]!.replace(".kicad_pcb", ""), dirs = [0, 1].map(() => mkdtempSync(join(tmpdir(), "zhinu-touch-")));
      const pro = demo(file).replace(".kicad_pcb", ".kicad_pro");
      if (existsSync(pro)) for (const d of dirs) copyFileSync(pro, join(d, `${name}.kicad_pro`));
      const [base, touched] = dirs.map((d) => join(d, `${name}.kicad_pcb`)) as [string, string];
      const r = node("touch-one.ts", demo(file), base, touched, ...(stitch ? ["stitch"] : [])) as { teardrops: number; fence: number; grid: number; said: string[]; back: { teardrops: number; vias: number }; vias: number };
      console.log(r.said.join("\n"));
      expect(r.teardrops).toBeGreaterThan(10);
      if (stitch) for (const n of [r.fence, r.grid]) expect(n).toBeGreaterThan(5);
      expect(r.back).toEqual({ teardrops: r.teardrops, vias: r.vias });
      const count = (pcb: string) => {
        kicadCliSync(["pcb", "drc", "--format", "json", "--severity-all", "-o", `${pcb}.json`, pcb]);
        const k = JSON.parse(readFileSync(`${pcb}.json`, "utf8")) as { violations: { type: string; description: string; items: { description: string }[] }[]; unconnected_items: unknown[] };
        const c: Record<string, number> = { unconnected_items: k.unconnected_items.length };
        for (const v of k.violations) c[v.type] = (c[v.type] ?? 0) + 1;
        return { c, all: k.violations };
      };
      const before = count(base), after = count(touched);
      const more = Object.entries(after.c).filter(([k, n]) => n > (before.c[k] ?? 0)).map(([k, n]) => `${k}: ${before.c[k] ?? 0} → ${n}\n${after.all.filter((v) => v.type === k).slice(0, 5).map((v) => `${v.description} | ${v.items.map((i) => i.description).join(" / ")}`).join("\n")}`);
      expect(more).toEqual([]);
    });
  }
});

/**
 * Zhinü's zone filler (D0286) against KiCad's, on every test board with zones:
 *
 * 1. **Area**: per zone and layer, our fill against KiCad 9's own refill of the same board (pcbnew's
 *    ZONE_FILLER through its Python module, a separate program: pour/kicad-refill.py) and against the fill
 *    stored in the file. Boards in AREA_MATCH must agree within 5 % on every zone.
 * 2. **kicad-cli pcb drc** on the board written by Zhinü with our fills, against the same board written with
 *    KiCad's fill as read: violations that involve a zone, by type. Boards in DRC_MATCH may not have more.
 *
 * Each board is filled in its own process with a time budget (pour/fill-one.ts); a board over it is listed
 * as too slow, not failed. The table (printed at the end) goes into apps/zhinu/docs/design/pour-oracle.md.
 * Skips without kicad-cli; the area part skips without python3's pcbnew. ZHINU_DRC_ALL=1 adds vme-wren.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { hasKicadCli, kicadCliSync } from "./kicad-cli.ts";

const DEMOS = process.env.KICAD_DEMOS_DIR ?? "/usr/share/kicad/demos";
const FIXTURES = join(import.meta.dirname, "../../fixtures/board");
const BUDGET_S = Number(process.env.ZHINU_POUR_BUDGET ?? 240);
const find = (d: string): string[] => (!existsSync(d) ? [] : readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? find(join(d, n)) : n.endsWith(".kicad_pcb") ? [join(d, n)] : [])));
const boards = !hasKicadCli ? [] : [...find(FIXTURES), ...find(DEMOS)].filter((f) => (process.env.ZHINU_DRC_ALL || statSync(f).size < 6e6) && /\(zone[\s(]/.test(readFileSync(f, "utf8"))).sort();
/** The slowest first, so that each part of a split run (ZHINU_POUR_PART) gets one of them; every board is in exactly one part. */
const SLOW = ["tinytapeout-demo.kicad_pcb", "kit-dev-coldfire-xilinx_5213.kicad_pcb", "video.kicad_pcb", "RoyalBlue54L-Feather.kicad_pcb"];
/** Which part of the boards to run, "2/4" for the second of four (GitHub's machines); without it, all. */
const [part, parts] = (process.env.ZHINU_POUR_PART || "1/1").split("/").map(Number) as [number, number];
if (!(parts >= 1 && part >= 1 && part <= parts)) throw new Error(`ZHINU_POUR_PART is "${process.env.ZHINU_POUR_PART}"; write it like 2/4`);
const slow = (f: string) => SLOW.includes(basename(f));
const share = [...boards.filter(slow).sort((a, b) => SLOW.indexOf(basename(a)) - SLOW.indexOf(basename(b))), ...boards.filter((f) => !slow(f))].filter((_, i) => i % parts === part - 1);
const hasPcbnew = (() => {
  try {
    execFileSync("python3", ["-c", "import pcbnew"], { stdio: "ignore", timeout: 60_000 });
    return true;
  } catch {
    return false;
  }
})();

/** Boards where every zone's area is within 5 % of KiCad's refill / no zone violation is added (2026-11-27). */
const AREA_MATCH = new Set([
  "ecc83-pp.kicad_pcb", "ecc83-pp_v2.kicad_pcb", "tiny.kicad_pcb", "StickHub.kicad_pcb", "carte_test.kicad_pcb", "complex_hierarchy.kicad_pcb", "custom_pads_test.kicad_pcb",
  "interf_u.kicad_pcb", "multichannel_mixer.kicad_pcb", "multichannel_mixer-unrouted.kicad_pcb", "pic_programmer.kicad_pcb", "sonde xilinx.kicad_pcb",
]);
const DRC_MATCH = new Set([
  "ecc83-pp.kicad_pcb", "ecc83-pp_v2.kicad_pcb", "tiny.kicad_pcb", "StickHub.kicad_pcb", "complex_hierarchy.kicad_pcb", "custom_pads_test.kicad_pcb", "flat_hierarchy.kicad_pcb",
  "interf_u.kicad_pcb", "multichannel_mixer.kicad_pcb", "multichannel_mixer-unrouted.kicad_pcb", "pic_programmer.kicad_pcb", "sonde xilinx.kicad_pcb",
]);

const tmp = mkdtempSync(join(tmpdir(), "zhinu-pour-oracle-"));
const table: string[] = [];
/** The table and the differences also go to a file (vitest may not show console output): ZHINU_POUR_TABLE, default in the run's temp folder. */
const OUT = process.env.ZHINU_POUR_TABLE ?? join(tmp, "pour-table.md");
const note = (line: string) => {
  console.log(line);
  appendFileSync(OUT, `${line}\n`);
};

interface Ours { ms: number; zones: { index: number; id: string | null; net: string | null; layer: string; kicad: number; ours: number; pieces: number; islandsRemoved: number; ms: number }[]; skipped: { index: number; why: string }[]; notes: string[] }
type KicadZone = { id: string; net: string; layer: string; area: number };
type Violation = { type: string; items: { description: string }[] };

function zoneViolations(pcb: string, out: string): Record<string, number> {
  kicadCliSync(["pcb", "drc", "--format", "json", "--severity-all", "-o", out, pcb]);
  const k = JSON.parse(readFileSync(out, "utf8")) as { violations: Violation[]; unconnected_items: Violation[] };
  const c: Record<string, number> = {};
  for (const v of [...k.violations, ...k.unconnected_items.map((u) => ({ ...u, type: "unconnected_items" }))]) if (v.items.some((i) => /\bZone\b/i.test(i.description))) c[v.type] = (c[v.type] ?? 0) + 1;
  return c;
}

describe.skipIf(!share.length)("pour filling vs KiCad's ZONE_FILLER (D0286)", () => {
  afterAll(() => note(`pour oracle table:\n${table.sort().join("\n")}`));
  for (const file of share) {
    const name = basename(file);
    it(`${name}: our fill vs KiCad's refill; DRC of our fill`, () => {
      const dir = mkdtempSync(join(tmp, "b-"));
      for (const n of readdirSync(dirname(file))) if (/\.kicad_(pcb|pro|dru)$/.test(n)) copyFileSync(join(dirname(file), n), join(dir, n));
      const orig = join(dir, name);
      const oursDir = mkdtempSync(join(tmp, "o-")), baseDir = mkdtempSync(join(tmp, "k-"));
      for (const d of [oursDir, baseDir]) for (const n of readdirSync(dir)) if (/\.kicad_(pro|dru)$/.test(n)) copyFileSync(join(dir, n), join(d, n));
      const oursPcb = join(oursDir, name), basePcb = join(baseDir, name);
      const run = spawnSync(process.execPath, [join(import.meta.dirname, "pour/fill-one.ts"), orig, oursPcb, basePcb], { encoding: "utf8", timeout: BUDGET_S * 1000, maxBuffer: 64e6 });
      if (run.status !== 0 || !run.stdout.trim()) {
        const why = run.error ? `over ${BUDGET_S} s` : (run.stderr.split("\n").find((l) => /Error/.test(l)) ?? `exit ${run.status}`);
        table.push(`| ${name} | – | – | – | not filled: ${why} |`);
        note(`pour oracle ${name}: ${why}`);
        if (AREA_MATCH.has(name)) expect.fail(`${name}: ${why}`);
        return;
      }
      const ours = JSON.parse(run.stdout.trim().split("\n").at(-1)!) as Ours;

      // 1. Area against KiCad's own refill.
      let kz: KicadZone[] = [];
      if (hasPcbnew) {
        const py = spawnSync("python3", [join(import.meta.dirname, "pour/kicad-refill.py"), orig], { encoding: "utf8", timeout: 600_000, maxBuffer: 64e6 });
        if (py.status === 0) kz = JSON.parse(py.stdout.trim().split("\n").at(-1)!) as KicadZone[];
      }
      const rows = ours.zones.map((z) => {
        const k = kz.find((x) => x.id === z.id && x.layer === z.layer);
        const ref = k?.area ?? z.kicad;
        const d = ref > 0 ? (z.ours - ref) / ref : z.ours > 0 ? 1 : 0;
        return { ...z, ref, d, refFrom: k ? "refill" : "file" };
      });
      const worst = rows.reduce((m, r) => (Math.abs(r.d) > Math.abs(m) ? r.d : m), 0);
      const within = rows.filter((r) => Math.abs(r.d) <= 0.05).length;

      // 2. DRC: violations involving a zone, ours against KiCad's fill written the same way.
      const base = zoneViolations(basePcb, join(baseDir, "k.json"));
      const mine = zoneViolations(oursPcb, join(oursDir, "k.json"));
      const types = [...new Set([...Object.keys(base), ...Object.keys(mine)])].sort();
      const more = types.filter((t) => (mine[t] ?? 0) > (base[t] ?? 0)).map((t) => `${t} ${base[t] ?? 0} → ${mine[t]}`);
      const fewer = types.filter((t) => (mine[t] ?? 0) < (base[t] ?? 0)).map((t) => `${t} ${base[t]} → ${mine[t] ?? 0}`);
      table.push(`| ${name} | ${rows.length} (${ours.skipped.length} kept as read) | ${within}/${rows.length} within 5 % (worst ${(worst * 100).toFixed(1)} %, vs ${rows.some((r) => r.refFrom === "refill") ? "KiCad refill" : "file"}) | ${more.join(", ") || "none more"}${fewer.length ? `; fewer: ${fewer.join(", ")}` : ""} | ${ours.ms} ms |`);
      for (const r of rows.filter((x) => Math.abs(x.d) > 0.05)) note(`pour oracle ${name} zone ${r.index + 1} ${r.net} ${r.layer}: ours ${r.ours.toFixed(2)} mm², KiCad ${r.ref.toFixed(2)} (${r.refFrom}), ${(r.d * 100).toFixed(1)} %`);
      if (more.length) note(`pour oracle ${name} DRC: ${more.join("; ")}`);
      if (AREA_MATCH.has(name)) expect(rows.filter((r) => Math.abs(r.d) > 0.05).map((r) => `${r.net}@${r.layer} ${(r.d * 100).toFixed(1)} %`)).toEqual([]);
      if (DRC_MATCH.has(name)) expect(more).toEqual([]);
    }, 1_200_000);
  }
});

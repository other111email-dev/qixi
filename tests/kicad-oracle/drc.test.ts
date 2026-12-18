/**
 * Zhinü's DRC against two oracles (D0237 §3, D0266):
 *
 * 1. **kicad-cli pcb drc** on the test boards (fixtures/board + KiCad's demos): the same violations by type,
 *    for the types Zhinü checks. Boards in MATCH must agree exactly; the others print their differences
 *    (explained in apps/zhinu/docs/design/drc-oracle.md: mostly what the v1 layout format doesn't keep yet).
 *    Each board's .kicad_pro / .kicad_dru go with it, read by both.
 * 2. **KLayout + the GF180MCU PDK's own deck** (gf180mcu.drc, BEOL) on `gf180RuleBreakers()`: every rule of
 *    our GF180 subset fires on the same structures in both, and nothing on the clean one.
 *
 * Skipped without kicad-cli / klayout / the PDK (ZHINU_GF180_PR, default ~/.cache/zhinu/pdks/gf180mcu_fd_pr).
 * ZHINU_DRC_ALL=1 adds the big boards (vme-wren: minutes in kicad-cli).
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { breakerAt, gf180RuleBreakers, PCB_CHECKS, RULE_BREAKERS, resolveRules, runDrc, writeGds } from "@zhinu/board";
import { importKicadLayout } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";
import { hasKicadCli, kicadCliSync } from "./kicad-cli.ts";

const DEMOS = process.env.KICAD_DEMOS_DIR ?? "/usr/share/kicad/demos";
const FIXTURES = join(import.meta.dirname, "../../fixtures/board");
const find = (d: string): string[] => (!existsSync(d) ? [] : readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? find(join(d, n)) : n.endsWith(".kicad_pcb") ? [join(d, n)] : [])));
const boards = !hasKicadCli ? [] : [...find(FIXTURES), ...find(DEMOS)].filter((f) => process.env.ZHINU_DRC_ALL || statSync(f).size < 6e6).sort();

/** Boards where every checked type has the same count as kicad-cli (2026-11-26, layout v1). */
const MATCH = new Set([
  "ecc83-pp.kicad_pcb", "ecc83-pp_v2.kicad_pcb", "flat_hierarchy.kicad_pcb", "interf_u.kicad_pcb", "kit-dev-coldfire-xilinx_5213.kicad_pcb",
  "sonde xilinx.kicad_pcb", "test_pads_inside_pads.kicad_pcb", "carte_test.kicad_pcb", "video.kicad_pcb", "tiny.kicad_pcb",
]);
// Zhinü's own join checks (D0312) have no KiCad type: compared only where KiCad has the same check (copper_sliver).
const OURS_ONLY = new Set(["acid_trap", "track_end_off_pad", "track_pad_overlap"]);
const CHECKED = new Set<string>([...PCB_CHECKS.filter((c) => !OURS_ONLY.has(c)), "shorting_items"]);
const tmp = mkdtempSync(join(tmpdir(), "zhinu-drc-oracle-"));
const table: string[] = [];

describe.skipIf(!boards.length)("DRC vs kicad-cli pcb drc (D0266)", () => {
  for (const file of boards) {
    it(`${basename(file)}: same violations by type${MATCH.has(basename(file)) ? "" : " (differences listed)"}`, () => {
      const dir = mkdtempSync(join(tmp, "b-"));
      for (const n of readdirSync(dirname(file))) if (/\.kicad_(pcb|pro|dru)$/.test(n)) copyFileSync(join(dirname(file), n), join(dir, n));
      const pcb = join(dir, basename(file));
      kicadCliSync(["pcb", "drc", "--format", "json", "--severity-all", "-o", join(dir, "k.json"), pcb]);
      const k = JSON.parse(readFileSync(join(dir, "k.json"), "utf8")) as { violations: { type: string }[]; unconnected_items: unknown[] };
      const kc: Record<string, number> = {};
      for (const v of k.violations) if (CHECKED.has(v.type)) kc[v.type] = (kc[v.type] ?? 0) + 1;
      if (k.unconnected_items.length) kc.unconnected_items = k.unconnected_items.length;
      const db = importKicadLayout(readFileSync(pcb, "utf8"), basename(file));
      const pro = pcb.replace(/\.kicad_pcb$/, ".kicad_pro"), dru = pcb.replace(/\.kicad_pcb$/, ".kicad_dru");
      const rules = resolveRules(db, {
        ...(existsSync(pro) ? { kicadPro: { name: basename(pro), text: readFileSync(pro, "utf8") } } : {}),
        ...(existsSync(dru) ? { kicadDru: { name: basename(dru), text: readFileSync(dru, "utf8") } } : {}),
      });
      const ours = runDrc(db, rules);
      const types = [...new Set([...Object.keys(kc), ...Object.keys(ours.counts)])].filter((t) => !OURS_ONLY.has(t)).sort();
      const diff = types.filter((t) => (kc[t] ?? 0) !== (ours.counts[t] ?? 0)).map((t) => `${t}: KiCad ${kc[t] ?? 0}, Zhinü ${ours.counts[t] ?? 0}`);
      const own = [...OURS_ONLY].filter((t) => ours.counts[t]).map((t) => `${t} ${ours.counts[t]}`);
      if (own.length) console.log(`drc oracle ${basename(file)}: Zhinü's own join checks (no KiCad type): ${own.join(", ")}`);
      table.push(`| ${basename(file)} | ${types.map((t) => `${t} ${kc[t] ?? 0}`).join(", ") || "none"} | ${diff.join("; ") || "same"} | ${ours.ms} ms |`);
      if (MATCH.has(basename(file))) expect(diff).toEqual([]);
      else console.log(`drc oracle ${basename(file)}: ${diff.join("; ") || "same now (add to MATCH)"}`);
      if (table.length === boards.length) console.log(`drc oracle table:\n${table.sort().join("\n")}`);
    }, 600_000);
  }
});

const KLAYOUT = process.env.ZHINU_KLAYOUT ?? "klayout";
const PDK = process.env.ZHINU_GF180_PR ?? join(homedir(), ".cache/zhinu/pdks/gf180mcu_fd_pr");
const DECK = join(PDK, "rules/klayout/drc/gf180mcu.drc");
const hasKlayout = (() => {
  try {
    execFileSync(KLAYOUT, ["-v"], { stdio: "ignore" });
    return existsSync(DECK);
  } catch {
    return false;
  }
})();

describe.skipIf(!hasKlayout)("DRC vs KLayout running the GF180MCU deck (D0266)", () => {
  it("every rule of the subset fires on the same structures, nothing on the clean one", () => {
    const db = gf180RuleBreakers();
    const gds = join(tmp, "drc_demo.gds"), report = join(tmp, "drc_demo.lyrdb");
    writeFileSync(gds, writeGds(db).bytes);
    const args = { input: gds, topcell: "drc_demo", report, run_mode: "flat", thr: "1", feol: "false", beol: "true", metal_level: "3LM", metal_top: "9K", mim_option: "A", wedge: "true", ball: "true", gold: "false", offgrid: "true", conn_drc: "false" };
    execFileSync(KLAYOUT, ["-b", "-r", DECK, ...Object.entries(args).flatMap(([k, v]) => ["-rd", `${k}=${v}`])], { stdio: "pipe", timeout: 300_000 });
    const xml = readFileSync(report, "utf8");
    const ids = new Set(RULE_BREAKERS.flatMap((b) => b.rules));
    // KLayout's markers: category + first coordinate (µm, y up); structure = x / 6 µm.
    const theirs = new Map<number, Set<string>>();
    for (const item of xml.match(/<item>[\s\S]*?<\/item>/g) ?? []) {
      const cat = /<category>'?([^<']*)'?<\/category>/.exec(item)?.[1] ?? "";
      const x = Number(/\((-?[\d.]+),/.exec(/<value>([^<]*)<\/value>/.exec(item)?.[1] ?? "")?.[1]);
      if (!ids.has(cat) || !Number.isFinite(x)) continue;
      const k = breakerAt(Math.round(x * 1000) + 1);
      (theirs.get(k) ?? theirs.set(k, new Set()).get(k)!).add(cat);
    }
    const ours = new Map<number, Set<string>>();
    for (const f of runDrc(db, resolveRules(db)).findings) {
      const k = breakerAt(f.at.x);
      (ours.get(k) ?? ours.set(k, new Set()).get(k)!).add(f.rule!.id.replace(/^tech:/, ""));
    }
    RULE_BREAKERS.forEach((b, k) => {
      expect([...(theirs.get(k) ?? [])].sort(), `KLayout on structure ${k} (${b.what})`).toEqual(b.rules);
      expect([...(ours.get(k) ?? [])].sort(), `Zhinü on structure ${k} (${b.what})`).toEqual(b.rules);
    });
  }, 600_000);
});

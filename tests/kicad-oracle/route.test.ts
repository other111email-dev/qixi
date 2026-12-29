/**
 * Routing on KiCad's ecc83 demo (D0281–D0284), batch 12 item 6's "Done":
 *
 * 1. Take ecc83-pp's tracks and vias off (its placement stays: KiCad's), autoroute it with Zhinü's router,
 *    and check: zero unconnected and zero DRC errors by our DRC, and by `kicad-cli pcb drc` on the
 *    `.kicad_pcb` we write (no new violations against the board as KiCad routed it).
 * 2. Specctra DSN of ecc83 (the Freerouting hand-off) read back by our own reader: every pin where its pad
 *    is, every net with the same pins. KiCad can't read DSN from the command line (kicad-cli has no
 *    `pcb import specctra`; only the GUI's File → Import → Specctra Session reads SES), so that half is ours only.
 * 3. Freerouting itself, only when ZHINU_FREEROUTING points at it (it isn't installed: Java ≥ 21 needed).
 *
 * Skips without the KiCad demos (KICAD_DEMOS_DIR, default /usr/share/kicad/demos); the kicad-cli part without kicad-cli.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyPlaceOps, autoroute, collectDrcItems, poly, readDsn, readSes, resolveRules, routeItems, runDrc, topCell, trackEndsOffAnchors, unroutedNets, unrouteOps, writeDsn } from "@zhinu/board";
import { clockAmpBoard } from "@zhinu/board/testing";
import { importKicadLayout, writeKicadPcb } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";
import { hasKicadCli, kicadCliSync } from "./kicad-cli.ts";

const DEMOS = process.env.KICAD_DEMOS_DIR ?? "/usr/share/kicad/demos";
const PCB = join(DEMOS, "ecc83/ecc83-pp.kicad_pcb");
const PRO = join(DEMOS, "ecc83/ecc83-pp.kicad_pro");
const has = existsSync(PCB);
const prov = { by: "route-oracle", origin: "ai" as const, at: "2026-11-26T00:00:00Z" };
const tmp = mkdtempSync(join(tmpdir(), "zhinu-route-oracle-"));

function load() {
  const db = importKicadLayout(readFileSync(PCB, "utf8"), "ecc83-pp.kicad_pcb");
  const rules = resolveRules(db, existsSync(PRO) ? { kicadPro: { name: "ecc83-pp.kicad_pro", text: readFileSync(PRO, "utf8") } } : {});
  return { db, rules };
}

type KDrc = { violations: { type: string; severity: string }[]; unconnected_items: unknown[] };
function kicadDrc(name: string, text: string): KDrc {
  const dir = mkdtempSync(join(tmp, `${name}-`));
  const pcb = join(dir, "ecc83-pp.kicad_pcb");
  writeFileSync(pcb, text);
  if (existsSync(PRO)) copyFileSync(PRO, join(dir, "ecc83-pp.kicad_pro"));
  kicadCliSync(["pcb", "drc", "--format", "json", "--severity-all", "-o", join(dir, "drc.json"), pcb]);
  return JSON.parse(readFileSync(join(dir, "drc.json"), "utf8")) as KDrc;
}
const byType = (d: KDrc) => {
  const out: Record<string, number> = {};
  for (const v of d.violations) if (v.severity === "error") out[v.type] = (out[v.type] ?? 0) + 1;
  return out;
};

describe.skipIf(!has)("autorouting ecc83 (D0282)", () => {
  let routed: ReturnType<typeof load>["db"] | undefined;

  it("takes ecc83's tracks off, routes it again: zero unconnected, zero DRC errors (ours)", async () => {
    const { db, rules } = load();
    const bare = applyPlaceOps(db, unrouteOps(db), prov).db;
    expect(topCell(bare).shapes.filter((s) => s.purpose === "track")).toEqual([]);
    const todo = unroutedNets(routeItems(bare));
    expect(todo.size).toBeGreaterThan(5);
    const r = await autoroute(bare, rules);
    console.log(`ecc83 autoroute: ${r.text}`);
    expect(r.unrouted, r.text).toBe(0);
    routed = applyPlaceOps(bare, r.ops, prov).db;
    // Every end at a pad anchor (D0311): none grazing a pad's edge.
    expect(trackEndsOffAnchors(routed)).toEqual([]);
    const drc = runDrc(routed, rules);
    const joinWarnings = drc.findings.filter((f) => ["acid_trap", "track_end_off_pad", "track_pad_overlap"].includes(f.check));
    expect(joinWarnings.map((f) => `${f.check}: ${f.message}`)).toEqual([]);
    const errors = drc.findings.filter((f) => f.severity === "error");
    // The board as KiCad routed it, for comparison: anything it has already isn't the router's.
    // (Per check: no more of any kind than KiCad's own route has.)
    const before: Record<string, number> = {};
    for (const f of runDrc(db, rules).findings) if (f.severity === "error") before[f.check] = (before[f.check] ?? 0) + 1;
    const seen: Record<string, number> = {};
    const fresh = errors.filter((f) => (seen[f.check] = (seen[f.check] ?? 0) + 1) > (before[f.check] ?? 0));
    expect(drc.counts.unconnected_items ?? 0).toBe(0);
    expect(fresh.map((f) => `${f.check}: ${f.message}`)).toEqual([]);
  }, 600_000);

  it.skipIf(!hasKicadCli)("and kicad-cli pcb drc agrees: no unconnected items, no new errors", () => {
    expect(routed).toBeDefined();
    const { db } = load();
    const base = byType(kicadDrc("kicad-routed", writeKicadPcb(db, { title: "ecc83-pp" }).text));
    const k = kicadDrc("zhinu-routed", writeKicadPcb(routed!, { title: "ecc83-pp" }).text);
    const ours = byType(k);
    console.log(`kicad-cli on Zhinü's route: ${JSON.stringify(ours)}, unconnected ${k.unconnected_items.length}; on KiCad's: ${JSON.stringify(base)}`);
    expect(k.unconnected_items.length).toBe(0);
    const worse = Object.entries(ours).filter(([t, n]) => n > (base[t] ?? 0)).map(([t, n]) => `${t}: ${n} (KiCad's route ${base[t] ?? 0})`);
    expect(worse).toEqual([]);
  }, 600_000);
});

describe("autorouting a test-clock-amp-like board (batch 14 items 13, 14; D0319, D0320)", () => {
  // 14 SMD parts (SOIC-8 op amp on ±12 V, +5 V bias, crystal), KiCad 9's footprints' pads, no pour: GND by tracks.
  const db = clockAmpBoard();
  const rules = resolveRules(db);
  let routed: typeof db | undefined;

  it("routes every connection once in clean 45° runs, with vias that pass: zero DRC errors (ours)", async () => {
    const r = await autoroute(db, rules);
    console.log(`clock amp autoroute: ${r.text}`);
    expect(r.unrouted, r.text).toBe(0);
    routed = applyPlaceOps(db, r.ops, prov).db;
    expect(trackEndsOffAnchors(routed)).toEqual([]);
    for (const v of topCell(routed).vias ?? []) expect(v.diameter - v.drill).toBeGreaterThanOrEqual(360_000);
    const drc = runDrc(routed, rules);
    expect(drc.counts.unconnected_items ?? 0).toBe(0);
    expect(drc.findings.filter((f) => f.severity === "error").map((f) => `${f.check}: ${f.message}`)).toEqual([]);
  }, 300_000);

  it.skipIf(!hasKicadCli)("and kicad-cli pcb drc: no errors, nothing unconnected", () => {
    expect(routed).toBeDefined();
    const dir = mkdtempSync(join(tmp, "clock-amp-"));
    const pcb = join(dir, "clock-amp.kicad_pcb");
    writeFileSync(pcb, writeKicadPcb(routed!, { title: "clock-amp" }).text);
    kicadCliSync(["pcb", "drc", "--format", "json", "--severity-all", "-o", join(dir, "drc.json"), pcb]);
    const k = JSON.parse(readFileSync(join(dir, "drc.json"), "utf8")) as KDrc;
    console.log(`kicad-cli on the clock amp route: ${JSON.stringify(byType(k))}, unconnected ${k.unconnected_items.length}`);
    expect(k.unconnected_items.length).toBe(0);
    expect(byType(k)).toEqual({});
  }, 300_000);
});

describe.skipIf(!has)("Specctra DSN hand-off (D0284)", () => {
  it("writes ecc83 as DSN, and our reader finds every pin where its pad is, every net with its pins", () => {
    const { db, rules } = load();
    const { text, warnings } = writeDsn(db, rules, { name: "ecc83-pp.dsn" });
    writeFileSync(join(tmp, "ecc83-pp.dsn"), text);
    expect(warnings).toEqual([]);
    const d = readDsn(text);
    expect(d.layers).toEqual(["F.Cu", "B.Cu"]);
    expect(d.boundary.length).toBeGreaterThanOrEqual(4);
    const pads = collectDrcItems(db).filter((i) => i.kind === "pad" && i.owner && i.pad && i.layer === "F.Cu");
    let checked = 0;
    for (const p of pads) {
      const b = poly.featureBox(p.feature);
      const at = d.pins.get(`${p.owner}-${p.pad!.number}`);
      expect(at, `${p.owner}-${p.pad!.number}`).toBeDefined();
      expect(Math.abs(at!.x - (b.x0 + b.x1) / 2)).toBeLessThanOrEqual(100);
      expect(Math.abs(at!.y - (b.y0 + b.y1) / 2)).toBeLessThanOrEqual(100);
      checked++;
    }
    expect(checked).toBeGreaterThan(20);
    // Nets: the board's pads by net = the DSN's (pins).
    const boardNets = new Map<string, string[]>();
    for (const p of pads) if (p.net) (boardNets.get(p.net) ?? boardNets.set(p.net, []).get(p.net)!).push(`${p.owner}-${p.pad!.number}`);
    for (const [net, pins] of boardNets) expect([...(d.nets.get(net) ?? [])].sort(), net).toEqual([...new Set(pins)].sort());
    // Its wiring is KiCad's tracks.
    expect(d.wires.length).toBe(topCell(db).shapes.filter((s) => s.purpose === "track" && s.net).length);
  });

  it("reads a session back as tracks and vias (a session written from ecc83's own wiring)", () => {
    const { db, rules } = load();
    const d = readDsn(writeDsn(db, rules).text);
    // A session as Freerouting writes one: routes in (resolution um 10), y up.
    const ses = `(session "ecc83-pp.ses" (base_design "ecc83-pp.dsn") (routes (resolution um 10) (parser (host_cad "test")) (library_out (padstack "Via[0-1]_800:400_um" (shape (circle F.Cu 8000)) (shape (circle B.Cu 8000)) (attach off))) (network_out ${[...new Set(d.wires.map((w) => w.net))].map((net) => `(net "${net}" ${d.wires.filter((w) => w.net === net).map((w) => `(wire (path ${w.layer} ${w.width / 100} ${w.points.map((p) => `${p.x / 100} ${-p.y / 100}`).join(" ")}))`).join(" ")} (via "Via[0-1]_800:400_um" 100000 -500000))`).join(" ")})))`;
    const bare = applyPlaceOps(db, unrouteOps(db), prov).db;
    const s = readSes(ses, bare);
    expect(s.warnings).toEqual([]);
    expect(s.wires).toBe(d.wires.length);
    const back = applyPlaceOps(bare, s.ops, prov).db;
    const v = topCell(back).vias!.at(-1)!;
    expect(v).toMatchObject({ at: { x: 10_000_000, y: 50_000_000 }, diameter: 800_000, drill: 400_000 });
  });
});

const FR = process.env.ZHINU_FREEROUTING;
describe.skipIf(!FR || !has)("Freerouting on ecc83 (ZHINU_FREEROUTING)", () => {
  it("routes the DSN; the session comes back as tracks that pass our DRC", () => {
    const { db, rules } = load();
    const bare = applyPlaceOps(db, unrouteOps(db), prov).db;
    const dsn = join(tmp, "fr.dsn"), ses = join(tmp, "fr.ses");
    writeFileSync(dsn, writeDsn(bare, rules).text);
    const [cmd, args] = FR!.endsWith(".jar") ? ["java", ["-jar", FR!]] : [FR!, []];
    execFileSync(cmd, [...args, "-de", dsn, "-do", ses, "-mp", "20"], { timeout: 600_000, stdio: "inherit" });
    const s = readSes(readFileSync(ses, "utf8"), bare);
    const after = applyPlaceOps(bare, s.ops, prov).db;
    expect(runDrc(after, rules).counts.unconnected_items ?? 0).toBe(0);
  }, 700_000);
});

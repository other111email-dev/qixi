/**
 * Batch 14 items 4 and 16 against kicad-cli 9.0.8 (D0325, D0326), on fixtures/board-text/silk45.kicad_pcb:
 * - silk width: the 45° (and level) silk lines' stroke widths, as KiCad plots them (the Gerber aperture of
 *   each F.SilkS draw), are what Zhinü's width check reads (0.12 mm, not 0.12 / √2);
 * - silk_overlap / silk_over_copper: the same counts as `kicad-cli pcb drc`;
 * - footprint texts: after Zhinü moves and turns a footprint and writes the board, KiCad draws its reference
 *   where Zhinü has it (the strokes' box around the text's anchor, in KiCad's own F.SilkS Gerber).
 * Skipped without kicad-cli.
 */
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyPlaceOps, JLC_2LAYER, resolveRules, runDrc, topCell } from "@zhinu/board";
import { importKicadLayout, writeKicadPcb } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";
import { hasKicadCli, kicadCliSync } from "./kicad-cli.ts";

const FIXTURE = join(import.meta.dirname, "../../fixtures/board-text/silk45.kicad_pcb");
const prov = { by: "Ben", origin: "human" as const, at: "2026-11-27T00:00:00Z" };

/** F.SilkS Gerber of a board: every D01 draw with its aperture's diameter (mm), board coordinates (y down). */
function silkDraws(pcb: string): { w: number; a: { x: number; y: number }; b: { x: number; y: number } }[] {
  const dir = mkdtempSync(join(tmpdir(), "zhinu-silk-"));
  copyFileSync(pcb, join(dir, "b.kicad_pcb"));
  kicadCliSync(["pcb", "export", "gerbers", "--layers", "F.SilkS", "--no-x2", "-o", `${dir}/`, join(dir, "b.kicad_pcb")]);
  const g = readFileSync(join(dir, readdirSync(dir).find((n) => /F_Silkscreen\.gto$/i.test(n))!), "utf8");
  const fmt = /%FSLAX(\d)(\d)Y\d\d\*%/.exec(g)!;
  const scale = 10 ** Number(fmt[2]);
  const ap = new Map<string, number>();
  for (const m of g.matchAll(/%ADD(\d+)C,([\d.]+)\*%/g)) ap.set(m[1]!, Number(m[2]));
  const out: { w: number; a: { x: number; y: number }; b: { x: number; y: number } }[] = [];
  let cur = 0, at = { x: 0, y: 0 };
  for (const line of g.split(/\*\s*/)) {
    const d = /^D(\d+)$/.exec(line.trim());
    if (d && Number(d[1]) >= 10) { cur = ap.get(d[1]!) ?? 0; continue; }
    const m = /^(?:X(-?\d+))?(?:Y(-?\d+))?D0([123])$/.exec(line.trim());
    if (!m) continue;
    // Gerber y is up: KiCad writes −y.
    const p = { x: m[1] !== undefined ? Number(m[1]) / scale : at.x, y: m[2] !== undefined ? -Number(m[2]) / scale : at.y };
    if (m[3] === "1" && cur) out.push({ w: cur, a: at, b: p });
    at = p;
  }
  return out;
}

describe.skipIf(!hasKicadCli)("board texts and silk vs kicad-cli (D0325, D0326)", () => {
  it("silk width: each line's stroke as KiCad plots it, at 45° too", () => {
    const db = importKicadLayout(readFileSync(FIXTURE, "utf8"), "silk45.kicad_pcb", { technology: JLC_2LAYER });
    const ours = runDrc(db, resolveRules(db)).findings.filter((f) => f.check === "width" && f.layer === "F.SilkS");
    // KiCad: the diagonal draws (dx and dy both non-zero) and their apertures.
    const diag = silkDraws(FIXTURE).filter((d) => Math.abs(d.b.x - d.a.x) > 0.05 && Math.abs(Math.abs(d.b.x - d.a.x) - Math.abs(d.b.y - d.a.y)) < 1e-3);
    expect(diag.length).toBeGreaterThan(0);
    const thin = diag.filter((d) => d.w < 0.15 - 1e-9);
    // Every 45° line KiCad plots at 0.12 mm is one Zhinü finding of 0.12 mm (not 0.0849); the 0.15 mm ones pass.
    expect(new Set(thin.map((d) => d.w))).toEqual(new Set([0.12]));
    const ours45 = ours.filter((f) => /line 0\.12 mm wide/.test(f.message));
    expect(ours.every((f) => f.actual === 120_000 && f.severity === "warning")).toBe(true);
    expect(ours45.length).toBeGreaterThanOrEqual(thin.length);
    expect(ours.some((f) => f.actual !== undefined && Math.abs(f.actual - 84_853) < 1000)).toBe(false);
  });

  it("silk_overlap and silk_over_copper: the same as kicad-cli pcb drc", () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-silkdrc-"));
    copyFileSync(FIXTURE, join(dir, "b.kicad_pcb"));
    kicadCliSync(["pcb", "drc", "--format", "json", "--severity-all", "-o", join(dir, "k.json"), join(dir, "b.kicad_pcb")]);
    const k = JSON.parse(readFileSync(join(dir, "k.json"), "utf8")) as { violations: { type: string }[] };
    const count = (t: string) => k.violations.filter((v) => v.type === t).length;
    const db = importKicadLayout(readFileSync(FIXTURE, "utf8"), "silk45.kicad_pcb");
    const ours = runDrc(db, resolveRules(db));
    for (const t of ["silk_overlap", "silk_over_copper"]) expect(`${t} ${ours.counts[t] ?? 0}`).toBe(`${t} ${count(t)}`);
    // U1 / U2's references on each other; U3's reference on its own pad, U4's on U1's pad, U4's segment on its own pad.
    expect(count("silk_overlap")).toBe(1);
    expect(count("silk_over_copper")).toBe(3);
  });

  it("a footprint moved and turned in Zhinü: KiCad draws its reference where Zhinü has it", () => {
    const db0 = importKicadLayout(readFileSync(FIXTURE, "utf8"), "silk45.kicad_pcb");
    const db = applyPlaceOps(db0, [{ op: "move_to", name: "U1", at: { x: 112_000_000, y: 104_000_000 }, rotation: 90 }], prov).db;
    const u1 = topCell(db).instances.find((i) => i.name === "U1")!;
    const ref = u1.pcb!.labels.find((s) => s.geom.type === "text" && s.geom.text === "U1")!.geom as { at: { x: number; y: number }; rotation: number };
    // Carried with the part: (0, −2.6) turned 90° about the new anchor.
    expect(ref.at).toEqual({ x: 109_400_000, y: 104_000_000 });
    expect(ref.rotation).toBe(90);
    const dir = mkdtempSync(join(tmpdir(), "zhinu-silkpos-"));
    const out = join(dir, "moved.kicad_pcb");
    writeFileSync(out, writeKicadPcb(db).text);
    // KiCad's strokes of 0.15 mm (text thickness) near the anchor: their box's centre is the text's anchor (centred text).
    const strokes = silkDraws(out).filter((d) => Math.abs(d.w - 0.15) < 1e-6 && Math.hypot(d.a.x - 109.4, d.a.y - 104) < 1.5);
    expect(strokes.length).toBeGreaterThan(3);
    const xs = strokes.flatMap((d) => [d.a.x, d.b.x]), ys = strokes.flatMap((d) => [d.a.y, d.b.y]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    expect(Math.abs(cx - 109.4)).toBeLessThan(0.3);
    expect(Math.abs(cy - 104)).toBeLessThan(0.3);
    // Turned 90°: the two characters run up the board (taller than wide).
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(Math.max(...xs) - Math.min(...xs));
  });
});

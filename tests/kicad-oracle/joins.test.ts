/**
 * Pad anchors and the join checks against kicad-cli (D0311–D0313, batch 13 items 8 and 9):
 *
 * - Each join breaker (packages/board join-fixtures.ts) written as a .kicad_pcb and checked by
 *   `kicad-cli pcb drc`: copper_sliver (the one join check KiCad has) the same count as ours, and KiCad's
 *   errors none on the boards whose only faults are Zhinü's own checks (KiCad has no acid-trap, off-pad or
 *   overlap check: it can't confirm those, only that nothing else is wrong).
 * - Test LED autorouted: every end at a pad anchor, our DRC and kicad-cli with no errors and no unconnected.
 *
 * Skips without kicad-cli.
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyPlaceOps, autoroute, type Layout, resolveRules, runDrc, trackEndsOffAnchors } from "@zhinu/board";
import { JOIN_BREAKERS, testLedBoard } from "@zhinu/board/testing";
import { writeKicadPcb } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";
import { hasKicadCli, kicadCliSync } from "./kicad-cli.ts";

const tmp = mkdtempSync(join(tmpdir(), "zhinu-joins-oracle-"));
const prov = { by: "joins-oracle", origin: "ai" as const, at: "2026-11-27T00:00:00Z" };

type KDrc = { violations: { type: string; severity: string; description: string }[]; unconnected_items: unknown[] };
function kicadDrc(name: string, db: Layout): KDrc {
  const dir = mkdtempSync(join(tmp, `${name}-`));
  const pcb = join(dir, `${name}.kicad_pcb`);
  writeFileSync(pcb, writeKicadPcb(db, { title: name }).text);
  kicadCliSync(["pcb", "drc", "--format", "json", "--severity-all", "-o", join(dir, "drc.json"), pcb]);
  return JSON.parse(readFileSync(join(dir, "drc.json"), "utf8")) as KDrc;
}
const kErrors = (k: KDrc) => k.violations.filter((v) => v.severity === "error").map((v) => `${v.type}: ${v.description}`);

describe.skipIf(!hasKicadCli)("join checks vs kicad-cli (D0312, D0313)", () => {
  for (const b of JOIN_BREAKERS) {
    it(`${b.name}: copper_sliver as KiCad's; KiCad finds no errors of its own`, () => {
      const db = b.db();
      const k = kicadDrc(b.name, db);
      const ours = runDrc(db, resolveRules(db));
      const kSliver = k.violations.filter((v) => v.type === "copper_sliver").length;
      console.log(`joins oracle ${b.name}: KiCad ${JSON.stringify(k.violations.map((v) => v.type))}, Zhinü ${JSON.stringify(ours.counts)}`);
      expect(ours.counts.copper_sliver ?? 0).toBe(kSliver);
      expect(kErrors(k)).toEqual([]);
      expect(k.unconnected_items.length).toBe(0);
      if (b.breaks) expect(ours.counts[b.breaks] ?? 0).toBeGreaterThan(0);
    }, 120_000);
  }

  it("test LED as routed before D0311: KiCad sees nothing wrong, Zhinü flags every grazing end", () => {
    const db = testLedBoard({ grazing: true });
    const k = kicadDrc("test-led-grazing", db);
    const ours = runDrc(db, resolveRules(db));
    console.log(`joins oracle test-led grazing: KiCad ${JSON.stringify(k.violations.map((v) => v.type))}, unconnected ${k.unconnected_items.length}; Zhinü ${JSON.stringify(ours.counts)}`);
    expect(k.unconnected_items.length).toBe(0); // the joints are there, just thin
    expect(ours.counts.track_pad_overlap).toBe(6);
  }, 120_000);

  it("test LED autorouted: every end at a pad anchor; our DRC and kicad-cli no errors", async () => {
    const db = testLedBoard();
    const rs = resolveRules(db);
    const r = await autoroute(db, rs);
    expect(r.unrouted, r.text).toBe(0);
    const after = applyPlaceOps(db, r.ops, prov).db;
    expect(trackEndsOffAnchors(after)).toEqual([]);
    const ours = runDrc(after, rs);
    expect(ours.findings.filter((f) => f.severity === "error").map((f) => f.message)).toEqual([]);
    const k = kicadDrc("test-led-routed", after);
    console.log(`joins oracle test-led routed: KiCad ${JSON.stringify(k.violations.map((v) => v.type))}; Zhinü ${JSON.stringify(ours.counts)}`);
    expect(kErrors(k)).toEqual([]);
    expect(k.unconnected_items.length).toBe(0);
  }, 120_000);
});

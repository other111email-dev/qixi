/**
 * Wires broken where KiCad breaks them (batch 32 review of g11, D0509): fixtures/kicad/wire_breaks (saved broken),
 * checked against kicad-cli in tests/kicad-oracle/oracle.test.ts with its unbroken form. Here, without kicad-cli:
 * Zhinü's own nets for both forms, and the export writing an unbroken wire as pieces that each keep the read stroke
 * under their own uuid.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { computeNetlist } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { exportKicadSchematic, importKicadSchematic } from "@zhinu/kicad-io";
import { unbrokenWireBreaks } from "../../fixtures/kicad/unbreak.ts";

const FILE = join(import.meta.dirname, "../../fixtures/kicad/wire_breaks/wire_breaks.kicad_sch");
const groups = (nets: { nodes: { ref: string; pin: string }[] }[]) =>
  nets.map((n) => n.nodes.map((x) => `${x.ref}.${x.pin}`).sort()).filter((g) => g.length > 1).sort((a, b) => a[0]!.localeCompare(b[0]!));

describe("wires broken at junctions and bus entries' ends (KiCad's BreakSegmentsOnJunctions)", () => {
  it("a T at a junction and a wire ending on a bus entry's wire end join a wire running through, as KiCad's editor joins them", async () => {
    const broken = readFileSync(FILE, "utf8");
    const unbroken = unbrokenWireBreaks(broken);
    expect(unbroken.match(/\(wire/g)).toHaveLength(4);
    for (const text of [broken, unbroken]) {
      const p = await importKicadSchematic("wire_breaks.kicad_sch", async () => text);
      expect(groups(computeNetlist(p).nets)).toEqual([["R1.2", "R2.1", "R3.1"], ["R5.1", "R6.2", "R7.1"]]);
    }
  });

  it("every piece of a split wire keeps the read stroke, with a uuid of its own", async () => {
    let text = unbrokenWireBreaks(readFileSync(FILE, "utf8"));
    // R6–R7's wire (through the junction at (100, 80)) drawn dashed and thick.
    const at = text.indexOf("(xy 73.81 80)");
    expect(at).toBeGreaterThan(0);
    const end = text.indexOf("(type default)", at);
    text = `${text.slice(0, end)}(type dash)${text.slice(end + "(type default)".length)}`.replace(/\(width 0\)(\s*)\(type dash\)/, "(width 0.3)$1(type dash)");
    const p = await importKicadSchematic("wire_breaks.kicad_sch", async () => text);
    const out = exportKicadSchematic(p)["wire_breaks.kicad_sch"]!;
    const wires = [...out.matchAll(/\(wire\s*\(pts\s*\(xy ([\d.]+) ([\d.]+)\)\s*\(xy ([\d.]+) ([\d.]+)\)\s*\)\s*\(stroke\s*\(width ([\d.]+)\)\s*\(type (\w+)\)\s*\)\s*\(uuid "([^"]+)"\)/g)];
    const dashed = wires.filter((w) => w[6] === "dash");
    expect(dashed.map((w) => [Number(w[1]), Number(w[3]), Number(w[5])])).toEqual([[73.81, 100, 0.3], [100, 126.19, 0.3]]);
    expect(new Set(dashed.map((w) => w[7])).size).toBe(2);
    // R1–R3's wire is split at the bus entry's wire end (100, 40) too; all uuids stay unique.
    expect(wires.filter((w) => w[2] === "40" && w[4] === "40").map((w) => [Number(w[1]), Number(w[3])])).toEqual([[73.81, 100], [100, 126.19]]);
    expect(new Set(wires.map((w) => w[7])).size).toBe(wires.length);
  });
});

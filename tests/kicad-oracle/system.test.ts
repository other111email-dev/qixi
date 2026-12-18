/**
 * The system level (D0114) against KiCad: a system design with board blocks
 * exports as an ordinary schematic, and kicad-cli finds the same nets between
 * the block pins (J1.1 …) as Zhinü (D0014).
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boardInterface, bundleProblems, type CommandCall, computeNetlist, Engine, expandBundles, type Project, SCHEMA_VERSION } from "@zhinu/core";
import { BUNDLE_EXPECTED, BUNDLE_FILE, bundleProject } from "../../fixtures/bundles/bundle-link.ts";
import { MIXED_EXPECTED, MIXED_FILE, mixedProject } from "../../fixtures/bundles/bundle-mixed.ts";
import { blockSymbol, diffNets, exportKicadSchematic, netlistCommands, parseKicadNetlist, parseNetlist, toSimpleNets } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";

const hasKicadCli = (() => {
  try {
    execFileSync("kicad-cli", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

let n = 0;
const host = { now: () => "2026-11-19T10:00:00Z", newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}` };
const ben = { kind: "human" as const, id: "Ben" };
const empty = (name: string): Project => ({
  schemaVersion: SCHEMA_VERSION, name, rootFile: `${name}.kicad_sch`, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
  sheets: { [`${name}.kicad_sch`]: { file: `${name}.kicad_sch`, uuid: host.newId(), libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
});
const part = (ref: string, value: string) => `[\n${ref}\nFP\n${value}\n\n\n\n]\n`;
const net = (name: string, ...pins: string[]) => `(\n${name}\n${pins.join("\n")}\n)\n`;

describe.skipIf(!hasKicadCli)("system design → KiCad (D0114)", () => {
  it("kicad-cli sees the same nets between blocks as Zhinü", () => {
    const board = new Engine(empty("main"), host);
    board.dispatch(ben, netlistCommands(parseNetlist(part("J1", "Conn") + part("U1", "MCU") + net("VBAT", "J1-1", "U1-1") + net("GND", "J1-2", "U1-2")), "main.kicad_sch") as CommandCall[]);
    const sys = new Engine(empty("robot"), host);
    const iface = boardInterface(board.state);
    const b = blockSymbol("main", "products/main/hardware", iface, { contacts: true }); // one pin per contact, as before D0508
    for (const x of [50.8, 152.4]) sys.dispatch(ben, { type: "symbol.place", args: { sheet: "robot.kicad_sch", libSymbol: b.symbol, kicad: b.kicad, at: { x, y: 101.6 }, fields: { Zhinu_Item: "products/main/hardware" } } });
    // Wire A1 J1.1 straight to A2 J1.1 (two boards back to back, as mating connectors).
    const sheet = sys.state.sheets["robot.kicad_sch"]!;
    const end = (i: number, pin: string) => {
      const s = sheet.symbols[i]!;
      const p = sheet.libSymbols[s.libId]!.pins.find((q) => q.number === pin)!;
      return { x: s.at.x + p.at.x, y: s.at.y - p.at.y };
    };
    const a = end(0, "J1.1"), c = end(1, "J1.1");
    const mid = { x: (a.x + c.x) / 2, y: a.y - 12.7 };
    sys.dispatch(ben, [
      { type: "wire.add", args: { sheet: "robot.kicad_sch", a, b: { x: a.x, y: mid.y } } },
      { type: "wire.add", args: { sheet: "robot.kicad_sch", a: { x: a.x, y: mid.y }, b: { x: c.x, y: mid.y } } },
      { type: "wire.add", args: { sheet: "robot.kicad_sch", a: { x: c.x, y: mid.y }, b: c } },
    ]);
    const dir = mkdtempSync(join(tmpdir(), "zhinu-system-"));
    for (const [file, text] of Object.entries(exportKicadSchematic(sys.state))) writeFileSync(join(dir, file), text);
    const out = join(dir, "robot.net");
    execFileSync("kicad-cli", ["sch", "export", "netlist", "--format", "kicadsexpr", "-o", out, join(dir, "robot.kicad_sch")], { stdio: "pipe" });
    const kicad = parseKicadNetlist(readFileSync(out, "utf8"));
    const zhinu = toSimpleNets(computeNetlist(sys.state).nets);
    const d = diffNets(kicad, zhinu);
    expect(d.equal, JSON.stringify(d).slice(0, 2000)).toBe(true);
    expect(zhinu.some((x) => x.nodes.includes("A1.J1.1") && x.nodes.includes("A2.J1.1"))).toBe(true);
  });
});

/**
 * Connector pins (batch 32 g6, D0508): Zhinü's collapsed system sheet (one square per connector, one line per link)
 * exports to KiCad expanded (one pin per contact, a bus, an entry, a wire and a member label per contact), and
 * kicad-cli finds the nets Zhinü finds on the collapsed sheet: member i joins member i, a line's bus label names them,
 * and a line between connector pins of different widths joins nothing (fixtures/bundles/bundle-link.ts).
 */
describe.skipIf(!hasKicadCli)("connector pins → KiCad (D0508)", () => {
  it("kicad-cli sees the collapsed sheet's nets on the exported (expanded) form", () => {
    const p = bundleProject();
    const named = (nets: { name: string; nodes: { ref: string; pin: string }[] }[]) => nets.filter((x) => x.nodes.length > 1).map((x) => `${x.name}: ${x.nodes.map((q) => `${q.ref}.${q.pin}`).sort().join(" ")}`).sort();
    const zhinu = computeNetlist(p).nets;
    expect(named(zhinu)).toEqual(BUNDLE_EXPECTED);
    expect(bundleProblems(p).map((b) => b.message)).toEqual([expect.stringMatching(/different widths are joined: A1\.J2 \(3\), A3\.J2 \(4\)/)]);
    expect(named(computeNetlist(expandBundles(p)).nets)).toEqual(BUNDLE_EXPECTED);
    const dir = mkdtempSync(join(tmpdir(), "zhinu-bundles-"));
    const files = exportKicadSchematic(p);
    for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
    expect(files[BUNDLE_FILE]).toMatch(/\(bus_entry/);
    expect(files[BUNDLE_FILE]).toMatch(/\(label "TRUNK\{v12 /);
    const out = join(dir, "ysys.net");
    execFileSync("kicad-cli", ["sch", "export", "netlist", "--format", "kicadsexpr", "-o", out, join(dir, BUNDLE_FILE)], { stdio: "pipe" });
    const kicad = parseKicadNetlist(readFileSync(out, "utf8"));
    const d = diffNets(kicad, toSimpleNets(zhinu));
    expect(d.equal, JSON.stringify(d).slice(0, 2000)).toBe(true);
    // The names too, for the nets the links name.
    const kicadNamed = kicad.filter((x) => x.nodes.length > 1).map((x) => `${x.name}: ${[...x.nodes].sort().join(" ")}`).sort();
    expect(kicadNamed).toEqual(BUNDLE_EXPECTED);
  });
});

/**
 * Batch 32 review fixes 2 and 3 (D0508): blocks mixing connector pins and plain pins on one side
 * (fixtures/bundles/bundle-mixed.ts). Expanded for KiCad, the contacts push the plain pins down; their wires follow
 * (moved with both ends, or dragged with the next segment stretched), and members whose numbers end alike (U1.1,
 * U2.1) stay two nets. kicad-cli finds the collapsed sheet's nets on the export.
 */
describe.skipIf(!hasKicadCli)("connector pins mixed with plain pins → KiCad (batch 32 review)", () => {
  it("kicad-cli sees the collapsed sheet's nets, plain pins below the contacts included", () => {
    const p = mixedProject();
    const pins = (nets: { nodes: { ref: string; pin: string }[] }[]) => nets.filter((x) => x.nodes.length > 1).map((x) => x.nodes.map((q) => `${q.ref}.${q.pin}`).sort().join(" ")).sort();
    const zhinu = computeNetlist(p).nets;
    expect(pins(zhinu)).toEqual(MIXED_EXPECTED);
    expect(bundleProblems(p)).toEqual([]);
    const ex = expandBundles(p);
    expect(ex.warnings).toEqual([]);
    expect(pins(computeNetlist(ex).nets)).toEqual(MIXED_EXPECTED);
    const dir = mkdtempSync(join(tmpdir(), "zhinu-bundles-mixed-"));
    for (const [file, text] of Object.entries(exportKicadSchematic(p))) writeFileSync(join(dir, file), text);
    const out = join(dir, "mixed.net");
    execFileSync("kicad-cli", ["sch", "export", "netlist", "--format", "kicadsexpr", "-o", out, join(dir, MIXED_FILE)], { stdio: "pipe" });
    const kicad = parseKicadNetlist(readFileSync(out, "utf8"));
    const d = diffNets(kicad, toSimpleNets(zhinu));
    expect(d.equal, JSON.stringify(d).slice(0, 2000)).toBe(true);
    expect(kicad.filter((x) => x.nodes.length > 1).map((x) => [...x.nodes].sort().join(" ")).sort()).toEqual(MIXED_EXPECTED);
  });
});

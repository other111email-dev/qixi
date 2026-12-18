/**
 * Multi-page cells against kicad-cli (D0461). KiCad has no pages inside one sheet, so the export makes each extra
 * page a KiCad sub-sheet joined by hierarchical labels and sheet pins (pages.ts adaptPages). The connectivity rule
 * (labels join across the pages of one instance, never across instances) must come out the same in KiCad's own
 * netlist of the export: two instances of a two-page cell, a label shared by both pages, a pin only on page 2, and a
 * global power symbol on both pages (one net across every page and instance). A local power symbol (`(power local)`)
 * can't be checked here: KiCad 9.0 doesn't read it (kicad-cli writes a netlist with no nets); it is KiCad 10's.
 * Skips without kicad-cli.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { adaptPages, computeNetlist, Engine, type LibSymbol, pageSummary, type Project, SCHEMA_VERSION } from "@zhinu/core";
import { diffNets, exportKicadSchematic, importKicadSchematic, parseKicadNetlist, toSimpleNets } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";
import { hasKicadCli, kicadCliSync } from "./kicad-cli.ts";

const tmp = mkdtempSync(join(tmpdir(), "zhinu-pages-oracle-"));
const ben = { kind: "human", id: "test" } as const;
let n = 0;
const host = { now: () => "2026-12-04T00:00:00Z", newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}` };
const pin = (number: string, x: number, y: number, angle: number) =>
  ({ number, name: "~", type: "passive" as const, at: { x, y }, angle, length: 1.27, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
const R: LibSymbol = {
  libId: "Device:R", fields: { Reference: "R", Value: "R" }, power: "none", unitCount: 1, pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false,
  pins: [pin("1", 0, 3.81, 270), pin("2", 0, -3.81, 90)],
  graphics: [{ kind: "rect", a: { x: -1, y: 2.54 }, b: { x: 1, y: -2.54 }, unit: 0, bodyStyle: 0, width: 0.254, fill: "none" }],
};
/** A global power symbol: its Value names one net for the whole schematic, every page and instance. */
const VG: LibSymbol = {
  libId: "power:VG", fields: { Reference: "#PWR", Value: "VG" }, power: "global", unitCount: 1, pinNames: { offset: 0, hidden: true }, pinNumbersHidden: true,
  pins: [{ ...pin("1", 0, 0, 90), type: "power_in" as const, length: 0, hidden: true }],
  graphics: [{ kind: "polyline", pts: [{ x: 0, y: 0 }, { x: 0, y: 1.27 }], unit: 0, bodyStyle: 0, width: 0, fill: "none" }],
};

function design() {
  const p: Project = {
    schemaVersion: SCHEMA_VERSION, name: "pages", rootFile: "pages.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "pages.kicad_sch": { file: "pages.kicad_sch", uuid: "10000000-0000-4000-8000-000000000001", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  };
  const e = new Engine(p, host);
  const root = "pages.kicad_sch", cell = "cell.kicad_sch";
  const a = e.dispatch(ben, { type: "sheet.add", args: { parent: root, name: "A", file: cell, at: { x: 101.6, y: 50.8 } } }).created[0]!;
  const b = e.dispatch(ben, { type: "sheet.add", args: { parent: root, name: "B", file: cell, at: { x: 101.6, y: 101.6 } } }).created[0]!;
  e.dispatch(ben, { type: "page.add", args: { cell, name: "out" } });
  const p2 = "cell_p2.kicad_sch";
  // Page 1: R10 between the pin VIN and MID. Page 2: R20 between MID and the pin OUT; R21 on a net only page 2 has (LOCAL2).
  e.dispatch(ben, [
    { type: "symbol.place", args: { sheet: cell, libSymbol: R, at: { x: 50.8, y: 50.8 }, reference: "R10" } },
    { type: "label.add", args: { sheet: cell, kind: "hierarchical", text: "VIN", at: { x: 50.8, y: 46.99 }, shape: "input" } },
    { type: "label.add", args: { sheet: cell, kind: "local", text: "MID", at: { x: 50.8, y: 54.61 } } },
    { type: "symbol.place", args: { sheet: p2, libSymbol: R, at: { x: 76.2, y: 76.2 }, reference: "R20" } },
    { type: "label.add", args: { sheet: p2, kind: "local", text: "MID", at: { x: 76.2, y: 80.01 } } },
    { type: "label.add", args: { sheet: p2, kind: "hierarchical", text: "OUT", at: { x: 76.2, y: 72.39 }, shape: "output" } },
    { type: "symbol.place", args: { sheet: p2, libSymbol: R, at: { x: 127, y: 76.2 }, reference: "R21" } },
    { type: "label.add", args: { sheet: p2, kind: "local", text: "LOCAL2", at: { x: 127, y: 80.01 } } },
    { type: "label.add", args: { sheet: p2, kind: "local", text: "LOCAL2B", at: { x: 127, y: 72.39 } } },
    // VG, a global power net on both pages: R11 (page 1) and R22 (page 2) of both instances, one net.
    { type: "symbol.place", args: { sheet: cell, libSymbol: R, at: { x: 101.6, y: 50.8 }, reference: "R11" } },
    { type: "symbol.place", args: { sheet: cell, libSymbol: VG, at: { x: 101.6, y: 46.99 }, reference: "#PWR01" } },
    { type: "label.add", args: { sheet: cell, kind: "local", text: "P1ONLY", at: { x: 101.6, y: 54.61 } } },
    { type: "symbol.place", args: { sheet: p2, libSymbol: R, at: { x: 152.4, y: 76.2 }, reference: "R22" } },
    { type: "symbol.place", args: { sheet: p2, libSymbol: VG, at: { x: 152.4, y: 72.39 }, reference: "#PWR02" } },
    { type: "label.add", args: { sheet: p2, kind: "local", text: "P2ONLY", at: { x: 152.4, y: 80.01 } } },
  ]);
  for (const s of [a, b]) for (const [name, offset] of [["VIN", 2.54], ["OUT", 5.08]] as const) e.dispatch(ben, { type: "sheetPin.add", args: { sheet: s, name, side: "left", offset } });
  // On the root, A's OUT drives B's VIN (a wire between the two sheet pins).
  const pins = (u: string) => e.state.sheets[root]!.sheets.find((s) => s.uuid === u)!.pins;
  const aOut = pins(a).find((x) => x.name === "OUT")!.at, bIn = pins(b).find((x) => x.name === "VIN")!.at;
  e.dispatch(ben, [
    { type: "wire.add", args: { sheet: root, a: aOut, b: { x: aOut.x - 10.16, y: aOut.y } } },
    { type: "wire.add", args: { sheet: root, a: { x: aOut.x - 10.16, y: aOut.y }, b: { x: aOut.x - 10.16, y: bIn.y } } },
    { type: "wire.add", args: { sheet: root, a: { x: aOut.x - 10.16, y: bIn.y }, b: bIn } },
  ]);
  return e.state;
}

function exportAndNetlist(project: Project) {
  const dir = mkdtempSync(join(tmp, "export-"));
  for (const [file, text] of Object.entries(exportKicadSchematic(project))) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  writeFileSync(join(dir, `${project.name}.kicad_pro`), JSON.stringify({ meta: { filename: `${project.name}.kicad_pro`, version: 1 } }));
  const out = join(dir, "net.net");
  kicadCliSync(["sch", "export", "netlist", "--format", "kicadsexpr", "-o", out, join(dir, project.rootFile)]);
  return parseKicadNetlist(readFileSync(out, "utf8"));
}

describe.skipIf(!hasKicadCli)("multi-page cells vs kicad-cli (D0461)", () => {
  it("two instances of a two-page cell: KiCad's netlist of the export connects like Zhinü's", () => {
    const project = design();
    const ours = toSimpleNets(computeNetlist(project).nets);
    // Zhinü: MID joins both pages of each instance; the two instances stay apart; A's OUT (page 2) reaches B's VIN (page 1).
    const netOf = (node: string) => ours.find((x) => x.nodes.includes(node))!.nodes.slice().sort();
    expect(adaptPages(project).changes.map((c) => c.joined)).toEqual([["MID"]]);
    const ref = exportAndNetlist(project);
    const d = diffNets(ref, ours);
    expect(d.equal, `missing ${JSON.stringify(d.missing)} extra ${JSON.stringify(d.extra)}`).toBe(true);
    expect(netOf("R10.2").length).toBe(2);
    expect(netOf("R11.1").filter((x) => /^R/.test(x)).length).toBe(4);
  }, 120_000);
});

/** KiCad's own page number of each sheet in a netlist, by its path name ("/", "/muxdata/"). */
function kicadSheetNumbers(netlistText: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of netlistText.matchAll(/\(sheet\s+\(number\s+"([^"]*)"\)\s+\(name\s+"([^"]*)"\)/g)) out.set(m[2]!, Number(m[1]));
  return out;
}

const VIDEO = "/usr/share/kicad/demos/video/video.kicad_sch";
describe.skipIf(!hasKicadCli || !existsSync(VIDEO))("page numbers vs kicad-cli (D0469, batch 26 core review 1)", () => {
  it("video: Zhinü's page numbers are KiCad's (7, 8, 5, 3, 6, 2, 4 for the root boxes); a box made in Zhinü gets one KiCad doesn't use", async () => {
    const dir = dirname(VIDEO);
    const project = await importKicadSchematic(basename(VIDEO), async (p) => readFileSync(join(dir, p), "utf8"));
    const roots = pageSummary(project, { limit: 1000 }).pages.filter((x) => x.trail.length === 2);
    expect(roots.map((x) => x.number)).toEqual([7, 8, 5, 3, 6, 2, 4]);
    // Add a sub-sheet in Zhinü, then export it and ask KiCad what it numbered each page.
    const e = new Engine(project, host);
    e.dispatch(ben, { type: "sheet.add", args: { parent: project.rootFile, name: "zhinu_added", file: "zhinu_added.kicad_sch", at: { x: 20.32, y: 20.32 } } });
    const ours = pageSummary(e.state, { limit: 1000 }).pages;
    const added = ours.find((x) => x.name === "zhinu_added")!;
    expect(added.number).toBe(9);
    const out = mkdtempSync(join(tmp, "video-"));
    for (const [file, text] of Object.entries(exportKicadSchematic(adaptPages(e.state).project))) {
      mkdirSync(join(out, file, ".."), { recursive: true });
      writeFileSync(join(out, file), text);
    }
    writeFileSync(join(out, "video.kicad_pro"), JSON.stringify({ meta: { filename: "video.kicad_pro", version: 1 } }));
    const net = join(out, "net.net");
    kicadCliSync(["sch", "export", "netlist", "--format", "kicadsexpr", "-o", net, join(out, e.state.rootFile)]);
    const kicad = kicadSheetNumbers(readFileSync(net, "utf8"));
    const zhinu = new Map(ours.map((x) => [x.trail.length === 1 ? "/" : `/${x.trail.slice(1).join("/")}/`, x.number]));
    expect(Object.fromEntries(zhinu)).toEqual(Object.fromEntries(kicad));
  });
});

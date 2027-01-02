/**
 * Reference check (D0014): for every test design, the nets Zhinü computes
 * must match the nets `kicad-cli sch export netlist` produces.
 *
 * Designs come from two places:
 * - fixtures/kicad/<name>/: small designs in this repo. Each may include
 *   expected.json with the nets the design is *meant* to have, which also
 *   checks the fixture itself against KiCad.
 * - KiCad's bundled demos (not copied into the repo; license unclear), found in
 *   $KICAD_DEMOS_DIR or /usr/share/kicad/demos. Skipped if not installed.
 */
import { execFileSync } from "node:child_process";
import { hasKicadCli, kicadCliSync } from "./kicad-cli.ts";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { autoplaceFields, bomCsv, computeNetlist, copyObjects, pasteCommands, mergeKicad, Engine, pinLocation, type Project, runErc, sheetInstances } from "@zhinu/core";
import { allegroNetlist, boardParts, decodePadsText, edifNetlist, importAltium, importPadsLogic, padsStatedNets, parsePadsLogic, readCompoundFile, cadstarNetlist, cdlNetlist, netlistCommands, parseNetlist, protelNetlist, diffNames, diffNets, exportKicadSchematic, importKicadSchematic, orcadPcb2, padsNetlist, parseSExpr, printSExpr, parseSymbolLibrary, parseKicadNetlist, type SimpleNet, toSimpleNets } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";
import { unbrokenWireBreaks } from "../../fixtures/kicad/unbreak.ts";

const REPO = join(import.meta.dirname, "../..");
const FIXTURES = join(REPO, "fixtures/kicad");
const DEMOS = process.env.KICAD_DEMOS_DIR ?? "/usr/share/kicad/demos";
const DEMO_PROJECTS = [
  "ecc83/ecc83-pp",
  "complex_hierarchy/complex_hierarchy",
  "multichannel/multichannel_mixer",
  "flat_hierarchy/flat_hierarchy",
  "pic_programmer/pic_programmer",
  // Buses: vector buses across sheets, grouped buses and bus aliases
  "video/video",
  "kit-dev-coldfire-xilinx_5213/kit-dev-coldfire-xilinx_5213",
  "vme-wren/vme-wren",
];


const tmp = mkdtempSync(join(tmpdir(), "zhinu-oracle-"));

function kicadNetlist(schFile: string): SimpleNet[] {
  const out = join(tmp, `${Math.random().toString(36).slice(2)}.net`);
  kicadCliSync(["sch", "export", "netlist", "--format", "kicadsexpr", "-o", out, schFile]);
  return parseKicadNetlist(readFileSync(out, "utf8"));
}

async function zhinuNetlist(schFile: string) {
  const dir = schFile.slice(0, schFile.lastIndexOf("/"));
  const project = await importKicadSchematic(schFile.slice(dir.length + 1), async (p) => readFileSync(join(dir, p), "utf8"));
  const { nets, warnings } = computeNetlist(project);
  return { nets: toSimpleNets(nets), warnings: [...project.warnings, ...warnings] };
}

function report(label: string, diff: ReturnType<typeof diffNets>): string {
  const fmt = (ns: string[][]) => ns.slice(0, 15).map((n) => `    [${n.join(" ")}]`).join("\n");
  return `${label}\n  missing (in reference, not in ours):\n${fmt(diff.missing)}\n  extra (in ours, not in reference):\n${fmt(diff.extra)}`;
}

const fixtures = existsSync(FIXTURES)
  ? readdirSync(FIXTURES, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
  : [];

describe.skipIf(!hasKicadCli)("fixtures vs kicad-cli", () => {
  for (const name of fixtures) {
    const dir = join(FIXTURES, name);
    const sch = join(dir, `${name}.kicad_sch`);
    it(name, async () => {
      const reference = kicadNetlist(sch);
      const expectedFile = join(dir, "expected.json");
      if (existsSync(expectedFile)) {
        const intended: SimpleNet[] = JSON.parse(readFileSync(expectedFile, "utf8")).nets;
        const d = diffNets(intended, reference);
        expect(d.equal, report(`${name}: fixture doesn't match its intended nets (fixture bug)`, d)).toBe(true);
      }
      const ours = await zhinuNetlist(sch);
      const d = diffNets(reference, ours.nets);
      expect(d.equal, report(`${name}: Zhinü vs kicad-cli`, d) + `\n  warnings: ${ours.warnings.join("; ")}`).toBe(true);
      expect(diffNames(reference, ours.nets), `${name}: net names differ from KiCad`).toEqual([]);
    });
  }
});

describe.skipIf(!hasKicadCli || !existsSync(DEMOS))("KiCad demos vs kicad-cli", () => {
  for (const p of DEMO_PROJECTS) {
    const sch = join(DEMOS, `${p}.kicad_sch`);
    it.skipIf(!existsSync(sch))(p, async () => {
      const reference = kicadNetlist(sch);
      const ours = await zhinuNetlist(sch);
      const d = diffNets(reference, ours.nets);
      expect(d.equal, report(`${p}: Zhinü vs kicad-cli`, d) + `\n  warnings: ${ours.warnings.slice(0, 5).join("; ")}`).toBe(true);
      expect(diffNames(reference, ours.nets), `${p}: net names differ from KiCad`).toEqual([]);
    });
  }
});

// ---------- Export round trip: import → (edit) → export → kicad-cli ----------

async function importFile(schFile: string): Promise<Project> {
  const dir = schFile.slice(0, schFile.lastIndexOf("/"));
  return importKicadSchematic(schFile.slice(dir.length + 1), async (p) => readFileSync(join(dir, p), "utf8"));
}

/** Export a project to a fresh folder and return the path of its root sheet. */
function writeExport(project: Project): string {
  const dir = mkdtempSync(join(tmp, "export-"));
  for (const [file, text] of Object.entries(exportKicadSchematic(project))) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  writeFileSync(join(dir, `${project.name}.kicad_pro`), JSON.stringify({ meta: { filename: `${project.name}.kicad_pro`, version: 1 } }));
  return join(dir, project.rootFile);
}

const roundTripCases = [
  ...fixtures.map((n) => join(FIXTURES, n, `${n}.kicad_sch`)),
  ...(existsSync(DEMOS) ? DEMO_PROJECTS.map((p) => join(DEMOS, `${p}.kicad_sch`)).filter(existsSync) : []),
];

describe.skipIf(!hasKicadCli)("export round trip (import → export → kicad-cli)", () => {
  for (const sch of roundTripCases) {
    it(sch.split("/").slice(-2).join("/"), async () => {
      const original = kicadNetlist(sch);
      const exported = kicadNetlist(writeExport(await importFile(sch)));
      const d = diffNets(original, exported);
      expect(d.equal, report(`${sch}: exported file differs from original in KiCad`, d)).toBe(true);
    });
  }
});

describe.skipIf(!hasKicadCli)("wires through a junction or a bus entry's wire end (batch 32 review, D0509)", () => {
  // KiCad 9's loader runs the editor's clean-up (eeschema_helpers.cpp LoadSchematic → RecalculateConnections
  // GLOBAL_CLEANUP → CleanUp → BreakSegmentsOnJunctions), but kicad-cli has no editor: SCHEMATIC::BreakSegment
  // (schematic.cpp) adds the far piece only through m_schematicHolder, which is null there, so an unbroken wire
  // is cut at the point and its far piece dropped. Zhinü joins as KiCad's editor does, and its export writes the
  // wires broken, so kicad-cli reads the export as Zhinü does.
  const broken = join(FIXTURES, "wire_breaks/wire_breaks.kicad_sch");
  const want = [["R1.2", "R2.1", "R3.1"], ["R5.1", "R6.2", "R7.1"]];
  const joined = (nets: SimpleNet[]) => nets.map((n) => [...n.nodes].sort()).filter((g) => g.length > 1).sort((a, b) => a[0]!.localeCompare(b[0]!));
  it("kicad-cli drops the far piece of an unbroken wire; Zhinü joins it; Zhinü's export agrees with Zhinü in kicad-cli", async () => {
    const dir = mkdtempSync(join(tmp, "unbroken-"));
    const sch = join(dir, "wire_breaks.kicad_sch");
    writeFileSync(sch, unbrokenWireBreaks(readFileSync(broken, "utf8")));
    writeFileSync(join(dir, "wire_breaks.kicad_pro"), readFileSync(join(FIXTURES, "wire_breaks/wire_breaks.kicad_pro")));
    expect(joined(kicadNetlist(broken))).toEqual(want);
    // The kicad-cli quirk this guards against: R3 and R7, on the far pieces, are cut off.
    expect(joined(kicadNetlist(sch))).toEqual([["R1.2", "R2.1"], ["R5.1", "R6.2"]]);
    const ours = await zhinuNetlist(sch);
    expect(joined(ours.nets)).toEqual(want);
    expect(joined(kicadNetlist(writeExport(await importFile(sch))))).toEqual(want);
  });
});

describe.skipIf(!hasKicadCli)("edit → export → KiCad agrees with Zhinü", () => {
  const ben = { kind: "human", id: "test" } as const;
  let n = 0;
  const host = { now: () => "2026-11-07T00:00:00Z", newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}` };

  it("rc_filter: wire C1.2 to R1.1, rename a label, change a value", async () => {
    const sch0 = join(FIXTURES, "rc_filter/rc_filter.kicad_sch");
    const e = new Engine(await importFile(sch0), host);
    const sheet = "rc_filter.kicad_sch";
    const doc = e.state.sheets[sheet]!;
    const c1 = doc.symbols.find((s) => s.fields["Reference"] === "C1")!;
    const out = doc.labels.find((l) => l.text === "OUT")!;
    // C1 pin 2 is at (120, 93.81); the IN label/wire end is at (90, 80).
    e.dispatch(ben, [
      { type: "wire.add", args: { sheet, a: { x: 120, y: 93.81 }, b: { x: 90, y: 93.81 } } },
      { type: "wire.add", args: { sheet, a: { x: 90, y: 93.81 }, b: { x: 90, y: 80 } } },
      { type: "label.add", args: { sheet, kind: "global", text: "VOUT/BUF", at: { x: 120, y: 86.19 } } },
      { type: "symbol.setField", args: { uuid: c1.uuid, name: "Value", value: "220n" } },
      { type: "object.delete", args: { uuid: out.uuid! } },
    ]);
    const exported = writeExport(e.state);
    const d = diffNets(kicadNetlist(exported), toSimpleNets(computeNetlist(e.state).nets));
    expect(d.equal, report("edited rc_filter: KiCad vs Zhinü", d)).toBe(true);
    // The edit really changed connectivity: C1.2 (GND) now joins R1.1 (IN), and KiCad sees it too.
    const joined = (nets: SimpleNet[]) => nets.some((x) => x.nodes.includes("C1.2") && x.nodes.includes("R1.1"));
    expect(joined(kicadNetlist(sch0))).toBe(false);
    expect(joined(kicadNetlist(exported))).toBe(true);
    const text = readFileSync(exported, "utf8");
    expect(text).toContain('"220n"');
    expect(text).toContain('(global_label "VOUT{slash}BUF"');
    expect(text).not.toContain('(label "OUT"');
  });

  it("wire.add drawn through another wire's end puts KiCad's dot there, and kicad-cli joins the T (batch 33 x1)", async () => {
    // KiCad 9.0.8 sch_line_wire_bus_tool.cpp finishSegments: every connection point on a new wire is checked
    // with IsExplicitJunctionNeeded. A stub from C1.2 (GND) ends free at (120, 100); then a wire from the IN wire's
    // end (90, 80) down and across through (120, 100). With the dot, C1.2 joins R1.1 (IN), in Zhinü and kicad-cli.
    const sch0 = join(FIXTURES, "rc_filter/rc_filter.kicad_sch");
    const sheet = "rc_filter.kicad_sch";
    const draw = async (junctions: boolean) => {
      const e = new Engine(await importFile(sch0), host);
      e.dispatch(ben, [{ type: "wire.add", args: { sheet, a: { x: 120, y: 93.81 }, b: { x: 120, y: 100 } } }]);
      e.dispatch(ben, [
        { type: "wire.add", args: { sheet, a: { x: 90, y: 80 }, b: { x: 90, y: 100 } } },
        { type: "wire.add", args: { sheet, a: { x: 90, y: 100 }, b: { x: 130, y: 100 }, junctions } },
      ]);
      return e.state;
    };
    const joined = (nets: SimpleNet[]) => nets.some((x) => x.nodes.includes("C1.2") && x.nodes.includes("R1.1"));
    const withDot = await draw(true);
    expect(withDot.sheets[sheet]!.junctions.filter((j) => j.x === 120 && j.y === 100)).toHaveLength(1);
    const exported = writeExport(withDot);
    expect(joined(kicadNetlist(exported))).toBe(true);
    const d = diffNets(kicadNetlist(exported), toSimpleNets(computeNetlist(withDot).nets));
    expect(d.equal, report("wire through a wire's end: KiCad vs Zhinü", d)).toBe(true);
    // Without the dot (the old wire.add, which checked only its own ends) kicad-cli leaves the T apart.
    const noDot = await draw(false);
    expect(noDot.sheets[sheet]!.junctions.some((j) => j.x === 120 && j.y === 100)).toBe(false);
    expect(joined(kicadNetlist(writeExport(noDot)))).toBe(false);
  });

  it("orientations: rotate and mirror parts", async () => {
    const e = new Engine(await importFile(join(FIXTURES, "orientations/orientations.kicad_sch")), host);
    const doc = e.state.sheets["orientations.kicad_sch"]!;
    const r = (ref: string) => doc.symbols.find((s) => s.fields["Reference"] === ref)!.uuid;
    e.dispatch(ben, [
      { type: "symbol.rotate", args: { uuid: r("R5"), rotation: 90 } },
      { type: "symbol.mirror", args: { uuid: r("R2"), mirror: "x" } },
      { type: "symbol.move", args: { uuid: r("R6"), at: { x: 95, y: 110 } } },
    ]);
    const d = diffNets(kicadNetlist(writeExport(e.state)), toSimpleNets(computeNetlist(e.state).nets));
    expect(d.equal, report("edited orientations: KiCad vs Zhinü", d)).toBe(true);
  });

  it("editing hotkeys (R, X, Y) and moving: KiCad reads the result the same way, fields move with parts", async () => {
    const e = new Engine(await importFile(join(FIXTURES, "orientations/orientations.kicad_sch")), host);
    const doc = e.state.sheets["orientations.kicad_sch"]!;
    const sym = (ref: string) => doc.symbols.find((s) => s.fields["Reference"] === ref)!;
    const t = (ref: string, op: string) => ({ type: "symbol.transform", args: { uuid: sym(ref).uuid, op } });
    const r1 = sym("R1");
    e.dispatch(ben, [
      t("R1", "rotateCCW"), t("R1", "mirrorX"), t("R1", "rotateCCW"),
      t("R2", "mirrorY"), t("R2", "rotateCW"),
      t("R3", "mirrorX"), t("R3", "mirrorY"),
      { type: "symbol.move", args: { uuid: r1.uuid, at: { x: r1.at.x + 12.7, y: r1.at.y + 5.08 } } },
    ]);
    const exported = writeExport(e.state);
    const d = diffNets(kicadNetlist(exported), toSimpleNets(computeNetlist(e.state).nets));
    expect(d.equal, report("hotkey-edited orientations: KiCad vs Zhinü", d)).toBe(true);
    // The Reference field moved with R1, in the model and in the exported file.
    const ref0 = r1.fieldStyles["Reference"]!.at;
    const moved = e.state.sheets["orientations.kicad_sch"]!.symbols.find((s) => s.uuid === r1.uuid)!.fieldStyles["Reference"]!.at;
    expect(moved).toEqual({ x: ref0.x + 12.7, y: ref0.y + 5.08 });
    expect(readFileSync(exported, "utf8")).toMatch(new RegExp(`\\(property "Reference" "R1"\\s*\\(at ${moved.x} ${moved.y}`));
  });

  it("a pin added to a sheet box that came from KiCad is exported, and KiCad connects through it like Zhinü", async () => {
    const e = new Engine(await importFile(join(FIXTURES, "reused_sheet/reused_sheet.kicad_sch")), host);
    const root = e.state.sheets["reused_sheet.kicad_sch"]!;
    const stageB = root.sheets.find((x) => x.name === "stage_b")!;
    const c1 = pinLocation(e.state, "C201", "1")!; // C1.1 inside stage_b's copy
    e.dispatch(ben, [
      { type: "sheetPin.add", args: { sheet: stageB.uuid, name: "TAP", side: "left", offset: 5.08 } },
      { type: "label.add", args: { sheet: "stage.kicad_sch", kind: "hierarchical", text: "TAP", at: c1.at } },
    ]);
    const pin = e.state.sheets["reused_sheet.kicad_sch"]!.sheets.find((x) => x.uuid === stageB.uuid)!.pins.find((p) => p.name === "TAP")!;
    e.dispatch(ben, { type: "label.add", args: { sheet: "reused_sheet.kicad_sch", kind: "global", text: "TAP_B", at: pin.at } });
    const exported = writeExport(e.state);
    expect(readFileSync(exported, "utf8")).toMatch(/\(pin "TAP" passive/);
    const d = diffNets(kicadNetlist(exported), toSimpleNets(computeNetlist(e.state).nets));
    expect(d.equal, report("pin on an imported sheet box: KiCad vs Zhinü", d)).toBe(true);
    expect(toSimpleNets(computeNetlist(e.state).nets).find((n) => n.nodes.includes("C201.1"))!.name).toBe("TAP_B");
  });

  it("a new sub-sheet with a pin and a hierarchical label: KiCad connects through it like Zhinü (D0042)", async () => {
    const e = new Engine(await importFile(join(FIXTURES, "rc_filter/rc_filter.kicad_sch")), host);
    const root = "rc_filter.kicad_sch";
    const rdoc = e.state.sheets[root]!;
    const out = rdoc.labels.find((l) => l.text === "OUT")!;
    const sheetId = e.dispatch(ben, { type: "sheet.add", args: { parent: root, name: "load", file: "load.kicad_sch", at: { x: 150, y: 50 }, size: { x: 25.4, y: 20.32 } } }).created[0]!;
    e.dispatch(ben, [
      { type: "sheetPin.add", args: { sheet: sheetId, name: "IN", side: "left", offset: 5.08, shape: "input" } },
      // Parent: the pin joins the OUT net by a wire from OUT's label to the pin.
      { type: "wire.add", args: { sheet: root, a: out.at, b: { x: out.at.x, y: 55.08 } } },
      { type: "wire.add", args: { sheet: root, a: { x: out.at.x, y: 55.08 }, b: { x: 150, y: 55.08 } } },
      // Child: a resistor whose pin 1 carries the hierarchical label IN, pin 2 to GND by a label.
      { type: "symbol.place", args: { sheet: "load.kicad_sch", libSymbol: rdoc.libSymbols["Device:R"], kicad: rdoc.kicad!.libSymbols["Device:R"], at: { x: 100, y: 100 }, reference: "R9" } },
      { type: "label.add", args: { sheet: "load.kicad_sch", kind: "hierarchical", text: "IN", at: { x: 100, y: 96.19 }, shape: "input" } },
    ]);
    const ours = toSimpleNets(computeNetlist(e.state).nets);
    expect(ours.some((n) => n.nodes.includes("R9.1") && n.nodes.includes("R1.2"))).toBe(true);
    const d = diffNets(kicadNetlist(writeExport(e.state)), ours);
    expect(d.equal, report("rc_filter with a new sub-sheet: KiCad vs Zhinü", d)).toBe(true);
  });

  it("sheet pins on the top and bottom edges (angles 90 and 270, KiCad's sch_sheet_pin.cpp sides): KiCad connects through them like Zhinü (item 26)", async () => {
    const e = new Engine(await importFile(join(FIXTURES, "rc_filter/rc_filter.kicad_sch")), host);
    const root = "rc_filter.kicad_sch";
    const rdoc = e.state.sheets[root]!;
    const sheetId = e.dispatch(ben, { type: "sheet.add", args: { parent: root, name: "lamps", file: "lamps.kicad_sch", at: { x: 150, y: 50 }, size: { x: 25.4, y: 20.32 } } }).created[0]!;
    e.dispatch(ben, [
      { type: "sheetPin.add", args: { sheet: sheetId, name: "IGN", side: "top", offset: 5.08, shape: "input" } },
      { type: "sheetPin.add", args: { sheet: sheetId, name: "RET", side: "bottom", offset: 10.16 } },
      { type: "symbol.place", args: { sheet: "lamps.kicad_sch", libSymbol: rdoc.libSymbols["Device:R"], kicad: rdoc.kicad!.libSymbols["Device:R"], at: { x: 100, y: 100 }, reference: "R9" } },
      { type: "label.add", args: { sheet: "lamps.kicad_sch", kind: "hierarchical", text: "IGN", at: { x: 100, y: 96.19 }, shape: "input" } },
      { type: "label.add", args: { sheet: "lamps.kicad_sch", kind: "hierarchical", text: "RET", at: { x: 100, y: 103.81 } } },
    ]);
    const pins = e.state.sheets[root]!.sheets.find((x) => x.uuid === sheetId)!.pins;
    expect(pins.map((p) => [p.name, p.at, p.angle])).toEqual([["IGN", { x: 155.08, y: 50 }, 90], ["RET", { x: 160.16, y: 70.32 }, 270]]);
    // Parent: a wire up from the top pin to a global label, and one down from the bottom pin.
    e.dispatch(ben, [
      { type: "wire.add", args: { sheet: root, a: { x: 155.08, y: 50 }, b: { x: 155.08, y: 44.92 } } },
      { type: "label.add", args: { sheet: root, kind: "global", text: "IGN_SW", at: { x: 155.08, y: 44.92 }, angle: 90 } },
      { type: "wire.add", args: { sheet: root, a: { x: 160.16, y: 70.32 }, b: { x: 160.16, y: 75.4 } } },
      { type: "label.add", args: { sheet: root, kind: "global", text: "LAMP_RET", at: { x: 160.16, y: 75.4 }, angle: 270 } },
    ]);
    const ours = toSimpleNets(computeNetlist(e.state).nets);
    expect(ours.find((n) => n.nodes.includes("R9.1"))!.name).toBe("IGN_SW");
    expect(ours.find((n) => n.nodes.includes("R9.2"))!.name).toBe("LAMP_RET");
    const exported = writeExport(e.state);
    expect(readFileSync(exported, "utf8")).toMatch(/\(pin "IGN" input\s*\(at 155\.08 50 90\)/);
    expect(readFileSync(exported, "utf8")).toMatch(/\(pin "RET" passive\s*\(at 160\.16 70\.32 270\)/);
    const d = diffNets(kicadNetlist(exported), ours);
    expect(d.equal, report("rc_filter with top and bottom sheet pins: KiCad vs Zhinü", d)).toBe(true);
  });

  it("a drawn symbol with a schematic behind it (pin in the middle of the body, one outside it): exported as a sheet box and flattened, KiCad connects like Zhinü (D0166)", async () => {
    const { adaptSymbolViews, planBoxSymbol } = await import("@zhinu/core");
    const e = new Engine(await importFile(join(FIXTURES, "rc_filter/rc_filter.kicad_sch")), host);
    const root = "rc_filter.kicad_sch";
    const rdoc = e.state.sheets[root]!;
    // The symbol editor's output: a 10.16 mm body, IN on its left edge, MID dead centre (a dot), OUT outside, touching nothing.
    const plan = planBoxSymbol({ name: "Blk", reference: "X", shapes: [{ kind: "rect", a: { x: -5.08, y: 5.08 }, b: { x: 5.08, y: -5.08 }, fill: true }, { kind: "text", at: { x: 0, y: 3 }, text: "blk" }], pins: [
      { number: "1", name: "IN", type: "input", at: { x: -7.62, y: 0 }, angle: 0, length: 2.54 },
      { number: "2", name: "MID", at: { x: 0, y: 0 }, angle: 0, length: 0 },
      { number: "3", name: "OUT", type: "output", at: { x: 10.16, y: 2.54 }, angle: 180, length: 0 },
    ] });
    expect(plan.checks.filter((c) => !c.ok && c.level === "error")).toEqual([]);
    const blk = parseSymbolLibrary(plan.kicad, "Zhinu_Datasheet").get("Blk")!;
    expect(blk.symbol.pins.map((p) => [p.name, p.at.x, p.at.y, p.length])).toEqual([["IN", -7.62, 0, 2.54], ["MID", 0, 0, 0], ["OUT", 10.16, 2.54, 0]]);
    const R = { libSymbol: rdoc.libSymbols["Device:R"], kicad: rdoc.kicad!.libSymbols["Device:R"] };
    const x1 = e.dispatch(ben, { type: "symbol.place", args: { sheet: root, libSymbol: blk.symbol, kicad: blk.kicad, at: { x: 177.8, y: 101.6 }, reference: "X1" } }).created[0]!;
    // IN (170.18, 101.6) ← R1's net by a wire from the OUT label; MID (177.8, 101.6) and OUT (187.96, 99.06) to new resistors.
    const out = rdoc.labels.find((l) => l.text === "OUT")!;
    e.dispatch(ben, [
      // Around C1, not straight down over C1.2's pin: KiCad (and wire.add since batch 33 x1) dots a pin a wire runs over.
      { type: "wire.add", args: { sheet: root, a: out.at, b: { x: 125.73, y: out.at.y } } },
      { type: "wire.add", args: { sheet: root, a: { x: 125.73, y: out.at.y }, b: { x: 125.73, y: 101.6 } } },
      { type: "wire.add", args: { sheet: root, a: { x: 125.73, y: 101.6 }, b: { x: 170.18, y: 101.6 } } },
      { type: "symbol.place", args: { sheet: root, ...R, at: { x: 177.8, y: 120.65 }, reference: "R20" } },
      { type: "wire.add", args: { sheet: root, a: { x: 177.8, y: 101.6 }, b: { x: 177.8, y: 116.84 } } },
      { type: "symbol.place", args: { sheet: root, ...R, at: { x: 200.66, y: 102.87 }, reference: "R21" } },
      { type: "wire.add", args: { sheet: root, a: { x: 187.96, y: 99.06 }, b: { x: 200.66, y: 99.06 } } },
      { type: "symbol.linkSchematic", args: { uuid: x1, file: "blk.kicad_sch" } },
    ]);
    const child = e.state.sheets["blk.kicad_sch"]!;
    const at = (t: string) => child.labels.find((l) => l.text === t)!.at;
    e.dispatch(ben, (["IN", "MID", "OUT"] as const).map((t, i) => ({ type: "symbol.place", args: { sheet: "blk.kicad_sch", ...R, at: { x: at(t).x, y: at(t).y + 3.81 }, reference: `R3${i}` } })));
    const ours = toSimpleNets(computeNetlist(e.state).nets);
    expect(ours.find((n) => n.nodes.includes("R30.1"))!.nodes).toContain("R1.2");
    expect(ours.find((n) => n.nodes.includes("R31.1"))!.nodes).toContain("R20.1");
    expect(ours.find((n) => n.nodes.includes("R32.1"))!.nodes).toContain("R21.1");
    // As a sheet box (the default): the same nets, the same names.
    const asBox = adaptSymbolViews(e.state, "sheet");
    expect(asBox.changes.map((c) => c.reference)).toEqual(["X1"]);
    const boxFile = writeExport(asBox.project);
    expect(readFileSync(boxFile, "utf8")).toMatch(/\(property "Sheetname" "X1"/);
    const ref = kicadNetlist(boxFile);
    const d = diffNets(ref, ours);
    expect(d.equal, report("drawn symbol as a sheet box: KiCad vs Zhinü", d)).toBe(true);
    expect(diffNames(ref, ours)).toEqual([]);
    // Flattened: the same connections (names change, as the report says).
    const flat = adaptSymbolViews(e.state, "flatten");
    expect(flat.changes[0]!.message).toMatch(/flattened/);
    const df = diffNets(kicadNetlist(writeExport(flat.project)), ours);
    expect(df.equal, report("drawn symbol flattened: KiCad vs Zhinü", df)).toBe(true);
  });

  it("dragging a part (G) keeps its wires attached and orthogonal; no-connect flags export (KiCad agrees)", async () => {
    const e = new Engine(await importFile(join(FIXTURES, "rc_filter/rc_filter.kicad_sch")), host);
    const sheet = "rc_filter.kicad_sch";
    const r1 = e.state.sheets[sheet]!.symbols.find((s) => s.fields["Reference"] === "R1")!;
    const before = toSimpleNets(computeNetlist(e.state).nets);
    e.dispatch(ben, { type: "objects.drag", args: { uuids: [r1.uuid], delta: { x: 5.08, y: -7.62 } } });
    const doc = e.state.sheets[sheet]!;
    for (const w of doc.wires) expect(w.a.x === w.b.x || w.a.y === w.b.y, "every wire stays horizontal or vertical").toBe(true);
    const after = toSimpleNets(computeNetlist(e.state).nets);
    expect(diffNets(before, after).equal, "the circuit is unchanged by a drag").toBe(true);
    const d = diffNets(kicadNetlist(writeExport(e.state)), after);
    expect(d.equal, report("dragged rc_filter: KiCad vs Zhinü", d)).toBe(true);

    // A no-connect flag on a fresh, unwired part's pin: KiCad and Zhinü agree on its (unconnected) net.
    const rdoc = e.state.sheets[sheet]!;
    e.dispatch(ben, [
      { type: "symbol.place", args: { sheet, libSymbol: rdoc.libSymbols["Device:R"], kicad: rdoc.kicad!.libSymbols["Device:R"], at: { x: 160, y: 60 }, reference: "R8" } },
      { type: "noconnect.toggle", args: { sheet, at: { x: 160, y: 56.19 } } },
    ]);
    const d2 = diffNets(kicadNetlist(writeExport(e.state)), toSimpleNets(computeNetlist(e.state).nets));
    expect(d2.equal, report("no-connect: KiCad vs Zhinü", d2)).toBe(true);
    expect(readFileSync(writeExport(e.state), "utf8")).toContain("(no_connect");
  });

  it("moving and rotating a group (parts, wires, labels) in one step: KiCad agrees", async () => {
    const e = new Engine(await importFile(join(FIXTURES, "rc_filter/rc_filter.kicad_sch")), host);
    const doc = e.state.sheets["rc_filter.kicad_sch"]!;
    const all = [...doc.symbols.map((s) => s.uuid), ...doc.wires.map((w) => w.uuid!), ...doc.labels.map((l) => l.uuid!)];
    const before = toSimpleNets(computeNetlist(e.state).nets);
    e.dispatch(ben, [
      { type: "objects.rotate", args: { uuids: all, center: { x: 101.6, y: 88.9 }, ccw: true } },
      { type: "objects.move", args: { uuids: all, delta: { x: 25.4, y: -12.7 } } },
    ]);
    const after = toSimpleNets(computeNetlist(e.state).nets);
    expect(diffNets(before, after).equal, "turning and moving everything together keeps the circuit").toBe(true);
    const d = diffNets(kicadNetlist(writeExport(e.state)), after);
    expect(d.equal, report("group-rotated rc_filter: KiCad vs Zhinü", d)).toBe(true);
  });

  it("a wire ending on another wire's middle gets a junction, and KiCad connects it", async () => {
    const e = new Engine(await importFile(join(FIXTURES, "rc_filter/rc_filter.kicad_sch")), host);
    const sheet = "rc_filter.kicad_sch";
    const w = e.state.sheets[sheet]!.wires.find((x) => x.a.y === x.b.y && Math.abs(x.a.x - x.b.x) >= 5)!;
    const mid = { x: Math.round(((w.a.x + w.b.x) / 2) / 1.27) * 1.27, y: w.a.y };
    const before = e.state.sheets[sheet]!.junctions.length;
    e.dispatch(ben, [
      { type: "wire.add", args: { sheet, a: mid, b: { x: mid.x, y: mid.y + 10.16 } } },
      { type: "label.add", args: { sheet, kind: "local", text: "TAP", at: { x: mid.x, y: mid.y + 10.16 } } },
    ]);
    expect(e.state.sheets[sheet]!.junctions.length).toBe(before + 1);
    const d = diffNets(kicadNetlist(writeExport(e.state)), toSimpleNets(computeNetlist(e.state).nets));
    expect(d.equal, report("T-joined rc_filter: KiCad vs Zhinü", d)).toBe(true);
  });

  it("buses drawn in Zhinü (bus wires, bus labels, members unfolded with entries, a bus into a sub-sheet): KiCad reads the same nets (D0089)", async () => {
    // The buses fixture with every bus, entry, wire and label taken away: only the parts and the sheet box stay.
    const original = join(FIXTURES, "buses/buses.kicad_sch");
    const e = new Engine(await importFile(original), host);
    const root = "buses.kicad_sch", child = "addr.kicad_sch";
    e.dispatch(ben, Object.values(e.state.sheets).flatMap((d) => [...d.buses, ...d.busEntries, ...d.wires, ...d.labels].map((o) => ({ type: "object.delete", args: { uuid: o.uuid! } }))));
    for (const d of Object.values(e.state.sheets)) expect([d.buses, d.busEntries, d.wires, d.labels].flat()).toEqual([]);
    const at = (pin: string) => pinLocation(e.state, ...(pin.split(".") as [string, string]))!.at;
    /** KiCad's C on a bus: entry 2.54 above the pin's height, then a wire to the pin; the label lands where the wire's first leg ends (here the pin). */
    const unfold = (sheet: string, busX: number, pin: string, member: string) => {
      const p = at(pin);
      const dx = p.x < busX ? -2.54 : 2.54;
      return { type: "bus.unfold", args: { sheet, at: { x: busX, y: Math.round((p.y - 2.54) * 1e4) / 1e4 }, member, size: { x: dx, y: 2.54 }, wire: [p] } };
    };
    const X = 85.09;
    e.dispatch(ben, [
      // Vector bus with a corner and a T.
      { type: "bus.add", args: { sheet: root, a: { x: X, y: 46.99 }, b: { x: X, y: 86.36 } } },
      { type: "bus.add", args: { sheet: root, a: { x: X, y: 76.2 }, b: { x: 100.33, y: 76.2 } } },
      { type: "label.add", args: { sheet: root, kind: "local", text: "D[0..7]", at: { x: 100.33, y: 76.2 } } },
      // Group buses.
      { type: "bus.add", args: { sheet: root, a: { x: X, y: 96.52 }, b: { x: X, y: 106.68 } } },
      { type: "label.add", args: { sheet: root, kind: "local", text: "I2C{SDA SCL}", at: { x: X, y: 96.52 } } },
      { type: "bus.add", args: { sheet: root, a: { x: X, y: 119.38 }, b: { x: X, y: 129.54 } } },
      { type: "label.add", args: { sheet: root, kind: "local", text: "{CLK EN}", at: { x: X, y: 119.38 } } },
      // Into the sub-sheet: ADDR[0..3] here, A[0..3] inside.
      { type: "bus.add", args: { sheet: root, a: { x: 127, y: 25.4 }, b: { x: 127, y: 45.72 } } },
      { type: "bus.add", args: { sheet: root, a: { x: 127, y: 25.4 }, b: { x: 139.7, y: 25.4 } } },
      { type: "label.add", args: { sheet: root, kind: "local", text: "ADDR[0..3]", at: { x: 127, y: 45.72 } } },
      { type: "bus.add", args: { sheet: child, a: { x: X, y: 53.34 }, b: { x: X, y: 68.58 } } },
      { type: "label.add", args: { sheet: child, kind: "hierarchical", text: "A[0..3]", at: { x: X, y: 53.34 } } },
    ]);
    e.dispatch(ben, [
      ...[1, 2, 3, 4, 5, 6, 7, 8].flatMap((n) => [unfold(root, X, `J1.${n}`, `D${n - 1}`), unfold(root, X, `J2.${n}`, `D${n - 1}`)]),
      ...[1, 2].flatMap((n) => [
        unfold(root, X, `J3.${n}`, n === 1 ? "I2C.SDA" : "I2C.SCL"), unfold(root, X, `J4.${n}`, n === 1 ? "I2C.SDA" : "I2C.SCL"),
        unfold(root, X, `J5.${n}`, n === 1 ? "CLK" : "EN"), unfold(root, X, `J6.${n}`, n === 1 ? "CLK" : "EN"),
      ]),
      ...[1, 2, 3, 4].flatMap((n) => [unfold(root, 127, `J9.${n}`, `ADDR${n - 1}`), unfold(child, X, `J8.${n}`, `A${n - 1}`)]),
    ]);
    const exported = writeExport(e.state);
    const ref = kicadNetlist(exported);
    const ours = toSimpleNets(computeNetlist(e.state).nets);
    const d = diffNets(ref, ours);
    expect(d.equal, report("buses drawn in Zhinü: KiCad vs Zhinü", d)).toBe(true);
    expect(diffNames(ref, ours), "net names differ from KiCad").toEqual([]);
    // And they are the nets the fixture (drawn the way KiCad's editor saves) has.
    const want = diffNets(kicadNetlist(original), ref);
    expect(want.equal, report("buses drawn in Zhinü vs the KiCad fixture", want)).toBe(true);
    // KiCad's way of saving: the bus is broken at its entries, so no entry sits inside a bus segment.
    const text = readFileSync(exported, "utf8");
    expect((text.match(/\(bus_entry/g) ?? []).length).toBe(28);
    // The bus T got its junction from bus.add.
    expect(e.state.sheets[root]!.junctions).toEqual([{ x: X, y: 76.2 }]);
    expect((text.match(/\(bus\s/g) ?? []).length).toBeGreaterThan(8);
  });

  it("copy and paste of buses with their entries, wires, bus labels and parts: KiCad reads the pasted copy the same way (D0043, D0089)", async () => {
    const e = new Engine(await importFile(join(FIXTURES, "buses/buses.kicad_sch")), host);
    const root = "buses.kicad_sch";
    const doc = e.state.sheets[root]!;
    const uuids = [doc.symbols, doc.wires, doc.buses, doc.busEntries, doc.labels].flat().map((o) => o.uuid!);
    const clip = copyObjects(doc, uuids, { x: 0, y: 0 }, undefined);
    expect(clip.buses.length).toBeGreaterThan(4);
    expect(clip.busEntries.length).toBeGreaterThan(20);
    // Pasted 127 mm to the right.
    e.dispatch(ben, pasteCommands(clip, root, { x: 127, y: 0 }), { why: "paste" });
    expect(e.state.sheets[root]!.buses).toHaveLength(2 * clip.buses.length);
    const ref = kicadNetlist(writeExport(e.state));
    const ours = toSimpleNets(computeNetlist(e.state).nets);
    const d = diffNets(ref, ours);
    expect(d.equal, report("pasted buses: KiCad vs Zhinü", d)).toBe(true);
    expect(diffNames(ref, ours), "net names differ from KiCad").toEqual([]);
  });

  const LIBS = process.env.KICAD_SYMBOL_DIR ?? "/usr/share/kicad/symbols";
  const lib = (name: string) => parseSymbolLibrary(readFileSync(join(LIBS, `${name}.kicad_sym`), "utf8"), name);

  it.skipIf(!existsSync(LIBS))("place new parts from KiCad libraries (incl. derived LM358), wire them, export", async () => {
    const device = lib("Device"), power = lib("power"), amps = lib("Amplifier_Operational");
    const lm358 = amps.get("LM358")!;
    // Derived symbol flattened: same pins as its parent LM2904, its own name.
    expect(lm358.symbol.pins.map((p) => p.number).sort()).toEqual(amps.get("LM2904")!.symbol.pins.map((p) => p.number).sort());
    expect(lm358.kicad).toContain('(symbol "Amplifier_Operational:LM358"');
    expect(lm358.kicad).not.toContain("extends");

    const e = new Engine(await importFile(join(FIXTURES, "rc_filter/rc_filter.kicad_sch")), host);
    const sheet = "rc_filter.kicad_sch";
    const place = (entry: { symbol: unknown; kicad: string }, at: [number, number], extra: Record<string, unknown> = {}) =>
      ({ type: "symbol.place", args: { sheet, libSymbol: entry.symbol, kicad: entry.kicad, at: { x: at[0], y: at[1] }, ...extra } });
    const r = e.dispatch(ben, [
      place(device.get("R")!, [150, 80], { fields: { Value: "1k" } }), // auto → R2
      place(lm358, [180, 80], { unit: 1 }), // auto → U1
      place(lm358, [180, 120], { unit: 3, reference: "U1" }), // power unit of the same U1
      place(power.get("GND")!, [150, 83.81]), // on R2 pin 2
    ]);
    const doc = e.state.sheets[sheet]!;
    const refs = r.created.map((id) => doc.symbols.find((s) => s.uuid === id)!.annotations[0]!.reference);
    expect(refs.slice(0, 3)).toEqual(["R2", "U1", "U1"]);
    // R2 pin 1 (150, 76.19) → U1 pin 3 (+ input). Pin positions come from the library.
    const u1 = doc.symbols.find((s) => s.uuid === r.created[1])!;
    const { applyTransform, symbolTransform } = await import("@zhinu/core");
    const pin = (num: string) => applyTransform(u1.at, symbolTransform(0, null), lm358.symbol.pins.find((p) => p.number === num && p.unit === 1)!.at);
    const p3 = pin("3");
    e.dispatch(ben, [
      { type: "wire.add", args: { sheet, a: { x: 150, y: 76.19 }, b: { x: 150, y: p3.y } } },
      { type: "wire.add", args: { sheet, a: { x: 150, y: p3.y }, b: p3 } },
    ]);
    const exported = writeExport(e.state);
    const ref = kicadNetlist(exported);
    const d = diffNets(ref, toSimpleNets(computeNetlist(e.state).nets));
    expect(d.equal, report("placed parts: KiCad vs Zhinü", d)).toBe(true);
    expect(ref.some((n) => n.nodes.includes("R2.1") && n.nodes.includes("U1.3"))).toBe(true);
    expect(ref.some((n) => n.nodes.includes("R2.2") && n.nodes.includes("C1.2"))).toBe(true); // both on GND
  });


  it.skipIf(!existsSync(LIBS))("a paper drawing read into parts (item 23): lettered terminals are pins, the module is a sub-sheet, no pin on a pin, KiCad agrees", async () => {
    const { planReading, buildReading, parseReading } = await import("@zhinu/core");
    const cache = new Map<string, Map<string, { symbol: never; kicad: string }>>();
    const lookup = (libId: string) => {
      const [l, n] = libId.split(":") as [string, string];
      if (!cache.has(l)) cache.set(l, existsSync(join(LIBS, `${l}.kicad_sym`)) ? (lib(l) as never) : new Map());
      return cache.get(l)!.get(n);
    };
    const reading = parseReading(readFileSync(join(REPO, "fixtures/paper-schematic/lamp-panel.reading.json"), "utf8"))!;
    const plan = planReading(reading, lookup, new Set(["R1", "C1"]), { box: (pl) => parseSymbolLibrary(pl.kicad, pl.libId.split(":")[0]!).get(pl.name) });
    expect(plan.problems).toEqual([]);
    const e = new Engine(await importFile(join(FIXTURES, "rc_filter/rc_filter.kicad_sch")), host);
    const root = "rc_filter.kicad_sch";
    const out = buildReading(plan, e.state, root, { x: 20, y: 120, w: 300, h: 204 }, lookup);
    e.dispatch(ben, out.commands as never);
    const insts = sheetInstances(e.state);
    expect(insts).toHaveLength(2);
    const box = e.state.sheets[root]!.sheets[0]!;
    expect(box.name).toBe("Warning Lamp Circuit");
    // Its terminals along the top, as drawn.
    expect(box.pins.map((p) => [p.name, p.angle, p.at.y])).toEqual(["IGN", "OIL", "TEMP", "TEST"].map((n) => [n, 90, box.at.y]));
    const child = e.state.sheets[box.file]!;
    const refsOn = (d: typeof child) => d.symbols.filter((x) => d.libSymbols[x.libId]?.power === "none").map((x) => x.fields["Reference"]).sort();
    expect(refsOn(child)).toEqual(["D1", "D2", "L1", "L2"]);
    // Named terminals are pins, as printed.
    const symOf = (ref: string) => e.state.sheets[root]!.symbols.find((x) => x.fields["Reference"] === ref)!;
    const pinsOf = (ref: string) => e.state.sheets[root]!.libSymbols[symOf(ref).libId]!.pins.map((p) => p.number).sort();
    expect(pinsOf("S1")).toEqual(["ACC", "B", "IG", "ST"]);
    expect(pinsOf("FG")).toEqual(["E", "I", "S"]);
    expect(symOf("LA1").libId).toBe("Device:Lamp");
    expect(symOf("RT1").libId).toBe("Device:R_Variable");
    expect(symOf("K1").libId).toBe("Relay:Relay_SPDT");
    expect(symOf("M1").libId).toBe("Motor:Motor_DC");
    // Placement follows the drawing: left to right and top to bottom as on the image.
    const x = (r: string) => symOf(r).at.x, y = (r: string) => symOf(r).at.y;
    expect(x("BT1")).toBeLessThan(x("S1"));
    expect(x("S1")).toBeLessThan(x("K1"));
    expect(x("K1")).toBeLessThan(x("M1"));
    expect(x("S2")).toBeLessThan(x("LA1"));
    expect(y("K1")).toBeLessThan(y("SW1"));
    expect(y("S1")).toBeLessThan(y("RT2"));
    // No two parts' pins coincide; no two parts at the same spot (D0163).
    const erc = runErc(e.state);
    expect(erc.filter((v) => v.rule === "pin_touch" || v.rule === "same_position").map((v) => v.message)).toEqual([]);
    // Connections as read, through the sub-sheet.
    const ours = toSimpleNets(computeNetlist(e.state).nets);
    const netOf = (node: string) => ours.find((n) => n.nodes.includes(node))?.nodes.sort();
    expect(netOf("SW1.1")).toEqual(["D1.2", "L1.1", "SW1.1"]);
    expect(netOf("L1.2")).toEqual(expect.arrayContaining(["F1.2", "FG.I", "L1.2", "L2.2", "S2.1"]));
    expect(netOf("D1.1")).toEqual(["D1.1", "D2.1", "SW3.1"]);
    expect(netOf("S1.B")).toEqual(["BT1.1", "K1.11", "S1.B"]); // the battery's + is its pin 1
    const d = diffNets(kicadNetlist(writeExport(e.state)), ours);
    expect(d.equal, report("paper drawing read into a design: KiCad vs Zhinü", d)).toBe(true);
  });
});


// ---------- Electrical rules check (D0046) ----------

/** The rules Zhinü ports; kicad-cli doesn't run the annotation checks (duplicate_reference, unannotated). */
const ERC_RULES = new Set(["pin_to_pin", "pin_not_driven", "power_pin_not_driven", "pin_not_connected", "label_dangling", "global_label_dangling", "hier_label_mismatch", "no_connect_connected", "no_connect_dangling", "endpoint_off_grid"]);

/** The electrical violations kicad-cli reports, as "rule severity R1.2 & U1.3". */
function kicadErc(schFile: string): string[] {
  const out = join(tmp, `${Math.random().toString(36).slice(2)}.json`);
  kicadCliSync(["sch", "erc", "--format", "json", "--severity-all", "-o", out, schFile]);
  const report = JSON.parse(readFileSync(out, "utf8")) as { sheets: { violations: { type: string; severity: string; items: { description: string }[] }[] }[] };
  const name = (d: string) => {
    const pin = d.match(/^Symbol (\S+) (?:Hidden )?[Pp]in (\S*) /);
    if (pin) return `${pin[1]}.${pin[2]}`;
    const label = d.match(/^(Label|Global Label|Hierarchical Label) '(.*)'$/);
    if (label) return `${label[1]!.toLowerCase()} ${label[2]}`;
    if (/^(Horizontal|Vertical) Wire/.test(d) || d.startsWith("Wire")) return "wire";
    if (/^(Horizontal|Vertical) Bus/.test(d)) return "bus";
    if (d === "No Connect") return "no-connect";
    return d.replace(/^Hierarchical Sheet Pin (.*)$/, "sheet pin $1");
  };
  return report.sheets
    .flatMap((s) => s.violations)
    .filter((v) => ERC_RULES.has(v.type))
    .map((v) => `${v.type} ${v.severity} ${v.items.map((i) => name(i.description)).join(" & ")}`)
    .sort();
}

/**
 * Zhinü's violations in the same form. KiCad's report describes a part on a
 * reused sheet by its first copy's designator (vme-wren: "J1" for J5, skipping unannotated "#PWR?" copies), so the
 * comparison does the same; Zhinü's own results use the right one.
 */
function zhinuErc(p: Project): string[] {
  const firstRef = new Map<string, string>();
  for (const d of Object.values(p.sheets)) for (const s of d.symbols) firstRef.set(s.uuid, s.annotations.find((a) => !a.reference.endsWith("?"))?.reference ?? "");
  return runErc(p)
    .filter((v) => ERC_RULES.has(v.rule))
    .map((v) => `${v.rule} ${v.severity} ${v.items.map((i) => (v.rule !== "endpoint_off_grid" && i.ref && i.pin && i.uuid ? `${firstRef.get(i.uuid) ?? i.ref}.${i.pin}` : i.text)).join(" & ")}`)
    .sort();
}

describe.skipIf(!hasKicadCli)("powered nets instead of PWR_FLAGs (batch 14 item 20, D0332)", () => {
  it("import: a KiCad PWR_FLAG's net is powered; the flag stays in the model for the round trip", async () => {
    const project = await importFile(join(FIXTURES, "no_connect_names/no_connect_names.kicad_sch"));
    expect(Object.values(project.nets ?? {}).some((n) => n.powered?.inferred)).toBe(true);
  });

  it("export: every net marked powered gets a PWR_FLAG, so kicad-cli's ERC finds no undriven power pins on it", async () => {
    let marked = 0;
    for (const sch of roundTripCases) {
      const project = await importFile(sch);
      const nets = [...new Set(runErc(project).filter((v) => v.rule === "power_pin_not_driven" && v.net).map((v) => v.net!))];
      if (!nets.length) continue;
      const e = new Engine(project, { now: () => "2026-11-27T00:00:00Z", newId: () => crypto.randomUUID() });
      for (const net of nets) e.dispatch({ kind: "human", id: "test" }, { type: "net.setPowered", args: { net, powered: true } });
      marked += nets.length;
      expect(zhinuErc(e.state).filter((x) => x.startsWith("power_pin_not_driven")), sch).toEqual([]);
      expect(kicadErc(writeExport(e.state)).filter((x) => x.startsWith("power_pin_not_driven")), sch).toEqual([]);
    }
    expect(marked).toBeGreaterThan(0);
  }, 300_000);
});

describe.skipIf(!hasKicadCli)("ERC: same violations as kicad-cli sch erc", () => {
  for (const sch of roundTripCases) {
    it(sch.split("/").slice(-2).join("/"), async () => {
      const project = await importFile(sch);
      // Bus entries aren't modelled yet: off-grid warnings are compared only on designs without them (D0053).
      const busEntries = Object.values(project.sheets).some((d) => d.busEntries.length > 0);
      const drop = (xs: string[]) => (busEntries ? xs.filter((x) => !x.startsWith("endpoint_off_grid")) : xs);
      expect(drop(zhinuErc(project))).toEqual(drop(kicadErc(sch)));
    });
  }

  it("edited designs: a lonely label and global label, no-connects on a connected pin and on nothing, sheet pin and label without partners (D0053)", async () => {
    const ben = { kind: "human", id: "test" } as const;
    let n = 0;
    const host = { now: () => "2026-11-13T00:00:00Z", newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}` };
    const a = new Engine(await importFile(join(FIXTURES, "rc_filter/rc_filter.kicad_sch")), host);
    const sheet = "rc_filter.kicad_sch";
    a.dispatch(ben, [
      { type: "label.add", args: { sheet, kind: "local", text: "LONELY", at: { x: 200.66, y: 200.66 } } },
      { type: "label.add", args: { sheet, kind: "global", text: "GL_ONLY", at: { x: 210.82, y: 180.34 } } },
      { type: "noconnect.toggle", args: { sheet, at: pinLocation(a.state, "R1", "2")!.at } },
      { type: "noconnect.toggle", args: { sheet, at: { x: 220.98, y: 220.98 } } },
    ]);
    const ours = zhinuErc(a.state);
    for (const rule of ["label_dangling error label LONELY", "global_label_dangling warning global label GL_ONLY", "no_connect_connected", "no_connect_dangling"]) expect(ours.some((v) => v.startsWith(rule))).toBe(true);
    expect(ours).toEqual(kicadErc(writeExport(a.state)));

    const b = new Engine(await importFile(join(FIXTURES, "reused_sheet/reused_sheet.kicad_sch")), host);
    const box = b.state.sheets["reused_sheet.kicad_sch"]!.sheets[0]!;
    b.dispatch(ben, [
      { type: "sheetPin.add", args: { sheet: box.uuid, name: "EXTRA", side: "left", offset: 15.24 } },
      { type: "label.add", args: { sheet: "stage.kicad_sch", kind: "hierarchical", text: "INSIDE_ONLY", at: { x: 60.96, y: 81.28 } } },
    ]);
    const ours2 = zhinuErc(b.state);
    expect(ours2.filter((v) => v.startsWith("hier_label_mismatch"))).toHaveLength(3); // EXTRA once, INSIDE_ONLY in both copies
    expect(ours2).toEqual(kicadErc(writeExport(b.state)));
  });

  it("edited opamp_units: two outputs joined, an input left floating", async () => {
    const ben = { kind: "human", id: "test" } as const;
    let n = 0;
    const host = { now: () => "2026-11-13T00:00:00Z", newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}` };
    const e = new Engine(await importFile(join(FIXTURES, "opamp_units/opamp_units.kicad_sch")), host);
    const sheet = "opamp_units.kicad_sch";
    const at = (ref: string, pin: string) => pinLocation(e.state, ref, pin)!.at;
    e.dispatch(ben, [
      { type: "label.add", args: { sheet, kind: "global", text: "BOTH_OUT", at: at("U1", "1") } },
      { type: "label.add", args: { sheet, kind: "global", text: "BOTH_OUT", at: at("U1", "7") } },
    ]);
    const ours = zhinuErc(e.state);
    expect(ours.some((v) => v.startsWith("pin_to_pin error"))).toBe(true);
    expect(ours).toEqual(kicadErc(writeExport(e.state)));
  });
});

// ---------- Bill of materials (D0047) ----------

describe.skipIf(!hasKicadCli)("BOM: same CSV as kicad-cli sch export bom --group-by Value,Footprint", () => {
  for (const sch of roundTripCases) {
    it(sch.split("/").slice(-2).join("/"), async () => {
      const out = join(tmp, `${Math.random().toString(36).slice(2)}.csv`);
      kicadCliSync(["sch", "export", "bom", "--group-by", "Value,Footprint", "-o", out, sch]);
      expect(bomCsv(await importFile(sch)).trim().split("\n")).toEqual(readFileSync(out, "utf8").trim().split(/\r?\n/));
    });
  }
});

// ---------- Field auto-placement (D0048) ----------

describe.skipIf(!existsSync(DEMOS))("field auto-placement vs KiCad's own placements", () => {
  it("re-places the fields of KiCad-autoplaced parts in the demos where KiCad put them (≥ 70%)", async () => {
    let same = 0, total = 0;
    for (const p of DEMO_PROJECTS) {
      const sch = join(DEMOS, `${p}.kicad_sch`);
      if (!existsSync(sch)) continue;
      const project = await importFile(sch);
      for (const doc of Object.values(project.sheets))
        for (const s of doc.symbols) {
          const lib = doc.libSymbols[s.libId];
          if (!s.fieldsAutoplaced || !lib) continue;
          const shown = Object.values(s.fieldStyles).filter((f) => !f.style.hidden);
          // Only parts KiCad placed with its defaults (on the 50 mil grid, one 2.54 mm step per field).
          const g = (v: number) => Math.abs(v / 1.27 - Math.round(v / 1.27)) < 0.01;
          const ys = shown.map((f) => (s.rotation % 180 ? f.at.x : f.at.y)).sort((a, b) => a - b);
          if (!shown.every((f) => g(f.at.x) || g(f.at.y)) || !ys.every((v, i) => !i || Math.abs(v - ys[i - 1]! - 2.54) < 0.02)) continue;
          const ours = autoplaceFields(lib, s);
          for (const [n, f] of Object.entries(s.fieldStyles)) {
            if (f.style.hidden || !s.fields[n]) continue;
            total++;
            const o = ours[n]!;
            if (Math.abs(o.at.x - f.at.x) < 0.02 && Math.abs(o.at.y - f.at.y) < 0.02 && o.style.h === f.style.h && o.style.angle === f.style.angle) same++;
          }
        }
    }
    expect(total).toBeGreaterThan(300);
    expect(same / total).toBeGreaterThanOrEqual(0.7);
  });

  it("rotating an auto-placed part moves its fields beside it, and the exported file keeps them", async () => {
    const e = new Engine(await importFile(join(FIXTURES, "rc_filter/rc_filter.kicad_sch")), { now: () => "2026-11-13T00:00:00Z", newId: () => crypto.randomUUID() });
    const doc = () => e.state.sheets["rc_filter.kicad_sch"]!;
    const r1 = doc().symbols.find((s) => s.fields["Reference"] === "R1")!;
    e.dispatch({ kind: "human", id: "test" }, { type: "symbol.autoplaceFields", args: { uuid: r1.uuid } });
    e.dispatch({ kind: "human", id: "test" }, { type: "symbol.transform", args: { uuid: r1.uuid, op: "rotateCCW" } });
    const after = doc().symbols.find((s) => s.uuid === r1.uuid)!;
    expect(after.fieldStyles["Reference"]).not.toEqual(r1.fieldStyles["Reference"]);
    const back = (await importFile(writeExport(e.state))).sheets["rc_filter.kicad_sch"]!.symbols.find((s) => s.uuid === r1.uuid)!;
    expect(back.fieldsAutoplaced).toBe(true);
    expect(back.fieldStyles["Reference"]).toEqual(after.fieldStyles["Reference"]);
    expect(back.fieldStyles["Value"]).toEqual(after.fieldStyles["Value"]);
  });
});

// ---------- Re-import from KiCad (D0052) ----------

describe.skipIf(!hasKicadCli)("re-import: edits made in KiCad merge with edits made in Zhinü", () => {
  it("KiCad's changes come in, Zhinü's stay, and KiCad reads the result like Zhinü", async () => {
    const sch = join(FIXTURES, "rc_filter/rc_filter.kicad_sch");
    const original = readFileSync(sch, "utf8");
    const project = await importFile(sch);
    const e = new Engine(project, { now: () => "2026-11-13T00:00:00Z", newId: () => crypto.randomUUID() });
    const doc = () => e.state.sheets["rc_filter.kicad_sch"]!;
    const sym = (ref: string) => doc().symbols.find((s) => s.fields["Reference"] === ref)!;
    const ben = { kind: "human", id: "test" } as const;

    // In Zhinü: C1's value, and a new label.
    e.dispatch(ben, { type: "symbol.setField", args: { uuid: sym("C1").uuid, name: "Value", value: "220n" } });
    const label = e.dispatch(ben, { type: "label.add", args: { sheet: "rc_filter.kicad_sch", kind: "local", text: "ZHINU_ONLY", at: { x: 200, y: 200 } } }).created[0]!;

    // In KiCad: R1 becomes 22k, and one wire is deleted.
    const tree = parseSExpr(original);
    const wire = tree.items.findIndex((x) => x.type === "list" && x.items[0]?.type === "atom" && x.items[0].value === "wire");
    const wireId = doc().wires.find((w) => original.indexOf(w.uuid!) > 0 && printSExpr(tree.items[wire] as never).includes(w.uuid!))!.uuid!;
    tree.items.splice(wire, 1);
    const edited = printSExpr(tree).replace(/\(property "Value" "10k"/, '(property "Value" "22k"');
    const dir = mkdtempSync(join(tmp, "reimport-"));
    writeFileSync(join(dir, "rc_filter.kicad_sch"), edited);
    const incoming = await importFile(join(dir, "rc_filter.kicad_sch"));

    const merged = mergeKicad(e.state, incoming).report;
    e.dispatch(ben, { type: "kicad.reimport", args: { sheets: incoming.sheets, ref: "test" } });
    expect(sym("R1").fields["Value"]).toBe("22k"); // KiCad's edit
    expect(sym("C1").fields["Value"]).toBe("220n"); // Zhinü's edit survives
    expect(doc().labels.some((l) => l.uuid === label)).toBe(true); // made in Zhinü, kept
    expect(doc().wires.some((w) => w.uuid === wireId)).toBe(false); // deleted in KiCad
    expect(merged.keptFromZhinu).toBe(1);
    expect(merged.summary.join("; ")).toMatch(/removed 1 wire|removed a wire|wire/);

    // KiCad reads the merged design the same way Zhinü does; one undo restores the state before.
    const d = diffNets(kicadNetlist(writeExport(e.state)), toSimpleNets(computeNetlist(e.state).nets));
    expect(d.equal, report("merged rc_filter: KiCad vs Zhinü", d)).toBe(true);
    e.undo(ben);
    expect(sym("R1").fields["Value"]).toBe("10k");
  });
});

// ---------- Netlists for other tools (D0054) ----------

/** Blocks of a netlist, order-free: KiCad lists parts in its internal order for some formats. */
function blocks(format: string, text: string): string[] {
  const body = text.replace(/\r/g, "");
  if (format === "orcadpcb2") return body.split("\n").slice(1).join("\n").split(/\n(?= \( )/).map((b) => b.replace(/\n\)\n\*\n?$/, "")).sort();
  if (format === "pads") {
    const [parts, nets] = body.replace(/\*END\*\n$/, "").split("*NET*\n");
    return [...parts!.split("\n").filter((l) => l && !l.startsWith("*")), ...nets!.split(/(?=\*SIGNAL\*)/)].sort();
  }
  // allegro: exact, apart from the source and date lines
  if (format === "allegro") return body.split("\n").filter((l) => !l.startsWith("(Source:") && !l.startsWith("(Date:"));
  // cadstar: drop the time and app lines
  return body.split("\n").filter((l) => !l.startsWith(".TIM") && !l.startsWith(".APP")).join("\n").split(/\n\n/).flatMap((b) => b.split(/\n(?=\.ADD_COM)/)).sort();
}

describe.skipIf(!hasKicadCli)("netlists for other tools: same as kicad-cli sch export netlist", () => {
  const writers = { orcadpcb2: orcadPcb2, pads: padsNetlist, cadstar: cadstarNetlist, allegro: allegroNetlist } as const;
  for (const sch of roundTripCases) {
    it(sch.split("/").slice(-2).join("/"), async () => {
      const project = await importFile(sch);
      for (const [format, write] of Object.entries(writers)) {
        const out = join(tmp, `${Math.random().toString(36).slice(2)}.${format}`);
        kicadCliSync(["sch", "export", "netlist", "--format", format, "-o", out, sch]);
        expect(blocks(format, write(project)), format).toEqual(blocks(format, readFileSync(out, "utf8")));
      }
    });
  }
});

describe.skipIf(!hasKicadCli)("netlists from other tools become schematics with the same connections (D0054)", () => {
  /** Nets with two or more pins, as sorted node lists (names aside: some formats rename nets). */
  const groups = (nets: SimpleNet[]) => nets.map((n) => [...n.nodes].sort().join(" ")).filter((g) => g.includes(" ")).sort();
  for (const sch of roundTripCases.filter((x) => !/vme-wren|coldfire/.test(x))) {
    it(sch.split("/").slice(-2).join("/"), async () => {
      const want = groups(kicadNetlist(sch));
      const project = await importFile(sch);
      const texts: Record<string, string> = { cdl: cdlNetlist(project), protel: protelNetlist(project), edif: edifNetlist(project) };
      for (const format of ["orcadpcb2", "pads", "cadstar", "allegro"]) {
        const out = join(tmp, `${Math.random().toString(36).slice(2)}.${format}`);
        kicadCliSync(["sch", "export", "netlist", "--format", format, "-o", out, sch]);
        texts[format] = readFileSync(out, "utf8");
      }
      for (const [format, text] of Object.entries(texts)) {
        const data = parseNetlist(text);
        expect(data.format, format).toBe(format);
        const empty = { schemaVersion: 32, name: "imported", rootFile: "imported.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
          sheets: { "imported.kicad_sch": { file: "imported.kicad_sch", uuid: "00000000-0000-4000-8000-000000000001", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } } } as unknown as Project;
        const e = new Engine(empty, { now: () => "2026-11-13T00:00:00Z", newId: () => crypto.randomUUID() });
        e.dispatch({ kind: "human", id: "test" }, netlistCommands(data, "imported.kicad_sch"));
        // Pins are numbered 1…n for CDL devices, so compare its groups by size only.
        const got = groups(toSimpleNets(computeNetlist(e.state).nets));
        const sizes = (gs: string[]) => gs.map((g) => g.split(" ").length).sort((x, y) => x - y);
        if (format === "cdl") expect(sizes(got), format).toEqual(sizes(want));
        else expect(got, format).toEqual(want);
        // The drawn schematic is a valid KiCad design with the same connections.
        if (format === "pads") expect(groups(kicadNetlist(writeExport(e.state)))).toEqual(want);
      }
    }, 120_000);
  }
});

describe.skipIf(!hasKicadCli)("a bus sheet pin alone doesn't link its members on the parent sheet", () => {
  // KiCad links a bus's members to same-named nets only for strongly driven buses
  // (connection_graph.cpp buildConnectionGraph); a sheet pin is a weak driver.
  it("a bus sheet pin with no bus wire leaves the parent's same-named label alone, as KiCad does", async () => {
    const ben = { kind: "human", id: "test" } as const;
    let n = 0;
    const e = new Engine(await importFile(join(FIXTURES, "reused_sheet/reused_sheet.kicad_sch")), { now: () => "t", newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}` });
    const box = e.state.sheets["reused_sheet.kicad_sch"]!.sheets.find((x) => x.name === "stage_a")!;
    e.dispatch(ben, [
      { type: "sheetPin.add", args: { sheet: box.uuid, name: "BUS[0..1]", side: "left", offset: 15.24 } },
      { type: "label.add", args: { sheet: "stage.kicad_sch", kind: "hierarchical", text: "BUS[0..1]", at: { x: 60.96, y: 91.44 } } },
      // Inside: BUS0 on R1.2's net; outside: BUS0 on the root R1's free pin 1.
      { type: "label.add", args: { sheet: "stage.kicad_sch", kind: "local", text: "BUS0", at: pinLocation(e.state, "R101", "2")!.at } },
      { type: "label.add", args: { sheet: "reused_sheet.kicad_sch", kind: "local", text: "BUS0", at: pinLocation(e.state, "R1", "1")!.at } },
    ]);
    const ours = toSimpleNets(computeNetlist(e.state).nets);
    expect(ours.some((x) => x.nodes.includes("R1.1") && x.nodes.includes("R101.2"))).toBe(false);
    const d = diffNets(kicadNetlist(writeExport(e.state)), ours);
    expect(d.equal, report("bus sheet pin members: KiCad vs Zhinü", d)).toBe(true);
  });
});

// ---------- Altium .SchDoc import (D0059) ----------
// Open-source Altium designs fetched by scripts/fetch-test-designs.sh (not in the repo).

const TEST_DESIGNS = process.env.ZHINU_TEST_DESIGNS ?? join(process.env.HOME ?? "", ".cache/zhinu/test-designs");
const ARCHIMAJOR = join(TEST_DESIGNS, "archimajor");

describe.skipIf(!existsSync(ARCHIMAJOR))("Altium import: Archimajor (13 sheets)", () => {
  const files = () => Object.fromEntries(readdirSync(ARCHIMAJOR).filter((f) => f.endsWith(".SchDoc")).map((f) => [f, new Uint8Array(readFileSync(join(ARCHIMAJOR, f)))]));

  it("reads the compound file and its records", () => {
    const cf = readCompoundFile(new Uint8Array(readFileSync(join(ARCHIMAJOR, "USB.SchDoc"))));
    expect(cf.entries.map((e) => e.path.join("/"))).toEqual(expect.arrayContaining(["FileHeader", "Storage", "Additional"]));
    expect(cf.read(["FileHeader"])!.length).toBe(cf.entries.find((e) => e.path[0] === "FileHeader")!.size);
  });

  it("parts land on the wires (pins connect), and every designator of Altium's BOM is there, channels included", () => {
    const { project } = importAltium(files(), "Archimajor");
    expect(Object.keys(project.sheets)).toHaveLength(13);
    const erc = runErc(project);
    // 2687 pins; the few left over sit around buses and repeated channel sheets, not imported yet.
    expect(erc.filter((v) => v.rule === "pin_not_connected").length).toBeLessThan(30);
    expect(erc.filter((v) => v.rule === "pin_to_pin" && v.severity === "error")).toEqual([]);
    // Designators per sheet copy: repeated channels get Altium's letters (C23A…E).
    const refs = new Set(sheetInstances(project).flatMap((i) => project.sheets[i.file]!.symbols.map((x) => x.annotations.find((a) => a.path === i.path)!.reference)));
    // Altium's own BOM (Archimajor 1.0a), exactly, channel letters included.
    const zip = join(ARCHIMAJOR, "ProjectOutputs", "Archimajor_1.0a_all.zip");
    const bom = execFileSync("python3", ["-I", "-c", "import sys,zipfile;sys.stdout.write(zipfile.ZipFile(sys.argv[1]).read('Archimajor_1.0a_BOM.txt').decode('latin1'))", zip], { encoding: "utf8" });
    const want = new Set(bom.split(/\r?\n/).slice(2).flatMap((l) => (l.split("\t")[0] ?? "").replace(/"/g, "").split(/,\s*/)).filter(Boolean));
    expect(want.size).toBe(1075);
    expect([...want].filter((d) => !refs.has(d))).toEqual([]);
  });

  // Needs kicad-cli (the oracle); skipped without KiCad, as the PADS and OrCAD ones are (batch 38 b1).
  it.skipIf(!hasKicadCli)("the whole 13-sheet project, buses and channels included, exports to KiCad with the same nets", () => {
    const { project } = importAltium(files(), "Archimajor");
    const d = diffNets(kicadNetlist(writeExport(project)), toSimpleNets(computeNetlist(project).nets));
    expect(d.equal, report("Archimajor: KiCad vs Zhinü", d)).toBe(true);
  }, 180_000);

  // Needs kicad-cli (the oracle); skipped without KiCad, as the PADS and OrCAD ones are (batch 38 b1).
  it.skipIf(!hasKicadCli)("a single sheet exports to KiCad with the same nets", async () => {
    const { project } = importAltium({ "USB.SchDoc": new Uint8Array(readFileSync(join(ARCHIMAJOR, "USB.SchDoc"))) }, "USB");
    expect(runErc(project).filter((v) => v.rule === "pin_not_connected")).toEqual([]);
    const d = diffNets(kicadNetlist(writeExport(project)), toSimpleNets(computeNetlist(project).nets));
    expect(d.equal, report("Altium USB sheet: KiCad vs Zhinü", d)).toBe(true);
  });
});

describe("Altium pin names", () => {
  it("backslash overbars become KiCad's ~{…}", async () => {
    const { altiumOverbars } = await import("@zhinu/kicad-io");
    expect(altiumOverbars("R\\E\\S\\E\\T\\")).toBe("~{RESET}");
    expect(altiumOverbars("CS\\/A0")).toBe("C~{S}/A0");
    expect(altiumOverbars("VDD")).toBe("VDD");
  });
});

// ---------- Test designs from KiCad's own QA data (master; scripts/fetch-test-designs.sh) ----------
const KICAD_QA = join(TEST_DESIGNS, "kicad-qa", "qa", "data", "eeschema", "plugins");
const PADS = join(KICAD_QA, "pads");

/** Every net a PADS file states (its signals' pin ends) must be one Zhinü net with the same name, and no two may merge. */
function padsNetsMatch(file: string) {
  const bytes = new Uint8Array(readFileSync(file));
  const stated = padsStatedNets(parsePadsLogic(decodePadsText(bytes)));
  const { project, warnings } = importPadsLogic(bytes, "pads");
  const pinNet = new Map<string, string>();
  for (const p of boardParts(project)) for (const pin of p.pins) if (pin.net) pinNet.set(`${p.ref}.${pin.num}`, pin.net);
  const problems: string[] = [];
  const owner = new Map<string, string>();
  for (const [name, pins] of stated) {
    // Gate pins are named "U3-A.5" in PADS, "U3.5" here.
    const nets = new Set([...pins].map((x) => pinNet.get(x.replace(/^(.*)[-.][A-Za-z][^.]*\.(.+)$/, "$1.$2")) ?? `missing ${x}`));
    if (nets.size !== 1) problems.push(`${name} split: ${[...nets].join(", ")}`);
    const net = [...nets][0]!;
    if (!name.startsWith("$") && net.replace(/^\//, "").replace(/\{slash\}/g, "/") !== name) problems.push(`${name} named ${net}`);
    if (owner.has(net) && owner.get(net) !== name) problems.push(`${name} shorted to ${owner.get(net)}`);
    owner.set(net, name);
  }
  return { project, warnings, problems, stated };
}

describe.skipIf(!existsSync(PADS))("PADS Logic import (KiCad's QA designs)", () => {
  it("a real design: every stated net is one net, named as in PADS, and every pin is where its wire ends", () => {
    const { warnings, problems, stated } = padsNetsMatch(join(PADS, "issue23855_schematic.txt"));
    expect(stated.size).toBe(28);
    expect(problems).toEqual([]);
    expect(warnings.filter((w) => /aren't where their wires end/.test(w))).toEqual([]);
  });

  it("a two-sheet design in code page 1250, with mirrored parts", () => {
    const { project, problems, stated } = padsNetsMatch(join(PADS, "issue23420_codepage_schematic.txt"));
    expect(stated.size).toBe(51);
    expect(problems).toEqual([]);
    expect(Object.keys(project.sheets)).toHaveLength(3); // a top sheet holding the two PADS sheets
    expect(JSON.stringify(project)).not.toContain("�");
  });

  it("every fixture PADS exported reads without errors", () => {
    for (const f of readdirSync(join(PADS, "binary")).filter((x) => x.endsWith(".txt"))) {
      const { problems } = padsNetsMatch(join(PADS, "binary", f));
      expect(problems, f).toEqual([]);
    }
  });

  it.skipIf(!hasKicadCli)("exports to KiCad with the same nets", () => {
    for (const f of ["issue23855_schematic.txt", "issue23420_codepage_schematic.txt"]) {
      const { project } = importPadsLogic(new Uint8Array(readFileSync(join(PADS, f))), "pads");
      const file = writeExport(project);
      const d = diffNets(kicadNetlist(file), toSimpleNets(computeNetlist(project).nets));
      expect(d.equal, report(`${f}: KiCad vs Zhinü`, d)).toBe(true);
      // Free text comes along as KiCad text (notes aren't KiCad items of their own).
      if (f.startsWith("issue23855")) expect(readFileSync(file, "utf8")).toContain('(text "REV D: JUST A COPY OF C TO TRACK WITH PCB, NO CIRCUIT CHANGES."');
    }
  }, 120_000);
});

// EasyEDA Pro's PADS export (Tomosawa/MYNOVA-SmartPower, GPL-3.0, never committed; scripts/fetch-test-designs.sh).
// Its part types and decals follow each other with no blank line, it names every unnamed signal $$$0, and one
// named signal (EN) has two wire pieces that don't touch (batch 33 x1).
const MYNOVA = join(TEST_DESIGNS, "mynova-smartpower", "Schematic.txt");
describe.skipIf(!existsSync(MYNOVA))("PADS Logic import (EasyEDA Pro's export, MYNOVA-SmartPower)", () => {
  const bytes = () => new Uint8Array(readFileSync(MYNOVA));
  const pinNets = (project: Project) => {
    const m = new Map<string, string>();
    for (const p of boardParts(project)) for (const pin of p.pins) if (pin.net) m.set(`${p.ref}.${pin.num}`, pin.net);
    return m;
  };

  it("every *SIGNAL* block is one net, no two blocks merge, and every pin is where its wire ends", () => {
    const d = parsePadsLogic(decodePadsText(bytes()));
    const { project, warnings } = importPadsLogic(bytes(), "mynova");
    const pinNet = pinNets(project);
    expect(warnings.filter((w) => /aren't where their wires end|not found/.test(w))).toEqual([]);
    const owner = new Map<string, string>();
    const problems: string[] = [];
    // A named signal is one net (PADS names are design-wide); an unnamed block ($$$0) holds several nets, one per
    // piece of wire that touches (shared end names: "@@@D3", "R1.2").
    const groups: { sig: (typeof d.signals)[number]; k: number; pins: string[] }[] = [];
    d.signals.forEach((sig, k) => {
      const ends = sig.wires.map((w) => [w.a, w.b]);
      if (!sig.name.startsWith("$")) return groups.push({ sig, k, pins: ends.flat() });
      const parent = new Map<string, string>();
      const find = (x: string): string => (parent.get(x) ?? x) === x ? x : find(parent.get(x)!);
      for (const [a, b] of ends) parent.set(find(a!), find(b!));
      const by = new Map<string, string[]>();
      for (const e of ends.flat()) by.set(find(e!), [...(by.get(find(e!)) ?? []), e!]);
      [...by.values()].forEach((pins, n) => groups.push({ sig, k: k * 1000 + n, pins }));
    });
    groups.forEach(({ sig, k, pins: all }) => {
      const pins = all.filter((e) => !e.startsWith("@@@") && e.includes("."));
      if (!pins.length) return;
      const nets = new Set(pins.map((x) => pinNet.get(x) ?? `missing ${x}`));
      if (nets.size !== 1) problems.push(`${sig.name} (block ${k}) split: ${[...nets].join(", ")}`);
      const net = [...nets][0]!;
      // "[]" is EasyEDA's name for a signal it ties to VCC_3V3 by an off-page reference (@@@O11).
      const name = sig.name.startsWith("$") ? `${sig.name}#${k}` : sig.name === "[]" ? "VCC_3V3" : sig.name;
      if (!sig.name.startsWith("$") && net !== name) problems.push(`${sig.name} named ${net}`);
      if (owner.has(net) && owner.get(net) !== name) problems.push(`${name} shorted to ${owner.get(net)}`);
      owner.set(net, name);
    });
    expect(problems).toEqual([]);
  });

  it("U3 (MT1470) is numbered by its part type's GATE list, as the file's connection list says", () => {
    const pinNet = pinNets(importPadsLogic(bytes(), "mynova").project);
    // The file's own ends: U3.1–GND (@@@O6), U3.6–C3.1, U3.2–C3.2 (SW, through @@@D52), U3.5–R9.1 (EN).
    expect(pinNet.get("U3.1")).toBe("GND");
    expect(pinNet.get("U3.6")).toBe(pinNet.get("C3.1"));
    expect(pinNet.get("U3.2")).toBe(pinNet.get("C3.2"));
    expect(pinNet.get("U3.5")).toBe(pinNet.get("R9.1"));
    expect(new Set(["U3.1", "U3.2", "U3.3", "U3.4", "U3.5", "U3.6"].map((p) => pinNet.get(p))).size).toBe(6);
    // EN reaches U2.3 on one piece and its off-page reference on another: one net.
    expect(pinNet.get("U2.3")).toBe("EN");
    expect(pinNet.get("C8.2")).toBe("EN");
  });

  it.skipIf(!hasKicadCli)("exports to KiCad with the same nets", () => {
    const { project } = importPadsLogic(bytes(), "mynova");
    const d = diffNets(kicadNetlist(writeExport(project)), toSimpleNets(computeNetlist(project).nets));
    expect(d.equal, report("MYNOVA: KiCad vs Zhinü", d)).toBe(true);
  }, 120_000);
});

describe.skipIf(!existsSync(join(KICAD_QA, "altium")))("Altium import (KiCad's QA designs)", () => {
  const dir = (d: string) => Object.fromEntries(readdirSync(join(KICAD_QA, "altium", d)).filter((f) => /\.schdoc$/i.test(f)).map((f) => [f, new Uint8Array(readFileSync(join(KICAD_QA, "altium", d, f)))]));

  /** A one-pin part on every label matching `re` (at its point), so label-only nets show in netlists. */
  function probe(project: Project, re: RegExp) {
    const entry = [...parseSymbolLibrary(`(kicad_symbol_lib (version 20241209) (generator "t") (symbol "TP" (pin_names (offset 0)) (in_bom yes) (on_board yes) (property "Reference" "TP" (at 0 0 0) (effects (font (size 1.27 1.27)))) (property "Value" "TP" (at 0 0 0) (effects (font (size 1.27 1.27)))) (symbol "TP_1_1" (pin passive line (at 0 0 0) (length 0) (name "~" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27))))))))`, "Probe").values()][0]!;
    let n = 0;
    for (const d of Object.values(project.sheets))
      for (const l of d.labels.filter((x) => re.test(x.text))) {
        d.libSymbols[entry.symbol.libId] = entry.symbol;
        d.kicad!.libSymbols[entry.symbol.libId] = entry.kicad;
        const ref = `TP${++n}`;
        d.symbols.push({ uuid: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, libId: entry.symbol.libId, at: l.at, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref, Value: "TP", Footprint: "", Datasheet: "" }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [] });
      }
    for (const i of sheetInstances(project)) for (const x of project.sheets[i.file]!.symbols) if (x.libId === entry.symbol.libId) x.annotations.push({ path: i.path, reference: `${x.fields["Reference"]}_${x.annotations.length}`, unit: 1 });
    return n;
  }

  it.skipIf(!hasKicadCli)("harnesses: each entry's signal reaches the matching entry on the other sheet, as kicad-cli agrees", () => {
    const { project, warnings } = importAltium(dir("issue16903"), "harness");
    expect(warnings.join(" ")).not.toMatch(/harness/i);
    expect(probe(project, /^Port\.\d$/)).toBe(6);
    const ours = toSimpleNets(computeNetlist(project).nets);
    // Entry "0" of the top sheet's connector and entry "0" inside the sub-sheet are one net.
    for (const m of ["0", "1", "2"]) expect(ours.find((x) => x.name === `/Port.${m}`)?.nodes.length, m).toBe(2);
    const d = diffNets(kicadNetlist(writeExport(project)), ours);
    expect(d.equal, report("Altium harness: KiCad vs Zhinü", d)).toBe(true);
  });

  it.skipIf(!hasKicadCli)("a sheet with harness ports and connectors exports to KiCad with the same nets", () => {
    const { project } = importAltium(dir("issue22908"), "mpcie");
    probe(project, /^GW\d_\w+\.\w+$/);
    const d = diffNets(kicadNetlist(writeExport(project)), toSimpleNets(computeNetlist(project).nets));
    expect(d.equal, report("issue22908: KiCad vs Zhinü", d)).toBe(true);
  });

  it("reads ASCII .SchDoc files (Schematic Capture Ascii File 5.0)", () => {
    const { project } = importAltium(dir("ticket1303"), "ticket1303");
    const labels = Object.values(project.sheets).flatMap((s) => s.labels.map((l) => l.text));
    expect(labels).toEqual(expect.arrayContaining(["ONLY_A", "ONLY_B"]));
    // One sheet symbol naming two files ("pagea.SchDoc;pageb.SchDoc"): a box per page; the pages'
    // references to each other are dropped (no loop), a dropped pin stays as a hierarchical label.
    expect(project.sheets["overview.kicad_sch"]!.sheets.map((b) => b.file)).toEqual(["pagea.kicad_sch", "pageb.kicad_sch"]);
    expect(project.sheets["pagea.kicad_sch"]!.sheets).toEqual([]);
    expect(project.sheets["pagea.kicad_sch"]!.labels).toContainEqual(expect.objectContaining({ kind: "hierarchical", text: "SIG" }));
    expect(sheetInstances(project)).toHaveLength(3);
  });
});

// ---------- OrCAD .DSN (work in progress; D0061, apps/zhinu/docs/research/orcad-dsn-import.md) ----------
const ROHM = join(TEST_DESIGNS, "rohm-bd9109", "Design Files", "Schematic_BOM");
describe.skipIf(!existsSync(ROHM))("OrCAD pages (modern files, read to the end)", () => {
  it("every page of ROHM's BD9109 board reads to its end; the parts are the ones OrCAD's own netlist lists", async () => {
    const { readOrcadPages, orcadVersion, readOrcadPackages, orcadPinNumber } = await import("../../packages/kicad-io/src/orcad.ts");
    const dsn = new Uint8Array(readFileSync(join(ROHM, "BD9109FVMEVK-101_SCH_REV00_2013-11-22.DSN")));
    expect(orcadVersion(dsn)).toMatchObject({ kind: "OrCAD Windows Design", major: 3, minor: 2 });
    const pages = readOrcadPages(dsn);
    expect(pages).toHaveLength(3);
    const refs = pages.flatMap((p) => p.page.parts.map((x) => x.reference)).sort();
    // pstxprt.dat: OrCAD's Allegro netlist export of the same design.
    const prt = readFileSync(join(ROHM, "allegro_netlist", "pstxprt.dat"), "latin1");
    const want = [...prt.matchAll(/^PART_NAME\s*\n\s*(\S+)/gm)].map((m) => m[1]!).sort();
    expect(refs).toEqual(want);
    const p03 = pages.find((p) => p.page.name.startsWith("P03"))!.page;
    expect(p03.wires).toHaveLength(40);
    // Every placed pin is at a wire end, and each wire's net joins exactly the pins (numbers from the
    // Cache's packages) that OrCAD's own netlist lists (pstxnet.dat).
    const pkgs = readOrcadPackages(dsn);
    const ends = new Map(p03.wires.flatMap((w) => [[`${w.a.x},${w.a.y}`, w.netId], [`${w.b.x},${w.b.y}`, w.netId]] as const));
    const groups = new Map<number, string[]>();
    for (const part of p03.parts)
      for (const pin of part.pins) {
        const id = ends.get(`${pin.at.x},${pin.at.y}`);
        expect(id, `${part.reference} pin ${pin.index}`).toBeDefined();
        groups.set(id!, [...(groups.get(id!) ?? []), `${part.reference}.${orcadPinNumber(pkgs, part, pin.index)}`]);
      }
    const ours = [...groups.values()].map((g) => g.sort().join(" ")).sort();
    const net = readFileSync(join(ROHM, "allegro_netlist", "pstxnet.dat"), "latin1");
    const theirs = net.split(/^NET_NAME/m).slice(1).map((b) => [...b.matchAll(/NODE_NAME\s+(\S+)\s+(\S+)/g)].map((m) => `${m[1]}.${m[2]}`).sort().join(" ")).sort();
    expect(ours).toEqual(theirs);
    expect([...p03.nets.values()].sort()).toEqual(expect.arrayContaining(["EN", "GND", "ITH", "ITH_R", "VIN", "VOUT"]));
  });

  it.skipIf(!hasKicadCli)("imported (experimental: parts as boxes), its nets are OrCAD's own, in Zhinü and in KiCad", async () => {
    const { importOrcad } = await import("../../packages/kicad-io/src/orcad.ts");
    const { project } = importOrcad(new Uint8Array(readFileSync(join(ROHM, "BD9109FVMEVK-101_SCH_REV00_2013-11-22.DSN"))), "bd9109");
    const net = readFileSync(join(ROHM, "allegro_netlist", "pstxnet.dat"), "latin1");
    const theirs = net.split(/^NET_NAME/m).slice(1).map((b) => [...b.matchAll(/NODE_NAME\s+(\S+)\s+(\S+)/g)].map((m) => `${m[1]}.${m[2]}`).sort().join(" ")).sort();
    const groups = (nets: SimpleNet[]) => nets.map((n) => [...n.nodes].sort().join(" ")).filter((g) => g.includes(" ")).sort();
    const ours = toSimpleNets(computeNetlist(project).nets);
    expect(groups(ours)).toEqual(theirs);
    expect(groups(kicadNetlist(writeExport(project)))).toEqual(theirs);
  });
});

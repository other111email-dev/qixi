/**
 * JLC fab package (D0180): BOM and CPL in JLC's layout, rotation corrections, the zip read back by Zhinü's
 * own fab reader, and X/Y checked against kicad-cli's own position file (D0014). kicad-cli tests skip when
 * KiCad isn't installed.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type Board, boardFromLayout, type Footprint } from "@zhinu/board";
import { JLC_ROTATIONS, jlcAssembly, jlcReportText, padCentre, parsePlacements, rotationRule } from "@zhinu/board/fab";
import { importKicadLayout, importKicadPcb } from "@zhinu/kicad-io";
import { kicadFootprintDir } from "./export.ts";
import { writeJlcFabPackage } from "./fab-package.ts";
import { readZip, writeZip } from "./zip.ts";

const PCB = join(import.meta.dirname, "../../../fixtures/board/jlc/jlc-demo.kicad_pcb");
const board = importKicadPcb(readFileSync(PCB, "utf8"), "jlc-demo.kicad_pcb");
const kicadCli = (() => {
  try {
    execFileSync("kicad-cli", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe("jlcAssembly on a KiCad board", () => {
  const a = jlcAssembly(board);

  it("reads footprint fields and attributes from the .kicad_pcb", () => {
    const fp = (r: string) => board.footprints.find((f) => f.refdes === r)!;
    expect(fp("R1").fields?.["LCSC"]).toBe("C25804");
    expect(fp("C1").fields?.["LCSC Part"]).toBe("C14663");
    expect(fp("J1").mount).toBe("tht");
    expect(fp("R1").mount).toBe("smd");
    expect(fp("TP1").excludeFromPos).toBe(true);
    expect(fp("TP1").excludeFromBom).toBe(true);
    expect(fp("R2").dnp).toBe(true);
  });

  it("writes the BOM in JLC's sample layout", () => {
    expect(a.bomCsv.split("\r\n")).toEqual([
      "Comment,Designator,Footprint,JLCPCB Part #",
      "100nF,C1,C_0603_1608Metric,C14663",
      "Conn_01x02,J1,PinHeader_1x02_P2.54mm_Vertical,",
      "MMBT3904,Q1,SOT-23,C20526",
      '10k,"R1,R3",R_0603_1608Metric,C25804',
      "LM358,U1,SOIC-8_3.9x4.9mm_P1.27mm,C7950",
      "",
    ]);
  });

  it("writes the CPL in JLC's sample layout, with rotation corrections and the bottom rule", () => {
    expect(a.cplCsv.split("\r\n")).toEqual([
      "Designator,Mid X,Mid Y,Layer,Rotation",
      "C1,110.0000mm,-116.0000mm,T,0",
      // Pin-1 anchored header: Mid is the pads' centre, 1.27 mm below the anchor.
      "J1,104.0000mm,-105.2700mm,T,0",
      "Q1,120.0000mm,-104.0000mm,T,180",
      "R1,110.0000mm,-110.0000mm,T,90",
      "R3,118.0000mm,-112.0000mm,B,0",
      "U1,125.0000mm,-115.0000mm,T,0",
      "",
    ]);
    expect(a.cpl.find((r) => r.designator === "U1")!.correction?.degrees).toBe(270);
  });

  it("keeps BOM and CPL designators the same, and says what it left out", () => {
    const bomRefs = a.bom.flatMap((l) => l.designators).sort();
    expect(bomRefs).toEqual(a.cpl.map((r) => r.designator).sort());
    expect(a.unfitted).toEqual(["R2"]);
    expect(a.skipped).toEqual([{ refdes: "TP1", why: "excluded from position files" }]);
    expect(a.noLcsc).toEqual(["J1"]);
    expect(a.throughHole).toEqual(["J1"]);
  });

  it("is read back by Zhinü's pick-and-place reader (D0065)", () => {
    const p = parsePlacements(a.cplCsv, "cpl.csv")!;
    expect(p.placements.map((x) => [x.refdes, x.side])).toEqual(a.cpl.map((r) => [r.designator, r.layer === "B" ? "bottom" : "top"]));
    const u1 = p.placements.find((x) => x.refdes === "U1")!;
    expect(u1.at).toEqual({ x: 125, y: 115 });
  });

  it.skipIf(!kicadCli)("matches kicad-cli's own position file where the anchor is the pads' centre", () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-pos-"));
    execFileSync("kicad-cli", ["pcb", "export", "pos", "--format", "csv", "--units", "mm", "--exclude-dnp", "-o", join(dir, "pos.csv"), PCB], { stdio: "ignore" });
    const rows = readFileSync(join(dir, "pos.csv"), "utf8").trim().split("\n").slice(1).map((l) => l.replace(/"/g, "").split(","));
    for (const [ref, , , x, y, rot, side] of rows) {
      const r = a.cpl.find((c) => c.designator === ref)!;
      expect(r, ref).toBeDefined();
      expect(r.layer).toBe(side === "bottom" ? "B" : "T");
      expect(r.kicadRotation).toBeCloseTo(Number(rot) > 180 ? Number(rot) - 360 : Number(rot), 6);
      if (ref === "J1") continue; // anchored at pin 1: JLC wants the centre
      expect(r.x).toBeCloseTo(Number(x), 4);
      expect(r.y).toBeCloseTo(Number(y), 4);
    }
    expect(rows.length).toBe(a.cpl.length);
  });
});

const pad = (n: string, x: number, y: number, rotation = 0): Footprint["pads"][number] => ({ number: n, net: null, kind: "smd", shape: "rect", at: { x, y }, rotation, size: { w: 1, h: 0.6 }, layers: ["F.Cu"] });
const footprint = (o: Partial<Footprint>): Footprint => ({ id: o.refdes ?? "x", refdes: "U1", value: "X", at: { x: 10, y: 20 }, rotation: 0, side: "top", pads: [pad("1", 10, 20)], graphics: [], models: [], dnp: false, testPoint: false, mount: "smd", ...o });
const boardOf = (fps: Footprint[]): Board => ({ ...board, footprints: fps });

describe("JLC rotation and position rules", () => {
  it("adds the table's correction; a part's own field overrides it, 0 turns it off", () => {
    const so = { libId: "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", rotation: 0 };
    const a = jlcAssembly(boardOf([
      footprint({ ...so, refdes: "U1" }),
      footprint({ ...so, refdes: "U2", fields: { "JLC Rotation Offset": "90" } }),
      footprint({ ...so, refdes: "U3", fields: { "FT Rotation Offset": "0" } }),
    ]));
    expect(a.cpl.map((r) => r.rotation)).toEqual([270, 90, 0]);
    expect(a.cpl[1]!.correction?.from).toMatch(/own/);
    expect(a.cpl[2]!.correction).toBeUndefined();
  });

  it("the maker's pads (D0556) turn as KiCad's footprint only where they stand as its do; else it is said, never by a name that looks right", () => {
    const libId = "Qixi_Parts:BAV99_SOT-23_0a1b2c3d";
    const of = (turn?: { kicad: string } | { why: string }, more: Partial<Footprint> = {}) => { const a = jlcAssembly(boardOf([footprint({ libId, ...more }), footprint({ refdes: "U2", libId, ...more })]), turn ? { turns: new Map([[libId, turn]]) } : {}); return [a.cpl[0]!.rotation, a.warnings]; };
    expect(of({ kicad: "Package_TO_SOT_SMD:SOT-23" })).toEqual([180, []]);
    expect(of({ kicad: "Resistor_SMD:R_0603_1608Metric" })).toEqual([0, []]);
    expect(of({ why: "they are another way round" })).toEqual([0, ["U1, U2: they are another way round, so no turn is known for JLC: check how they stand in JLC's placement preview"]]);
    expect(of()[1]).toEqual([expect.stringMatching(/^U1, U2: .*KiCad's footprint for the package isn't known here/)]);
    // A turn the person gave settles it.
    expect(of({ why: "x" }, { fields: { "JLC Rotation Offset": "90" } })).toEqual([90, []]);
  });

  it("bottom parts: 180 − KiCad rotation, then the correction with the same sign", () => {
    const a = jlcAssembly(boardOf([
      footprint({ refdes: "R1", libId: "R:R_0603", side: "bottom", rotation: 90 }),
      footprint({ refdes: "Q1", libId: "P:SOT-23", side: "bottom", rotation: 30 }),
    ]));
    expect(a.cpl.map((r) => [r.layer, r.rotation])).toEqual([["B", 330], ["B", 90]]);
  });

  it("polarised parts always carry the note to check their polarity, turned or not; a turn the person gave settles it", () => {
    const of = (...fps: Partial<Footprint>[]) => jlcAssembly(boardOf(fps.map(footprint)));
    const a = of(
      { refdes: "C1", libId: "Capacitor_Tantalum_SMD:CP_EIA-3216-18_Kemet-A" }, { refdes: "C2", libId: "Capacitor_SMD:CP_Elec_4x5.4" }, { refdes: "C3", libId: "Capacitor_SMD:C_0603_1608Metric" },
      { refdes: "C4", libId: "Capacitor_SMD:C_Elec_4x5.4" }, { refdes: "D1", libId: "Diode_SMD:D_SMA" }, { refdes: "D2", libId: "LED_SMD:LED_0603_1608Metric" }, { refdes: "D3", libId: "Package_TO_SOT_SMD:SOT-23" },
      { refdes: "A1/D4", libId: "mine:odd" }, { refdes: "D5", libId: "Diode_SMD:D_SMA", fields: { "JLC Rotation Offset": "0" } }, { refdes: "R1", libId: "Resistor_SMD:R_0603_1608Metric" },
    );
    expect(Object.fromEntries(a.cpl.map((r) => [r.designator, r.rotation]))).toMatchObject({ C1: 180, C2: 180, C3: 0, D1: 0, D2: 0, D3: 180, D5: 0 });
    expect(a.warnings).toEqual(["A1/D4, C1, C2, D1, D2, D3: polarised, and JLC doesn't publish which way round it takes them: a part turned wrong is destroyed. Check each one's polarity in JLC's placement preview before paying"]);
    expect(jlcReportText(a)).toContain("Check each one's polarity");
    // With the maker's pads: by KiCad's footprint for the package, whether the pads stand as its do or not.
    const libId = "Qixi_Parts:T_CASE-A_0a1b2c3d", kicad = "Capacitor_Tantalum_SMD:CP_EIA-3216-18_Kemet-A";
    for (const [turn, degrees] of [[{ kicad }, 180], [{ kicad, why: "another way round" }, 0]] as const) {
      const m = jlcAssembly(boardOf([footprint({ refdes: "C1", libId })]), { turns: new Map([[libId, turn]]) });
      expect([m.cpl[0]!.rotation, m.warnings.filter((w) => w.startsWith("C1: polarised"))]).toEqual([degrees, [expect.stringContaining("polarity")]]);
    }
  });

  // Every alternative of every pattern, or a slip like `CP_EIA_` (KiCad writes `CP_EIA-`) turns nothing and nobody hears of it.
  it.skipIf(!kicadFootprintDir())("each pattern of the table is the beginning of a name KiCad really has", () => {
    const dir = kicadFootprintDir()!, names = readdirSync(dir).filter((d) => d.endsWith(".pretty")).flatMap((d) => readdirSync(join(dir, d)).map((f) => f.replace(/\.kicad_mod$/, "")));
    expect(names.length).toBeGreaterThan(5000);
    /** "a|b(c|d)?" → a, bc, bd, b. */
    const each = (s: string): string[] => {
      const close = (i: number) => { let d = 0; do d += s[i] === "(" ? 1 : s[i] === ")" ? -1 : 0; while (i++, d); return i; };
      const parts: string[] = [""];
      for (let i = 0; i < s.length;) { const to = s[i] === "(" ? close(i) : i + 1; if (s[i] === "|") parts.push(""); else parts[parts.length - 1] += s.slice(i, to); i = to; }
      if (parts.length > 1) return parts.flatMap(each);
      const i = s.indexOf("(");
      if (i < 0) return [s];
      const to = close(i), maybe = s[to] === "?";
      return [...each(s.slice(i + 1, to - 1)), ...(maybe ? [""] : [])].flatMap((x) => each(s.slice(0, i) + x + s.slice(to + (maybe ? 1 : 0))));
    };
    expect(each("^(a|b(c|d)?)-|^e")).toEqual(["^a-", "^bc-", "^bd-", "^b-", "^e"]);
    const nothing = JLC_ROTATIONS.flatMap((r) => each(r.pattern.source).filter((a) => !names.some((n) => new RegExp(a, r.pattern.flags).test(n))));
    // KiCad 9 has no D_SOT-23…; kept for boards that do, whose turn would change without it.
    expect(nothing).toEqual(["^D_SOT-23"]);
  });

  it("the table matches families, more specific first", () => {
    expect(rotationRule("CP_EIA-3216-18_Kemet-A")?.degrees).toBe(180);
    expect(rotationRule("SOT-23-5")?.degrees).toBe(180);
    expect(rotationRule("SOP-4_3.8x4.1mm_P2.54mm")?.degrees).toBe(0);
    expect(rotationRule("SOP-8_3.9x4.9mm_P1.27mm")?.degrees).toBe(270);
    expect(rotationRule("QFN-32-1EP_5x5mm_P0.5mm_EP3.45x3.45mm")?.degrees).toBe(90);
    expect(rotationRule("R_0603_1608Metric")).toBeUndefined();
  });

  it("Mid X/Y is the soldered pads' centre, rotated with the part (KiCad RotatePoint)", () => {
    // Pads at local x 0 and 2.54 (a 2-pin header anchored at pin 1); part rotated 90°.
    const fp = footprint({ rotation: 90, pads: [pad("1", 10, 20), pad("2", 10, 20 - 2.54)] });
    const c = padCentre(fp);
    expect(c.x).toBeCloseTo(10, 6);
    expect(c.y).toBeCloseTo(18.73, 6);
  });

  it("applies a part's own position offset in its frame", () => {
    const a = jlcAssembly(boardOf([footprint({ fields: { "JLC Position Offset": "1,0" } })]));
    expect(a.cpl[0]!.x).toBeCloseTo(11, 6);
  });

  it("splits BOM lines over 200 designators, warns on duplicates and bad numbers", () => {
    const many = Array.from({ length: 205 }, (_, i) => footprint({ refdes: `C${i + 1}`, value: "100n", libId: "C:C_0402", fields: { LCSC: "C1525" } }));
    const a = jlcAssembly(boardOf([...many, footprint({ refdes: "c1", libId: "C:C_0402" }), footprint({ refdes: "U9", fields: { LCSC: "LM358" } })]));
    expect(a.bom.filter((l) => l.lcsc === "C1525").map((l) => l.designators.length)).toEqual([200, 5]);
    expect(a.warnings.join("\n")).toMatch(/C1 is used by 2 footprints/);
    expect(a.warnings.join("\n")).toMatch(/U9: "LM358" isn't an LCSC number/);
  });
});

describe("zip", () => {
  it("round-trips stored and deflated entries", () => {
    const entries = [{ name: "a.txt", data: new TextEncoder().encode("x".repeat(1000)) }, { name: "b.bin", data: new Uint8Array([1, 2, 3]) }];
    const back = readZip(writeZip(entries));
    expect(back.map((e) => [e.name, Buffer.from(e.data).toString("hex")])).toEqual(entries.map((e) => [e.name, Buffer.from(e.data).toString("hex")]));
  });
});

describe("writeJlcFabPackage (Zhinü's own writers, D0276)", () => {
  it("writes the Gerber zip without KiCad, with KiCad's file names, that reads back; the README says texts are left out", async () => {
    const out = mkdtempSync(join(tmpdir(), "zhinu-jlc-"));
    const r = await writeJlcFabPackage(PCB, { outDir: out, kicadCli: "/nonexistent/kicad-cli" });
    expect(r.writer).toBe("zhinu");
    expect(r.check.problems).toEqual([]);
    expect(r.check.drillHits).toBe(r.check.expectedHoles);
    expect(r.zipped).toEqual(expect.arrayContaining(["jlc-demo-F_Cu.gtl", "jlc-demo-B_Cu.gbl", "jlc-demo-F_Mask.gts", "jlc-demo-B_Mask.gbs", "jlc-demo-F_Silkscreen.gto", "jlc-demo-F_Paste.gtp", "jlc-demo-Edge_Cuts.gm1", "jlc-demo-PTH.drl"]));
    expect(r.zipped.some((n) => /Fab|Courtyard|User/.test(n))).toBe(false);
    expect(readFileSync(r.cpl, "utf8")).toBe(r.assembly.cplCsv);
    expect(r.text).toMatch(/written by Zhinü's own writers/);
    // D0412: how current the fab's rules are, in the notes (a board read from a .kicad_pcb has no fab source yet).
    expect(r.text).toContain(r.rulesChecked);
    expect(r.rulesChecked).toMatch(/rules/);
    if (r.textsLeftOut) expect(r.text).toMatch(/texts .* are NOT in the Gerbers/);
    expect(r.text).not.toMatch(/no pads, so no copper/);
  });

  it("fixABV (b1, Q0041): a placeholder outline with no pads (no KiCad footprint library) is named in the package's README, not left out quietly", async () => {
    const db = importKicadLayout(readFileSync(PCB, "utf8"), "jlc-demo.kicad_pcb");
    const top = db.cells.find((c) => c.name === db.top)!;
    const inst = top.instances.find((i) => i.pcb && db.cells.find((c) => c.name === i.cell)?.pads?.length)!;
    expect(inst).toBeDefined();
    const cell = db.cells.find((c) => c.name === inst.cell)!;
    cell.pads = [];
    cell.libId = "Zhinu_Starter:Placeholder";
    for (const i of top.instances) if (i.cell === cell.name && i.pcb) i.pcb.nets = [];
    expect(boardFromLayout(db).footprints.some((f) => f.refdes === inst.name && f.pads.length === 0)).toBe(true);
    const out = mkdtempSync(join(tmpdir(), "zhinu-jlc-"));
    const r = await writeJlcFabPackage(PCB, { outDir: out, layout: db, kicadCli: "/nonexistent/kicad-cli" });
    expect(r.text).toMatch(/NOTE: \d+ parts? (has|have) no pads, so no copper here: /);
    expect(readFileSync(r.report, "utf8")).toMatch(/no pads, so no copper here/);
  });
});

describe.skipIf(!kicadCli)("writeJlcFabPackage (kicad-cli)", () => {
  it("writes a Gerber zip that reads back, and the BOM and CPL", async () => {
    const out = mkdtempSync(join(tmpdir(), "zhinu-jlc-"));
    const r = await writeJlcFabPackage(PCB, { outDir: out, writer: "kicad" });
    expect(r.check.problems).toEqual([]);
    expect(r.check.ok).toBe(true);
    expect(r.check.drillHits).toBe(r.check.expectedHoles);
    expect(r.zipped).toEqual(expect.arrayContaining(["jlc-demo-F_Cu.gtl", "jlc-demo-B_Cu.gbl", "jlc-demo-F_Mask.gts", "jlc-demo-B_Mask.gbs", "jlc-demo-F_Silkscreen.gto", "jlc-demo-F_Paste.gtp", "jlc-demo-Edge_Cuts.gm1", "jlc-demo-PTH.drl", "jlc-demo-NPTH.drl"]));
    expect(readZip(readFileSync(r.gerberZip)).length).toBe(r.zipped.length);
    for (const f of [r.bom, r.cpl, r.report]) expect(existsSync(f)).toBe(true);
    expect(readFileSync(r.cpl, "utf8")).toBe(r.assembly.cplCsv);
    expect(r.text).toMatch(/No LCSC number .*: J1/);
  }, 60_000);
});

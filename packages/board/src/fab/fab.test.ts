import { describe, expect, it } from "vitest";
import { netPins, padIndex } from "../model.ts";
import { boardsAgree, compareBoards } from "./compare.ts";
import { parseExcellon } from "./excellon.ts";
import { apertureGeometry, parseGerber } from "./gerber.ts";
import { detectRole, importFabPackage } from "./import.ts";
import { parseIpcD356 } from "./ipc356.ts";
import { parsePlacements } from "./pnp.ts";

const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-6);

/** A two-resistor board: R1 (SMD, top) and J1 (THT, both layers) sharing net VCC. */
const topCopper = `%TF.GenerationSoftware,TestCAD,1.0*%
%TF.FileFunction,Copper,L1,Top*%
%FSLAX46Y46*%
%MOMM*%
%AMRoundRect*
0 corner radius, then four corners*
4,1,4,$2,$3,$4,$5,$6,$7,$8,$9,$2,$3,0*
1,1,$1+$1,$2,$3*
1,1,$1+$1,$4,$5*
1,1,$1+$1,$6,$7*
1,1,$1+$1,$8,$9*%
%TA.AperFunction,SMDPad,CuDef*%
%ADD10RoundRect,0.1X-0.4X-0.3X0.4X-0.3X0.4X0.3X-0.4X0.3*%
%TA.AperFunction,ComponentPad*%
%ADD11C,1.7*%
%TA.AperFunction,ViaPad*%
%ADD12C,0.6*%
%TA.AperFunction,Conductor*%
%ADD13C,0.25*%
%TD*%
D10*
%TO.P,R1,1*%
%TO.N,VCC*%
X10000000Y-5000000D03*
%TO.P,R1,2*%
%TO.N,OUT*%
X12000000Y-5000000D03*
%TD*%
D11*
%TO.P,J1,1,VIN*%
%TO.N,VCC*%
X20000000Y-5000000D03*
%TD*%
D12*
%TO.N,VCC*%
X15000000Y-8000000D03*
D13*
X10000000Y-5000000D02*
G01*
X20000000Y-5000000D01*
G75*
G02*
X22000000Y-7000000I0J-2000000D01*
%TD*%
G36*
X0Y0D02*
G01*
X1000000Y0D01*
X1000000Y-1000000D01*
X0Y-1000000D01*
X0Y0D01*
G37*
M02*
`;

const bottomCopper = `G04 #@! TF.FileFunction,Copper,L2,Bot*
%FSLAX46Y46*%
%MOMM*%
G04 #@! TA.AperFunction,ComponentPad*
%ADD11C,1.7*%
G04 #@! TD*
G04 #@! TA.AperFunction,ViaPad*
%ADD12C,0.6*%
G04 #@! TD*
D11*
G04 #@! TO.C,J1*
G04 #@! TO.N,VCC*
X20000000Y-5000000D03*
G04 #@! TD*
D12*
X15000000Y-8000000D03*
M02*
`;

const profile = `%TF.FileFunction,Profile,NP*%
%FSLAX46Y46*%
%MOMM*%
%ADD10C,0.1*%
D10*
X0Y0D02*
G01*
X30000000Y0D01*
X30000000Y-10000000D01*
X0Y-10000000D01*
X0Y0D01*
M02*
`;

const drill = `M48
; #@! TF.FileFunction,MixedPlating,1,2
FMAT,2
METRIC
; #@! TA.AperFunction,Plated,PTH,ViaDrill
T1C0.300
; #@! TA.AperFunction,Plated,PTH,ComponentDrill
T2C1.000
; #@! TA.AperFunction,NonPlated,NPTH,ComponentDrill
T3C3.200
%
G90
G05
T1
X15.0Y-8.0
T2
X20.0Y-5.0
T3
X28.0Y-2.0
X25.0Y-8.0G85X26.0Y-8.0
M30
`;

const pos = `### Footprint positions
## Unit = mm, Angle = deg.
# Ref     Val       Package                  PosX       PosY       Rot  Side
R1        10k       R_0603_1608Metric      11.0000    -5.0000    0.0000  top
J1        CONN      PinHeader_1x01         20.0000    -5.0000   90.0000  top
`;

describe("Gerber reader", () => {
  const img = parseGerber(topCopper, "top.gtl");
  it("reads file attributes and flips y into the board frame", () => {
    expect(img.fileAttrs["FileFunction"]).toEqual(["Copper", "L1", "Top"]);
    const flash = img.objects.find((o) => o.kind === "flash" && o.attrs[".P"]?.[1] === "2");
    expect(flash?.kind === "flash" && flash.at).toEqual({ x: 12, y: 5 });
  });
  it("attaches object attributes (.P with pin function, .N) and aperture functions", () => {
    const j1 = img.objects.find((o) => o.kind === "flash" && o.attrs[".P"]?.[0] === "J1");
    expect(j1?.attrs[".P"]).toEqual(["J1", "1", "VIN"]);
    expect(j1?.attrs[".N"]).toEqual(["VCC"]);
    const via = img.objects.find((o) => o.kind === "flash" && o.aperture.attrs[".AperFunction"]?.[0] === "ViaPad");
    expect(via?.attrs[".P"]).toBeUndefined(); // cleared by %TD*%
  });
  it("evaluates aperture macros (rounded rectangle size)", () => {
    const r1 = img.objects.find((o) => o.kind === "flash" && o.attrs[".P"]?.[0] === "R1");
    const g = r1?.kind === "flash" ? apertureGeometry(r1.aperture) : undefined;
    expect(g?.shape).toBe("roundrect");
    close(g!.w, 1.0);
    close(g!.h, 0.8);
  });
  it("reads arcs (G75 + G02) with their midpoint, and regions", () => {
    const arc = img.objects.find((o) => o.kind === "draw" && o.mid);
    if (arc?.kind !== "draw") throw new Error("no arc");
    expect(arc.b).toEqual({ x: 22, y: 7 });
    // Clockwise quarter circle around (20, -7) in the Gerber frame, from 90° to 0°: the midpoint is at 45°.
    close(arc.mid!.x, 20 + 2 * Math.SQRT1_2);
    close(arc.mid!.y, 7 - 2 * Math.SQRT1_2);
    const region = img.objects.find((o) => o.kind === "region");
    expect(region?.kind === "region" && region.contours[0]!.length).toBe(5);
  });
  it("reads attributes written as G04 #@! comments", () => {
    const b = parseGerber(bottomCopper, "b.gbr");
    expect(b.fileAttrs["FileFunction"]).toEqual(["Copper", "L2", "Bot"]);
    expect(b.objects[0]!.attrs[".C"]).toEqual(["J1"]);
  });
  it("reads inch files with trailing-zero omission", () => {
    const g = parseGerber("%FSTAX24Y24*%\n%MOIN*%\n%ADD10C,0.01*%\nD10*\nX01Y-005D03*\nM02*\n");
    const f = g.objects[0]!;
    expect(f.kind === "flash" && f.at).toEqual({ x: 25.4, y: 12.7 });
  });
});

describe("Excellon reader", () => {
  const d = parseExcellon(drill, "board.drl");
  it("reads tools, plating and X2 functions", () => {
    expect(d.hits.map((h) => [h.diameter, h.plated, h.function?.[2]])).toEqual([
      [0.3, true, "ViaDrill"],
      [1, true, "ComponentDrill"],
      [3.2, false, "ComponentDrill"],
      [3.2, false, "ComponentDrill"],
    ]);
    expect(d.hits[1]!.at).toEqual({ x: 20, y: 5 });
  });
  it("reads G85 slots", () => {
    expect(d.hits[3]!.end).toEqual({ x: 26, y: 8 });
  });
  it("reads inch files with leading zeros kept", () => {
    const h = parseExcellon("M48\nINCH,LZ\nT1C0.0400\n%\nT1\nX01Y-02\nM30\n").hits[0]!;
    close(h.at.x, 25.4);
    close(h.at.y, 50.8);
    close(h.diameter, 1.016);
  });
});

describe("IPC-D-356 reader", () => {
  const t = parseIpcD356(`P  UNITS CUST 0
317VCC              J1    -1    D0394PA00X+007874Y-001969X0669Y0669R000S0
327OUT              R1    -2          A01X+004724Y-001969X0394Y0315R000S2
317VCC              VIA        MD0118PA00X+005906Y-003150X0236Y0000R000S3
999
`);
  it("reads net, refdes, pin, hole, access and position", () => {
    expect(t.records.map((r) => [r.net, r.refdes, r.pin, r.access, r.hole?.plated])).toEqual([
      ["VCC", "J1", "1", 0, true],
      ["OUT", "R1", "2", 1, undefined],
      ["VCC", "VIA", "", 0, true],
    ]);
    expect(Math.abs(t.records[0]!.at.x - 20)).toBeLessThan(0.001);
    expect(Math.abs(t.records[0]!.at.y - 5.0)).toBeLessThan(0.003);
    expect(t.records[2]!.midNet).toBe(true);
  });
});

describe("pick-and-place reader", () => {
  it("reads KiCad .pos", () => {
    const p = parsePlacements(pos, "b.pos")!.placements;
    expect(p[1]).toEqual({ refdes: "J1", value: "CONN", footprint: "PinHeader_1x01", at: { x: 20, y: 5 }, rotation: 90, side: "top" });
  });
  it("reads Altium pick-and-place with mil units and maps its columns", () => {
    const text = `Altium Designer Pick and Place
Units used in this file: mil

"Designator","Comment","Layer","Footprint","Center-X(mil)","Center-Y(mil)","Rotation","Description"
"U1","LM358","BottomLayer","SOIC8","1000","-500","270","Op amp"
`;
    const [u1] = parsePlacements(text, "Pick Place.csv")!.placements;
    expect(u1).toEqual({ refdes: "U1", value: "LM358", footprint: "SOIC8", at: { x: 25.4, y: 12.7 }, rotation: 270, side: "bottom" });
  });
  it("rejects text that isn't a placement table", () => {
    expect(parsePlacements("hello\nworld\n")).toBeUndefined();
  });
});

describe("importFabPackage", () => {
  const files = [
    { name: "b-F_Cu.gtl", data: topCopper },
    { name: "b-B_Cu.gbl", data: Uint8Array.from(bottomCopper, (c) => c.charCodeAt(0)) },
    { name: "b-Edge_Cuts.gm1", data: profile },
    { name: "b.drl", data: drill },
    { name: "b.pos", data: pos },
    { name: "notes.txt", data: "nothing to see" },
  ];
  const board = importFabPackage(files);

  it("detects each file's role from its content", () => {
    expect(files.map((f) => detectRole(f.name, typeof f.data === "string" ? f.data : bottomCopper).kind)).toEqual(["gerber", "gerber", "gerber", "drill", "placement", "unknown"]);
  });
  it("builds footprints with pads in absolute coordinates, nets and drills", () => {
    const index = padIndex(board);
    expect(index.get("R1.1")?.[0]?.pad).toMatchObject({ net: "VCC", kind: "smd", shape: "roundrect", layers: ["F.Cu"], at: { x: 10, y: 5 } });
    const j1 = index.get("J1.1")![0]!;
    expect(j1.pad).toMatchObject({ kind: "tht", net: "VCC", layers: ["F.Cu", "B.Cu"], drill: { w: 1, h: 1 }, pinFunction: "VIN" });
    expect(j1.footprint).toMatchObject({ value: "CONN", libId: "PinHeader_1x01", rotation: 90, at: { x: 20, y: 5 } });
    expect(netPins(board).get("VCC")).toEqual(["J1.1", "R1.1"]);
  });
  it("reads vias, tracks, zones, outline and source", () => {
    expect(board.vias).toEqual([{ at: { x: 15, y: 8 }, net: "VCC", diameter: 0.6, drill: 0.3, from: "F.Cu", to: "B.Cu", tented: [] }]);
    expect(board.tracks.map((t) => [t.layer, t.width, !!t.mid])).toEqual([["F.Cu", 0.25, false], ["F.Cu", 0.25, true]]);
    expect(board.zones).toHaveLength(1);
    expect(board.outline).toHaveLength(4);
    expect(board.source).toMatchObject({ format: "fab", generator: "TestCAD 1.0" });
    expect(board.layers.map((l) => l.id)).toEqual(["F.Cu", "B.Cu", "Edge.Cuts"]);
  });
  it("reports what it couldn't place", () => {
    expect(board.warnings.join("\n")).toMatch(/notes\.txt: not recognised/);
    expect(board.warnings.join("\n")).toMatch(/2 non-plated hole/);
  });
  it("names pads from IPC-D-356 when the Gerbers have no X2, aligning its origin", () => {
    const strip = (g: string) => g.replace(/^%T[OAD][^%]*%\n/gm, "").replace(/^G04 #@! T[OAD].*\n/gm, "");
    // IPC-D-356 relative to an origin at (5, 10) on the board, y up.
    const ipc = `P  UNITS CUST 1
327VCC              R1    -1          A01X+005000Y-005000X1000Y0800R000S2
327OUT              R1    -2          A01X+007000Y-005000X1000Y0800R000S2
317VCC              J1    -1    D1000PA00X+015000Y-005000X1700Y1700R000S0
999
`.replace(/Y-005000/g, "Y+005000");
    const plain = importFabPackage([
      { name: "b.gtl", data: strip(topCopper) },
      { name: "b.gbl", data: strip(bottomCopper) },
      { name: "b.drl", data: drill },
      { name: "b.ipc", data: ipc },
    ]);
    const c = compareBoards(board, plain, { filter: (k) => !k.startsWith("x") });
    expect(c.missing).toEqual([]);
    expect(c.moved).toEqual([]);
    expect(c.netDiffers).toEqual([]);
    expect(padIndex(plain).get("J1.1")?.[0]?.pad.layers).toEqual(["F.Cu", "B.Cu"]);
  });
});

describe("compareBoards", () => {
  it("agrees with itself and reports moved pads and different pin sets", () => {
    const b = importFabPackage([{ name: "t.gtl", data: topCopper }]);
    expect(boardsAgree(compareBoards(b, b))).toBe(true);
    const moved = JSON.parse(JSON.stringify(b)) as typeof b;
    moved.footprints[1]!.pads[0]!.at.x += 0.02;
    moved.footprints[1]!.pads[1]!.net = "VCC";
    const c = compareBoards(b, moved);
    expect(c.moved.map((m) => m.key)).toEqual(["R1.1"]);
    expect(c.netDiffers.map((m) => m.key).sort()).toEqual(["J1.1", "R1.1", "R1.2"]);
  });
});

/**
 * What the Plot window lists (D0497): only files with something to plot. BOMs, pick-and-place files and pin
 * tables are never plot data, and when a file can't be plotted the reason is in a person's words.
 */
import { describe, expect, it } from "vitest";
import { parsePlot, plotJudge, plotOpenWhy, plottable } from "./plot.ts";

const why = (t: string) => {
  const r = plotJudge(t);
  return r.ok ? "ok" : r.why;
};

// Made-up captures in the shape of three scopes' CSV exports (the content is invented, the layout is theirs).
const samples = (n: number) => Array.from({ length: n }, (_, i) => `${((i - n / 2) * 1e-7).toExponential(3)},${Math.sin(i / 7).toFixed(4)}`).join("\n");
const tek = (n: number) =>
  ["Model,DPO2024", "Firmware Version,1.52", ",", "Point Format,Y,", "Horizontal Units,S,", "Horizontal Scale,1e-05,", "Sample Interval,1e-07,", "Filter Frequency,2e+08,", `Record Length,${n},`, "Gating,0.0% to 100.0%,", "Probe Attenuation,10,", "Vertical Units,V,", "Vertical Offset,0,", "Vertical Scale,1,", "Label,,", "TIME,CH1", samples(n)].join("\n") + "\n";
const keysight = `x-axis,1\nsecond,Volt\n${samples(12)}\n`;
const lecroy = `LECROYWS3024,46195,Waveform\nSegments,1,SegmentSize,12\nSegment,TrigTime,TimeSinceSegment1\n#1,08-Dec-2026 10:00:00,0\nTime,Ampl\n${samples(12)}\n`;

// Zhinü's own BOM export (bom.ts bomCsv) is the first BOM case's header.
describe("plotJudge (D0497)", () => {
  it("plots a capture, an export, whitespace columns and plot JSON", () => {
    expect(why("time (s),CH1 [V],CH2 [V]\n0,0.1,0.2\n1e-6,0.3,0.1\n2e-6,0.5,0\n")).toBe("ok");
    expect(why("# exported by Ben\ntime,V(out)\n0,1\n1,2\n")).toBe("ok");
    expect(why(" 0.0 1.0\n 1.0 2.0\n 2.0 3.0\n")).toBe("ok");
    expect(why(JSON.stringify({ x: { name: "t", values: [0, 1] }, traces: [{ name: "a", y: [1, 2] }] }))).toBe("ok");
    // A gap in a capture is fine.
    expect(why("t,a\n0,1\n1,\n2,3\n3,4\n")).toBe("ok");
  });

  it("never plots a BOM, a JLC BOM or CPL, or a pin table, and says what it looks like", () => {
    expect(why("Refs,Value,Footprint,Qty,DNP\nR1-R2,10k,R_0603,2,\nC1,100n,C_0603,1,\n")).toBe("only 1 numeric column: this looks like a BOM");
    expect(why('Comment,Designator,Footprint,JLCPCB Part #\r\n10k,"R1,R2",0603,C25804\r\n')).toBe("no numeric columns: this looks like a BOM");
    expect(why("Designator,Mid X,Mid Y,Layer,Rotation\r\nR1,95.05mm,40.1mm,T,90\r\nR2,97mm,40.1mm,T,0\r\n")).toBe("only 1 numeric column: this looks like a pick-and-place (CPL) file");
    // KiCad's position file has numeric columns, and still isn't plotted.
    expect(why("Ref,Val,Package,PosX,PosY,Rot,Side\nR1,10k,R_0603,95.05,40.1,90,top\nR2,10k,R_0603,97,40.1,0,top\n")).toBe("a table, not samples: this looks like a pick-and-place (CPL) file");
    expect(why("Pin,Name,Type\n1,VIN,power\n2,GND,power\n3,OUT,output\n")).toBe("only 1 numeric column: this looks like a pin table");
    // A numbered BOM (item number and quantity both numbers) is still a BOM.
    expect(why("Item,Reference,Qty,Value\n1,R1,1,10k\n2,R2,1,1k\n")).toMatch(/looks like a BOM/);
    expect(plottable("Refs,Value,Footprint,Qty,DNP\nR1,10k,R_0603,1,\nR2,1k,R_0603,1,\n")).toBe(false);
  });

  it("says why other files can't be plotted", () => {
    expect(why("")).toBe("nothing to plot: the file is empty");
    expect(why("a,b\n1,2\n")).toBe("nothing to plot: fewer than two rows of data");
    expect(why("name,value\nR1,10\nR2,20\n")).toBe("the first column (name) isn't numbers, so there's no x to plot against");
    expect(why("x,label\n1,a\n2,b\n")).toBe("only 1 numeric column: plotting needs an x column and a y column of numbers");
    expect(why('{"kb": 1}')).toMatch(/^not plot data/);
    expect(why("<html></html>")).toMatch(/^not plot data/);
  });

  it("scope exports with a preamble: Tek (short and long), Keysight, LeCroy are listed and plot with their header", () => {
    for (const t of [tek(100), tek(500), keysight, lecroy]) expect(why(t)).toBe("ok");
    const p = parsePlot(tek(100));
    expect(p.x.name).toBe("TIME");
    expect(p.traces.map((t) => t.name)).toEqual(["CH1"]);
    expect(p.x.values).toHaveLength(100);
    expect(parsePlot(lecroy).traces.map((t) => t.name)).toEqual(["Ampl"]);
    expect(parsePlot(keysight).x.values.every(Number.isFinite)).toBe(true);
  });

  it("an ambiguous header with an x and a y of numbers is plotted; Zhinü's and JLC's BOM / CPL headers never", () => {
    expect(why("Reference,Value\n1.0,1.01\n2.0,2.02\n")).toBe("ok"); // a calibration table
    expect(why("Pin,Name\n-10,1\n-5,2\n")).toBe("ok"); // an RF Pin sweep
    expect(why("Refs,Value,Footprint,Qty,DNP\n1,2,3,4,\n5,6,7,8,\n")).toMatch(/looks like a BOM/);
    expect(why("Comment,Designator,Footprint,JLCPCB Part #\n1,2,3,4\n5,6,7,8\n")).toMatch(/looks like a BOM/);
    expect(why("Designator,Mid X,Mid Y,Layer,Rotation\n1,2,3,4,5\n6,7,8,9,10\n")).toMatch(/pick-and-place/);
    expect(why("Pin,Name,Type\n1,2,3\n4,5,6\n")).toMatch(/pin table/);
  });
});

describe("plotOpenWhy: a file opened on purpose (D0497)", () => {
  it("plots whatever parsePlot can, even what the list leaves out", () => {
    expect(plotOpenWhy("t,v\n0,1\n")).toBeUndefined(); // one row
    expect(plotOpenWhy("Reference,Value\n1.0,1.01\n2.0,2.02\n")).toBeUndefined();
    expect(plotOpenWhy("Pin,Name\n-10,1\n-5,2\n")).toBeUndefined();
    expect(plotOpenWhy(tek(100))).toBeUndefined();
  });

  it("says why in the list's words when there's nothing to plot", () => {
    expect(plotOpenWhy("Refs,Value,Footprint,Qty,DNP\nR1,10k,R_0603,1,\nC1,100n,C_0603,1,\n")).toBe("only 1 numeric column: this looks like a BOM");
    expect(plotOpenWhy("Designator,Mid X,Mid Y,Layer,Rotation\r\nR1,95.05mm,40.1mm,T,90\r\n")).toMatch(/pick-and-place/);
    expect(plotOpenWhy("")).toBe("nothing to plot: the file is empty");
    expect(plotOpenWhy('{"kb": 1}')).toMatch(/^not plot data/);
  });
});

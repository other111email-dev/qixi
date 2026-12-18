/** A stroke across windows, kept once (Qixi Q0030): the file, when it shows whole, how the agent reads it. */
import { describe, expect, it } from "vitest";
import { acrossContent, acrossFileName, acrossIdOfFileName, acrossIsWhole, acrossLongString, InkAcross as InkAcrossSchema, acrossPlaces, acrossWords, type InkAcross, inkAcrossText, isAcrossFileName, parseInkAcrossFile } from "./ink-across.ts";
import { parseCellInk } from "./cell-ink.ts";

const a: InkAcross = {
  id: "abc-123456",
  by: "Ben",
  at: "2026-12-12T21:04:00.000Z",
  origin: "human",
  items: [],
  stroke: { id: "abc-123456", points: [{ x: 50, y: 50 }, { x: 250, y: 70 }], width: 3, color: "red", tool: "pen" },
  window: { w: 1280, h: 800 },
  anchors: [
    { space: { type: "sheet", path: "/root" }, name: "sheet /root", piece: { id: "abc-123456.1", points: [{ x: 25, y: 25 }], width: 1.5, color: "red", tool: "pen" }, drawnAt: { x: 50, y: 50 }, scale: 2, touches: ["circled R1"], marks: [] },
    { space: { type: "panel", panel: "bom", view: "table", title: "BOM" }, name: "the BOM window", piece: { id: "abc-123456.2", points: [{ x: 10, y: 3 }], width: 3, color: "red", tool: "pen" }, drawnAt: { x: 160, y: 63 }, scale: 1, touches: [], marks: [] },
    { space: { type: "sheet", path: "/root" }, name: "sheet /root", piece: { id: "abc-123456.3", points: [{ x: 90, y: 30 }], width: 1.5, color: "red", tool: "pen" }, drawnAt: { x: 230, y: 60 }, scale: 2, touches: [], marks: [] },
  ],
};

describe("strokes across windows (Q0030)", () => {
  it("is one file in chat/ink/, read back as it was; other formats aren't it, nor it theirs", () => {
    expect(acrossFileName(a.id)).toBe("across--abc-123456.json");
    expect(isAcrossFileName("across--abc-123456.json")).toBe(true);
    expect(isAcrossFileName("across--../x.json")).toBe(false);
    expect(() => acrossFileName("../../etc")).toThrow();
    const text = inkAcrossText(a);
    expect(parseInkAcrossFile(text)).toEqual(a);
    expect(parseCellInk(text)).toBeUndefined();
    expect(parseInkAcrossFile(JSON.stringify({ format: "zhinu-cell-ink", schemaVersion: 1, space: "sheet:/root", overlays: [] }))).toBeUndefined();
    expect(parseInkAcrossFile(text.replace('"schemaVersion": 1', '"schemaVersion": 2'))).toBeUndefined();
    expect(parseInkAcrossFile("{")).toBeUndefined();
  });

  it("shows whole only while every piece is where it was drawn, at the same zoom", () => {
    const still = (x: InkAcross["anchors"][number]) => ({ at: x.drawnAt!, scale: x.scale! });
    expect(acrossIsWhole(a, still)).toBe(true);
    // A re-layout of a px: still whole.
    expect(acrossIsWhole(a, (x) => ({ at: { x: x.drawnAt!.x + 1, y: x.drawnAt!.y }, scale: x.scale! }))).toBe(true);
    // The BOM window moved 40 px: split.
    expect(acrossIsWhole(a, (x, i) => (i === 1 ? { at: { x: x.drawnAt!.x + 40, y: x.drawnAt!.y }, scale: 1 } : still(x)))).toBe(false);
    // The sheet zoomed: split.
    expect(acrossIsWhole(a, (x) => ({ at: x.drawnAt!, scale: x.scale! * 1.2 }))).toBe(false);
    // The BOM window closed: split.
    expect(acrossIsWhole(a, (x, i) => (i === 1 ? undefined : still(x)))).toBe(false);
    // An agent's stroke has no whole stroke: always its pieces.
    const { stroke: _s, ...agentOne } = a;
    expect(acrossIsWhole(agentOne as InkAcross, still)).toBe(false);
  });

  it("reads as one mark: its places in order, a place gone through twice listed each time", () => {
    expect(acrossPlaces(a)).toEqual(["sheet:/root", "panel:bom"]);
    expect(acrossWords(a)).toBe("One stroke by Ben (2026-12-12 21:04) drawn across 2 places, in order: 1. sheet /root: circled R1; 2. the BOM window; 3. sheet /root. [ink abc-123456]");
  });
});

describe("strokes across windows: limits and who changed it (batch 35 fix A)", () => {
  it("refuses a string longer than allowed anywhere in it; a web address or words may be longer", () => {
    expect(acrossLongString(a)).toBeUndefined();
    const long = "x".repeat(1025);
    const withColour = { ...a, anchors: a.anchors.map((x, i) => (i ? x : { ...x, piece: { ...x.piece, color: long } })) };
    expect(acrossLongString(withColour)).toBe("anchors.0.piece.color");
    expect(InkAcrossSchema.safeParse(withColour).success).toBe(false);
    expect(InkAcrossSchema.safeParse({ ...a, anchors: a.anchors.map((x, i) => (i ? x : { ...x, marks: [{ type: "net", name: long }] })) }).success).toBe(false);
    expect(InkAcrossSchema.safeParse({ ...a, by: long }).success).toBe(false);
    // Words and addresses: up to 4096.
    expect(InkAcrossSchema.safeParse({ ...a, anchors: a.anchors.map((x, i) => (i ? x : { ...x, piece: { ...x.piece, shape: "text", text: long } })) }).success).toBe(true);
    expect(InkAcrossSchema.safeParse({ ...a, anchors: a.anchors.map((x, i) => (i ? x : { ...x, piece: { ...x.piece, shape: "text", text: "x".repeat(4097) } })) }).success).toBe(false);
  });

  it("reads a file from before editedBy, and keeps editedBy; the id in a file's name", () => {
    expect(parseInkAcrossFile(inkAcrossText(a))?.editedBy).toBeUndefined();
    const e = { ...a, editedBy: "Ann", editedAt: "2026-12-13T01:00:00.000Z" };
    expect(parseInkAcrossFile(inkAcrossText(e))).toEqual(e);
    expect(acrossWords(e)).toContain("changed by Ann (2026-12-13 01:00)");
    expect(acrossIdOfFileName("across--abc-123456.json")).toBe("abc-123456");
    expect(acrossIdOfFileName("across--../x.json")).toBeUndefined();
  });

  it("tells a stroke kept again from a changed one, without who and when (and, asked, colour and width)", () => {
    const same = { ...a, by: "Someone", at: "2000-01-01", anchors: a.anchors.map((x) => ({ ...x, piece: { ...x.piece, by: { kind: "agent" as const, model: "m" } } })) };
    expect(acrossContent(same)).toBe(acrossContent(a));
    const recoloured = { ...a, anchors: a.anchors.map((x) => ({ ...x, piece: { ...x.piece, color: "blue", width: 9 } })) };
    expect(acrossContent(recoloured)).not.toBe(acrossContent(a));
    expect(acrossContent(recoloured, { looks: false })).toBe(acrossContent(a, { looks: false }));
    const moved = { ...a, anchors: a.anchors.map((x) => ({ ...x, piece: { ...x.piece, points: [{ x: 0, y: 0 }] } })) };
    expect(acrossContent(moved, { looks: false })).not.toBe(acrossContent(a, { looks: false }));
  });
});

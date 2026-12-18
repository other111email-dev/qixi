/**
 * Chinese, Japanese and Korean in drawings and sketches (batch 22 item J, Niulang D0200, D0201), with the bundled
 * fonts and no engine: the font subset a PDF embeds reads back with the original's outlines; a drawing's PDF with
 * a Chinese note and title is valid, names its embedded font, reads back as text (pdftotext) and draws the glyphs
 * (pdftoppm: ink where the note is); sketch text falls back to the CJK font for letters Liberation Sans hasn't got.
 * The poppler / qpdf checks run when those tools are installed.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type DrawingNode, type HlrView, migrateDrawing, readFont, renderDrawing, subsetFont, textElements, writePdf } from "@niulang/core";
import { afterAll, describe, expect, it } from "vitest";
import { cjkFont, loadFont } from "./fonts.ts";

const has = (tool: string, arg = "-v") => spawnSync(tool, [arg]).status === 0;

/** A 40 × 20 box's views, visible outlines only (as the core drawing test's). */
function views(): Record<string, HlrView> {
  const rect = (id: string, w: number, h: number): HlrView => ({ id, lines: [
    { kind: "sharp", visible: true, pts: [[0, 0], [w, 0]] }, { kind: "sharp", visible: true, pts: [[w, 0], [w, h]] },
    { kind: "sharp", visible: true, pts: [[w, h], [0, h]] }, { kind: "sharp", visible: true, pts: [[0, h], [0, 0]] }], box: [[0, 0], [w, h]] });
  return { front: rect("front", 40, 10), top: rect("top", 40, 20), right: rect("right", 20, 10) };
}
const drawing = (over: Partial<DrawingNode>): DrawingNode => migrateDrawing({ id: "d", kind: "drawing", title: "支架", item: "x", views: ["front", "top", "right"].map((k) => ({ id: k, kind: k })), titleBlock: { title: "支架 Bracket", material: "铝 6061" }, ...over });
const noResolve = () => { throw new Error("no dimensions here"); };

describe("CJK text in drawings and sketches (Niulang D0200, D0201)", () => {
  const dir = mkdtempSync(join(tmpdir(), "niulang-cjk-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("the subset holds the glyphs asked for, with the original's outlines and advances, in a few kilobytes", () => {
    const { bytes, font } = cjkFont();
    const chars = [..."未注倒角牛郎织女あア가"];
    const glyphs = chars.map((c) => font.glyphIndex(c.codePointAt(0)!));
    expect(glyphs.every((g) => g > 0)).toBe(true);
    const sub = subsetFont(bytes, glyphs, new Map(glyphs.map((g, i) => [g, chars[i]!])));
    expect(sub.bytes.length).toBeLessThan(12_000);
    expect(sub.gid.size).toBeGreaterThanOrEqual(chars.length + 1); // and .notdef, and composite glyphs' parts
    const back = readFont(sub.bytes);
    expect(back.unitsPerEm).toBe(font.unitsPerEm);
    for (const [i, c] of chars.entries()) {
      const g = back.glyphIndex(c.codePointAt(0)!);
      expect(g).toBe(sub.gid.get(glyphs[i]!));
      const a = font.glyph(glyphs[i]!), b = back.glyph(g);
      expect(b.advance).toBe(a.advance);
      expect(b.contours).toEqual(a.contours);
    }
  });

  it("a drawing with a Chinese note and title: the PDF embeds the subset and reads back", () => {
    const d = drawing({ notes: [{ text: "未注倒角 C0.5" }, { text: "零件表面不得有划痕、碰伤等缺陷" }] });
    const r = renderDrawing(d, views(), noResolve);
    const bytes = writePdf(r, "支架", { cjk: cjkFont() });
    const path = join(dir, "cjk.pdf");
    writeFileSync(path, bytes);
    const raw = Buffer.from(bytes).toString("latin1");
    expect(raw).toContain("/Encoding /Identity-H");
    expect(raw).toMatch(/\/ToUnicode \d+ 0 R/);
    expect(raw).toMatch(/\/FontFile2 \d+ 0 R/);
    expect(bytes.length).toBeLessThan(40_000);
    // The xref offsets point at the objects (the binary font stream is counted byte for byte).
    const xref = Number(/startxref\n(\d+)/.exec(raw)![1]);
    const off = [...raw.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    off.forEach((o, i) => expect(raw.slice(o, o + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
    if (has("qpdf", "--version")) expect(spawnSync("qpdf", ["--check", path], { encoding: "utf8" }).stdout).toMatch(/No syntax or stream encoding errors/);
    if (!has("pdftotext")) return;
    const text = execFileSync("pdftotext", ["-layout", path, "-"], { encoding: "utf8" });
    expect(text).toContain("未注倒角 C0.5");
    expect(text).toContain("零件表面不得有划痕、碰伤等缺陷");
    expect(text).toContain("支架 Bracket");
    expect(text).toContain("铝 6061");
    expect(execFileSync("pdfinfo", [path], { encoding: "utf8" })).toMatch(/Title:\s+支架/);
    expect(execFileSync("pdffonts", [path], { encoding: "utf8" })).toMatch(/[A-Z]{6}\+DroidSansFallback\s+CID TrueType\s+Identity-H\s+yes\s+yes\s+yes/);
    // The glyphs are drawn: rendered, the notes' corner has more ink than the same sheet without the CJK font.
    if (!has("pdftoppm")) return;
    const ink = (pdf: string) => {
      execFileSync("pdftoppm", ["-r", "100", "-gray", "-x", "40", "-y", "560", "-W", "420", "-H", "220", pdf, join(dir, "crop")]);
      const pgm = readFileSync(`${join(dir, "crop")}-1.pgm`);
      const head = /^P5\s+(\d+)\s+(\d+)\s+(\d+)\s/.exec(pgm.subarray(0, 40).toString("latin1"))!;
      const px = pgm.subarray(head[0].length);
      let dark = 0;
      for (const v of px) if (v < 128) dark++;
      return dark;
    };
    const plain = join(dir, "plain.pdf");
    writeFileSync(plain, writePdf(r, "支架"));
    const withCjk = ink(path), without = ink(plain);
    expect(withCjk).toBeGreaterThan(without + 200);
  });

  it("sketch text: letters Liberation Sans hasn't got come from the CJK font, its em the same as the Latin's", () => {
    const lib = loadFont("Liberation Sans"), cjk = loadFont("Droid Sans Fallback");
    const t = { id: "t", text: "M3 牛", font: "Liberation Sans", size: 10, at: [0, 0] as [number, number], angle: 0 };
    const r = textElements(lib, t, cjk);
    expect(r.fallback).toEqual(["牛"]);
    expect(r.missing).toEqual([]);
    const ox = r.elements.filter((e) => e.type === "line" || e.type === "spline").flatMap((e) => (e.type === "line" ? [e.from, e.to] : e.type === "spline" ? [e.from, e.to, ...e.poles] : []));
    // M is 10 mm tall; 牛 is set on Liberation's em (10 × 2048 / 1409 mm), its top at Droid's 207 / 256 of that.
    const em = (10 * 2048) / 1409;
    const top = Math.max(...ox.map((p) => p[1]));
    const niu = cjk.glyph(cjk.glyphIndex("牛".codePointAt(0)!));
    const niuTop = Math.max(...niu.contours.flat().flatMap((s) => [s.from.y, s.to.y, ...(s.ctrl ? [s.ctrl.y] : [])]));
    expect(top).toBeCloseTo((niuTop / cjk.unitsPerEm) * em, 6);
    // Without the fallback the letter is named missing, as before.
    expect(textElements(lib, t).missing).toEqual(["牛"]);
    // A letter neither font has (a private-use one) is still named.
    expect(textElements(lib, { ...t, text: "A" }, cjk).missing).toEqual([""]);
    // The CJK font chosen on its own: 10 mm is the same size as reached by fallback.
    const own = textElements(cjk, { ...t, text: "牛", font: "Droid Sans Fallback" });
    const ownTop = Math.max(...own.elements.flatMap((e) => (e.type === "line" ? [e.from[1], e.to[1]] : e.type === "spline" ? [e.from[1], e.to[1], ...e.poles.map((p) => p[1])] : [])));
    expect(ownTop).toBeCloseTo(top, 6);
  });
});

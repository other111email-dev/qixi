/**
 * Drawings step 1 (batch 20 item E, Niulang D0174–D0178), through the command API: a drawing of Ben's floss pick
 * (built from fixtures/niulang/floss-pick) and of his cube pyramid (the STEP in fixtures/niulang/cube-pyramid-line,
 * imported), with front / top / right / iso views by the engine's hidden-line removal, dimensions placed by refs
 * (as an agent does) and by picking two lines on the sheet (as a person clicks), SVG / PDF / DXF written and
 * read back, and the drawing following the part when its pad gets thicker.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readDxf } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { newKbFiles } from "@zhinu/kb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeHandlers } from "./handlers.ts";

const REPO = join(import.meta.dirname, "../../..");
const by = "Ben";

/** The SVG's view lines and circles as the app hit-tests them: sheet mm, y up. */
function sheetLines(svg: string, view: string) {
  const H = Number(/viewBox="0 0 [\d.]+ ([\d.]+)"/.exec(svg)![1]);
  const out: { line: number; a?: [number, number]; b?: [number, number]; c?: [number, number]; r?: number }[] = [];
  for (const m of svg.matchAll(/<line x1="([-\d.]+)" y1="([-\d.]+)" x2="([-\d.]+)" y2="([-\d.]+)"[^>]*data-view="([^"]+)" data-line="(\d+)"/g)) {
    if (m[5] !== view) continue;
    out.push({ line: Number(m[6]), a: [Number(m[1]), H - Number(m[2])], b: [Number(m[3]), H - Number(m[4])] });
  }
  for (const m of svg.matchAll(/<circle cx="([-\d.]+)" cy="([-\d.]+)" r="([-\d.]+)"[^>]*data-view="([^"]+)" data-line="(\d+)"/g)) {
    if (m[4] !== view) continue;
    out.push({ line: Number(m[5]), c: [Number(m[1]), H - Number(m[2])], r: Number(m[3]) });
  }
  return out;
}

describe("drawings of a part (Niulang D0174–D0178)", () => {
  let dir: string;
  let h: ReturnType<typeof makeHandlers>;
  beforeAll(() => {
    process.env.ZHINU_CONFIG_DIR ??= mkdtempSync(join(tmpdir(), "niulang-dwg-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-dwg-"));
    for (const [p, t] of Object.entries(newKbFiles("Drawings test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    cpSync(join(REPO, "fixtures/niulang/floss-pick"), join(dir, "projects/floss-pick/floss-pick"), { recursive: true });
    h = makeHandlers(dir, { writerKind: "human" });
  });
  afterAll(() => {
    serverEngine().close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("the floss pick: four views, a thickness by refs and a hole's Ø by a click, out as SVG, PDF and DXF, following the part", async () => {
    const built = await h["body.recompute"]({ body: "floss-pick-body", by });
    expect(built.tree.result?.status).toBe("ok");
    const made = await h["drawing.create"]({ item: "floss-pick", by });
    // Kept in the cell's own Drawing view (Niulang 0231, kbSchemaVersion 15), naming the view it draws.
    expect(JSON.parse(readFileSync(join(dir, "projects/floss-pick/floss-pick/views/drawing/drawings.json"), "utf8"))["drawing-floss-pick"]).toMatchObject({ kind: "drawing", schemaVersion: 4, of: "3d" });
    expect(existsSync(join(dir, "projects/floss-pick/floss-pick/views/3d/drawings.json"))).toBe(false);
    // angles is a harness drawing's: refused on a part's, not kept doing nothing (batch 36 Y review).
    await expect(h["drawing.edit"]({ drawing: "drawing-floss-pick", set: { angles: "kept" }, by })).rejects.toThrow(/angles is for a harness drawing/);
    expect(made.drawing.id).toBe("drawing-floss-pick");
    expect(made.views.map((v) => v.kind)).toEqual(["front", "top", "right", "iso"]);
    expect(made.drawing.sheet).toBe("A4");
    // Third angle: top above front, right view to the front's right, iso top right.
    const at = Object.fromEntries(made.views.map((v) => [v.kind, [(v.box[0][0] + v.box[1][0]) / 2, (v.box[0][1] + v.box[1][1]) / 2]]));
    expect(at.top![1]).toBeGreaterThan(at.front![1]!);
    expect(at.right![0]).toBeGreaterThan(at.front![0]!);
    expect(at.iso![0]).toBeGreaterThan(at.top![0]!);
    expect(made.svg).toContain('data-view="iso"');
    expect(made.text).toMatch(/A4 third-angle, scale \d/);

    // By refs, as an agent: the pad's two caps, seen edge-on in the front view: the pick's thickness, 3 mm.
    const thick = await h["drawing.dimension"]({ drawing: "drawing-floss-pick", view: "front", type: "linear", a: { ref: "ref-floss-pick-pad-1-start" }, b: { ref: "ref-floss-pick-pad-1-end" }, by });
    expect(thick.added).toMatchObject({ state: "ok", text: "3" });
    expect(thick.added!.value).toBeCloseTo(3, 6);

    // By a click, as a person: a circle in the top view (a lightening hole or the floss hole) → its Ø.
    const circles = sheetLines(thick.svg, "top").filter((l) => l.c);
    expect(circles.length).toBeGreaterThan(0);
    const hole = circles.reduce((x, y) => (y.r! > x.r! ? y : x));
    const dia = await h["drawing.dimension"]({ drawing: "drawing-floss-pick", view: "top", a: { line: hole.line }, by });
    expect(dia.added).toMatchObject({ type: "diameter", state: "ok" });
    expect(dia.added!.text).toMatch(/^Ø[\d.]+$/);
    // The circle may be a filleted rim: the hole inside it is what gets its Ø (never bigger than the rim).
    expect(dia.added!.value! / 2).toBeLessThanOrEqual(hole.r! / dia.scale + 0.01);

    // Out, and read back.
    const svg = await h["drawing.export"]({ drawing: "drawing-floss-pick", format: "svg", by });
    expect(svg.path).toBe("projects/floss-pick/floss-pick/views/drawing/derived/drawing-floss-pick.svg");
    const svgText = readFileSync(join(dir, svg.path), "utf8");
    expect(svgText).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="297mm" height="210mm"/);
    expect(svgText).toContain(`>${dia.added!.text}</text>`);
    expect(svgText).toContain(">Floss pick</text>");

    const dxf = await h["drawing.export"]({ drawing: "drawing-floss-pick", format: "dxf", by });
    const d = readDxf(readFileSync(join(dir, dxf.path), "utf8"));
    expect(d.version).toBe("AC1009");
    expect(d.layers).toEqual(expect.arrayContaining(["VISIBLE", "HIDDEN", "THIN", "FRAME", "TEXT"]));
    expect(d.entities.filter((e) => e.type === "LINE" && e.layer === "VISIBLE").length).toBeGreaterThan(10);
    const texts = d.entities.filter((e) => e.type === "TEXT").map((e) => e.codes[1]![0]);
    expect(texts).toContain("3");
    expect(texts).toContain(dia.added!.text.replace("Ø", "%%c"));
    // Every DXF coordinate is on the sheet.
    for (const e of d.entities) for (const c of [10, 11, 20, 21]) for (const v of e.codes[c] ?? []) { expect(Number(v)).toBeGreaterThanOrEqual(0); expect(Number(v)).toBeLessThanOrEqual(297); }

    const pdf = await h["drawing.export"]({ drawing: "drawing-floss-pick", format: "pdf", by });
    const pdfPath = join(dir, pdf.path);
    expect(readFileSync(pdfPath).subarray(0, 8).toString("latin1")).toBe("%PDF-1.4");
    if (spawnSync("qpdf", ["--version"]).status === 0) expect(spawnSync("qpdf", ["--check", pdfPath], { encoding: "utf8" }).stdout).toMatch(/No syntax or stream encoding errors/);
    if (spawnSync("pdftotext", ["-v"]).status === 0) {
      const text = execFileSync("pdftotext", ["-layout", pdfPath, "-"], { encoding: "utf8" });
      expect(text).toContain("Floss pick");
      expect(text).toContain(dia.added!.text);
      expect(execFileSync("pdfinfo", [pdfPath], { encoding: "utf8" })).toMatch(/Page size:\s+841\.89 x 595\.2\d+ pts \(A4\)/);
    }

    // The part changes: a thicker pick (3 → 4 mm). The drawing follows; its files are older than the part now.
    await h["feature.edit"]({ feature: "floss-pick-pad-1", set: { length: 4 }, by });
    const after = await h["drawing.get"]({ drawing: "drawing-floss-pick" });
    expect(after.dims.find((x) => x.id === "d1")).toMatchObject({ state: "ok", text: "4" });
    expect(after.partChanged).toBe(true);
    expect(after.text).toContain("export again");
  }, 600_000);

  it("Ben's cube pyramid (an imported STEP, no refs): width and height by clicking lines, faces named quietly", async () => {
    const step = readFileSync(join(REPO, "fixtures/niulang/cube-pyramid-line/cube-pyramid-body.step"));
    const imp = await h["step.import"]({ title: "Cube pyramid", file: "cube-pyramid-body.step", data: step.toString("base64"), by });
    const made = await h["drawing.create"]({ item: imp.item, by });
    const front = sheetLines(made.svg, "front").filter((l) => l.a);
    expect(front.length).toBeGreaterThan(4);
    // The lowest horizontal line and the highest: the base's bottom and the top cube's top.
    const horiz = front.filter((l) => Math.abs(l.a![1] - l.b![1]) < 1e-6);
    const low = horiz.reduce((x, y) => (y.a![1] < x.a![1] ? y : x));
    const high = horiz.reduce((x, y) => (y.a![1] > x.a![1] ? y : x));
    const height = await h["drawing.dimension"]({ drawing: made.drawing.id, view: "front", a: { line: low.line }, b: { line: high.line }, by });
    expect(height.added).toMatchObject({ type: "linear", state: "ok" });
    expect(height.added!.value).toBeCloseTo((high.a![1] - low.a![1]) / made.scale, 3);
    // The outermost vertical lines: the base's width.
    const vert = front.filter((l) => Math.abs(l.a![0] - l.b![0]) < 1e-6);
    const left = vert.reduce((x, y) => (y.a![0] < x.a![0] ? y : x));
    const right = vert.reduce((x, y) => (y.a![0] > x.a![0] ? y : x));
    const width = await h["drawing.dimension"]({ drawing: made.drawing.id, view: "front", a: { line: left.line }, b: { line: right.line }, by });
    expect(width.added!.value).toBeCloseTo((right.a![0] - left.a![0]) / made.scale, 3);
    // Both kept against refs (the picked faces got names), so they survive a re-read.
    expect(width.drawing.dimensions.every((x) => "ref" in x.a && x.b && "ref" in x.b)).toBe(true);
    const again = await h["drawing.get"]({ drawing: made.drawing.id });
    expect(again.dims.map((x) => x.state)).toEqual(["ok", "ok"]);
    // A dimension in the isometric is refused in words; removing one works.
    await expect(h["drawing.dimension"]({ drawing: made.drawing.id, view: "iso", a: { line: 0 }, by })).rejects.toThrow("not the isometric");
    const less = await h["drawing.dimension"]({ drawing: made.drawing.id, remove: "d1", by });
    expect(less.dims.map((x) => x.id)).toEqual(["d2"]);
    const list = await h["drawing.list"]({});
    expect(list.map((x) => x.id).sort()).toEqual(["drawing-floss-pick", made.drawing.id].sort());

    // A Chinese title and note (batch 22 item J, Niulang D0200, D0201): the PDF embeds the CJK font's glyphs and reads back.
    const noted = await h["drawing.edit"]({ drawing: made.drawing.id, set: { titleBlock: { title: "立方体金字塔" } }, addNote: "未注倒角 C0.5", by });
    if ("removed" in noted) throw new Error("not removed");
    expect(noted.drawing.schemaVersion).toBe(4);
    expect(noted.drawing.of).toBe("3d"); // v3: the view it draws (Niulang 0231)
    expect(noted.drawing.notes).toEqual([{ text: "未注倒角 C0.5", by }]);
    expect(noted.text).toContain("notes: 1. 未注倒角 C0.5");
    expect(noted.svg).toContain(">未注倒角 C0.5</text>");
    const two = await h["drawing.edit"]({ drawing: made.drawing.id, addNote: "Break sharp edges", by });
    if ("removed" in two) throw new Error("not removed");
    expect(two.drawing.notes.map((n) => n.text)).toEqual(["未注倒角 C0.5", "Break sharp edges"]);
    const cn = await h["drawing.export"]({ drawing: made.drawing.id, format: "pdf", by });
    const cnPath = join(dir, cn.path);
    const raw = readFileSync(cnPath).toString("latin1");
    expect(raw).toMatch(/\/Subtype \/CIDFontType2/);
    expect(raw).toMatch(/\/BaseFont \/[A-Z]{6}\+DroidSansFallback/);
    expect(cn.bytes).toBeLessThan(60_000); // a few glyphs, not the 4 MB font
    if (spawnSync("qpdf", ["--version"]).status === 0) expect(spawnSync("qpdf", ["--check", cnPath], { encoding: "utf8" }).stdout).toMatch(/No syntax or stream encoding errors/);
    if (spawnSync("pdftotext", ["-v"]).status === 0) {
      const text = execFileSync("pdftotext", ["-layout", cnPath, "-"], { encoding: "utf8" });
      expect(text).toContain("未注倒角 C0.5");
      expect(text).toContain("立方体金字塔");
      expect(text).toContain("Break sharp edges");
      expect(execFileSync("pdffonts", [cnPath], { encoding: "utf8" })).toMatch(/DroidSansFallback\s+CID TrueType\s+Identity-H\s+yes\s+yes\s+yes/);
    }
    // The DXF writes them as AutoCAD's Unicode escapes.
    const cnDxf = readDxf(readFileSync(join(dir, (await h["drawing.export"]({ drawing: made.drawing.id, format: "dxf", by })).path), "utf8"));
    expect(cnDxf.entities.filter((e) => e.type === "TEXT").map((e) => e.codes[1]![0])).toContain("\\U+672A\\U+6CE8\\U+5012\\U+89D2 C0.5");
  }, 600_000);
});

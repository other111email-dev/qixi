/**
 * Zhinü's own Gerber X2 and Excellon writers against KiCad (D0275, D0236 step 6, D0014).
 *
 * A KiCad board is read into the layout database (importKicadLayout) and written by `writeFabFiles`;
 * `kicad-cli pcb export gerbers` and `pcb export drill` (separate PTH / NPTH, routed slots) plot the same
 * board. Two oracles:
 *
 * 1. Our readers (`parseGerber`, `parseExcellon`) read both sets; every flash, draw, arc, region and hole
 *    must have a partner within 1 µm, layer by layer (`compareGerberImages`, `compareDrills`).
 * 2. KLayout reads both Gerber sets (its PCB-project import, free-file mode) and XORs them per layer
 *    (`klayout/gerber-xor.rb`): the area in one and not the other, in µm².
 *
 * Texts are drawn in Zhinü's own stroke font (D0417), whose glyphs differ from KiCad's newstroke, so their
 * strokes don't pair one to one: objects either side has and the other hasn't must each lie on a text item
 * (within its length × size of the anchor), and every object that isn't a text stroke must pair. Each
 * text is then compared as a whole (D0417): the box of KiCad's strokes of that pen width around it against
 * the box of ours, extent within 0.4 × the text size or 6 % of KiCad's length, centre within 0.15 × size (plus
 * half the extent tolerance for a left- or right-justified text): the font's own advance widths, FITTED; for at
 * least 95 % of the texts compared (a neighbour's strokes inside the box
 * can spoil the measure: those are listed). In KLayout's XOR, area either side has alone must be ~0 on
 * layers without texts.
 *
 * Boards: ecc83 (both), flat_hierarchy, pic_programmer, StickHub from KiCad's demos (copper, mask,
 * paste, outline, drill equal; see the table in apps/zhinu/docs/design/fab-writers.md). Skips without
 * kicad-cli or the demos; the KLayout part skips without klayout. ZHINU_FAB_ALL_DEMOS=1 prints the
 * comparison for every demo board without failing.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { boardFromLayout, layoutStrokeText, type Shape } from "@zhinu/board";
import { compareDrills, compareGerberImages, type ImageComparison, type ObjectKey, parseExcellon, parseGerber, writeFabFiles } from "@zhinu/board/fab";
import { importKicadLayout } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";
import { hasKicadCli, kicadCliSync } from "./kicad-cli.ts";

const DEMOS = process.env.KICAD_DEMOS_DIR ?? "/usr/share/kicad/demos";
const KLAYOUT = process.env.ZHINU_KLAYOUT ?? "klayout";
const hasKlayout = (() => {
  try {
    execFileSync(KLAYOUT, ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const MUST = ["ecc83/ecc83-pp", "ecc83/ecc83-pp_v2", "flat_hierarchy/flat_hierarchy", "pic_programmer/pic_programmer", "stickhub/StickHub"].map((b) => join(DEMOS, `${b}.kicad_pcb`));
const find = (dir: string): string[] =>
  !existsSync(dir) ? [] : readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? find(join(dir, n)) : n.endsWith(".kicad_pcb") ? [join(dir, n)] : [])).sort();
const ALL = !!process.env.ZHINU_FAB_ALL_DEMOS;
const boards = !hasKicadCli ? [] : ALL ? find(DEMOS) : MUST.filter(existsSync);
const tmp = mkdtempSync(join(tmpdir(), "zhinu-fab-writer-"));
const fileFunction = (t: string) => /%TF\.FileFunction,([^*]*)\*%/.exec(t)?.[1];

interface TextItem { x: number; y: number; r: number }

/** Is a KiCad-only object explained by a text we didn't write (a stroke of its glyphs)? */
const onText = (o: ObjectKey, texts: TextItem[]) => texts.some((t) => Math.hypot(o.at.x - t.x, o.at.y - t.y) <= t.r);

function summary(c: ImageComparison, label: string) {
  const show = (l: ObjectKey[]) => l.slice(0, 5).map((o) => `    ${o.text}`).join("\n");
  return `${label}: matched ${c.matched}, KiCad only ${c.onlyReference.length}, Zhinü only ${c.onlyCandidate.length} ${JSON.stringify(c.byKind)}\n  KiCad only:\n${show(c.onlyReference)}\n  Zhinü only:\n${show(c.onlyCandidate)}`;
}

describe.skipIf(!boards.length)("Zhinü's Gerber X2 + Excellon writers vs kicad-cli (D0275)", () => {
  for (const pcb of boards) {
    const name = basename(pcb, ".kicad_pcb").replace(/ /g, "_");
    it(`${name}: our Gerbers and drill files draw what KiCad's do`, () => {
      const db = importKicadLayout(readFileSync(pcb, "utf8"), basename(pcb));
      const ours = writeFabFiles(db, { name: "zhinu" });
      const dir = join(tmp, name);
      mkdirSync(dir, { recursive: true });
      kicadCliSync(["pcb", "export", "gerbers", "-o", `${dir}/`, pcb]);
      kicadCliSync(["pcb", "export", "drill", "-o", `${dir}/`, "--excellon-separate-th", "--excellon-oval-format", "alternate", pcb]);
      const kicad = readdirSync(dir).filter((n) => !n.startsWith("zhinu-")).map((n) => ({ name: n, text: readFileSync(join(dir, n), "utf8") }));
      for (const f of ours.files) if (f.text) writeFileSync(join(dir, f.name), f.text);

      // Texts per layer (board coordinates, mm): what KiCad strokes and we leave out.
      const board = boardFromLayout(db);
      const texts = new Map<string, TextItem[]>();
      const addText = (layer: string, s: { type: string } & Record<string, unknown>) => {
        if (s.type !== "text") return;
        const t = s as unknown as { at: { x: number; y: number }; size: number; text: string; thickness?: number };
        const lines = t.text.split("\n");
        const longest = Math.max(...lines.map((l) => l.length), 1);
        const r = (longest + 1) * t.size + lines.length * t.size * 1.6 + 2 * (t.thickness ?? 0.3);
        (texts.get(layer) ?? texts.set(layer, []).get(layer)!).push({ x: t.at.x, y: t.at.y, r });
      };
      for (const g of board.graphics) addText(g.layer, g.shape);
      for (const fp of board.footprints) for (const g of fp.graphics) addText(g.layer, g.shape);

      const problems: string[] = [];
      const pairs: { layer: string; kicad: string; ours: string }[] = [];
      const textItems = [...board.graphics.map((g) => ({ layer: g.layer, shape: g.shape, fp: false })), ...board.footprints.flatMap((p) => p.graphics.map((g) => ({ layer: g.layer, shape: g.shape, fp: true })))].filter((x): x is { layer: string; shape: Extract<Shape, { type: "text" }>; fp: boolean } => x.shape.type === "text");
      const textRows: { ok: boolean; text: string }[] = [];
      for (const f of ours.files.filter((x) => x.kind === "gerber")) {
        const fn = fileFunction(f.text!);
        const k = kicad.find((x) => fileFunction(x.text) === fn);
        if (!k) {
          problems.push(`${f.what}: KiCad wrote no file with FileFunction ${fn}`);
          continue;
        }
        pairs.push({ layer: f.what, kicad: k.name, ours: f.name });
        const ki = parseGerber(k.text, k.name), zi = parseGerber(f.text!, f.name);
        expect(zi.warnings, `${f.name} reads without warnings`).toEqual([]);
        const c = compareGerberImages(ki, zi);
        const layerTexts = texts.get(f.what) ?? [];
        const unexplained = c.onlyReference.filter((o) => !onText(o, layerTexts));
        const oursUnexplained = c.onlyCandidate.filter((o) => !onText(o, layerTexts));
        if (oursUnexplained.length || unexplained.length) problems.push(summary({ ...c, onlyReference: unexplained, onlyCandidate: oursUnexplained }, f.what));
        // Each text as a whole: our strokes' box against KiCad's strokes of the same pen around it (D0417).
        const draws = ki.objects.filter((o) => o.kind === "draw") as Extract<(typeof ki.objects)[number], { kind: "draw" }>[];
        for (const { shape, fp } of textItems.filter((x) => x.layer === f.what)) {
          if (!shape.text.trim() || shape.knockout) continue;
          const laid = layoutStrokeText({ ...shape, keepUpright: fp && !shape.unlocked });
          const pts = laid.strokes.flat();
          if (!pts.length) continue;
          const box = (ps: { x: number; y: number }[]) => ({ x0: Math.min(...ps.map((p) => p.x)), x1: Math.max(...ps.map((p) => p.x)), y0: Math.min(...ps.map((p) => p.y)), y1: Math.max(...ps.map((p) => p.y)) });
          const z = box(pts), m = 0.2 * shape.size;
          const inside = (p: { x: number; y: number }) => p.x >= z.x0 - m && p.x <= z.x1 + m && p.y >= z.y0 - m && p.y <= z.y1 + m;
          // On copper KiCad's text strokes are NonConductor (tracks of the same width are not text).
          const copperLayer = /\.Cu$/.test(f.what);
          const mine = draws.filter((d) => Math.abs((d.aperture.params[0] ?? 0) - laid.pen) < 2e-3 && inside(d.a) && inside(d.b) && (!copperLayer || d.aperture.attrs[".AperFunction"]?.[0] === "NonConductor"));
          if (!mine.length) continue; // an outline-font text (KiCad plots its render cache as regions): not compared
          const k = box(mine.flatMap((d) => [d.a, d.b]));
          const centre = Math.hypot((k.x0 + k.x1 - z.x0 - z.x1) / 2, (k.y0 + k.y1 - z.y0 - z.y1) / 2);
          const extent = Math.max(Math.abs(k.x1 - k.x0 - (z.x1 - z.x0)), Math.abs(k.y1 - k.y0 - (z.y1 - z.y0)));
          // The advance widths are the font's own: a long text's extent may differ by 6 % of KiCad's, and a left- or
          // right-justified one's centre by half of that.
          const along = Math.max(k.x1 - k.x0, k.y1 - k.y0);
          const extentTol = Math.max(0.4 * shape.size, 0.06 * along) + 0.01;
          const justified = (shape.justify ?? []).some((j) => j === "left" || j === "right");
          const centreTol = 0.15 * shape.size + (justified ? extentTol / 2 : 0) + 0.01;
          textRows.push({ ok: centre <= centreTol && extent <= extentTol, text: `${f.what} ${JSON.stringify(shape.text)} at (${shape.at.x}, ${shape.at.y}) ${shape.rotation}°: centre ${centre.toFixed(3)} mm, extent ${extent.toFixed(3)} mm off (size ${shape.size})` });
        }
        // Every object KiCad has that isn't a text stroke, we have.
        if (!layerTexts.length && c.onlyReference.length) problems.push(`${f.what}: KiCad has ${c.onlyReference.length} objects we don't, and the layer has no texts`);
      }
      const badTexts = textRows.filter((t) => !t.ok);
      if (textRows.length && badTexts.length > 0.05 * textRows.length) problems.push(`texts: ${badTexts.length} of ${textRows.length} away from KiCad's:\n  ${badTexts.slice(0, 8).map((t) => t.text).join("\n  ")}`);
      const kd = kicad.filter((x) => x.name.endsWith(".drl")).map((x) => parseExcellon(x.text, x.name));
      const zd = ours.files.filter((x) => x.kind === "drill").map((x) => parseExcellon(x.text!, x.name));
      const dc = compareDrills(kd, zd);
      if (dc.onlyReference.length || dc.onlyCandidate.length) problems.push(summary(dc, "drill"));
      if (kd.some((d) => d.hits.length)) expect(dc.matched, "some holes compared").toBeGreaterThan(0);

      // Second oracle: KLayout reads both Gerber sets and XORs them per layer.
      let xorReport: string[] = [];
      if (hasKlayout) {
        const project = [
          '<?xml version="1.0" encoding="utf-8"?>',
          "<pcb-project>",
          " <free-layer-mapping>true</free-layer-mapping>",
          " <num-circle-points>1024</num-circle-points>",
          " <merge-flag>false</merge-flag>",
          " <invert-negative-layers>false</invert-negative-layers>",
          " <cell-name>PCB</cell-name>",
          " <layout-layers>",
          ...pairs.flatMap((_, i) => [`  <layout-layer>${i + 1}/0</layout-layer>`, `  <layout-layer>${i + 1}/1</layout-layer>`]),
          " </layout-layers>",
          " <free-files>",
          ...pairs.flatMap((p, i) => [
            `  <free-file><filename>${p.kicad}</filename><layout-layers><index>${2 * i}</index></layout-layers></free-file>`,
            `  <free-file><filename>${p.ours}</filename><layout-layers><index>${2 * i + 1}</index></layout-layers></free-file>`,
          ]),
          " </free-files>",
          "</pcb-project>",
        ].join("\n");
        const pfile = join(dir, "xor.pcb");
        writeFileSync(pfile, project);
        const out = join(dir, "xor.txt");
        execFileSync(KLAYOUT, ["-b", "-r", join(import.meta.dirname, "klayout/gerber-xor.rb"), "-rd", `input=${pfile}`, "-rd", `output=${out}`], { stdio: "pipe", timeout: 300_000 });
        const rows = readFileSync(out, "utf8").trim().split("\n").filter(Boolean).map((l) => l.split(" ").map(Number));
        const report: string[] = [];
        for (const [n, kOnly, zOnly, kArea] of rows) {
          const p = pairs[n! - 1]!;
          // µm². KLayout strokes an arc as a polyline whose points depend on the arc's centre and end to
          // the nanometre: KiCad replots a track arc from its centre and angle (ThickArc), a few nm off ours,
          // and one 0.6 mm wide, 0.6 mm long arc alone then XORs to ~230 µm² (StickHub, checked on its own
          // with 4096 circle points). So: 1 µm along the layer's outline, or 2.5e-5 of its area, whichever is
          // more. A missing 0.3 mm via is ~70 000 µm², a missing 0.15 × 0.2 mm track ~30 000 µm²: still caught
          // on these boards; the exact check is the 1 µm per-object compare above.
          const eps = Math.max(1, Math.sqrt(kArea!) * 4 * 1e-3, kArea! * 2.5e-5);
          report.push(`${p.layer}: KiCad only ${kOnly} µm², Zhinü only ${zOnly} µm², KiCad ${kArea} µm²`);
          if (!(texts.get(p.layer)?.length) && zOnly! > eps) problems.push(`KLayout XOR ${p.layer}: ${zOnly} µm² drawn by Zhinü and not by KiCad (allowed ${eps.toFixed(1)}), no texts on the layer`);
          if (!(texts.get(p.layer)?.length) && kOnly! > eps) problems.push(`KLayout XOR ${p.layer}: ${kOnly} µm² drawn by KiCad and not by Zhinü, no texts on the layer`);
        }
        xorReport = report;
      }
      if (ALL) {
        // One row per board for the design note's table (ZHINU_FAB_REPORT, default in the temp folder).
        const layersCompared = pairs.length;
        const rows = [`## ${name}`, problems.length ? problems.join("\n") : `equal (${layersCompared} layers, ${dc.matched} holes; ${textRows.length} texts within the font's tolerance)`, ...(xorReport.length ? ["KLayout XOR:", ...xorReport] : []), ""];
        appendFileSync(process.env.ZHINU_FAB_REPORT ?? join(tmpdir(), "zhinu-fab-report.md"), `${rows.join("\n")}\n`);
        return;
      }
      expect(problems, `${name}\n${problems.join("\n")}`).toEqual([]);
    }, 300_000);
  }
});

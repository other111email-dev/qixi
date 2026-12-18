/**
 * The schematic as PDF (Qixi Q0026, batch 33 m3): one file per page, drawn from the same scene the sheet shows
 * (@zhinu/render buildScene), with only the notes picked for the PDF export. Written with Niulang's PDF writer
 * (@niulang/core writePdf: vector lines, Helvetica, the bundled CJK font for Chinese and other letters it hasn't got,
 * Niulang D0201), so a note in 中文 prints as written.
 */
import { readFileSync } from "node:fs";
import { notesForExport, type Project, sheetInstances, type ShownNote } from "@zhinu/core";
import { buildScene, type Prim } from "@zhinu/render";

type Pt = [number, number];
type Pen = "visible" | "hidden" | "thin" | "frame";
/** Niulang's drawing prims (@niulang/core drawing.ts Prim), the ones written here. */
export type DrawingPrim =
  | { t: "path"; pts: Pt[]; pen: Pen; closed?: boolean }
  | { t: "circle"; c: Pt; r: number; pen: Pen }
  | { t: "text"; at: Pt; text: string; size: number; anchor?: "start" | "middle" | "end"; angle?: number; bold?: boolean };
export interface RenderedDrawing { sheet: [number, number]; scale: number; prims: DrawingPrim[]; lines: never[]; views: never[]; dims: never[]; fits: boolean }
type Font = unknown;
/** What this file uses of @niulang/core (drawing-out.ts writePdf, font.ts readFont, sketch-text.ts fonts). */
export interface NiulangPdf {
  writePdf(r: RenderedDrawing, title?: string, o?: { cjk?: { bytes: Uint8Array; font: Font; name?: string } }): Uint8Array;
  readFont(bytes: Uint8Array): Font;
  BUNDLED_FONTS: Record<string, string>;
  CJK_FONT: string;
}

/**
 * Niulang's PDF writer, loaded from its source in this repository. The server can't list @niulang/core as a dependency
 * tonight: adding it changes the lockfile, and pnpm's supply-chain check then needs the registry (no downloads in a
 * night run). FOR BEN: add "@niulang/core": "workspace:*" to packages/server at the next online install and import it.
 */
let niulang: Promise<NiulangPdf> | undefined;
/** Also used by the FMEA report (fmea-pdf.ts, batch 37 H3). */
export const loadNiulang = () => (niulang ??= import(new URL("../../niulang-core/src/index.ts", import.meta.url).href) as Promise<NiulangPdf>);

let cjk: { bytes: Uint8Array; font: Font; name: string } | undefined | null;
export function cjkFont(n: NiulangPdf) {
  if (cjk === undefined) {
    try {
      const bytes = new Uint8Array(readFileSync(new URL(`../../niulang-core/fonts/${n.BUNDLED_FONTS[n.CJK_FONT]}`, import.meta.url)));
      cjk = { bytes, font: n.readFont(bytes), name: "DroidSansFallback" };
    } catch {
      cjk = null; // no bundled font: those letters are left out, as Niulang's writer does without one
    }
  }
  return cjk ?? undefined;
}

/** A scene's prims as the drawing writer's (y up, mm). Arcs and curves become short polylines; fills are outlined. */
function toDrawing(prims: readonly Prim[], paper: { x: number; y: number }): RenderedDrawing {
  const H = paper.y;
  const P = (q: { x: number; y: number }): Pt => [q.x, H - q.y];
  const out: DrawingPrim[] = [];
  for (const p of prims) {
    if (p.role === "paper") continue;
    switch (p.t) {
      case "line":
        if (p.pts.length >= 2) out.push({ t: "path", pts: p.pts.map(P), pen: "thin", ...(p.closed ? { closed: true } : {}) });
        break;
      case "bezier":
        out.push({ t: "path", pts: p.pts.map(P), pen: "thin" });
        break;
      case "circle":
        out.push({ t: "circle", c: P(p.c), r: p.r, pen: "thin" });
        break;
      case "arc": {
        const n = 16, pts: Pt[] = [];
        let a1 = p.a1;
        if (p.ccw ? a1 < p.a0 : a1 > p.a0) a1 += p.ccw ? 2 * Math.PI : -2 * Math.PI;
        for (let i = 0; i <= n; i++) {
          const a = p.a0 + ((a1 - p.a0) * i) / n;
          pts.push(P({ x: p.c.x + p.r * Math.cos(a), y: p.c.y + p.r * Math.sin(a) }));
        }
        out.push({ t: "path", pts, pen: "thin" });
        break;
      }
      case "text": {
        // One line each; the writer's text sits on its baseline at `at`.
        const lines = p.text.split("\n");
        const pitch = p.size * 1.6;
        const block = pitch * (lines.length - 1);
        lines.forEach((ln, i) => {
          if (!ln) return;
          const vy = p.v === "top" ? p.size : p.v === "center" ? p.size / 2 - block / 2 : -block;
          const dy = vy + i * pitch;
          const at = p.angle === 90 ? { x: p.at.x + dy, y: p.at.y } : { x: p.at.x, y: p.at.y + dy };
          out.push({ t: "text", at: P(at), text: ln, size: p.size, anchor: p.h === "center" ? "middle" : p.h === "right" ? "end" : "start", ...(p.angle === 90 ? { angle: 90 } : {}), ...(p.bold ? { bold: true } : {}) });
        });
        break;
      }
    }
  }
  return { sheet: [paper.x, paper.y], scale: 1, prims: out, lines: [], views: [], dims: [], fits: true };
}

/** Each page of the design as a PDF, with the notes picked for the PDF export (ids given, else remembered, else none). */
export async function schematicPdfs(project: Project, notes?: readonly string[]): Promise<{ files: { name: string; bytes: Uint8Array }[]; notes: ShownNote[] }> {
  const n = await loadNiulang();
  const picked = notesForExport(project, "pdf", notes).notes;
  const ids = new Set(picked.map((n) => n.id));
  const files: { name: string; bytes: Uint8Array }[] = [];
  const seen = new Set<string>();
  const base = project.rootFile.replace(/\.kicad_sch$/, "").replace(/[^\w.-]+/g, "_") || "schematic";
  let i = 0;
  for (const inst of sheetInstances(project)) {
    // A page placed more than once prints once (its first instance).
    if (seen.has(inst.file)) continue;
    seen.add(inst.file);
    i++;
    const scene = buildScene(project, inst.path, undefined, { notes: ids });
    const doc = project.sheets[inst.file]!;
    const title = `${project.name}${doc.pageName ? `: ${doc.pageName}` : ""}`;
    const font = cjkFont(n);
    files.push({ name: `${base}-p${i}.pdf`, bytes: n.writePdf(toDrawing(scene.prims, scene.paper), title, font ? { cjk: font } : {}) });
  }
  return { files, notes: picked };
}

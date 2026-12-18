/**
 * The FMEA report as PDF (Qixi Q0039, batch 37 H3): one landscape page as wide as A4 and as tall as the table needs
 * (a single tall page rather than several: Niulang's writer makes one page per file), written with Niulang's PDF writer
 * as the schematic's PDF is (schematic-pdf.ts). Plain text, cells cut to their column with "...". The CSV beside it has
 * every word.
 */
import type { FmeaKnowledgeLine } from "@zhinu/core";
import { cjkFont, type DrawingPrim, loadNiulang } from "./schematic-pdf.ts";

const W = 297; // A4 landscape width, mm
const MARGIN = 10;
const SIZE = 2.4; // text height, mm
const LINE = 4.2; // row pitch, mm
/** Helvetica's average advance as a share of the text height (FITTED, enough to cut cells to fit). */
const ADVANCE = 0.52;

const COLUMNS: { title: string; width: number; of: (l: FmeaKnowledgeLine) => string }[] = [
  { title: "Row", width: 30, of: (l) => l.row },
  { title: "Part", width: 12, of: (l) => l.ref },
  { title: "Chain stage", width: 38, of: (l) => l.stages.join("; ") },
  { title: "Mode / cause", width: 48, of: (l) => l.cause || l.mode },
  { title: "Effect", width: 62, of: (l) => (l.effectFrom === "judged" ? `${l.effect} (judged)` : l.effect) },
  { title: "Sev", width: 9, of: (l) => (l.severity === undefined ? "" : `${l.severity}${l.severityFrom === "judged" ? "*" : ""}`) },
  { title: "Detection", width: 28, of: (l) => l.detection },
  { title: "Verified", width: 40, of: (l) => (l.outOfDate.length ? `OUT OF DATE; ${l.verification}` : l.verification) },
];

function cut(text: string, width: number): string {
  const max = Math.max(3, Math.floor((width - 1.5) / (SIZE * ADVANCE)));
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 3)}...` : t;
}

/** The PDF's bytes. `title`: the heading (the cell's name). */
export async function fmeaPdf(lines: readonly FmeaKnowledgeLine[], title: string, at: string): Promise<Uint8Array> {
  const n = await loadNiulang();
  const H = Math.max(210, MARGIN * 2 + 22 + (lines.length + 1) * LINE + 8);
  const prims: DrawingPrim[] = [];
  const text = (x: number, y: number, s: string, o: { size?: number; bold?: boolean } = {}) => prims.push({ t: "text", at: [x, y], text: s, size: o.size ?? SIZE, ...(o.bold ? { bold: true } : {}) });
  const rule = (y: number) => prims.push({ t: "path", pts: [[MARGIN, y], [W - MARGIN, y]], pen: "thin" });
  let y = H - MARGIN - 5;
  text(MARGIN, y, `FMEA: ${title}`, { size: 4.5, bold: true });
  y -= 6;
  text(MARGIN, y, `Written ${at.slice(0, 16).replace("T", " ")} from the cell's knowledge (FMEA rows) and its fault library. Severity * = judged by a person or agent; others are the generator's.`);
  y -= 4;
  text(MARGIN, y, "A cache (knowledge/derived/): rebuilt on request, safe to delete. Not a controlled document.");
  y -= 7;
  let x = MARGIN;
  for (const c of COLUMNS) {
    text(x, y, c.title, { bold: true });
    x += c.width;
  }
  rule(y - 1.4);
  y -= LINE;
  for (const l of lines) {
    x = MARGIN;
    for (const c of COLUMNS) {
      const s = cut(c.of(l), c.width);
      if (s) text(x, y, s);
      x += c.width;
    }
    y -= LINE;
  }
  if (!lines.length) text(MARGIN, y, "No FMEA rows yet: generate the fault library (rows of parts on chains are written; all with Generate all).");
  const cjk = cjkFont(n);
  return n.writePdf({ sheet: [W, H], scale: 1, prims, lines: [], views: [], dims: [], fits: true }, `FMEA ${title}`, cjk ? { cjk } : {});
}

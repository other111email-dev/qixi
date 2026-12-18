/**
 * A very small PDF writer for test datasheets (D0135): pages with text at
 * given positions (Helvetica, WinAnsi), lines and rectangles. Enough for
 * pdf.js to give text items with positions, which is all the reader uses.
 * Real datasheets are the makers' copyright and aren't committed (PLAN §9).
 *
 * Coordinates: points, origin top-left (converted to PDF's bottom-left here).
 */

export interface Page {
  texts: { x: number; y: number; size: number; text: string; bold?: boolean }[];
  lines: { x1: number; y1: number; x2: number; y2: number; width?: number }[];
}

export class Doc {
  pages: Page[] = [];
  readonly width = 612;
  readonly height = 792;
  page(): Page {
    const p: Page = { texts: [], lines: [] };
    this.pages.push(p);
    return p;
  }
}

/** Latin-1 bytes for WinAnsi text (µ ± ° are in it; anything else becomes "?"). */
const latin1 = (s: string) => s.replace(/[−–]/g, "-").replace(/[^\x20-\x7e\xa0-\xff]/g, "?");
const esc = (s: string) => latin1(s).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
const n = (v: number) => String(Math.round(v * 100) / 100);

export function writePdf(doc: Doc): Uint8Array {
  const objs: string[] = [];
  const add = (s: string) => (objs.push(s), objs.length);
  const catalog = add(""), pages = add("");
  const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const kids: number[] = [];
  for (const p of doc.pages) {
    const ops: string[] = [];
    for (const l of p.lines) ops.push(`${n(l.width ?? 0.5)} w ${n(l.x1)} ${n(doc.height - l.y1)} m ${n(l.x2)} ${n(doc.height - l.y2)} l S`);
    for (const t of p.texts) ops.push(`BT /${t.bold ? "F2" : "F1"} ${n(t.size)} Tf 1 0 0 1 ${n(t.x)} ${n(doc.height - t.y - t.size * 0.8)} Tm (${esc(t.text)}) Tj ET`);
    const stream = ops.join("\n");
    const content = add(`<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${doc.width} ${doc.height}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${content} 0 R >>`));
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pages} 0 R >>`;
  objs[pages - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
  let out = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, "latin1"));
}

/** A table: column x positions, a header (one or two lines), rows (cells may hold "\n" for wrapped lines). */
export function table(p: Page, at: { x: number; y: number }, cols: number[], header: (string | undefined)[][], rows: string[][], opts: { size?: number; rowGap?: number; rule?: number } = {}): number {
  const size = opts.size ?? 8;
  const lh = size * 1.35;
  let y = at.y;
  const right = at.x + (opts.rule ?? cols[cols.length - 1]! + 120);
  p.lines.push({ x1: at.x, y1: y - 3, x2: right, y2: y - 3 });
  for (const h of header) {
    h.forEach((t, i) => t && p.texts.push({ x: at.x + cols[i]!, y, size, text: t, bold: true }));
    y += lh;
  }
  p.lines.push({ x1: at.x, y1: y - 2, x2: right, y2: y - 2 });
  for (const r of rows) {
    let lines = 1;
    r.forEach((cell, i) => {
      cell.split("\n").forEach((t, k) => {
        if (t) p.texts.push({ x: at.x + cols[i]!, y: y + k * lh, size, text: t });
        lines = Math.max(lines, k + 1);
      });
    });
    y += lines * lh + (opts.rowGap ?? 2);
    p.lines.push({ x1: at.x, y1: y - 2, x2: right, y2: y - 2, width: 0.25 });
  }
  return y;
}

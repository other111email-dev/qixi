/**
 * Writes sample-datasheet.pdf: a tiny two-page "datasheet" with a pin table,
 * for the PDF tab's tests (D0088). Made here (not downloaded), so it's ours
 * to commit. Run: node fixtures/workbench/make-pdf.ts
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const pages = [
  ["ZX100 Dual Op-Amp", "Sample datasheet for Zhinu tests", "Features: low noise, rail to rail output"],
  ["Pin Configuration", "Pin 1  OUTA  output A", "Pin 2  INA-  inverting input A", "Pin 3  INA+  non-inverting input A", "Pin 4  V-  negative supply", "Pin 8  V+  positive supply"],
];
const objs: string[] = [];
const add = (s: string) => objs.push(s) - 1 + 1; // object numbers start at 1
const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
const pagesId = objs.length + 1 + pages.length * 2; // filled below
const kids: number[] = [];
for (const lines of pages) {
  const text = lines.map((l, i) => `BT /F1 ${i === 0 ? 20 : 12} Tf 72 ${720 - i * 28} Td (${l}) Tj ET`).join("\n");
  const content = add(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`));
}
if (add(`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`) !== pagesId) throw new Error("object numbering");
const catalog = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
let out = "%PDF-1.4\n";
const offsets: number[] = [];
objs.forEach((o, i) => {
  offsets.push(out.length);
  out += `${i + 1} 0 obj\n${o}\nendobj\n`;
});
const xref = out.length;
out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
writeFileSync(join(import.meta.dirname, "sample-datasheet.pdf"), out, "latin1");

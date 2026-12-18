/**
 * A made-up wiring drawing in the style of an old tractor manual (item 23), and the reading an
 * image model would give of it, for the image-reader tests: a key switch with lettered terminals
 * (B, IG, ST, ACC), a warning-lamp module drawn as a box with terminals as dots on its top edge
 * and its lamps and diodes inside, a fuel gauge drawn as a module with nothing inside (lettered
 * terminals I, S, E), senders (variable resistors), a starter relay and motor, a head lamp.
 * Nothing here is copied from a real manual; the circuit is invented for the test.
 *
 * The drawing is drawn from the reading (same positions), so the two always agree:
 *
 *   node fixtures/paper-schematic/build.ts     → lamp-panel.svg (+ lamp-panel.png with ImageMagick)
 *
 * The reading is `lamp-panel.reading.json`: the scripted image-model reply (no model runs in tests).
 * Written by claude-opus-5-5 for Ben, 2026-11-21.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const here = import.meta.dirname;
type Side = "left" | "right" | "top" | "bottom";
interface Part { ref: string; kind: string; value?: string; pins?: string[]; at: { x: number; y: number }; inside?: string }
interface Module { ref: string; label: string; box: { x: number; y: number; w: number; h: number }; terminals: { name: string; side: Side }[] }
interface Reading { title: string; parts: Part[]; modules: Module[]; nets: { name?: string; pins: string[] }[]; notes?: string[] }
const reading = JSON.parse(readFileSync(join(here, "lamp-panel.reading.json"), "utf8")) as Reading;

const W = 1000, H = 700;
const X = (f: number) => Math.round(f * W), Y = (f: number) => Math.round(f * H);
const out: string[] = [];
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const text = (x: number, y: number, s: string, size = 12, anchor = "middle") => out.push(`<text x="${x}" y="${y}" font-size="${size}" font-family="serif" text-anchor="${anchor}">${esc(s)}</text>`);
const dot = (x: number, y: number) => out.push(`<circle cx="${x}" cy="${y}" r="3" fill="black"/>`);

// Where each pin is drawn: two-pin parts left and right of their body, others round it.
const pinAt = new Map<string, { x: number; y: number }>();
const pinNames = (p: Part): string[] => p.pins ?? [...new Set(reading.nets.flatMap((n) => n.pins).filter((q) => q.startsWith(`${p.ref}.`)).map((q) => q.slice(p.ref.length + 1)))];
for (const p of reading.parts) {
  const cx = X(p.at.x), cy = Y(p.at.y), names = pinNames(p);
  const kind = p.kind;
  if (kind === "lamp") out.push(`<circle cx="${cx}" cy="${cy}" r="14" fill="none" stroke="black"/><path d="M${cx - 10} ${cy - 10} L${cx + 10} ${cy + 10} M${cx + 10} ${cy - 10} L${cx - 10} ${cy + 10}" stroke="black"/>`);
  else if (kind === "variable-resistor") out.push(`<rect x="${cx - 18}" y="${cy - 6}" width="36" height="12" fill="none" stroke="black"/><path d="M${cx - 16} ${cy + 14} L${cx + 16} ${cy - 14}" stroke="black"/>`);
  else if (kind === "diode") out.push(`<path d="M${cx - 8} ${cy - 8} L${cx + 8} ${cy} L${cx - 8} ${cy + 8} Z M${cx + 8} ${cy - 8} L${cx + 8} ${cy + 8}" fill="none" stroke="black"/>`);
  else if (kind === "battery") out.push(`<path d="M${cx - 4} ${cy - 16} L${cx - 4} ${cy + 16} M${cx + 4} ${cy - 8} L${cx + 4} ${cy + 8}" stroke="black" stroke-width="2"/>`);
  else if (kind === "fuse") out.push(`<path d="M${cx - 16} ${cy} C${cx - 8} ${cy - 12} ${cx} ${cy - 12} ${cx} ${cy} S${cx + 8} ${cy + 12} ${cx + 16} ${cy}" fill="none" stroke="black"/>`);
  else if (kind === "motor") out.push(`<circle cx="${cx}" cy="${cy}" r="20" fill="none" stroke="black"/>`), text(cx, cy + 5, "M", 14);
  else if (names.length > 2) out.push(`<circle cx="${cx}" cy="${cy}" r="34" fill="none" stroke="black"/>`);
  else out.push(`<path d="M${cx - 16} ${cy} L${cx - 4} ${cy} L${cx + 12} ${cy - 10} M${cx + 12} ${cy} L${cx + 16} ${cy}" fill="none" stroke="black"/>`);
  text(cx, cy - (names.length > 2 ? 42 : 22), `${p.value ?? p.ref}`, 11);
  names.forEach((n, i) => {
    const q = names.length <= 2 ? { x: cx + (i === 0 ? -18 : 18), y: cy } : { x: Math.round(cx + 30 * Math.cos((Math.PI * 2 * i) / names.length - Math.PI / 2)), y: Math.round(cy + 30 * Math.sin((Math.PI * 2 * i) / names.length - Math.PI / 2)) };
    pinAt.set(`${p.ref}.${n}`, q);
    dot(q.x, q.y);
    if (names.length > 2 || !/^\d$/.test(n)) text(q.x + (names.length > 2 ? 0 : i === 0 ? -6 : 6), q.y + (names.length > 2 ? (q.y < cy ? -6 : 14) : -6), n, 10);
  });
}
// Modules: a box with its label and its terminals as dots on the edges.
for (const m of reading.modules) {
  const x = X(m.box.x), y = Y(m.box.y), w = X(m.box.w), h = Y(m.box.h);
  out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="black"/>`);
  text(x + w / 2, y + h - 8, m.label, 12);
  for (const side of ["left", "right", "top", "bottom"] as Side[]) {
    const ts = m.terminals.filter((t) => t.side === side);
    ts.forEach((t, i) => {
      const f = (i + 1) / (ts.length + 1);
      const q = side === "top" ? { x: Math.round(x + f * w), y } : side === "bottom" ? { x: Math.round(x + f * w), y: y + h } : { x: side === "left" ? x : x + w, y: Math.round(y + f * h) };
      pinAt.set(`${m.ref}.${t.name}`, q);
      dot(q.x, q.y);
      text(q.x + 4, q.y + (side === "top" ? 14 : -4), t.name, 10, "start");
    });
  }
}
// Nets: ground pins get a ground mark; others a chain of right-angled wires, pin to pin.
for (const n of reading.nets) {
  const pts = n.pins.map((p) => pinAt.get(p)).filter((p): p is { x: number; y: number } => !!p);
  if (n.name === "GND") {
    for (const p of pts) out.push(`<path d="M${p.x} ${p.y} L${p.x} ${p.y + 12} M${p.x - 7} ${p.y + 12} L${p.x + 7} ${p.y + 12} L${p.x} ${p.y + 19} Z" fill="none" stroke="black"/>`);
    continue;
  }
  for (let i = 1; i < pts.length; i++) out.push(`<path d="M${pts[i - 1]!.x} ${pts[i - 1]!.y} L${pts[i]!.x} ${pts[i - 1]!.y} L${pts[i]!.x} ${pts[i]!.y}" fill="none" stroke="black"/>`);
  if (n.name && pts[0]) text(pts[0].x + 6, pts[0].y - 6, n.name, 10, "start");
}
text(W - 20, 30, reading.title, 18, "end");
text(20, H - 12, "Made-up test drawing for Zhinü (not a real machine)", 10, "start");
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="white"/>${out.join("")}</svg>\n`;
writeFileSync(join(here, "lamp-panel.svg"), svg);
try {
  execFileSync("convert", [join(here, "lamp-panel.svg"), join(here, "lamp-panel.png")]);
  console.log("wrote lamp-panel.svg and lamp-panel.png");
} catch {
  console.log("wrote lamp-panel.svg (ImageMagick's convert isn't here, so no PNG)");
}

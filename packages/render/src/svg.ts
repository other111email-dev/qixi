/** Render a scene to an SVG string (for tests, previews and comparing with KiCad's own SVG export). */
import type { Prim, Scene } from "./scene.ts";
import { lightTheme, type Theme } from "./theme.ts";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const f = (n: number) => String(Math.round(n * 1000) / 1000);

function prim(p: Prim, th: Theme): string {
  const stroke = th[p.role];
  switch (p.t) {
    case "line": {
      const pts = p.pts.map((q) => `${f(q.x)},${f(q.y)}`).join(" ");
      const fill = p.fillColor ?? (p.fill ? th[p.fill] : "none");
      return p.closed || p.fill
        ? `<polygon points="${pts}" fill="${fill}" stroke="${stroke}" stroke-width="${f(p.width)}" stroke-linejoin="round"/>`
        : `<polyline points="${pts}" fill="none" stroke="${stroke}" stroke-width="${f(p.width)}" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
    case "circle":
      return `<circle cx="${f(p.c.x)}" cy="${f(p.c.y)}" r="${f(p.r)}" fill="${p.fillColor ?? (p.fill ? th[p.fill === "junction" ? "junctionFill" : p.fill] : "none")}" stroke="${p.width ? stroke : "none"}" stroke-width="${f(p.width)}"/>`;
    case "arc": {
      const s = { x: p.c.x + p.r * Math.cos(p.a0), y: p.c.y + p.r * Math.sin(p.a0) };
      const e = { x: p.c.x + p.r * Math.cos(p.a1), y: p.c.y + p.r * Math.sin(p.a1) };
      let sweep = p.a1 - p.a0;
      if (p.ccw) while (sweep > 0) sweep -= 2 * Math.PI;
      else while (sweep < 0) sweep += 2 * Math.PI;
      const large = Math.abs(sweep) > Math.PI ? 1 : 0;
      return `<path d="M${f(s.x)},${f(s.y)} A${f(p.r)},${f(p.r)} 0 ${large} ${p.ccw ? 0 : 1} ${f(e.x)},${f(e.y)}" fill="none" stroke="${stroke}" stroke-width="${f(p.width)}"/>`;
    }
    case "bezier": {
      const [a, b, c, d] = p.pts;
      if (!a || !b || !c || !d) return "";
      return `<path d="M${f(a.x)},${f(a.y)} C${f(b.x)},${f(b.y)} ${f(c.x)},${f(c.y)} ${f(d.x)},${f(d.y)}" fill="${p.fill ? th[p.fill] : "none"}" stroke="${stroke}" stroke-width="${f(p.width)}"/>`;
    }
    case "text": {
      const anchor = p.h === "left" ? "start" : p.h === "right" ? "end" : "middle";
      const base = p.v === "top" ? "hanging" : p.v === "bottom" ? "alphabetic" : "central";
      const rot = p.angle === 90 ? ` transform="rotate(-90 ${f(p.at.x)} ${f(p.at.y)})"` : "";
      return `<text x="${f(p.at.x)}" y="${f(p.at.y)}" font-size="${f(p.size)}" text-anchor="${anchor}" dominant-baseline="${base}" fill="${stroke}"${p.bold ? ' font-weight="bold"' : ""}${p.italic ? ' font-style="italic"' : ""}${rot}>${esc(p.text)}</text>`;
    }
  }
}

export function sceneToSvg(scene: Scene, theme: Theme = lightTheme): string {
  const { x: w, y: h } = scene.paper;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f(w)} ${f(h)}" width="${f(w * 4)}" height="${f(h * 4)}" font-family="DejaVu Sans, Arial, sans-serif">`,
    `<rect x="0" y="0" width="${f(w)}" height="${f(h)}" fill="${theme.background}"/>`,
    ...scene.prims.map((p) => prim(p, theme)),
    "</svg>",
  ].join("\n");
}

/** The box around some prims (text counted by its anchor plus a rough width), for drawing them on their own. */
export function primsBounds(prims: Prim[]): { x0: number; y0: number; x1: number; y1: number } | undefined {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x: number, y: number) => ((x0 = Math.min(x0, x)), (y0 = Math.min(y0, y)), (x1 = Math.max(x1, x)), (y1 = Math.max(y1, y)));
  for (const p of prims) {
    if (p.t === "line" || p.t === "bezier") for (const q of p.pts) add(q.x, q.y);
    else if (p.t === "circle" || p.t === "arc") (add(p.c.x - p.r, p.c.y - p.r), add(p.c.x + p.r, p.c.y + p.r));
    else {
      const w = p.text.length * p.size * 0.6, along = p.h === "left" ? [0, w] : p.h === "right" ? [-w, 0] : [-w / 2, w / 2];
      if (p.angle === 90) (add(p.at.x - p.size / 2, p.at.y - along[1]!), add(p.at.x + p.size / 2, p.at.y - along[0]!));
      else (add(p.at.x + along[0]!, p.at.y - p.size / 2), add(p.at.x + along[1]!, p.at.y + p.size / 2));
    }
  }
  return x0 <= x1 ? { x0, y0, x1, y1 } : undefined;
}

/**
 * Some prims on their own as an SVG string, cropped to them with a margin (mm) and no background: a library
 * symbol's preview in the library view (D0216), drawn by the same code as the sheet.
 */
export function primsToSvg(prims: Prim[], theme: Theme = lightTheme, margin = 1.27): string {
  const b = primsBounds(prims) ?? { x0: 0, y0: 0, x1: 1, y1: 1 };
  const x = b.x0 - margin, y = b.y0 - margin, w = b.x1 - b.x0 + 2 * margin, h = b.y1 - b.y0 + 2 * margin;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(x)} ${f(y)} ${f(w)} ${f(h)}" font-family="DejaVu Sans, Arial, sans-serif">`,
    ...prims.map((p) => prim(p, theme)),
    "</svg>",
  ].join("\n");
}

/**
 * Displays on the breadboard (Niulang 0265): how one looks, and its glass, drawn from the dots the live run sends
 * (core quick-lcd.ts). Nothing here knows what the dots mean. In the part's own frame: mm, z up, its header along x.
 */
import * as THREE from "three";
import { DISPLAY_BOARDS, type LiveDisplay, type WiringPart } from "@zhinu/core";

/** What draws on a display's glass. */
export interface Screen {
  /** Draw it; true when that changes the picture. */
  show(d: LiveDisplay | undefined): boolean;
  /** How much of its glass is drawn in dots, read from the picture itself (for tests). */
  ink(): number;
}
export const screenOf = (g: THREE.Object3D): Screen | undefined => {
  let s: Screen | undefined;
  g.traverse((o) => (s ??= o.userData["screen"] as Screen | undefined));
  return s;
};

/** Canvas pixels a mm. */
const PER_MM = 16;
/** A character LCD's green with its light on and off, and a dark dot; an OLED's black and white. For the picture. */
const LCD = { lit: "#b7d334", dark: "#8b9a4c", dot: "#1c2a12" }, OLED = { back: "#05070a", dot: "#dff1ff" };

type Tools = { box: (w: number, d: number, h: number, at: [number, number, number], m: THREE.Material) => THREE.Mesh; mat: (c: string, roughness?: number, metalness?: number) => THREE.MeshStandardMaterial; pin: (x: number, y: number) => THREE.Object3D };

/** The display of this model standing on its header, or undefined when its shape isn't known. */
export function displayShape(p: WiringPart, pts: readonly { at: readonly number[] }[], t: Tools): THREE.Group | undefined {
  const b = p.model ? DISPLAY_BOARDS[p.model] : undefined;
  if (!b) return undefined;
  const g = new THREE.Group(), up = b.up, [x0, y0, x1, y1] = b.outline, [vx0, vy0, vx1, vy1] = b.view, [ax0, ay0, ax1, ay1] = b.active;
  if (b.leads) {
    // Its pins sideways, and the board they are on, under the display.
    const ys = pts.map((q) => q.at[1]!), z = b.leads.up, wide = Math.max(...ys) - Math.min(...ys) + 12, mid = (Math.max(...ys) + Math.min(...ys)) / 2;
    for (const q of pts) g.add(t.box(x0 + 3, 0.64, 0.64, [(x0 + 3) / 2, q.at[1]!, z - 0.32], t.mat("#c9b26a", 0.35, 0.8)));
    g.add(t.box(1.6 * 26, wide, 1.6, [x0 + 1.5 + 0.8 * 26, mid, z - 2], t.mat("#1c1d20", 0.6)), t.box(2.5, 11, 2.5, [x0 + 2, mid, z - 1.25], t.mat("#111214")));
  } else for (const q of pts) g.add(t.pin(q.at[0]!, q.at[1]!));
  g.add(t.box(x1 - x0, y1 - y0, 1.6, [(x0 + x1) / 2, (y0 + y1) / 2, up], t.mat(b.colour, 0.55)));
  // The frame round the glass, and the glass a little under its edge.
  const top = up + 1.6 + b.frame;
  if (b.frame > 2) g.add(t.box(vx1 - vx0 + 5, vy1 - vy0 + 8, b.frame - 0.2, [(vx0 + vx1) / 2, (vy0 + vy1) / 2, up + 1.6], t.mat("#1a1b1e", 0.5, 0.3)));
  else g.add(t.box(vx1 - vx0 + 1, vy1 - vy0 + 1, b.frame - 0.2, [(vx0 + vx1) / 2, (vy0 + vy1) / 2, up + 1.6], t.mat("#0a0c10", 0.3)));
  const c = document.createElement("canvas"), w = vx1 - vx0, d = vy1 - vy0;
  c.width = Math.round(w * PER_MM);
  c.height = Math.round(d * PER_MM);
  const x = c.getContext("2d")!, tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  // It is read by its own light, whatever stands round it.
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: tex }));
  glass.position.set((vx0 + vx1) / 2, (vy0 + vy1) / 2, top);
  glass.name = "glass";
  let was: string | undefined;
  const screen: Screen = {
    show(s) {
      const key = s ? `${s.dots} ${s.contrast.toFixed(2)} ${s.light} ${s.look}` : "";
      if (key === was) return false;
      was = key;
      paint(x, w, d, s, b.look, { x: ax0 - vx0, y: vy1 - ay1, w: ax1 - ax0, h: ay1 - ay0 });
      tex.needsUpdate = true;
      return true;
    },
    ink() {
      const px = x.getImageData(0, 0, c.width, c.height).data, back = [px[0]!, px[1]!, px[2]!];
      let n = 0;
      for (let i = 0; i < px.length; i += 4) if (Math.abs(px[i]! - back[0]!) + Math.abs(px[i + 1]! - back[1]!) + Math.abs(px[i + 2]! - back[2]!) > 150) n++;
      return (n * 4) / px.length;
    },
  };
  glass.userData["screen"] = screen;
  screen.show(undefined);
  g.add(glass);
  return g;
}

function paint(x: CanvasRenderingContext2D, w: number, d: number, s: LiveDisplay | undefined, look: LiveDisplay["look"], a: { x: number; y: number; w: number; h: number }): void {
  x.setTransform(PER_MM, 0, 0, PER_MM, 0, 0);
  x.fillStyle = look === "oled" ? OLED.back : s?.light ? LCD.lit : LCD.dark;
  x.fillRect(0, 0, w, d);
  if (!s) return;
  // Dots of one character lie close, with a gap of one dot to the next character.
  const [cw, ch] = s.cell ?? [s.width, s.height], cols = s.width / cw, rows = s.height / ch;
  const px = a.w / (s.width + cols - 1), py = a.h / (s.height + rows - 1), gap = s.cell ? 0.08 : 0, row = Math.ceil(s.width / 8) * 2;
  x.fillStyle = look === "oled" ? OLED.dot : LCD.dot;
  for (let j = 0; j < s.height; j++) for (let i = 0; i < s.width; i++) {
    const at = j * row + (i >> 3) * 2, on = (parseInt(s.dots.slice(at, at + 2), 16) >> (7 - (i & 7))) & 1;
    // A dot that is off can just be seen on a character LCD.
    const k = on ? s.contrast : look === "lcd" ? 0.05 * s.contrast : 0;
    if (!k) continue;
    x.globalAlpha = k;
    x.fillRect(a.x + (i + Math.floor(i / cw)) * px, a.y + (j + Math.floor(j / ch)) * py, px * (1 - gap), py * (1 - gap));
  }
  x.globalAlpha = 1;
}

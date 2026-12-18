/**
 * A "hand-drawn" schematic for the porting evaluation (batch 32 g11, D0509): a known circuit (a 9 V battery,
 * a switch, a resistor, an LED with a capacitor across it) drawn by plain code the way a person sketches on
 * paper: wobbly strokes of uneven width, a zigzag that isn't regular, uneven paper light, and the whole page
 * turned 1.5° as a phone photo would be. Seeded, so the picture is the same every time. Made up for the test,
 * not traced from anything; its netlist is `hand-drawn-led.netlist.json` (the truth the port is compared with).
 *
 * It stands in for a real pen drawing: Ben tests real hand-drawn schematics in person (batch 32 g11 report).
 *
 *   node fixtures/porting/build.ts      → hand-drawn-led.png
 *
 * Written by claude-opus-5-5 for Ben, 2026-12-11.
 */
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const here = import.meta.dirname;
// @napi-rs/canvas is the server's (pdf.js's optional rasteriser, D0509); borrowed from there.
const require = createRequire(join(here, "../../packages/server/package.json"));
const { createCanvas, GlobalFonts } = require("@napi-rs/canvas") as typeof import("@napi-rs/canvas");
GlobalFonts.registerFromPath("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "Hand");

// mulberry32: a small seeded generator.
let seed = 20261211;
const rnd = () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const W = 1400, H = 1000, S = 6; // px per drawing mm
const cv = createCanvas(W, H);
const g = cv.getContext("2d");
// Paper: off-white, darker towards one corner (uneven light).
const grad = g.createLinearGradient(0, 0, W, H);
grad.addColorStop(0, "#f4f1e8");
grad.addColorStop(1, "#cfcabb");
g.fillStyle = grad;
g.fillRect(0, 0, W, H);
// Turned 1.5° about the middle, as a photo of a sheet lying a little crooked.
g.translate(W / 2, H / 2);
g.rotate((1.5 * Math.PI) / 180);
g.translate(-W / 2, -H / 2);
g.translate(150, 120);
g.strokeStyle = "#1d2a44";
g.fillStyle = "#1d2a44";
g.lineCap = "round";
g.lineJoin = "round";

type P = [number, number];
/** A pen stroke through points (drawing mm): wobbles a little across, width varies. */
function stroke(pts: P[], wobble = 0.35) {
  g.lineWidth = 2.6 + rnd() * 1.4;
  g.beginPath();
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i]!, [bx, by] = pts[i + 1]!;
    const len = Math.hypot(bx - ax, by - ay), n = Math.max(2, Math.round(len / 2));
    const nx = -(by - ay) / (len || 1), ny = (bx - ax) / (len || 1);
    const phase = rnd() * 6, amp = wobble * (0.5 + rnd());
    for (let k = 0; k <= n; k++) {
      const t = k / n, d = Math.sin(phase + t * 5) * amp * Math.sin(Math.PI * t);
      const x = (ax + (bx - ax) * t + nx * d) * S, y = (ay + (by - ay) * t + ny * d) * S;
      if (i === 0 && k === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
  }
  g.stroke();
}
const circle = (x: number, y: number, r: number, fill = false) => {
  g.lineWidth = 2.6 + rnd();
  g.beginPath();
  g.ellipse(x * S, y * S, r * S * (1 + (rnd() - 0.5) * 0.12), r * S * (1 + (rnd() - 0.5) * 0.12), rnd(), 0, Math.PI * 2);
  if (fill) g.fill();
  else g.stroke();
};
const text = (s: string, x: number, y: number, size = 4.2) => {
  g.font = `${size * S}px Hand`;
  g.save();
  g.translate(x * S, y * S);
  g.rotate((rnd() - 0.5) * 0.06);
  g.fillText(s, 0, 0);
  g.restore();
};

// BT1: + at (30, 40), − at (30, 80); plates at 57 (long) and 62 (short).
stroke([[30, 40], [30, 57]]);
stroke([[23, 57], [37, 57]]);
stroke([[26.5, 62], [33.5, 62]]);
stroke([[30, 62], [30, 80]]);
stroke([[35, 51], [39, 51]], 0.1);
stroke([[37, 49], [37, 53]], 0.1);
text("BT1", 8, 58);
text("9V", 10, 65);
// Top wire to SW1.
stroke([[30, 40], [30, 25], [53.5, 25]]);
// SW1: terminals at (55, 25) and (75, 25), lever up.
circle(55, 25, 1.5);
circle(75, 25, 1.5);
stroke([[56, 24], [73, 18]], 0.2);
text("SW1", 59, 15);
// R1: from (90, 25) to (110, 25), an uneven zigzag.
stroke([[76.5, 25], [90, 25]]);
const zig: P[] = [[90, 25]];
for (let i = 0; i < 7; i++) zig.push([92 + i * 2.4 + (rnd() - 0.5) * 0.6, 25 + (i % 2 ? 3 : -3) * (0.8 + rnd() * 0.4)]);
zig.push([109, 25], [110, 25]);
stroke(zig, 0.1);
text("R1", 94, 17);
text("330", 94, 35);
// Node at (120, 25): to C1 and on to D1.
stroke([[110, 25], [140, 25], [140, 40]]);
circle(120, 25, 0.9, true);
// C1 at x 120: plates at 47 and 51.
stroke([[120, 25], [120, 47]]);
stroke([[114, 47], [126, 47]]);
stroke([[114, 51], [126, 51]]);
stroke([[120, 51], [120, 80]]);
text("C1", 102, 48);
text("10u", 102, 55);
// D1 (LED) at x 140, anode up: triangle 44..52 pointing down, bar at 52, arrows out.
stroke([[140, 40], [140, 44]]);
stroke([[135, 44], [145, 44], [140, 52], [135, 44]], 0.15);
stroke([[135, 52], [145, 52]]);
stroke([[140, 52], [140, 58]]);
stroke([[146, 46], [151, 42]], 0.1);
stroke([[147, 50], [152, 46]], 0.1);
text("D1", 150, 56);
// Bottom wire back to BT1 −.
stroke([[140, 58], [140, 80], [30, 80]]);
circle(120, 80, 0.9, true);
text("LED torch", 60, 100, 5);

writeFileSync(join(here, "hand-drawn-led.png"), cv.toBuffer("image/png"));
console.log("wrote hand-drawn-led.png");

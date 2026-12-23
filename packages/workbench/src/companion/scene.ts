/**
 * The companion's pictures (D0131, D0147), drawn with plain canvas calls in
 * whole pixels and scaled up in CSS (`image-rendering: pixelated`):
 *
 * - `drawSky`: the scene as the app's background, any size (a quarter of the
 *   window's CSS px): sky from the local clock, sun or moon, stars and the
 *   Milky Way, clouds, rain or snow from the seeded weather, blossom, summer
 *   fireflies, autumn leaves, snow on the ground in winter, hills at the bottom.
 * - `drawZhinu`: Zhinü herself (her character, characters/zhinu.ts; other characters draw themselves,
 *   characters/niulang.ts, with the helpers exported here) on a small canvas of her own, with her magpie,
 *   in the pose of what she's doing (walking, flying on a little cloud,
 *   pointing, spinning, asleep on a cushion, weaving at a small loom).
 *
 * `t` drives animation; a still frame passes a fixed t.
 */
import { hash01, type Mood, type Season, type Sky, type Weather } from "./logic.ts";
import type { Look } from "./roam.ts";
import { type Arms, ARMS, compose, type Face, FACE, FEET, type Feet, MAGPIE, MAGPIE_ASLEEP, type Px, RIBBON, type Sprite, ZHINU } from "./sprites.ts";

/** Background pixels are this many CSS px. */
export const SKY_PX = 4;

export interface SkyFrame {
  t: number;
  sky: Sky;
  season: Season;
  weather: Weather;
}

const OUTLINE = "#2b1d2e";

export function px(g: CanvasRenderingContext2D, x: number, y: number, c: string, w = 1, h = 1) {
  g.fillStyle = c;
  g.fillRect(Math.round(x), Math.round(y), w, h);
}

function grid(g: CanvasRenderingContext2D, cells: (string | undefined)[][], x0: number, y0: number) {
  for (let y = 0; y < cells.length; y++) for (let x = 0; x < cells[y]!.length; x++) if (cells[y]![x]) px(g, x0 + x, y0 + y, cells[y]![x]!);
}

/**
 * A sprite with its overlays and outline, drawn once into a small bitmap and then copied with one `drawImage`
 * (batch 41 p1, F19: one `fillRect` per pixel every 40 ms was most of an idle page's CPU). The pixels are the
 * same: whole-pixel offsets, no smoothing, and the bitmap is filled with the same `fillRect` calls once.
 *
 * Cache rule (docs/batch-41.md, Items):
 * - **bound:** at most SPRITE_CACHE_MAX bitmaps. The poses are a fixed set. Drawing every look × mood × face ×
 *   night × dark every 10 ms over 8.4 s made 41 bitmaps for Zhinü, 32 for Niulang's boy and 6 for the ox (batch 41
 *   p1's report); the most there could be is Zhinü's 2 ribbons × 8 arms × 5 faces × 4 feet = 320 and 3 magpies.
 *   512 is above both; scene.test.ts checks every pose stays under it. A bitmap is at most 30 × 24 px (2.9 KB of
 *   pixels), so the bound is under 1.5 MB.
 * - **cleanup:** over the bound, the whole cache is dropped and refills as she's drawn (never in practice).
 * - **who may delete it:** anything; it's in memory only and rebuilt on the next draw.
 * Where no canvas can be made (tests without a DOM), it draws pixel by pixel as before.
 */
export const SPRITE_CACHE_MAX = 512;
type Bitmap = HTMLCanvasElement | OffscreenCanvas;
let bitmaps = new WeakMap<Sprite, Map<string, Bitmap>>();
let bitmapCount = 0;
/** How many bitmaps are cached now (for the bound's test). */
export const spriteCacheSize = () => bitmapCount;
/** Drop the cache (tests; safe any time). */
export function clearSpriteCache() {
  bitmaps = new WeakMap();
  bitmapCount = 0;
}
function newBitmap(w: number, h: number): Bitmap | undefined {
  if (typeof OffscreenCanvas === "function") return new OffscreenCanvas(w, h);
  if (typeof document !== "undefined") return Object.assign(document.createElement("canvas"), { width: w, height: h });
  return undefined;
}
const keyOf = (over: Px[], outline?: string) => `${outline ?? ""}|${over.map((p) => p.join(",")).join(";")}`;
/** The bitmap of a sprite with these overlays and outline (made once), or undefined where no canvas can be made. */
export function spriteBitmap(s: Sprite, over: Px[] = [], outline?: string): Bitmap | undefined {
  let per = bitmaps.get(s);
  const key = keyOf(over, outline);
  const hit = per?.get(key);
  if (hit) return hit;
  const cells = compose(s, over, outline);
  const b = newBitmap(cells[0]?.length ?? 0, cells.length);
  const g = b?.getContext("2d") as CanvasRenderingContext2D | null | undefined;
  if (!b || !g) return undefined;
  grid(g, cells, 0, 0);
  if (bitmapCount >= SPRITE_CACHE_MAX) clearSpriteCache(), (per = undefined);
  if (!per) bitmaps.set(s, (per = new Map()));
  per.set(key, b);
  bitmapCount++;
  return b;
}
export const sprite = (g: CanvasRenderingContext2D, s: Sprite, x0: number, y0: number, over: Px[] = [], outline?: string) => {
  const b = spriteBitmap(s, over, outline);
  if (b) {
    try {
      g.drawImage(b, Math.round(x0), Math.round(y0));
      return;
    } catch {
      // A canvas from another window's realm it can't take: pixel by pixel, as before.
    }
  }
  grid(g, compose(s, over, outline), x0, y0);
};

/**
 * How long (ms from `h.t`) her drawing stays the same: until the next beat of what she's doing (the walk's step,
 * the ribbon's sway, a blink, the magpie's flap, the z's, the thought dots, the loom's shuttle, a spin's turn).
 * Infinity without animation. Both characters' drawings use these beats (drawZhinu, characters/niulang.ts drawBoy):
 * the companion draws again only then, or when something else she shows changes (batch 41 p1).
 */
export function herChangesIn(h: Her, animate: boolean): number {
  if (!animate) return Infinity;
  const t = h.t;
  const until = (p: number, offset = 0) => p - ((((t - offset) % p) + p) % p);
  const flying = h.look === "fly";
  const asleep = h.mood === "asleep" || h.mood === "dozing";
  let n = Math.min(until(4200), until(4200, 160)); // a blink starts and ends
  n = Math.min(n, until(flying ? 200 : 700)); // the ribbon's sway (Zhinü)
  if (h.look === "walk" || h.mood === "weaving" || h.mood === "cheering") n = Math.min(n, until(300));
  if (h.look === "spin") n = Math.min(n, until(110));
  if (flying || h.look === "hop" || h.look === "spin" || h.mood === "cheering") n = Math.min(n, until(180));
  if (asleep) n = Math.min(n, until(800));
  if (h.mood === "thinking") n = Math.min(n, until(400));
  if (h.mood === "weaving") n = Math.min(n, until(250));
  return Math.max(1, n);
}

/** The same for a helper (the ox): its step while walking; lying down it doesn't change. */
export const helperChangesIn = (t: number, walking: boolean, animate: boolean, period = 280) => (animate && walking ? Math.max(1, period - (((t % period) + period) % period)) : Infinity);

/** Mix two #rrggbb colours. */
function mix(a: string, b: string, t: number): string {
  const p = (c: string, i: number) => parseInt(c.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * t).toString(16).padStart(2, "0")).join("")}`;
}

// ── The sky ──────────────────────────────────────────────────────────────────

/** Ground height at the bottom of the background. */
const groundH = (h: number) => Math.max(6, Math.round(h * 0.06));

function skyBands(g: CanvasRenderingContext2D, sky: Sky, w: number, gy: number) {
  // Bands with a dithered seam: an 8-bit gradient.
  const bands = 10, bh = gy / bands;
  for (let i = 0; i < bands; i++) {
    const c = mix(sky.top, sky.bottom, i / (bands - 1));
    px(g, 0, Math.floor(i * bh), c, w, Math.ceil(bh) + 1);
    if (i > 0) {
      const prev = mix(sky.top, sky.bottom, (i - 1) / (bands - 1));
      const y = Math.floor(i * bh);
      for (let x = i % 2; x < w; x += 2) px(g, x, y, prev);
    }
  }
}

function stars(g: CanvasRenderingContext2D, f: SkyFrame, w: number, gy: number, animate: boolean) {
  if (f.sky.stars <= 0) return;
  g.globalAlpha = f.sky.stars;
  // The Milky Way: a faint band across the sky (the river the magpies bridge).
  const dust = Math.round((w * gy) / 90);
  for (let i = 0; i < dust; i++) {
    const u = hash01(i, 31), v = hash01(i, 32);
    const x = u * w, y = gy * 0.8 - u * gy * 0.7 + (v - 0.5) * gy * 0.18;
    px(g, x, y, i % 3 ? "#5a5aa0" : "#8a86c8");
  }
  const n = Math.round((w * gy) / 420);
  for (let i = 0; i < n; i++) {
    const x = hash01(i, 11) * w, y = hash01(i, 12) * gy * 0.85;
    const tw = animate ? Math.sin(f.t / 600 + i * 1.7) > 0.6 : false;
    px(g, x, y, tw ? "#fff6c8" : "#e8e6ff");
    if (i % 7 === 0) {
      px(g, x - 1, y, "#b8b4ee");
      px(g, x + 1, y, "#b8b4ee");
    }
  }
  g.globalAlpha = 1;
}

/** Where the sun or moon is on its arc. */
const arc = (p: number, w: number, gy: number) => ({ x: 16 + p * (w - 32), y: gy * 0.75 - Math.sin(Math.PI * p) * gy * 0.6 });

function disc(g: CanvasRenderingContext2D, x: number, y: number, c: string) {
  px(g, x - 2, y - 4, c, 5, 9);
  px(g, x - 4, y - 2, c, 9, 5);
  px(g, x - 3, y - 3, c, 7, 7);
}

function sunMoon(g: CanvasRenderingContext2D, f: SkyFrame, w: number, gy: number) {
  if (f.sky.sun !== undefined) {
    const { x, y } = arc(f.sky.sun, w, gy);
    const c = f.sky.phase === "day" ? "#ffd75e" : "#ffb35e";
    // A soft glow, then the sun.
    g.globalAlpha = 0.25;
    disc(g, x, y, "#fff2b0");
    px(g, x - 6, y - 1, "#fff2b0", 13, 3);
    px(g, x - 1, y - 6, "#fff2b0", 3, 13);
    g.globalAlpha = 1;
    disc(g, x, y, c);
    px(g, x - 1, y - 2, "#fff2b0", 2, 2);
  }
  if (f.sky.moon !== undefined) {
    const { x, y } = arc(f.sky.moon, w, gy);
    disc(g, x, y, "#f3eccb");
    // The dark part: a crescent.
    const shade = mix(f.sky.top, f.sky.bottom, Math.max(0, Math.min(1, y / gy)));
    px(g, x, y - 3, shade, 4, 7);
    px(g, x - 1, y - 2, shade, 6, 5);
  }
}

function cloud(g: CanvasRenderingContext2D, x: number, y: number, w: number, light: string, dark: string) {
  px(g, x + 3, y, light, w - 6, 2);
  px(g, x + 1, y + 2, light, w - 2, 3);
  px(g, x, y + 3, light, w, 3);
  px(g, x + 1, y + 6, dark, w - 2, 1);
  px(g, x + w * 0.3, y - 2, light, w * 0.35, 2);
}

function weather(g: CanvasRenderingContext2D, f: SkyFrame, w: number, gy: number, animate: boolean) {
  const night = f.sky.phase === "night";
  const heavy = f.weather === "rain" || f.weather === "snow";
  const per = f.weather === "clear" ? 110 : heavy ? 26 : 40;
  const n = Math.max(1, Math.round(w / per));
  const light = heavy ? (night ? "#4a4870" : "#c9ccdc") : night ? "#5d5a8c" : "#ffffff";
  const dark = heavy ? (night ? "#34325a" : "#9ea3bc") : night ? "#46437a" : "#d7e3f4";
  const drift = animate ? f.t / 900 : 0;
  for (let i = 0; i < n; i++) {
    const cw = 14 + Math.floor(hash01(i, 41) * (heavy ? 30 : 22));
    const x = ((hash01(i, 42) * (w + 60) + drift * (0.5 + hash01(i, 43))) % (w + 60)) - 40;
    const y = 4 + hash01(i, 44) * gy * (heavy ? 0.3 : 0.55);
    cloud(g, x, y, cw, light, dark);
  }
  if (f.weather === "rain") {
    const drops = Math.round((w * gy) / 160);
    for (let i = 0; i < drops; i++) {
      const sp = 0.05 + hash01(i, 51) * 0.03;
      const y = (hash01(i, 52) * gy + (animate ? f.t * sp : 0)) % gy;
      const x = (hash01(i, 53) * w - y * 0.3 + w * 2) % w;
      px(g, x, y, night ? "#7f8fd0" : "#5b8fd6", 1, 3);
    }
  }
  if (f.weather === "snow") {
    const flakes = Math.round((w * gy) / 130);
    for (let i = 0; i < flakes; i++) {
      const sp = 0.008 + hash01(i, 61) * 0.008;
      const y = (hash01(i, 62) * (gy + 4) + (animate ? f.t * sp : 0)) % (gy + 4);
      const x = (hash01(i, 63) * w + Math.sin(f.t / 900 + i) * (animate ? 2 : 0) + w) % w;
      px(g, x, y, "#ffffff");
    }
  }
}

/** Blossom in spring, leaves in autumn (drifting down), fireflies on summer nights. */
function seasonal(g: CanvasRenderingContext2D, f: SkyFrame, w: number, gy: number, animate: boolean) {
  if (f.weather === "snow" || f.weather === "rain") return;
  const n = Math.round(w / 14);
  if (f.season === "spring" || f.season === "autumn") {
    const colours = f.season === "spring" ? ["#f2a7c8", "#f7c6dc", "#ffffff"] : ["#d9643a", "#e8a33c", "#b8452f"];
    for (let i = 0; i < n; i++) {
      const sp = 0.004 + hash01(i, 81) * 0.006;
      const y = (hash01(i, 82) * gy + (animate ? f.t * sp : 0)) % gy;
      const x = (hash01(i, 83) * w + (animate ? Math.sin(f.t / 1400 + i) * 4 + f.t * sp * 0.6 : 0)) % w;
      px(g, x, y, colours[i % 3]!, 2, 1);
    }
  }
  if (f.season === "summer" && f.sky.phase === "night") {
    for (let i = 0; i < n / 2; i++) {
      const on = !animate || Math.sin(f.t / 500 + i * 2.3) > 0.2;
      if (on) px(g, hash01(i, 91) * w, gy * 0.55 + hash01(i, 92) * gy * 0.42, "#e8f27a");
    }
  }
}

const GROUND: Record<Season, { back: string; front: string }> = {
  spring: { back: "#7cc58a", front: "#5aa96c" },
  summer: { back: "#5fb36a", front: "#3f9353" },
  autumn: { back: "#c9a25a", front: "#a8793f" },
  winter: { back: "#cfd8e8", front: "#b2bfd6" },
};

function ground(g: CanvasRenderingContext2D, f: SkyFrame, w: number, h: number) {
  const gy = h - groundH(h);
  const night = f.sky.phase === "night" ? 0.55 : f.sky.phase === "dusk" || f.sky.phase === "dawn" ? 0.25 : 0;
  const snowy = f.season === "winter" || f.weather === "snow";
  const c = snowy ? GROUND.winter : GROUND[f.season];
  const back = mix(c.back, "#1a1838", night), front = mix(c.front, "#141230", night);
  // Far hills, then the near ground.
  for (let x = 0; x < w; x++) {
    const hy = gy - 6 + Math.round(Math.sin(x / 19) * 3 + Math.sin(x / 7 + 1) * 1 + Math.sin(x / 53) * 3);
    px(g, x, hy, back, 1, gy - hy);
  }
  px(g, 0, gy, front, w, h - gy);
  const dots = Math.round(w / 6);
  for (let i = 0; i < dots; i++) px(g, hash01(i, 71) * w, gy + 1 + hash01(i, 72) * (h - gy - 2), mix(front, snowy ? "#ffffff" : "#2b5a35", 0.35));
  if (!snowy && (f.season === "spring" || f.season === "autumn"))
    for (let i = 0; i < dots / 3; i++) px(g, hash01(i, 73) * w, gy + 1 + hash01(i, 74) * (h - gy - 2), f.season === "spring" ? "#f2a7c8" : "#d9643a");
}

/** The whole background, `w`×`h` background pixels. */
export function drawSky(g: CanvasRenderingContext2D, f: SkyFrame, w: number, h: number, animate: boolean): void {
  g.imageSmoothingEnabled = false;
  const gy = h - groundH(h);
  skyBands(g, f.sky, w, gy);
  stars(g, f, w, gy, animate);
  sunMoon(g, f, w, gy);
  if (f.weather !== "clear" || f.sky.phase !== "night") weather(g, f, w, gy, animate);
  seasonal(g, f, w, gy, animate);
  ground(g, f, w, h);
}

// ── Zhinü ────────────────────────────────────────────────────────────────────

/** Her canvas, in sprite pixels (shown at 2×: roam.ts SIZE). */
export const CW = 44, CH = 40;
const ZX = 10, ZY = CH - 21;

export interface Her {
  t: number;
  look: Look;
  mood: Mood;
  /** 1: facing right; -1: left (how the art is drawn). */
  face: 1 | -1;
  night: boolean;
  /** Edits seen: the cloth on her loom grows with them. */
  woven: number;
  /** The app's theme is dark (a character may outline itself lighter; Zhinü doesn't). */
  dark?: boolean;
}

function pose(h: Her, animate: boolean): { arms: Arms; face: Face; feet: Feet } {
  const beat = animate ? Math.floor(h.t / 300) % 2 : 0;
  const blink = animate && h.t % 4200 < 160;
  const open = blink ? "closed" : "open";
  switch (h.look) {
    case "walk": return { arms: "down", face: open, feet: beat ? "stepA" : "stepB" };
    case "fly": return { arms: "wave", face: "happy", feet: "tucked" };
    case "hop": return { arms: "up", face: "cheer", feet: "tucked" };
    case "spin": return { arms: "up", face: "cheer", feet: "tucked" };
    case "point": return { arms: "point", face: open, feet: "stand" };
    default: break;
  }
  switch (h.mood) {
    case "weaving": return { arms: beat ? "weaveA" : "weaveB", face: open, feet: "stand" };
    case "thinking": return { arms: "chin", face: open, feet: "stand" };
    case "cheering": return { arms: beat ? "up" : "wave", face: "cheer", feet: "stand" };
    case "worried": return { arms: "down", face: "worried", feet: "stand" };
    case "stretching": return { arms: "stretch", face: "happy", feet: "stand" };
    case "dozing":
    case "asleep": return { arms: "down", face: "closed", feet: "stand" };
    case "resting": return { arms: "down", face: "happy", feet: "stand" };
    default: return { arms: "down", face: open, feet: "stand" };
  }
}

/** A small cloud she rides when she flies, and sits on to sleep. */
export function puff(g: CanvasRenderingContext2D, x: number, y: number, night: boolean, wide = 20) {
  const c = night ? "#b9b4e8" : "#ffffff", d = night ? "#8f88cc" : "#cfc6f0";
  px(g, x + 3, y, c, wide - 6, 2);
  px(g, x, y + 2, c, wide, 3);
  px(g, x + 4, y - 2, c, 5, 2);
  px(g, x + wide - 9, y - 1, c, 5, 2);
  px(g, x + 1, y + 5, d, wide - 2, 1);
  px(g, x - 1, y + 3, OUTLINE, 1, 2);
  px(g, x + wide, y + 3, OUTLINE, 1, 2);
}

/** Her loom, small, for weaving wherever she is: the cloth grows with edits. */
function loom(g: CanvasRenderingContext2D, x: number, y: number, h: Her, animate: boolean) {
  const wood = "#8a5a3c", woodD = "#5e3a26";
  px(g, x, y, woodD, 12, 1);
  px(g, x, y + 1, wood, 12, 1);
  px(g, x, y + 2, wood, 1, 14);
  px(g, x + 11, y + 2, wood, 1, 14);
  px(g, x, y + 15, woodD, 12, 1);
  for (let i = 0; i < 4; i++) px(g, x + 2 + i * 2.5, y + 2, "#efe6d8", 1, 12);
  const colours = ["#f2a7c8", "#9fc7e8", "#ffffff", "#c9b6f0", "#ffd7a8"];
  const rows = (h.woven % 11) + 1;
  for (let r = 0; r < rows; r++) px(g, x + 1, y + 14 - r, colours[Math.floor((h.woven - r + 1000) / 3) % colours.length]!, 10, 1);
  const sx = animate && Math.floor(h.t / 250) % 2 ? x + 2 : x + 6;
  px(g, sx, y + 13 - rows, "#d9434f", 4, 1);
}

/** A 3×3 "z". */
export function zee(g: CanvasRenderingContext2D, x: number, y: number, c: string) {
  px(g, x, y, c, 3, 1);
  px(g, x + 1, y + 1, c, 1, 1);
  px(g, x, y + 2, c, 3, 1);
}

export function drawZhinu(g: CanvasRenderingContext2D, h: Her, animate: boolean): void {
  g.imageSmoothingEnabled = false;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, CW, CH);
  // The art faces left; facing right is the mirror image.
  if (h.face === 1) g.setTransform(-1, 0, 0, 1, CW, 0);
  // Spinning: a quick turn around and back (8-bit style, by mirroring).
  if (h.look === "spin" && animate && Math.floor(h.t / 110) % 2) g.setTransform(h.face === 1 ? 1 : -1, 0, 0, 1, h.face === 1 ? 0 : CW, 0);

  const lying = h.look === "rest" && (h.mood === "asleep" || h.mood === "resting");
  const weaving = h.look === "rest" && h.mood === "weaving";
  const flying = h.look === "fly";
  const lift = lying ? 5 : flying ? 4 : 0;
  const { arms, face, feet } = lying ? { arms: "down" as Arms, face: (h.mood === "asleep" ? "closed" : "happy") as Face, feet: "tucked" as Feet } : pose(h, animate);
  const sway = animate ? Math.floor(h.t / (flying ? 200 : 700)) % 2 : 0;
  if (weaving) loom(g, ZX - 9, CH - 17, h, animate);
  sprite(g, ZHINU, ZX, ZY - lift, [...RIBBON[sway as 0 | 1], ...ARMS[arms], ...FACE[face], ...FEET[feet]], OUTLINE);
  if (lying || flying) puff(g, ZX + 1, CH - 6, h.night, 22);

  // The magpie: on her head, beside her when she flies (flapping), asleep with her.
  const asleep = h.mood === "asleep" || h.mood === "dozing";
  const flap = animate ? (Math.floor(h.t / 180) % 2 as 0 | 1) : 0;
  if (flying || h.look === "hop" || h.look === "spin") sprite(g, MAGPIE[flap], ZX + 22, ZY - 12 + flap);
  else if (lying && asleep) sprite(g, MAGPIE_ASLEEP, ZX + 18, CH - 12);
  else sprite(g, asleep ? MAGPIE_ASLEEP : MAGPIE[h.mood === "cheering" ? flap : 0], ZX + 9, ZY - 6 - lift);

  // Sleep and thought marks, never mirrored.
  g.setTransform(1, 0, 0, 1, 0, 0);
  const ink = h.night ? "#e8e6ff" : "#5d3f6b";
  if (asleep && (h.look === "rest" || h.look === "stand")) {
    const k = animate ? Math.floor(h.t / 800) % 3 : 2;
    zee(g, CW - 12, 10, ink);
    if (k >= 1) zee(g, CW - 7, 5, ink);
    if (k >= 2 && h.mood === "asleep") zee(g, CW - 4, 0, ink);
  }
  if (h.mood === "thinking" && h.look === "stand") {
    const k = animate ? Math.floor(h.t / 400) % 4 : 3;
    for (let i = 0; i < Math.min(3, k); i++) px(g, CW / 2 + 2 + i * 4, 2, ink, 2, 2);
  }
}

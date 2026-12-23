// The companion's drawing at rest (batch 41 p1, F19): sprites from cached bitmaps give the same pixels as drawing
// them pixel by pixel, the cache stays within its bound, and `changesIn` never misses a change (the companion
// draws again only when it says).
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HelperFrame } from "./character.ts";
import { drawBoy, drawOx } from "./characters/niulang.ts";
import type { Mood } from "./logic.ts";
import type { Look } from "./roam.ts";
import { CH, clearSpriteCache, CW, drawZhinu, type Her, helperChangesIn, herChangesIn, SPRITE_CACHE_MAX, spriteCacheSize } from "./scene.ts";

/**
 * A tiny raster with the canvas calls the companion uses: whole-pixel fillRect / clearRect, a transform that is
 * a mirror and a shift (setTransform(±1, 0, 0, 1, e, 0)), drawImage of another raster, imageSmoothingEnabled.
 */
class Raster {
  px = new Map<string, string>();
  fillStyle = "";
  imageSmoothingEnabled = true;
  globalAlpha = 1;
  private a = 1;
  private e = 0;
  private f = 0;
  width: number;
  height: number;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }
  getContext() {
    return this;
  }
  setTransform(a: number, _b: number, _c: number, _d: number, e: number, f: number) {
    this.a = a;
    this.e = e;
    this.f = f;
  }
  private put(x: number, y: number, c: string | undefined) {
    // A unit pixel [x, x+1) under the transform: x+e, or mirrored e-x-1.
    const X = this.a === 1 ? x + this.e : this.e - x - 1, Y = y + this.f;
    if (c === undefined) this.px.delete(`${X},${Y}`);
    else this.px.set(`${X},${Y}`, c);
  }
  fillRect(x: number, y: number, w: number, h: number) {
    for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) this.put(x + i, y + j, `${this.fillStyle}@${this.globalAlpha}`);
  }
  clearRect(x: number, y: number, w: number, h: number) {
    // Only ever the whole canvas here, before the transform is set.
    for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) this.px.delete(`${x + i},${y + j}`);
  }
  drawImage(img: Raster, x: number, y: number) {
    for (const [k, c] of img.px) {
      const [ix, iy] = k.split(",").map(Number) as [number, number];
      this.put(x + ix, y + iy, c);
    }
  }
  snapshot() {
    return [...this.px.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).join(";");
  }
}

const LOOKS: Look[] = ["stand", "walk", "hop", "fly", "spin", "point", "rest"];
const MOODS: Mood[] = ["idle", "weaving", "thinking", "cheering", "worried", "stretching", "dozing", "asleep", "resting"];
/** Every look × mood, both ways round; night and dark alternate (they change only colours, checked both ways). */
const cases = function* (): Generator<Omit<Her, "t">> {
  let i = 0;
  for (const look of LOOKS) for (const mood of MOODS) for (const face of [1, -1] as const) i++, yield { look, mood, face, night: i % 2 === 0, dark: i % 4 < 2, woven: 3 };
};
/** One time in each phase of every beat the drawings use (110, 180, 200, 250, 300, 400, 700, 800 ms, the 4.2 s blink). */
const PHASES = [0, 60, 111, 181, 201, 251, 301, 401, 701, 801, 1601, 2101, 4201, 4250];
const draw = (fn: (g: CanvasRenderingContext2D, h: Her, animate: boolean) => void, h: Her, animate = true) => {
  const r = new Raster(CW, CH);
  fn(r as unknown as CanvasRenderingContext2D, h, animate);
  return r.snapshot();
};
const withBitmaps = <T>(run: () => T): T => {
  vi.stubGlobal("OffscreenCanvas", Raster);
  try {
    return run();
  } finally {
    vi.unstubAllGlobals();
  }
};

afterEach(() => clearSpriteCache());

describe("the companion's sprites from cached bitmaps", () => {
  it("draw the same pixels as pixel by pixel, for both characters and the ox", { timeout: 60_000 }, () => {
    const ts = [0, 150, 333, 760, 4210];
    for (const fn of [drawZhinu, drawBoy]) {
      for (const c of cases())
        for (const t of ts) {
          const h = { ...c, t };
          const plain = draw(fn, h);
          expect(withBitmaps(() => draw(fn, h)), `${fn.name} ${JSON.stringify(h)}`).toBe(plain);
        }
    }
    for (const walking of [false, true])
      for (const face of [1, -1] as const)
        for (const dark of [false, true])
          for (const t of [0, 300]) {
            const f: HelperFrame = { t, walking, face, dark };
            const one = () => {
              const r = new Raster(32, 18);
              drawOx(r as unknown as CanvasRenderingContext2D, f, true);
              return r.snapshot();
            };
            expect(withBitmaps(one)).toBe(one());
          }
  });

  it("stay within SPRITE_CACHE_MAX however she's drawn", { timeout: 60_000 }, () => {
    withBitmaps(() => {
      // Every pose both characters can be in, at every beat of a long stretch of time: the reachable bitmaps.
      for (const fn of [drawZhinu, drawBoy]) for (const c of cases()) for (const t of PHASES) for (const night of [false, true]) for (const dark of [false, true]) draw(fn, { ...c, t, night, dark });
      for (const walking of [false, true]) for (const dark of [false, true]) for (let t = 0; t < 600; t += 40) drawOx(new Raster(32, 18) as unknown as CanvasRenderingContext2D, { t, walking, face: 1, dark }, true);
      const reachable = spriteCacheSize();
      expect(reachable).toBeGreaterThan(10);
      expect(reachable).toBeLessThanOrEqual(SPRITE_CACHE_MAX);
    });
  });

  it("a cache filled past its bound starts again (cleanup)", async () => {
    const { spriteBitmap } = await import("./scene.ts");
    const { ZHINU } = await import("./sprites.ts");
    withBitmaps(() => {
      for (let i = 0; i < SPRITE_CACHE_MAX + 20; i++) spriteBitmap(ZHINU, [[0, 0, "h"], [i % 24, Math.floor(i / 24) % 24, "r"]], `#${String(i).padStart(6, "0")}`);
      expect(spriteCacheSize()).toBeLessThanOrEqual(SPRITE_CACHE_MAX);
      expect(spriteCacheSize()).toBeGreaterThan(0);
    });
  });
});

describe("changesIn: the companion draws again only when the picture can change", () => {
  it("nothing changes before the time it gives, in every pose (both characters)", { timeout: 60_000 }, () => {
    for (const fn of [drawZhinu, drawBoy])
      for (const c of cases())
        for (const t of [0, 97, 159, 161, 700, 1234, 4199, 4359]) {
          const n = herChangesIn({ ...c, t }, true);
          expect(n).toBeGreaterThanOrEqual(1);
          const now = draw(fn, { ...c, t });
          for (const d of [1, Math.floor(n / 2), n - 1]) if (d > 0 && d < n) expect(draw(fn, { ...c, t: t + d }), `${fn.name} ${JSON.stringify(c)} t=${t} +${d} of ${n}`).toBe(now);
        }
  });

  it("without animation she never changes by herself; the ox only while it walks", () => {
    for (const c of cases()) expect(herChangesIn({ ...c, t: 123 }, false)).toBe(Infinity);
    expect(helperChangesIn(123, false, true)).toBe(Infinity);
    expect(helperChangesIn(123, true, false)).toBe(Infinity);
    expect(helperChangesIn(123, true, true)).toBe(280 - 123);
  });

  it("standing idle with animation she's drawn a few times a second, not 25", () => {
    // Over 10 s standing idle: the ribbon's sway (700 ms) and the blink (twice per 4.2 s).
    let t = 0, draws = 0;
    while (t < 10_000) (t += herChangesIn({ t, look: "stand", mood: "idle", face: 1, night: false, woven: 0 }, true)), draws++;
    expect(draws).toBeLessThanOrEqual(10_000 / 700 + 2 * Math.ceil(10_000 / 4200) + 1);
  });
});

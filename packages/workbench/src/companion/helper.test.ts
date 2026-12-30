// The ox lies beside the boy wherever he is (batch 11 item 6, Niulang D0024).
import { describe, expect, it } from "vitest";
import { HELPER_OFF, helperCovers, type HelperInput, type HelperState, helperSpeed, helperSpot, helperStep } from "./helper.ts";
import { OX_OUTLINE_DARK, oxOutlineOf } from "./characters/niulang.ts";

const W = 64; // the ox at 2× (30 + 2 px of outline)
const run = (s: HelperState, i: Omit<HelperInput, "dt" | "w">, frames = 400): HelperState => {
  for (let k = 0; k < frames; k++) s = helperStep(s, { ...i, w: W, dt: 40 });
  return s;
};
const her = (x: number, y: number, win = "main", airborne = false) => ({ win, x, y, airborne });

describe("the helper (Niulang's ox)", () => {
  it("walks in and lies down just left of the boy, on his ledge", () => {
    const s = run(HELPER_OFF, { wanted: true, her: her(700, 540), winWidth: 1400, animate: true });
    expect(s.phase).toBe("rest");
    expect(s.win).toBe("main");
    expect(s.y).toBe(540);
    expect(s.x).toBeLessThan(700);
    expect(700 - s.x).toBeGreaterThan(W / 2);
    expect(700 - s.x).toBeLessThan(W / 2 + 40);
  });

  it("is beside him within two seconds of work starting, wherever he is in a wide window", () => {
    for (const x of [100, 700, 1300]) {
      const s = run(HELPER_OFF, { wanted: true, her: her(x, 540), winWidth: 1400, animate: true }, 50); // 50 × 40 ms
      expect(s.phase, `boy at ${x}`).toBe("rest");
    }
    expect(helperSpeed(5)).toBe(60); // walks the last bit
  });

  it("stands on the ledge he stands on, not the window's bottom (a window's top edge, say)", () => {
    const s = run(HELPER_OFF, { wanted: true, her: her(500, 220), winWidth: 1400, animate: true });
    expect(s.y).toBe(220);
  });

  it("follows him when he walks off, and stays down for a small step", () => {
    let s = run(HELPER_OFF, { wanted: true, her: her(700, 540), winWidth: 1400, animate: true });
    const lying = s.x;
    s = run(s, { wanted: true, her: her(720, 540), winWidth: 1400, animate: true }, 5);
    expect(s.x).toBe(lying);
    expect(s.phase).toBe("rest");
    s = run(s, { wanted: true, her: her(1100, 300), winWidth: 1400, animate: true });
    expect(s.phase).toBe("rest");
    expect(1100 - s.x).toBeGreaterThan(W / 2 - 16);
    expect(1100 - s.x).toBeLessThan(W / 2 + 50);
    expect(s.y).toBe(300);
  });

  it("goes to his right near the window's left edge, and stays inside the window", () => {
    const s = run(HELPER_OFF, { wanted: true, her: her(60, 540), winWidth: 1400, animate: true });
    expect(s.x).toBeGreaterThan(60 + W / 2);
    expect(helperSpot({ x: 30, y: 0 }, 120, W).x).toBeLessThanOrEqual(120 - W / 2);
  });

  it("is in his window when he is in a pop-out", () => {
    let s = run(HELPER_OFF, { wanted: true, her: her(700, 540), winWidth: 1400, animate: true });
    s = run(s, { wanted: true, her: her(400, 580, "popout-1"), winWidth: 900, animate: true });
    expect(s.win).toBe("popout-1");
    expect(s.phase).toBe("rest");
    expect(400 - s.x).toBeGreaterThan(W / 2);
    expect(s.y).toBe(580);
  });

  it("lies down while he strolls nearby, and follows when he walks on", () => {
    let s = run(HELPER_OFF, { wanted: true, her: her(700, 540), winWidth: 1400, animate: true });
    let x = 700, ups = 0, was = s.phase;
    for (let k = 0; k < 250; k++) { // he walks right at 40 px/s for 10 s
      x += 1.6;
      s = helperStep(s, { wanted: true, her: her(x, 540), winWidth: 1400, w: W, dt: 40, animate: true });
      if (s.phase === "in" && was === "rest") ups++;
      was = s.phase;
    }
    expect(ups).toBeLessThan(25); // up and down a few times, not every step
    expect(Math.abs(helperSpot({ x, y: 540 }, 1400, W).x - s.x)).toBeLessThanOrEqual(32);
  });

  it("keeps its ground while he hops or flies", () => {
    let s = run(HELPER_OFF, { wanted: true, her: her(700, 540), winWidth: 1400, animate: true });
    s = run(s, { wanted: true, her: her(705, 480, "main", true), winWidth: 1400, animate: true }, 3);
    expect(s.y).toBe(540);
  });

  it("walks out when the work is done, and is there at once with animation off", () => {
    let s = run(HELPER_OFF, { wanted: true, her: her(700, 540), winWidth: 1400, animate: true });
    s = helperStep(s, { wanted: false, her: her(700, 540), winWidth: 1400, w: W, dt: 40, animate: true });
    expect(s.phase).toBe("out");
    s = run(s, { wanted: false, her: her(700, 540), winWidth: 1400, animate: true }, 1000);
    expect(s.phase).toBe("off");
    const still = helperStep(HELPER_OFF, { wanted: true, her: her(700, 540), winWidth: 1400, w: W, dt: 40, animate: false });
    expect(still.phase).toBe("rest");
    expect(still.x).toBe(helperSpot({ x: 700, y: 540 }, 1400, W).x);
  });
});

/** WCAG contrast of two #rrggbb colours (as @qixi/ui contrast.ts). */
const lum = (hex: string) => {
  const n = Number.parseInt(hex.slice(1), 16);
  const c = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * c((n >> 16) & 255) + 0.7152 * c((n >> 8) & 255) + 0.0722 * c(n & 255);
};
const contrast = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

describe("the ox on the dark theme", () => {
  it("has a light outline that stands out from Niulang's dark background (#1c1713, palettes/niulang.css)", () => {
    expect(oxOutlineOf(true)).toBe(OX_OUTLINE_DARK);
    expect(contrast(OX_OUTLINE_DARK, "#1c1713")).toBeGreaterThanOrEqual(7);
    // and still dark on light
    expect(contrast(oxOutlineOf(false), "#faf3e4")).toBeGreaterThanOrEqual(7);
  });
});

describe("the helper keeps clear of controls and words (batch 45 K)", () => {
  it("lies on his other side when it would cover something on the usual one; as before when both have some", () => {
    const her = { x: 600, y: 700 }, w = 80, h = 50;
    const left = helperSpot(her, 1280, w), words = { x: left.x - 10, y: 670, w: 20, h: 16 };
    expect(left.x).toBeLessThan(her.x);
    const other = helperSpot(her, 1280, w, h, [words]);
    expect(other.x).toBeGreaterThan(her.x);
    expect(helperCovers(other, w, h, [words])).toBe(false);
    expect(helperSpot(her, 1280, w, h, [{ x: 0, y: 0, w: 1280, h: 800 }])).toEqual(left);
  });
});

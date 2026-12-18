import { describe, expect, it } from "vitest";
import { drawProbe, PROBE, probeColors, probeGlyph, probeSvg, type ProbeCanvas } from "./probe.ts";
import { darkTheme, lightTheme } from "./theme.ts";

/** WCAG contrast ratio of two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const lum = (h: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(h.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}

describe("probe glyphs", () => {
  it("touch the point with the tip, keep one size, and lean apart at 45°", () => {
    const a = probeGlyph({ x: 100, y: 100 }, "red", undefined, 1);
    const b = probeGlyph({ x: 500, y: 300 }, "red", undefined, 1);
    expect(a.outline[0]).toEqual({ x: 100, y: 100 });
    expect(b.end.x - b.tip.x).toBeCloseTo(a.end.x - a.tip.x);
    expect(Math.hypot(a.end.x - 100, a.end.y - 100)).toBeCloseTo(PROBE.length); // ≈ 74 long at scale 1
    expect(a.end.x).toBeGreaterThan(100); // red leans right
    expect(a.end.x - 100).toBeCloseTo(100 - a.end.y); // at 45°
    expect(probeGlyph({ x: 100, y: 100 }, "black").end.x).toBeLessThan(100); // black leans left
    expect(a.end.y).toBeLessThan(100); // both up, away from the label below the pin
  });

  it("is a solid cylinder 12 wide with a round cap (about 6:1)", () => {
    const g = probeGlyph({ x: 0, y: 0 }, "red", 0, 1); // pointing right
    const ys = g.outline.map((p) => p.y), xs = g.outline.map((p) => p.x);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(PROBE.width);
    expect(Math.max(...xs)).toBeCloseTo(PROBE.length, 0);
    expect(PROBE.length / PROBE.width).toBeGreaterThan(5.5);
  });

  it("uses Ben's colours and an outline that contrasts with the backdrop", () => {
    expect(probeColors("red", false).body).toBe("#dc2626");
    expect(probeColors("black", false).body).toBe("#1f2937");
    for (const [dark, bg] of [[false, lightTheme.background], [true, darkTheme.background], [true, "#0b3d1f"], [true, "#111111"]] as const) {
      for (const p of ["red", "black"] as const) {
        const c = probeColors(p, dark);
        expect(contrast(c.outline, bg), `${p} outline on ${bg}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(c.text, c.labelBg), `${p} label text`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("draws on any canvas-like context (outline, then the label pill)", () => {
    const calls: string[] = [];
    const ctx = new Proxy({ measureText: () => ({ width: 40 }) } as Record<string, unknown>, {
      get: (t, k: string) => (k in t ? t[k] : (...a: unknown[]) => void calls.push(`${k}(${a.length})`)),
      set: (_t, k: string, v) => (calls.push(`${k}=${v}`), true),
    }) as unknown as ProbeCanvas;
    drawProbe(ctx, { x: 10, y: 10 }, "black", { label: "COM", darkBackdrop: true });
    expect(calls).toContain("strokeStyle=#f3f4f6");
    expect(calls).toContain("fillStyle=#1f2937");
    expect(calls.filter((c) => c.startsWith("fillText"))).toHaveLength(1);
  });

  it("render to SVG with an escaped label", () => {
    const svg = probeSvg({ x: 10, y: 10 }, "black", "<COM>", true);
    expect(svg).toContain('class="probe probe-black"');
    expect(svg).toContain("&lt;COM&gt;");
    expect(svg).toContain('stroke="#f3f4f6"');
  });
});

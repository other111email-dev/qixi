/**
 * Every text/background pair of each palette against WCAG AA (Niulang D0013): 4.5 for text, 3 for
 * borders of controls. Niulang's must pass; Zhinü's numbers are printed for the record only (its palette
 * is D0079's and unchanged by the move to @qixi/ui, Zhinü D0222).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrast, mix, paletteVars, type Rgb } from "./contrast.ts";

const read = (tool: string) => paletteVars(readFileSync(new URL(`./palettes/${tool}.css`, import.meta.url), "utf8"));
const gradientStops = (css: string, mode: "light" | "dark") => {
  const part = mode === "light" ? css.split(":root[data-theme")[0]! : css.split(":root[data-theme")[1]!;
  return [...(/--brand:\s*linear-gradient\(([^;]*)\);/.exec(part)?.[1] ?? "").matchAll(/#[0-9a-fA-F]{6}/g)].map((m) => m[0]);
};

/** [label, text, background, minimum]. */
function pairs(v: Record<string, string>, mode: "light" | "dark"): [string, Rgb | string, Rgb | string, number][] {
  const soft = mix(v.accent!, mode === "light" ? 0.1 : 0.14, v.bar!);
  const chipOn = mix(v.accent!, 0.22, v.bg!); // .chip.on: accent 22% over the chip's own background
  const out: [string, Rgb | string, Rgb | string, number][] = [];
  for (const bg of ["bg", "bar"] as const) {
    for (const fg of ["fg", "muted", "accent", "good", "bad", "warn", "agent-ink"]) out.push([`${fg} on ${bg}`, v[fg]!, v[bg]!, 4.5]);
  }
  // People's colours (Zhinü D0524): their name on it, and the colour itself (a dot, an outline) on the page.
  for (let i = 1; i <= 6; i++) out.push([`person-ink on person-${i}`, v["person-ink"]!, v[`person-${i}`]!, 4.5], [`person-${i} on bg`, v[`person-${i}`]!, v.bg!, 3], [`person-${i} on bar`, v[`person-${i}`]!, v.bar!, 3]);
  out.push(["fg on soft", v.fg!, soft, 4.5], ["muted on soft", v.muted!, soft, 4.5], ["accent on soft", v.accent!, soft, 4.5]);
  out.push(["fg on chip.on", v.fg!, chipOn, 4.5]);
  out.push(["primary button: bar on accent", v.bar!, v.accent!, 4.5]);
  out.push(["accent border on bg (active control)", v.accent!, v.bg!, 3]);
  return out;
}

const report = (tool: string) => {
  const css = readFileSync(new URL(`./palettes/${tool}.css`, import.meta.url), "utf8");
  const p = read(tool);
  const rows: { mode: string; pair: string; ratio: number; min: number }[] = [];
  for (const mode of ["light", "dark"] as const) {
    const v = { ...p.light, ...(mode === "dark" ? p.dark : {}) };
    for (const [pair, a, b, min] of pairs(v, mode)) rows.push({ mode, pair, ratio: Math.round(contrast(a, b) * 100) / 100, min });
    for (const stop of gradientStops(css, mode)) rows.push({ mode, pair: `brand ${stop} on bar`, ratio: Math.round(contrast(stop, v.bar!) * 100) / 100, min: 4.5 });
  }
  return rows;
};

describe("palette contrast (WCAG AA)", () => {
  it("Niulang: every pair passes, light and dark", () => {
    const rows = report("niulang");
    if (process.env.QIXI_CONTRAST_PRINT) console.table(rows);
    const failing = rows.filter((r) => r.ratio < r.min);
    expect(failing).toEqual([]);
  });

  it("Niulang: warnings are never the brand orange", () => {
    const { light, dark } = read("niulang");
    for (const v of [light, { ...light, ...dark }]) {
      for (const k of ["warn", "bad"]) {
        expect(v[k]!.toLowerCase()).not.toBe("#f28c28");
        expect(v[k]!.toLowerCase()).not.toBe("#b4530f");
        expect(v[k]).not.toBe(v.accent);
      }
    }
  });

  it("Zhinü: numbers for the record (D0079's palette, unchanged)", () => {
    const rows = report("zhinu");
    if (process.env.QIXI_CONTRAST_PRINT) console.table(rows);
    expect(rows.length).toBeGreaterThan(20);
    // People's colours are new (D0524), so they must pass here too.
    expect(rows.filter((r) => r.pair.includes("person-") && !(r.ratio >= r.min))).toEqual([]);
  });
});

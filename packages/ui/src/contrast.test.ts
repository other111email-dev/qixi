/**
 * Every text/background pair of each palette against WCAG AA (Niulang D0013): 4.5 for text, 3 for
 * borders of controls. Niulang's and the shared one (Qixi Q0086) must pass; Zhinü's numbers are printed for the record only (its palette
 * is D0079's and unchanged by the move to @qixi/ui, Zhinü D0222).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrast, mix, paletteStops, paletteVars, type Rgb } from "./contrast.ts";

const read = (tool: string) => paletteVars(readFileSync(new URL(`./palettes/${tool}.css`, import.meta.url), "utf8"));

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

const style = readFileSync(new URL("./style.css", import.meta.url), "utf8");

/** Find's chips (part, pin, net): text on 16% of its own colour over --bar, as style.css has them. */
const chipPairs = (v: Record<string, string>): [string, Rgb | string, Rgb | string, number][] => ["accent", "accent-pink", "accent-blue"].map((c) => [`Find's ${c} chip`, v[c]!, mix(v[c]!, 0.16, v.bar!), 4.5]);

/** Niulang's front title bar (Q0086): its accent over --bar, by the share its own file says. */
function niulangFront(css: string, v: Record<string, string>, mode: "light" | "dark"): [string, Rgb | string, Rgb | string, number][] {
  const shares = [...css.matchAll(/--title-front: color-mix\(in srgb, var\(--accent\) (\d+)%, var\(--bar\)\)/g)].map((m) => Number(m[1]) / 100);
  expect(shares.length).toBe(2);
  const front = mix(v.accent!, shares[mode === "light" ? 0 : 1]!, v.bar!);
  return ["fg", "muted", "accent"].map((fg) => [`${fg} on title-front`, v[fg]!, front, 4.5]);
}

/** What only the shared palette has as gradients (Q0086): title bars under words, and what is on under its own words. */
function sharedPairs(css: string, v: Record<string, string>, mode: "light" | "dark"): [string, Rgb | string, Rgb | string, number][] {
  const out: [string, Rgb | string, Rgb | string, number][] = [];
  for (const name of ["title", "title-front"]) for (const stop of paletteStops(css, name, mode)) for (const fg of ["fg", "muted", "accent"]) out.push([`${fg} on ${name} ${stop}`, v[fg]!, stop, 4.5]);
  // The words of a pressed button in the top bar and the count on it (Files, Settings), which takes the same ink.
  for (const stop of paletteStops(css, "on", mode)) out.push([`on-ink on ${stop}`, v["on-ink"]!, stop, 4.5]);
  for (const fg of ["accent-blue", "accent-pink"]) for (const bg of ["bg", "bar"]) out.push([`${fg} on ${bg} (links, badges)`, v[fg]!, v[bg]!, 4.5]);
  out.push(["the front window's border on bg", v.front!, v.bg!, 3]);
  return out;
}

const report = (tool: string) => {
  const css = readFileSync(new URL(`./palettes/${tool}.css`, import.meta.url), "utf8");
  const p = read(tool);
  const rows: { mode: string; pair: string; ratio: number; min: number }[] = [];
  for (const mode of ["light", "dark"] as const) {
    const v = { ...p.light, ...(mode === "dark" ? p.dark : {}) };
    for (const [pair, a, b, min] of [...pairs(v, mode), ...(tool === "shared" ? [...sharedPairs(css, v, mode), ...chipPairs(v)] : tool === "niulang" ? niulangFront(css, v, mode) : [])]) rows.push({ mode, pair, ratio: Math.round(contrast(a, b) * 100) / 100, min });
    for (const stop of paletteStops(css, "brand", mode)) rows.push({ mode, pair: `brand ${stop} on bar`, ratio: Math.round(contrast(stop, v.bar!) * 100) / 100, min: 4.5 });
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

  it("what the tools share (Q0086): every pair passes, light and dark, its title bars and what is on included", () => {
    const rows = report("shared");
    if (process.env.QIXI_CONTRAST_PRINT) console.table(rows);
    expect(rows.filter((r) => r.pair.includes(" on title")).length).toBe(36); // 2 bars, 3 colours each, 3 texts, light and dark
    expect(rows.filter((r) => r.pair.startsWith("on-ink")).length).toBe(6);
    expect(rows.filter((r) => !(r.ratio >= r.min))).toEqual([]);
  });

  it("the count on a pressed button takes that button's ink, and Find's chips are tinted over --bar (the pairs above)", () => {
    expect(style).toMatch(/\.icon\.on \{[^}]*background: var\(--on\)[^}]*color: var\(--on-ink\)/);
    expect(style).toMatch(/\.icon\.on \.badge \{ color: inherit; \}/);
    for (const [chip, c] of [["part", "accent"], ["pin", "accent-pink"], ["net", "accent-blue"]]) expect(style).toContain(`.find-${chip} { background: color-mix(in srgb, var(--${c}) 16%, var(--bar)); color: var(--${c}); }`);
  });

  it("the shared palette sets every colour both tools set, so nothing of the page's own tool shows through in it", () => {
    const zhinu = read("zhinu"), niulang = read("niulang"), shared = read("shared");
    for (const mode of ["light", "dark"] as const) {
      const both = Object.keys(zhinu[mode]).filter((k) => k in niulang[mode]);
      expect(both.filter((k) => !(k in shared[mode]))).toEqual([]);
    }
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

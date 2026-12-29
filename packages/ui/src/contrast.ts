/**
 * WCAG 2.x contrast (https://www.w3.org/TR/WCAG21/#dfn-contrast-ratio, relative luminance with the sRGB
 * transfer curve), for checking each tool's palette (Niulang D0013). Portable: no DOM.
 */
export type Rgb = [number, number, number];

export function parseHex(hex: string): Rgb {
  const h = hex.replace(/^#/, "");
  const full = h.length === 3 || h.length === 4 ? [...h.slice(0, 3)].map((c) => c + c).join("") : h.slice(0, 6);
  const n = Number.parseInt(full, 16);
  if (!/^[0-9a-f]{6}$/i.test(full) || Number.isNaN(n)) throw new Error(`Not a colour: ${hex}`);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const channel = (c: number) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

export function luminance([r, g, b]: Rgb): number {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrast(a: Rgb | string, b: Rgb | string): number {
  const la = luminance(typeof a === "string" ? parseHex(a) : a), lb = luminance(typeof b === "string" ? parseHex(b) : b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** CSS `color-mix(in srgb, a p%, b)`: a straight sRGB mix (CSS Color 5 §2). */
export function mix(a: Rgb | string, p: number, b: Rgb | string): Rgb {
  const x = typeof a === "string" ? parseHex(a) : a, y = typeof b === "string" ? parseHex(b) : b;
  return [0, 1, 2].map((i) => Math.round(x[i]! * p + y[i]! * (1 - p))) as Rgb;
}

export type PaletteMode = "light" | "dark";

/** A palette file's two blocks: light, and dark (the one whose selector names `data-theme="dark"`). */
function paletteBlocks(css: string): Record<PaletteMode, string> {
  const out = { light: "", dark: "" };
  for (const [, selector, body] of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^}]*)\}/g)) out[selector!.includes('data-theme="dark"') ? "dark" : "light"] += body!;
  return out;
}

/** The `--name: #hex;` variables of a palette, light and dark. */
export function paletteVars(css: string): Record<PaletteMode, Record<string, string>> {
  const vars = (body: string) => Object.fromEntries([...body.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{3,8})\s*;/g)].map(([, k, v]) => [k!, v!]));
  const b = paletteBlocks(css);
  return { light: vars(b.light), dark: vars(b.dark) };
}

/** The colours of a palette's gradient variable ("brand", "title"); none when it isn't a gradient there. */
export function paletteStops(css: string, name: string, mode: PaletteMode): string[] {
  const value = new RegExp(`--${name}:\\s*linear-gradient\\(([^;]*)\\);`).exec(paletteBlocks(css)[mode])?.[1] ?? "";
  return value.match(/#[0-9a-fA-F]{6}/g) ?? [];
}

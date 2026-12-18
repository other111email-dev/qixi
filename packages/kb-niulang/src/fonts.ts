/**
 * The fonts text in sketches is drawn with (Niulang D0162), and the CJK font for letters they haven't got and for
 * drawings' PDFs (D0200, D0201): the bundled open fonts in packages/niulang-core/fonts, read once and kept. Node only
 * (the portable reader takes the bytes).
 */
import { readFileSync } from "node:fs";
import { BUNDLED_FONTS, CJK_FONT, type Font, readFont } from "@niulang/core";

const cache = new Map<string, { font: Font; bytes: Uint8Array }>();

function load(family: string) {
  const known = Object.keys(BUNDLED_FONTS);
  const name = known.find((k) => k.toLowerCase() === family.trim().toLowerCase());
  if (!name) throw new Error(`there is no font "${family}" (fonts: ${known.join(", ")})`);
  let f = cache.get(name);
  if (!f) {
    const bytes = new Uint8Array(readFileSync(new URL(`../../niulang-core/fonts/${BUNDLED_FONTS[name]}`, import.meta.url)));
    f = { font: readFont(bytes), bytes };
    cache.set(name, f);
  }
  return f;
}

/** A bundled font by family name ("Liberation Sans"); throws in words naming the ones there are. */
export function loadFont(family: string): Font {
  return load(family).font;
}

/** The CJK font with its file's bytes, for a PDF to embed the glyphs it uses (D0201). */
export function cjkFont(): { bytes: Uint8Array; font: Font; name: string } {
  const f = load(CJK_FONT);
  return { ...f, name: "DroidSansFallback" };
}

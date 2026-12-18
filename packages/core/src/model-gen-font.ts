/**
 * The printed marking on generated 3D models (batch 22 H2, D0430): a 5 × 7 dot font drawn as thin raised boxes on a
 * part's top. Ours: drawn for this, in the style of the usual 5 × 7 character-LCD glyphs (not copied from a font
 * file). Rows of dots merge into one box per run, so a character is a handful of solids.
 *
 * Portable (D0019).
 */
import { type GenSolid, type Rgb, type V3 } from "./model-gen-step.ts";

/** 7 rows of 5 dots each ("#" lit). */
const G: Record<string, readonly string[]> = {
  "0": [" ### ", "#   #", "#  ##", "# # #", "##  #", "#   #", " ### "],
  "1": ["  #  ", " ##  ", "  #  ", "  #  ", "  #  ", "  #  ", " ### "],
  "2": [" ### ", "#   #", "    #", "   # ", "  #  ", " #   ", "#####"],
  "3": ["#####", "   # ", "  #  ", "   # ", "    #", "#   #", " ### "],
  "4": ["   # ", "  ## ", " # # ", "#  # ", "#####", "   # ", "   # "],
  "5": ["#####", "#    ", "#### ", "    #", "    #", "#   #", " ### "],
  "6": ["  ## ", " #   ", "#    ", "#### ", "#   #", "#   #", " ### "],
  "7": ["#####", "    #", "   # ", "  #  ", " #   ", " #   ", " #   "],
  "8": [" ### ", "#   #", "#   #", " ### ", "#   #", "#   #", " ### "],
  "9": [" ### ", "#   #", "#   #", " ####", "    #", "   # ", " ##  "],
  A: [" ### ", "#   #", "#   #", "#####", "#   #", "#   #", "#   #"],
  B: ["#### ", "#   #", "#   #", "#### ", "#   #", "#   #", "#### "],
  C: [" ### ", "#   #", "#    ", "#    ", "#    ", "#   #", " ### "],
  D: ["###  ", "#  # ", "#   #", "#   #", "#   #", "#  # ", "###  "],
  E: ["#####", "#    ", "#    ", "#### ", "#    ", "#    ", "#####"],
  F: ["#####", "#    ", "#    ", "#### ", "#    ", "#    ", "#    "],
  G: [" ### ", "#   #", "#    ", "# ###", "#   #", "#   #", " ####"],
  H: ["#   #", "#   #", "#   #", "#####", "#   #", "#   #", "#   #"],
  I: [" ### ", "  #  ", "  #  ", "  #  ", "  #  ", "  #  ", " ### "],
  J: ["  ###", "   # ", "   # ", "   # ", "   # ", "#  # ", " ##  "],
  K: ["#   #", "#  # ", "# #  ", "##   ", "# #  ", "#  # ", "#   #"],
  L: ["#    ", "#    ", "#    ", "#    ", "#    ", "#    ", "#####"],
  M: ["#   #", "## ##", "# # #", "# # #", "#   #", "#   #", "#   #"],
  N: ["#   #", "#   #", "##  #", "# # #", "#  ##", "#   #", "#   #"],
  O: [" ### ", "#   #", "#   #", "#   #", "#   #", "#   #", " ### "],
  P: ["#### ", "#   #", "#   #", "#### ", "#    ", "#    ", "#    "],
  Q: [" ### ", "#   #", "#   #", "#   #", "# # #", "#  # ", " ## #"],
  R: ["#### ", "#   #", "#   #", "#### ", "# #  ", "#  # ", "#   #"],
  S: [" ####", "#    ", "#    ", " ### ", "    #", "    #", "#### "],
  T: ["#####", "  #  ", "  #  ", "  #  ", "  #  ", "  #  ", "  #  "],
  U: ["#   #", "#   #", "#   #", "#   #", "#   #", "#   #", " ### "],
  V: ["#   #", "#   #", "#   #", "#   #", "#   #", " # # ", "  #  "],
  W: ["#   #", "#   #", "#   #", "# # #", "# # #", "# # #", " # # "],
  X: ["#   #", "#   #", " # # ", "  #  ", " # # ", "#   #", "#   #"],
  Y: ["#   #", "#   #", " # # ", "  #  ", "  #  ", "  #  ", "  #  "],
  Z: ["#####", "    #", "   # ", "  #  ", " #   ", "#    ", "#####"],
  "µ": ["     ", "     ", "#   #", "#   #", "#   #", "#  ##", "# ## "],
  ".": ["     ", "     ", "     ", "     ", "     ", " ##  ", " ##  "],
  "-": ["     ", "     ", "     ", " ### ", "     ", "     ", "     "],
  "+": ["     ", "  #  ", "  #  ", "#####", "  #  ", "  #  ", "     "],
  "/": ["     ", "    #", "   # ", "  #  ", " #   ", "#    ", "     "],
  " ": ["     ", "     ", "     ", "     ", "     ", "     ", "     "],
};

/** Characters the marking can print (others are left out, upper-cased first; µ / u for micro). */
export const MARKING_CHARS = Object.keys(G).join("");

/** The text as the marking prints it: upper case, µ kept, characters the font lacks dropped. */
export function markingText(s: string): string {
  // u is micro only in a value written as a number ("100uF", "4.7u"), not in a part number ("ATMEGA328P-AU", "LM358U"):
  // review b22-review-zhinu.
  return [...s.replace(/(^|\s)(\d+(?:[.,]\d+)?)[uU]([FH]?)(?=\s|$)/g, "$1$2µ$3").replace(/μ/g, "µ").toUpperCase().replace(/Μ/g, "µ")].filter((c) => G[c] !== undefined).join("").trim();
}

/**
 * Boxes for a line of text on a plane at height `z`: centred at `centre`, reading along `dir` (a unit vector in the
 * xy plane), up 90° counter-clockwise from it, fitted into `width` × `height` mm. `undefined` when a dot would be
 * smaller than `minDot` (unreadable: the part is left unmarked).
 */
export function markingSolids(text: string, o: { centre: readonly [number, number]; z: number; dir: readonly [number, number]; width: number; height: number; colour: Rgb; minDot?: number; thickness?: number }): { solids: GenSolid[]; dot: number } | undefined {
  const t = markingText(text);
  if (!t) return undefined;
  const cols = t.length * 6 - 1;
  const dot = Math.min(o.width / cols, o.height / 7, 0.12);
  if (dot < (o.minDot ?? 0.03)) return undefined;
  const th = o.thickness ?? 0.01;
  const [dx, dy] = o.dir, ux = -dy, uy = dx;
  const x0 = -(cols * dot) / 2, y0 = (7 * dot) / 2;
  const at = (a: number, b: number): V3 => [o.centre[0] + dx * a + ux * b, o.centre[1] + dy * a + uy * b, o.z];
  const solids: GenSolid[] = [];
  [...t].forEach((ch, i) => {
    const g = G[ch]!;
    // Runs per row, then rows with the same run merged downward.
    const runs: { c0: number; c1: number; r0: number; r1: number }[] = [];
    for (let r = 0; r < 7; r++) {
      let c = 0;
      while (c < 5) {
        if (g[r]![c] !== "#") { c++; continue; }
        const c0 = c;
        while (c < 5 && g[r]![c] === "#") c++;
        const above = runs.find((x) => x.c0 === c0 && x.c1 === c && x.r1 === r);
        if (above) above.r1 = r + 1;
        else runs.push({ c0, c1: c, r0: r, r1: r + 1 });
      }
    }
    for (const run of runs) {
      const a0 = x0 + (i * 6 + run.c0) * dot, a1 = x0 + (i * 6 + run.c1) * dot;
      const b0 = y0 - run.r1 * dot, b1 = y0 - run.r0 * dot;
      solids.push({ type: "prism", name: `marking ${ch}`, colour: o.colour, points: [at(a0, b0), at(a1, b0), at(a1, b1), at(a0, b1)], extrude: [0, 0, th] });
    }
  });
  return { solids, dot };
}

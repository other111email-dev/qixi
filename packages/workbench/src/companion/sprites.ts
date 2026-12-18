/**
 * The companion's pixel art (D0131), as arrays in code: no image assets.
 *
 * Zhinü (织女) is the weaver girl of the Qixi legend, who weaves the clouds:
 * dark hair in two buns with red ribbons, a sky-blue robe with a gold sash and
 * a pink cloud-ribbon (a celestial maiden's 披帛) floating around her. Her
 * friend is a magpie (the magpies make her bridge across the Milky Way). Our
 * own design, drawn for Zhinü; it copies no existing mascot.
 *
 * A sprite is rows of palette letters ("." is transparent). Poses are small
 * pixel overlays on the base ([x, y, letter]); the scene adds an outline.
 */

export interface Sprite {
  rows: string[];
  palette: Record<string, string>;
}

export type Px = [number, number, string];

const PALETTE: Record<string, string> = {
  h: "#3a2540", // hair
  H: "#5d3f6b", // hair light
  r: "#d9434f", // ribbon
  s: "#f6d2b8", // skin
  S: "#e2ab90", // skin shade
  e: "#2b1d2e", // eyes
  p: "#f29aa6", // cheeks
  m: "#c2566a", // mouth
  w: "#fbf7f0", // collar
  b: "#9fc7e8", // robe
  B: "#6c9cc8", // robe shade
  y: "#e8b84a", // sash
  q: "#f2a7c8", // cloud-ribbon
  k: "#2b1d2e", // shoes
  c: "#8fd3ff", // a worried drop
};

/** Zhinü, 24×24, standing, arms and face added by the pose. */
export const ZHINU: Sprite = {
  palette: PALETTE,
  rows: [
    "........................",
    "....hhh..........hhh....",
    "...hHhhhhhhhhhhhhhhHh...",
    "...rhhhhhhhhhhhhhhhhr...",
    "....hhhHHhhhhhhHHhhh....",
    ".....hhsssssssssshh.....",
    ".....hssssssssssssh.....",
    ".....hsssessssesssh.....",
    ".....hspsessssespsh.....",
    ".....hsssssmmsssssh.....",
    "......hSSssssssSSh......",
    "........wwwsswww........",
    "......wbbbbbbbbbbw......",
    ".....bbbbbbbbbbbbbb.....",
    ".....bbbyyyyyyyybbb.....",
    ".....bBbbbbbbbbbbBb.....",
    "....bBbbbbbbbbbbbbBb....",
    "....bBbbbbbbbbbbbbBb....",
    "...bBBbbbbbbbbbbbbBBb...",
    "...BBBBBBBBBBBBBBBBBB...",
    "........kk....kk........",
    "........................",
    "........................",
    "........................",
  ],
};

const col = (x: number, from: number, to: number, ch: string): Px[] => Array.from({ length: to - from + 1 }, (_, i) => [x, from + i, ch]);

export type Arms = "down" | "weaveA" | "weaveB" | "up" | "wave" | "chin" | "stretch" | "point";
export const ARMS: Record<Arms, Px[]> = {
  down: [...col(4, 13, 15, "B"), [4, 16, "s"], ...col(19, 13, 15, "B"), [19, 16, "s"]],
  weaveA: [...col(4, 13, 15, "B"), [4, 16, "s"], [19, 13, "B"], [20, 13, "B"], [21, 13, "B"], [22, 13, "s"]],
  weaveB: [...col(4, 13, 15, "B"), [4, 16, "s"], [19, 14, "B"], [20, 14, "B"], [21, 15, "B"], [22, 15, "s"]],
  up: [[5, 12, "B"], [4, 12, "B"], [3, 11, "B"], [3, 10, "B"], [3, 9, "s"], [18, 12, "B"], [19, 12, "B"], [20, 11, "B"], [20, 10, "B"], [20, 9, "s"]],
  wave: [[5, 12, "B"], [4, 12, "B"], [3, 12, "B"], [2, 11, "B"], [1, 10, "s"], [18, 12, "B"], [19, 12, "B"], [20, 12, "B"], [21, 11, "B"], [22, 10, "s"]],
  chin: [...col(4, 13, 15, "B"), [4, 16, "s"], [19, 13, "B"], [19, 12, "B"], [18, 11, "B"], [17, 10, "s"]],
  stretch: [[5, 12, "B"], ...col(4, 6, 12, "B"), [4, 5, "s"], [18, 12, "B"], ...col(19, 6, 12, "B"), [19, 5, "s"]],
  /** One arm out to the left (the way the art faces; the drawing flips her to face right). */
  point: [[5, 12, "B"], [4, 12, "B"], [3, 12, "B"], [2, 12, "B"], [1, 12, "s"], [0, 12, "s"], ...col(19, 13, 15, "B"), [19, 16, "s"]],
};

/** Feet: standing, two walking steps, and tucked up while flying ("." clears a pixel). */
export type Feet = "stand" | "stepA" | "stepB" | "tucked";
export const FEET: Record<Feet, Px[]> = {
  stand: [],
  stepA: [[8, 20, "."], [9, 20, "."], [7, 20, "k"], [8, 20, "k"], [15, 20, "."], [14, 19, "k"], [15, 19, "k"]],
  stepB: [[14, 20, "."], [15, 20, "."], [15, 20, "k"], [16, 20, "k"], [8, 20, "."], [8, 19, "k"], [9, 19, "k"]],
  tucked: [[8, 20, "."], [9, 20, "."], [14, 20, "."], [15, 20, "."], [10, 19, "k"], [13, 19, "k"]],
};

export type Face = "open" | "closed" | "happy" | "worried" | "cheer";
export const FACE: Record<Face, Px[]> = {
  open: [],
  closed: [[9, 7, "s"], [14, 7, "s"], [8, 8, "e"], [9, 8, "e"], [14, 8, "e"], [15, 8, "e"]],
  happy: [[9, 8, "s"], [8, 8, "e"], [10, 8, "e"], [14, 8, "s"], [13, 8, "e"], [15, 8, "e"]],
  worried: [[10, 6, "e"], [13, 6, "e"], [11, 9, "s"], [12, 9, "m"], [11, 10, "m"], [19, 6, "c"], [19, 7, "c"]],
  cheer: [[9, 8, "s"], [8, 8, "e"], [10, 8, "e"], [14, 8, "s"], [13, 8, "e"], [15, 8, "e"], [11, 10, "m"], [12, 10, "m"]],
};

/** The cloud-ribbon floating behind her, two frames of sway. */
export const RIBBON: [Px[], Px[]] = [
  [[5, 12, "q"], [4, 12, "q"], [3, 13, "q"], [2, 14, "q"], [2, 15, "q"], [1, 16, "q"], [1, 17, "q"], [18, 12, "q"], [19, 12, "q"], [20, 13, "q"], [21, 14, "q"], [21, 15, "q"], [22, 16, "q"], [22, 17, "q"]],
  [[5, 12, "q"], [4, 12, "q"], [3, 13, "q"], [3, 14, "q"], [2, 15, "q"], [2, 16, "q"], [2, 17, "q"], [18, 12, "q"], [19, 12, "q"], [20, 13, "q"], [20, 14, "q"], [21, 15, "q"], [21, 16, "q"], [21, 17, "q"]],
];

/** The magpie, 10×7, facing left: perched, and wings up. */
const BIRD = { k: "#1d1b2a", w: "#f4f4f8", u: "#3f63b8" };
export const MAGPIE: [Sprite, Sprite] = [
  { palette: BIRD, rows: ["..kk......", ".kwkk.....", "kkkkk.....", "..kkwkuu..", "..kwwwuukk", "...kwwuu.k", "....k.k..."] },
  { palette: BIRD, rows: ["..kk..uu..", ".kwkkuu...", "kkkkkuu...", "..kkwkk...", "..kwwwkkkk", "...kwwk..k", "....k.k..."] },
];
/** Asleep: the eye closed. */
export const MAGPIE_ASLEEP: Sprite = { palette: BIRD, rows: MAGPIE[0].rows.map((r, i) => (i === 1 ? r.replace("w", "k") : r)) };

/** A sprite with overlays as a grid of colours (undefined: transparent), outlined. */
export function compose(base: Sprite, overlays: Px[], outline?: string): (string | undefined)[][] {
  const h = base.rows.length, w = base.rows[0]!.length;
  const g: (string | undefined)[][] = base.rows.map((r) => [...r].map((ch) => (ch === "." ? undefined : base.palette[ch])));
  for (const [x, y, ch] of overlays) if (y >= 0 && y < h && x >= 0 && x < w) g[y]![x] = ch === "." ? undefined : base.palette[ch];
  if (!outline) return g;
  const out = g.map((r) => [...r]);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (g[y]![x]) continue;
      if (g[y - 1]?.[x] || g[y + 1]?.[x] || g[y]![x - 1] || g[y]![x + 1]) out[y]![x] = outline;
    }
  return out;
}

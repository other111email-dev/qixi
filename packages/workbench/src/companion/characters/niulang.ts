/**
 * Niulang (牛郎), the cowherd boy, and his black ox (Niulang D0021): Niulang's companion on the shared
 * companion code (D0235). Pixel art from the mockup Ben chose (apps/niulang/docs/mockups/character.html,
 * 2026-11-26: "Boy A" and "Plain ox"): a wide straw hat, a harvest-orange jacket with a field-green sash,
 * earth-brown trousers; the ox 30×16, near-black, with a rope collar and a brass bell, no blanket. Our own
 * design; it copies no existing mascot (Niulang D0004).
 *
 * Sprites as in ../sprites.ts: rows of palette letters, poses as [x, y, letter] overlays, outline added here.
 * The boy is the companion who walks, points and reacts; the ox is his helper, who ambles in while the
 * agent or a long read is working ("does the heavy lifting") and leaves after.
 */
import type { Character, Helper, HelperFrame } from "../character.ts";
import { CH, CW, type Her, helperChangesIn, herChangesIn, puff, px, sprite, zee } from "../scene.ts";
import type { Px, Sprite } from "../sprites.ts";

const BOY_PALETTE: Record<string, string> = {
  h: "#2a2420", // hair (ox black)
  H: "#4a3b2e", // hair light
  t: "#e8c77a", // straw hat
  T: "#c49a4a", // straw shade
  s: "#f2cfa8", // skin
  S: "#d9a57e", // skin shade
  e: "#2a2420", // eyes
  p: "#f0a080", // cheeks
  m: "#a8503a", // mouth
  w: "#f5e6c8", // collar (wheat)
  j: "#f28c28", // jacket (harvest orange)
  J: "#b4530f", // jacket shade (burnt orange)
  g: "#7a9a55", // sash (field green)
  d: "#6b4423", // trousers (earth brown)
  D: "#4f3119", // trousers shade
  k: "#2a2420", // sandals
  c: "#8fd3ff", // a worried drop
};

/** The boy, 24×24, variant A of the mockup: a wide straw hat. Arms, feet and face come from the pose. */
export const BOY: Sprite = {
  palette: BOY_PALETTE,
  rows: [
    "........................",
    "..........tttt..........",
    "........ttTttttt........",
    "......ttttTtttttTt......",
    "..tttttttttttttttttttt..",
    "...TTTTTTTTTTTTTTTTTT...",
    ".....hhsssssssssshh.....",
    ".....hssssssssssssh.....",
    ".....hsssessssesssh.....",
    ".....hspsssssssspsh.....",
    "......ssssssmsssss......",
    ".......SSssssssSS.......",
    ".........wwssww.........",
    "......jjjjjwwjjjjj......",
    ".....jjjjjjjwjjjjjj.....",
    ".....JjjjjjjjjjjjjJ.....",
    ".....gggggggggggggg.....",
    ".....JjjjjjjjjjjjjJ.....",
    "......DddddddddddD......",
    "........ddd..ddd........",
    "........kkk..kkk........",
    "........................",
    "........................",
    "........................",
  ],
};

const col = (x: number, from: number, to: number, ch: string): Px[] => Array.from({ length: to - from + 1 }, (_, i) => [x, from + i, ch]);

export type BoyArms = "down" | "swingA" | "swingB" | "point" | "chin" | "wave";
/** Arms (the art faces left; the drawing flips him to face right). */
export const BOY_ARMS: Record<BoyArms, Px[]> = {
  down: [...col(4, 14, 16, "J"), [4, 17, "s"], ...col(19, 14, 16, "J"), [19, 17, "s"]],
  swingA: [[4, 14, "J"], [3, 15, "J"], [3, 16, "s"], [19, 14, "J"], [20, 15, "J"], [20, 16, "s"]],
  swingB: [...col(4, 14, 16, "J"), [5, 17, "s"], ...col(19, 14, 16, "J"), [18, 17, "s"]],
  point: [[4, 14, "J"], [3, 14, "J"], [2, 14, "J"], [1, 14, "s"], [0, 14, "s"], ...col(19, 14, 16, "J"), [19, 17, "s"]],
  chin: [...col(4, 14, 16, "J"), [4, 17, "s"], [19, 14, "J"], [19, 13, "J"], [18, 12, "J"], [17, 11, "s"]],
  wave: [[4, 14, "J"], [3, 13, "J"], [2, 12, "J"], [2, 11, "s"], ...col(19, 14, 16, "J"), [19, 17, "s"]],
};

export type BoyFeet = "stand" | "stepA" | "stepB" | "tucked";
export const BOY_FEET: Record<BoyFeet, Px[]> = {
  stand: [],
  stepA: [[8, 20, "."], [9, 20, "."], [10, 20, "."], [7, 20, "k"], [8, 20, "k"], [9, 20, "k"], [13, 20, "."], [14, 20, "."], [15, 20, "."], [13, 19, "k"], [14, 19, "k"], [15, 19, "k"]],
  stepB: [[13, 20, "."], [14, 20, "."], [15, 20, "."], [14, 20, "k"], [15, 20, "k"], [16, 20, "k"], [8, 20, "."], [9, 20, "."], [10, 20, "."], [8, 19, "k"], [9, 19, "k"], [10, 19, "k"]],
  /** Riding a cloud: sandals drawn up (not in the mockup; the stepping frames' pixels, both feet up). */
  tucked: [[8, 20, "."], [9, 20, "."], [10, 20, "."], [13, 20, "."], [14, 20, "."], [15, 20, "."], [8, 19, "k"], [9, 19, "k"], [14, 19, "k"], [15, 19, "k"]],
};

export type BoyFace = "open" | "happy" | "think" | "closed" | "worried";
export const BOY_FACE: Record<BoyFace, Px[]> = {
  open: [],
  happy: [[9, 8, "s"], [14, 8, "s"], [9, 7, "e"], [14, 7, "e"], [8, 8, "e"], [10, 8, "e"], [13, 8, "e"], [15, 8, "e"], [11, 10, "m"]],
  think: [[9, 8, "s"], [14, 8, "s"], [9, 7, "e"], [14, 7, "e"], [12, 10, "s"], [13, 10, "m"]],
  closed: [[8, 8, "e"], [10, 8, "e"], [13, 8, "e"], [15, 8, "e"]],
  worried: [[11, 10, "s"], [12, 10, "m"], [12, 11, "m"], [19, 7, "c"], [19, 8, "c"]],
};

const OX_PALETTE: Record<string, string> = {
  k: "#3d332c", // body
  K: "#2f2722", // shade (belly, legs)
  l: "#5e4e42", // light along the back
  i: "#efe3c6", // horns
  e: "#f5e6c8", // eye glint
  u: "#8a7262", // muzzle
  r: "#a64a0b", // rope collar
  o: "#f2b13a", // bell
  f: "#1f1915", // hooves
  t: "#2f2722", // tail
  T: "#1f1915", // tail tuft
};

/** The ox, 30×16, facing left (size: the mockup's; Ben didn't pick another, Niulang D0021). */
export const OX: Sprite = {
  palette: OX_PALETTE,
  rows: [
    "...i....i.....................",
    "...ii..ii.....................",
    "....ikki......................",
    "...kkkkkk.........lllllll.....",
    "..kkkkkkkkklllllllkkkkkkkkk...",
    "..kkekkkkkkkkkkkkkkkkkkkkkkk..",
    ".kkkkkkkkkkkkkkkkkkkkkkkkkkk.t",
    "uukkkkkkkkkkkkkkkkkkkkkkkkkkkt",
    "uuukkkrkkkkkkkkkkkkkkkkkkkkk.t",
    "uuuukkrkkkkkkkkkkkkkkkkkkkKK.t",
    ".uu..kokkkkkkkkkkkkkkkkkKKK..t",
    ".....KoKKkkkkkkkkkkkkkkKKKK..T",
    "......KKKKKKKKKKKKKKKKKKKKK..T",
    "......KK.KK.........KK.KK.....",
    "......KK.KK.........KK.KK.....",
    "......ff.ff.........ff.ff.....",
  ],
};
/** Walking: the second step (legs crossed the other way). */
export const OX_STEP: Px[] = [
  [6, 13, "."], [7, 13, "K"], [6, 14, "."], [5, 14, "K"], [6, 15, "."], [7, 15, "."], [4, 15, "f"], [5, 15, "f"],
  [9, 14, "."], [10, 14, "K"], [9, 15, "."], [10, 15, "."], [11, 15, "f"], [10, 15, "f"],
  [20, 14, "."], [19, 14, "K"], [20, 15, "."], [21, 15, "."], [18, 15, "f"], [19, 15, "f"],
  [23, 13, "."], [24, 13, "K"], [23, 14, "."], [24, 14, "."], [25, 14, "K"], [23, 15, "."], [24, 15, "."], [25, 15, "f"], [26, 15, "f"],
  [29, 9, "."], [29, 10, "."], [28, 10, "t"], [28, 11, "T"], [29, 11, "."], [29, 12, "."], [28, 12, "T"],
];
/** Resting: lying down (legs folded under, head low, eye closed). */
export const OX_REST: Sprite = {
  palette: OX_PALETTE,
  rows: [
    "..............................",
    "..............................",
    "..............................",
    "..............................",
    "..............................",
    "...i....i.....................",
    "...ii..ii.....................",
    "....ikki..........lllllll.....",
    "...kkkkkkkklllllllkkkkkkkkk...",
    "..kkkkkkkkkkkkkkkkkkkkkkkkkk..",
    "..kkllkkkkkkkkkkkkkkkkkkkkkk..",
    "uukkkkkkkkkkkkkkkkkkkkkkkkkKKt",
    "uuukkrkkkkkkkkkkkkkkkkkkkkKKKt",
    "uuuukrkkkkkkkkkkkkkkkkkkKKKK.T",
    ".uu..oKKKKKKKKKKKKKKKKKKKKKK.T",
    ".....ffKKKKKKKKKKKKKKKKKKKff..",
  ],
};

/** Outlines: near-black on light; on dark a warm brown, or the near-black ox disappears (the mockup's proposal). */
export const outlineOf = (dark: boolean) => (dark ? "#7a5a3e" : "#1f1915");
/**
 * The ox's outline: on dark a light wheat, not the boy's brown. The near-black ox in a brown line on the dark
 * field nearly disappeared (batch 11 item 6; Ben, 2026-11-26: "still dont see ox"). The ox stays plain (no
 * blanket: D0021's other option, not taken; Niulang D0024). Checked against the dark --bg in niulang.test.ts.
 */
export const OX_OUTLINE_DARK = "#e2cc9f";
export const oxOutlineOf = (dark: boolean) => (dark ? OX_OUTLINE_DARK : "#1f1915");

/** Where the boy stands on the shared canvas (feet on its bottom row, as Zhinü's). */
const BX = 10, BY = CH - 21;

function pose(h: Her, animate: boolean): { arms: BoyArms; face: BoyFace; feet: BoyFeet } {
  const beat = animate ? Math.floor(h.t / 300) % 2 : 0;
  const blink = animate && h.t % 4200 < 160;
  const open: BoyFace = blink ? "closed" : "open";
  switch (h.look) {
    case "walk": return { arms: beat ? "swingA" : "swingB", face: open, feet: beat ? "stepA" : "stepB" };
    case "fly": return { arms: "wave", face: "happy", feet: "tucked" };
    case "hop":
    case "spin": return { arms: "wave", face: "happy", feet: "tucked" };
    case "point": return { arms: "point", face: "happy", feet: "stand" };
    default: break;
  }
  switch (h.mood) {
    // Zhinü weaves after an edit; he works the field: arms swinging, standing.
    case "weaving": return { arms: beat ? "swingA" : "swingB", face: open, feet: "stand" };
    case "thinking": return { arms: "chin", face: "think", feet: "stand" };
    case "cheering": return { arms: beat ? "wave" : "down", face: "happy", feet: "stand" };
    case "worried": return { arms: "down", face: "worried", feet: "stand" };
    case "stretching": return { arms: "wave", face: "happy", feet: "stand" };
    case "dozing":
    case "asleep": return { arms: "down", face: "closed", feet: "stand" };
    case "resting": return { arms: "down", face: "happy", feet: "stand" };
    default: return { arms: "down", face: open, feet: "stand" };
  }
}

export function drawBoy(g: CanvasRenderingContext2D, h: Her, animate: boolean): void {
  g.imageSmoothingEnabled = false;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, CW, CH);
  const outline = outlineOf(!!h.dark);
  if (h.face === 1) g.setTransform(-1, 0, 0, 1, CW, 0);
  if (h.look === "spin" && animate && Math.floor(h.t / 110) % 2) g.setTransform(h.face === 1 ? 1 : -1, 0, 0, 1, h.face === 1 ? 0 : CW, 0);
  const lying = h.look === "rest" && (h.mood === "asleep" || h.mood === "resting");
  const flying = h.look === "fly";
  const lift = lying ? 5 : flying ? 4 : 0;
  const p = lying ? { arms: "down" as BoyArms, face: (h.mood === "asleep" ? "closed" : "happy") as BoyFace, feet: "tucked" as BoyFeet } : pose(h, animate);
  sprite(g, BOY, BX, BY - lift, [...BOY_ARMS[p.arms], ...BOY_FACE[p.face], ...BOY_FEET[p.feet]], outline);
  if (lying || flying) puff(g, BX + 1, CH - 6, h.night, 22);
  // Sleep and thought marks, never mirrored (the mockup's thought dots rise to the right).
  g.setTransform(1, 0, 0, 1, 0, 0);
  const ink = h.night || h.dark ? "#f5e6c8" : "#4a3b2e";
  const asleep = h.mood === "asleep" || h.mood === "dozing";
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

/** The ox on its own canvas (30×16 and a pixel of outline round it): walking, or lying down while the work runs. */
export function drawOx(g: CanvasRenderingContext2D, f: HelperFrame, animate: boolean): void {
  const w = OX.rows[0]!.length + 2, h = OX.rows.length + 2;
  g.imageSmoothingEnabled = false;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, w, h);
  if (f.face === 1) g.setTransform(-1, 0, 0, 1, w, 0);
  const outline = oxOutlineOf(f.dark);
  const beat = animate ? Math.floor(f.t / 280) % 2 : 0;
  if (f.walking) sprite(g, OX, 1, 1, beat ? OX_STEP : [], outline);
  else sprite(g, OX_REST, 1, 1, [], outline);
  g.setTransform(1, 0, 0, 1, 0, 0);
}

export const OX_HELPER: Helper = { w: 30, h: 16, name: "The ox", draw: drawOx, changesIn: (f, animate) => helperChangesIn(f.t, f.walking, animate, 280) };

export const NIULANG_CHARACTER: Character = {
  id: "niulang",
  name: "Niulang",
  label: (mood) => `Niulang, your companion (${mood}): click him`,
  title: "Niulang the cowherd: click him. His ox comes by while the work runs.",
  /** What he says when clicked (our own lines). */
  pokes: [
    "Hi! I'm Niulang. The ox does the heavy lifting.",
    "Measure twice, cut once.",
    "The ox says that board fits. Probably.",
    "Need a hand? Ask in the chat.",
    "I keep an eye on the clearances.",
    "Hehe, that tickles.",
  ],
  bubbles: {
    break: "You've been at it a while. Stretch with me?",
    late: "It's late. The ox and I are turning in; the parts will keep till morning.",
    back: "Welcome back!",
  },
  breakLine: (left) => `Break: ${left} left. I'm resting too.`,
  called: "Here I am!",
  wanderTitle: "Off: he stays in his corner, and still goes to what the chat points at",
  settingsHint: "Nothing goes on the network. Five minutes away counts as a break. Turn him off in Settings → Add-ons (the companion add-on); his other settings are in Settings → Companion too.",
  draw: drawBoy,
  changesIn: herChangesIn,
  helper: OX_HELPER,
};

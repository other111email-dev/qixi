/**
 * ISO 286 limits (batch 43 n4, Niulang 0246): the limit deviations of a tolerance class such as H7 or g6 on a size, from
 * the standard's own tables. Portable (Zhinü D0019).
 *
 * **Source**: ISO 286-1:1988, "ISO system of limits and fits, Part 1: Bases of tolerances, deviations and fits", table 1
 * (standard tolerance grades), table 2 (fundamental deviations of shafts), table 3 (of holes, with its Δ values and
 * its footnote 4 for M6), as printed in the identical Indian Standard IS 919 (Part 1):1993, read as text on the Internet
 * Archive (https://archive.org/details/gov.in.is.919.1.1993) on 2026-12-23. The 2010 edition was not read.
 * **Checked** against a second source, cell by cell (iso286.test.ts says what differs): the limit charts of
 * https://simplybearings.co.uk/shop/Info-Pages-ISO-Limits/c4746_4779/index.html (3 to 400 mm), and FreeCAD 26.3.0's
 * src/Mod/TechDraw/TechDrawTools/TaskHoleShaftFit.py `ISO286` (up to 500 mm). Numbers are facts; no code was copied.
 * Checked again in batch 43 rnum against ISO 286-2:1988's own limit tables (IS 919 (Part 2):1993), 102 classes in grades
 * 5 to 11 up to 500 mm: docs/batch-43-reports/rnum.md.
 *
 * Only sizes up to 500 mm and grades IT1 to IT18 are here. What the tables leave empty (a size, a letter for a size, a
 * grade for a letter) gives no answer, in words: never a guess.
 */

/** Basic size steps, mm: each is "above the one before, up to and including this". Main steps of tables 1 to 3. */
const MAIN = [3, 6, 10, 18, 30, 50, 80, 120, 180, 250, 315, 400, 500];
/** The steps tables 2 and 3 split those into for a to c and r to zc. */
const FINE = [3, 6, 10, 14, 18, 24, 30, 40, 50, 65, 80, 100, 120, 140, 160, 180, 200, 225, 250, 280, 315, 355, 400, 450, 500];
export const ISO286_MAX = 500;

/** Table 1, micrometres, one row per main step: IT1 … IT11, then IT12 … IT18 (printed in mm there). */
const IT: readonly (readonly number[])[] = [
  [0.8, 1.2, 2, 3, 4, 6, 10, 14, 25, 40, 60, 100, 140, 250, 400, 600, 1000, 1400],
  [1, 1.5, 2.5, 4, 5, 8, 12, 18, 30, 48, 75, 120, 180, 300, 480, 750, 1200, 1800],
  [1, 1.5, 2.5, 4, 6, 9, 15, 22, 36, 58, 90, 150, 220, 360, 580, 900, 1500, 2200],
  [1.2, 2, 3, 5, 8, 11, 18, 27, 43, 70, 110, 180, 270, 430, 700, 1100, 1800, 2700],
  [1.5, 2.5, 4, 6, 9, 13, 21, 33, 52, 84, 130, 210, 330, 520, 840, 1300, 2100, 3300],
  [1.5, 2.5, 4, 7, 11, 16, 25, 39, 62, 100, 160, 250, 390, 620, 1000, 1600, 2500, 3900],
  [2, 3, 5, 8, 13, 19, 30, 46, 74, 120, 190, 300, 460, 740, 1200, 1900, 3000, 4600],
  [2.5, 4, 6, 10, 15, 22, 35, 54, 87, 140, 220, 350, 540, 870, 1400, 2200, 3500, 5400],
  [3.5, 5, 8, 12, 18, 25, 40, 63, 100, 160, 250, 400, 630, 1000, 1600, 2500, 4000, 6300],
  [4.5, 7, 10, 14, 20, 29, 46, 72, 115, 185, 290, 460, 720, 1150, 1850, 2900, 4600, 7200],
  [6, 8, 12, 16, 23, 32, 52, 81, 130, 210, 320, 520, 810, 1300, 2100, 3200, 5200, 8100],
  [7, 9, 13, 18, 25, 36, 57, 89, 140, 230, 360, 570, 890, 1400, 2300, 3600, 5700, 8900],
  [8, 10, 15, 20, 27, 40, 63, 97, 155, 250, 400, 630, 970, 1550, 2500, 4000, 6300, 9700],
];

const _ = null;
type Row = readonly (number | null)[];
/**
 * Table 2, a to h: how far below the size a shaft's upper limit is, micrometres (es = −this); table 3 gives holes A to H
 * the same number above it (EI = +this). 13 numbers go by the main steps, 25 by the fine ones; empty cells are null.
 */
const CLEAR: Readonly<Record<string, Row>> = {
  a: [270, 270, 280, 290, 290, 300, 300, 310, 320, 340, 360, 380, 410, 460, 520, 580, 660, 740, 820, 920, 1050, 1200, 1350, 1500, 1650],
  b: [140, 140, 150, 150, 150, 160, 160, 170, 180, 190, 200, 220, 240, 260, 280, 310, 340, 380, 420, 480, 540, 600, 680, 760, 840],
  c: [60, 70, 80, 95, 95, 110, 110, 120, 130, 140, 150, 170, 180, 200, 210, 230, 240, 260, 280, 300, 330, 360, 400, 440, 480],
  cd: [34, 46, 56, _, _, _, _, _, _, _, _, _, _],
  d: [20, 30, 40, 50, 65, 80, 100, 120, 145, 170, 190, 210, 230],
  e: [14, 20, 25, 32, 40, 50, 60, 72, 85, 100, 110, 125, 135],
  ef: [10, 14, 18, _, _, _, _, _, _, _, _, _, _],
  f: [6, 10, 13, 16, 20, 25, 30, 36, 43, 50, 56, 62, 68],
  fg: [4, 6, 8, _, _, _, _, _, _, _, _, _, _],
  g: [2, 4, 5, 6, 7, 9, 10, 12, 14, 15, 17, 18, 20],
  h: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
};
/** Table 2, m to zc: a shaft's lower limit above the size, micrometres (ei); table 3's holes P to ZC above IT7 mirror it (ES = −this). */
const TIGHT: Readonly<Record<string, Row>> = {
  m: [2, 4, 6, 7, 8, 9, 11, 13, 15, 17, 20, 21, 23],
  n: [4, 8, 10, 12, 15, 17, 20, 23, 27, 31, 34, 37, 40],
  p: [6, 12, 15, 18, 22, 26, 32, 37, 43, 50, 56, 62, 68],
  r: [10, 15, 19, 23, 23, 28, 28, 34, 34, 41, 43, 51, 54, 63, 65, 68, 77, 80, 84, 94, 98, 108, 114, 126, 132],
  s: [14, 19, 23, 28, 28, 35, 35, 43, 43, 53, 59, 71, 79, 92, 100, 108, 122, 130, 140, 158, 170, 190, 208, 232, 252],
  t: [_, _, _, _, _, _, 41, 48, 54, 66, 75, 91, 104, 122, 134, 146, 166, 180, 196, 218, 240, 268, 294, 330, 360],
  u: [18, 23, 28, 33, 33, 41, 48, 60, 70, 87, 102, 124, 144, 170, 190, 210, 236, 258, 284, 315, 350, 390, 435, 490, 540],
  v: [_, _, _, _, 39, 47, 55, 68, 81, 102, 120, 146, 172, 202, 228, 252, 284, 310, 340, 385, 425, 475, 530, 595, 660],
  x: [20, 28, 34, 40, 45, 54, 64, 80, 97, 122, 146, 178, 210, 248, 280, 310, 350, 385, 425, 475, 525, 590, 660, 740, 820],
  y: [_, _, _, _, _, 63, 75, 94, 114, 144, 174, 214, 254, 300, 340, 380, 425, 470, 520, 580, 650, 730, 820, 920, 1000],
  z: [26, 35, 42, 50, 60, 73, 88, 112, 136, 172, 210, 258, 310, 365, 415, 465, 520, 575, 640, 710, 790, 900, 1000, 1100, 1250],
  za: [32, 42, 52, 64, 77, 98, 118, 148, 180, 226, 274, 335, 400, 470, 535, 600, 670, 740, 820, 920, 1000, 1150, 1300, 1450, 1600],
  zb: [40, 50, 67, 90, 108, 136, 160, 200, 242, 300, 360, 445, 525, 620, 700, 780, 880, 960, 1050, 1200, 1300, 1500, 1650, 1850, 2100],
  zc: [60, 80, 97, 130, 150, 188, 218, 274, 325, 405, 480, 585, 690, 800, 900, 1000, 1150, 1250, 1350, 1550, 1700, 1900, 2100, 2400, 2600],
};
/** Table 2, j: a shaft's lower limit below the size (ei = −this) for IT5 and IT6, IT7, IT8 (up to 3 mm only). */
const J_SHAFT: readonly Row[] = [
  [2, 2, 2, 3, 4, 5, 7, 9, 11, 13, 16, 18, 20],
  [4, 4, 5, 6, 8, 10, 12, 15, 18, 21, 26, 28, 32],
  [6, _, _, _, _, _, _, _, _, _, _, _, _],
];
/** Table 2, k: ei for IT4 to IT7; 0 for other grades. */
const K_SHAFT: Row = [0, 1, 1, 1, 2, 2, 2, 3, 3, 4, 4, 4, 5];
/** Table 3, K up to IT8: ES = −this + Δ (0 up to 3 mm). */
const K_HOLE: Row = [0, 1, 1, 1, 2, 2, 2, 3, 3, 4, 4, 4, 5];
/** Table 3, J: a hole's upper limit (ES) for IT6, IT7, IT8. */
const J_HOLE: readonly Row[] = [
  [2, 5, 5, 6, 8, 10, 13, 16, 18, 22, 25, 29, 33],
  [4, 6, 8, 10, 12, 14, 18, 22, 26, 30, 36, 39, 43],
  [6, 10, 12, 15, 20, 24, 28, 34, 41, 47, 55, 60, 66],
];
/** Table 3's Δ for IT3 to IT8, by main step (0 up to 3 mm). */
const DELTA: readonly (readonly number[])[] = [
  [0, 0, 0, 0, 0, 0],
  [1, 1.5, 1, 3, 4, 6],
  [1, 1.5, 2, 3, 6, 7],
  [1, 2, 3, 3, 7, 9],
  [1.5, 2, 3, 4, 8, 12],
  [1.5, 3, 4, 5, 9, 14],
  [2, 3, 5, 6, 11, 16],
  [2, 4, 5, 7, 13, 19],
  [3, 4, 6, 7, 15, 23],
  [3, 4, 6, 9, 17, 26],
  [4, 4, 7, 9, 20, 29],
  [4, 5, 7, 11, 21, 32],
  [5, 5, 7, 13, 23, 34],
];

export interface FitClass { /** "H7" as written: the letters, capitals for a hole. */ letters: string; grade: number; hole: boolean }

/** "H7" → its letters and grade, or undefined when it isn't written like a tolerance class. */
export function parseFit(s: string): FitClass | undefined {
  const m = s.trim().match(/^([A-Za-z]{1,2})\s?(\d{1,2})$/);
  if (!m) return undefined;
  const letters = m[1]!, lower = letters === letters.toLowerCase(), upper = letters === letters.toUpperCase();
  const k = letters.toLowerCase();
  if ((!lower && !upper) || !(k in CLEAR || k in TIGHT || k === "j" || k === "js" || k === "k")) return undefined;
  const grade = Number(m[2]);
  if (!(grade >= 1 && grade <= 18) || m[2]!.startsWith("0")) return undefined;
  return { letters, grade, hole: upper };
}

/** The upper and lower limit deviations, mm; or why the tables give none, in words. */
export type Limits = { upper: number; lower: number } | { why: string };

const at = (row: Row, size: number): number | null => {
  const steps = row.length === FINE.length ? FINE : MAIN;
  return row[steps.findIndex((s) => size <= s)] ?? null;
};
const mm = (um: number) => Math.round(um * 100) / 1e5 + 0;

/** ISO 286 limit deviations of a class ("H7", "g6") on a basic size, from tables 1 to 3 as above. */
export function iso286(size: number, fit: string): Limits {
  const c = parseFit(fit);
  if (!c) return { why: `"${fit}" isn't an ISO 286 tolerance class (such as H7 for a hole, g6 for a shaft)` };
  const { letters, grade, hole } = c, k = letters.toLowerCase(), name = `${letters}${grade}`;
  if (!(size > 0) || size > ISO286_MAX) return { why: `no ISO 286 limits for ${+size.toFixed(4)} mm: the table here goes up to ${ISO286_MAX} mm` };
  const none = (why = `ISO 286 gives no ${name} for ${+size.toFixed(4)} mm`): Limits => ({ why });
  // Table 1's note 3, and notes 1 and 5 of tables 2 and 3.
  if (size <= 1 && (grade >= 14 || k === "a" || k === "b" || (hole && k === "n" && grade > 8))) return none(`ISO 286 gives no ${name} for sizes up to 1 mm`);
  const row = MAIN.findIndex((s) => size <= s);
  const it = IT[row]![grade - 1]!;
  const from = (lower: number): Limits => ({ lower: mm(lower), upper: mm(lower + it) });
  const to = (upper: number): Limits => ({ lower: mm(upper - it), upper: mm(upper) });
  if (k === "js") return { lower: -mm(it / 2), upper: mm(it / 2) };
  if (k in CLEAR) {
    const x = at(CLEAR[k]!, size);
    return x === null ? none() : hole ? from(x) : to(-x);
  }
  if (!hole) {
    if (k === "j") {
      const x = grade === 5 || grade === 6 ? at(J_SHAFT[0]!, size) : grade === 7 || grade === 8 ? at(J_SHAFT[grade - 6]!, size) : null;
      return x === null ? none() : from(-x);
    }
    if (k === "k") return from(grade >= 4 && grade <= 7 ? at(K_SHAFT, size)! : 0);
    const x = at(TIGHT[k]!, size);
    return x === null ? none() : from(x);
  }
  if (k === "j") {
    const x = grade >= 6 && grade <= 8 ? at(J_HOLE[grade - 6]!, size) : null;
    return x === null ? none() : to(x);
  }
  // Holes K to ZC: table 3's number, with Δ of the grade added in the finer grades (K, M, N up to IT8; P to ZC up to IT7).
  const finer = grade <= (k === "k" || k === "m" || k === "n" ? 8 : 7);
  const delta = !finer ? 0 : row === 0 ? 0 : grade >= 3 ? DELTA[row]![grade - 3]! : null;
  if (delta === null) return none();
  if (k === "k") return row === 0 ? to(0) : finer ? to(-at(K_HOLE, size)! + delta) : none();
  if (k === "m" && grade === 6 && size > 250 && size <= 315) return to(-9); // table 3, note 4
  if (k === "n" && !finer) return to(row === 0 ? -4 : 0);
  const x = at(TIGHT[k]!, size);
  return x === null ? none() : to(-x + delta);
}

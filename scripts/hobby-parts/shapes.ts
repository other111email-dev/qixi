/**
 * Small helpers for the hobby parts (batch 45 H): outlines for Niulang's sketches and an own 5 × 7 letter set for
 * silkscreen text (our own drawing, CC0, instead of a font file's outlines). Everything in mm.
 */
export type P = [number, number];
export type V = [number, number, number];
export type El = Record<string, unknown> & { id: string };
export interface Plane { origin: V; normal: V; xDir: V }
const r6 = (v: number) => +v.toFixed(6);

/** Seen from above: u = x, v = y; a pad grows up. */
export const top = (z: number): Plane => ({ origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] });
/** Across the x axis: u = y, v = z; a pad grows towards +x. */
export const alongX = (x: number): Plane => ({ origin: [x, 0, 0], normal: [1, 0, 0], xDir: [0, 1, 0] });
/** Across the y axis: u = x, v = z; a pad grows towards −y. */
export const alongY = (y: number): Plane => ({ origin: [0, y, 0], normal: [0, -1, 0], xDir: [1, 0, 0] });

export const poly = (id: string, pts: P[]): El[] => pts.map((p, i) => ({ id: `${id}${i + 1}`, type: "line", from: p.map(r6), to: pts[(i + 1) % pts.length]!.map(r6) }));
/** A rectangle by its centre. */
export const rect = (id: string, cx: number, cy: number, w: number, h: number): El[] => poly(id, [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]]);
/** A rectangle by two corners. */
export const box = (id: string, x0: number, y0: number, x1: number, y1: number): El[] => poly(id, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
export const circle = (id: string, x: number, y: number, d: number): El[] => [{ id, type: "circle", center: [r6(x), r6(y)], radius: r6(d / 2) }];
/** A rectangle with rounded corners. */
export function round(id: string, cx: number, cy: number, w: number, h: number, r: number): El[] {
  const x0 = r6(cx - w / 2), x1 = r6(cx + w / 2), y0 = r6(cy - h / 2), y1 = r6(cy + h / 2), out: El[] = [];
  const line = (n: number, a: P, b: P) => { if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-6) out.push({ id: `${id}l${n}`, type: "line", from: a.map(r6), to: b.map(r6) }); };
  const arc = (n: number, a: P, b: P, c: P) => out.push({ id: `${id}a${n}`, type: "arc", from: a.map(r6), to: b.map(r6), center: c.map(r6), ccw: true });
  line(1, [x0 + r, y0], [x1 - r, y0]); arc(1, [x1 - r, y0], [x1, y0 + r], [x1 - r, y0 + r]);
  line(2, [x1, y0 + r], [x1, y1 - r]); arc(2, [x1, y1 - r], [x1 - r, y1], [x1 - r, y1 - r]);
  line(3, [x1 - r, y1], [x0 + r, y1]); arc(3, [x0 + r, y1], [x0, y1 - r], [x0 + r, y1 - r]);
  line(4, [x0, y1 - r], [x0, y0 + r]); arc(4, [x0, y0 + r], [x0 + r, y0], [x0 + r, y0 + r]);
  return out;
}

/** Digits and the commonest letters are square-cornered: each corner rounded costs three faces of the STEP file, and a board has some 90 letters. */
const GLYPHS: Record<string, string> = {
  "0": "##### #...# #...# #...# #...# #...# #####", "1": "##. .#. .#. .#. .#. .#. ###", "2": "##### ....# ....# ##### #.... #.... #####",
  "3": "##### ....# ....# .#### ....# ....# #####", "4": "#...# #...# #...# ##### ....# ....# ....#", "5": "##### #.... #.... ##### ....# ....# #####",
  "6": "##### #.... #.... ##### #...# #...# #####", "7": "##### ....# ....# ....# ....# ....# ....#", "8": "##### #...# #...# ##### #...# #...# #####",
  "9": "##### #...# #...# ##### ....# ....# #####",
  A: "##### #...# #...# ##### #...# #...# #...#", B: "####. #...# #...# ####. #...# #...# ####.", C: "##### #.... #.... #.... #.... #.... #####",
  D: "####. #...# #...# #...# #...# #...# ####.", E: "##### #.... #.... ####. #.... #.... #####", F: "##### #.... #.... ####. #.... #.... #....",
  G: "##### #.... #.... #.### #...# #...# #####", H: "#...# #...# #...# ##### #...# #...# #...#", I: "# # # # # # #",
  J: "..### ...#. ...#. ...#. ...#. #..#. .##..", L: "#... #... #... #... #... #... ####", M: "#...# ##.## #.#.# #.#.# #...# #...# #...#",
  N: "#...# ##..# #.#.# #..## #...# #...# #...#", O: "##### #...# #...# #...# #...# #...# #####", P: "####. #...# #...# ####. #.... #.... #....",
  R: "##### #...# #...# ##### #..#. #..#. #..#.", S: "##### #.... #.... ##### ....# ....# #####", T: "##### ..#.. ..#.. ..#.. ..#.. ..#.. ..#..",
  U: "#...# #...# #...# #...# #...# #...# .###.", V: "#...# #...# #...# #...# #...# .#.#. ..#..", W: "#...# #...# #...# #.#.# #.#.# ##.## #...#",
  X: "#...# ##.## .###. ..#.. .###. ##.## #...#", "+": "..... ..#.. ..#.. ##### ..#.. ..#.. .....", "-": "..... ..... ..... ##### ..... ..... .....",
  "~": "..... ..... .#..# #.##. ..... ..... .....", "(": ".# #. #. #. #. #. .#", ")": "#. .# .# .# .# .# #.",
};

/**
 * The outline loops of a letter on its grid (y up): each filled cell a square; where two filled cells touch only at a
 * corner, the two empty cells beside them get a half cell each, so slanted and round strokes run through.
 */
function loops(ch: string): { w: number; loops: P[][] } {
  const rows = (GLYPHS[ch] ?? (() => { throw new Error(`no letter ${ch}`); })()).split(" "), w = rows[0]!.length;
  const on = (x: number, y: number) => rows[6 - y]?.[x] === "#";
  const edges = new Map<string, [P, P]>();
  const put = (a: P, b: P) => { const back = `${b}|${a}`; if (edges.has(back)) edges.delete(back); else edges.set(`${a}|${b}`, [a, b]); };
  const face = (pts: P[]) => pts.forEach((p, i) => put(p, pts[(i + 1) % pts.length]!));
  for (let x = -1; x <= w; x++) for (let y = -1; y <= 7; y++) {
    if (on(x, y)) { face([[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]]); continue; }
    // A corner of this empty cell is filled when both cells beside it are filled and the one across the corner isn't.
    const E = on(x + 1, y), W = on(x - 1, y), N = on(x, y + 1), S = on(x, y - 1);
    const c = [S && W && !on(x - 1, y - 1), S && E && !on(x + 1, y - 1), N && E && !on(x + 1, y + 1), N && W && !on(x - 1, y + 1)];
    if (c.filter(Boolean).length !== 1) continue;
    if (c[0]) face([[x, y], [x + 1, y], [x, y + 1]]);
    if (c[1]) face([[x + 1, y], [x + 1, y + 1], [x, y]]);
    if (c[2]) face([[x + 1, y + 1], [x, y + 1], [x + 1, y]]);
    if (c[3]) face([[x, y + 1], [x, y], [x + 1, y + 1]]);
  }
  const out: P[][] = [];
  while (edges.size) {
    const [k0, first] = [...edges][0]!;
    edges.delete(k0);
    const pts: P[] = [first[0], first[1]];
    for (;;) {
      const at = pts[pts.length - 1]!, prev = pts[pts.length - 2]!;
      if (at[0] === pts[0]![0] && at[1] === pts[0]![1]) { pts.pop(); break; }
      const next = [...edges].filter(([, e]) => e[0][0] === at[0] && e[0][1] === at[1]);
      if (!next.length) throw new Error(`letter ${ch}: an open outline`);
      // Where two outlines meet in one point, turn left most: the loops stay apart.
      const turn = (e: [P, P]) => { const a = Math.atan2(at[1] - prev[1], at[0] - prev[0]), b = Math.atan2(e[1][1] - at[1], e[1][0] - at[0]); return ((b - a + 3 * Math.PI) % (2 * Math.PI)); };
      next.sort((p, q) => turn(q[1]) - turn(p[1]));
      edges.delete(next[0]![0]);
      pts.push(next[0]![1][1]);
    }
    out.push(pts.filter((p, i) => { const a = pts[(i + pts.length - 1) % pts.length]!, b = pts[(i + 1) % pts.length]!; return Math.abs((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0])) > 1e-9; }));
  }
  return { w, loops: out };
}

export function textWidth(s: string, h: number): number {
  const p = h / 7;
  return [...s].reduce((x, ch) => x + (ch === " " ? 3 : loops(ch).w + 1) * p, -p);
}
/** Text h mm high from (x, y), its baseline's start, turned by `turn` degrees about it. `align` 0 starts, 0.5 centres, 1 ends there. */
export function text(id: string, s: string, x: number, y: number, h: number, { turn = 0, align = 0 } = {}): El[] {
  const p = h / 7, c = Math.cos((turn * Math.PI) / 180), n = Math.sin((turn * Math.PI) / 180), out: El[] = [];
  let at = -align * textWidth(s, h);
  [...s].forEach((ch, i) => {
    if (ch === " ") return void (at += 3 * p);
    const g = loops(ch);
    g.loops.forEach((l, k) => out.push(...poly(`${id}_${i}_${k}_`, l.map(([u, v]) => { const a = at + u * p, b = v * p; return [x + a * c - b * n, y + a * n + b * c] as P; }))));
    at += (g.w + 1) * p;
  });
  return out;
}

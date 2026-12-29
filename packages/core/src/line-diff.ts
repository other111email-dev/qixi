/** Which lines differ between two texts (Myers' O(ND) difference), for showing it and for keeping breakpoints at their lines. */

/** Lines a0..a1 of the old text (0-based, a1 not included) became b0..b1 of the new one. */
export interface Hunk { a0: number; a1: number; b0: number; b1: number }

/** Beyond this many changed lines the middle is given as one change: the work grows with their square. */
const MOST = 1500;

export const textLines = (text: string): string[] => text.split(/\r\n?|\n/);

export function lineHunks(a: readonly string[], b: readonly string[]): Hunk[] {
  let from = 0, endA = a.length, endB = b.length;
  while (from < endA && from < endB && a[from] === b[from]) from++;
  while (endA > from && endB > from && a[endA - 1] === b[endB - 1]) (endA--, endB--);
  const n = endA - from, m = endB - from;
  if (!n && !m) return [];
  const whole = [{ a0: from, a1: endA, b0: from, b1: endB }];
  if (!n || !m) return whole;
  // v[k]: how far down the old lines the best path on diagonal k (old minus new) gets; a copy each step, to walk back.
  const kept: Int32Array[] = [], most = Math.min(n + m, MOST);
  let v = new Int32Array(2 * most + 3), d = 0;
  const mid = most + 1;
  search: for (; ; d++) {
    if (d > most) return whole;
    kept.push(v.slice(mid - d - 1, mid + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[mid + k - 1]! < v[mid + k + 1]!) ? v[mid + k + 1]! : v[mid + k - 1]! + 1;
      while (x < n && x - k < m && a[from + x] === b[from + x - k]) x++;
      v[mid + k] = x;
      if (x >= n && x - k >= m) break search;
    }
  }
  const out: Hunk[] = [];
  let x = n, y = m;
  for (; d > 0; d--) {
    const row = kept[d]!, at = (k: number) => row[k + d + 1]!, k = x - y;
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
    const px = down ? at(k + 1) : at(k - 1), py = px - (down ? k + 1 : k - 1);
    const x1 = down ? px : px + 1, y1 = down ? py + 1 : py, last = out.at(-1);
    // Steps that touch are one change.
    if (last && last.a0 === from + x1 && last.b0 === from + y1) (last.a0 = from + px, last.b0 = from + py);
    else out.push({ a0: from + px, a1: from + x1, b0: from + py, b1: from + y1 });
    x = px;
    y = py;
  }
  return out.reverse();
}

/** The same change the other way round. */
export const turned = (hunks: readonly Hunk[]): Hunk[] => hunks.map((h) => ({ a0: h.b0, a1: h.b1, b0: h.a0, b1: h.a1 }));

/** Where an old line (1-based) is in the new text: a line written differently stays at its place in the change; undefined when it is gone. */
export function movedLine(hunks: readonly Hunk[], line: number): number | undefined {
  let shift = 0;
  for (const h of hunks) {
    if (line - 1 < h.a0) break;
    if (line - 1 < h.a1) return h.b1 > h.b0 ? h.b0 + Math.min(line - 1 - h.a0, h.b1 - h.b0 - 1) + 1 : undefined;
    shift = h.b1 - h.a1;
  }
  return line + shift;
}

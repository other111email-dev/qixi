import { describe, expect, it } from "vitest";
import { lineHunks, textLines, movedLine, turned } from "./line-diff.ts";

/** The new text made from the old one and the changes. */
const apply = (a: string[], b: string[]) => {
  const out: string[] = [];
  let at = 0;
  for (const h of lineHunks(a, b)) {
    out.push(...a.slice(at, h.a0), ...b.slice(h.b0, h.b1));
    at = h.a1;
  }
  return [...out, ...a.slice(at)];
};

describe("the difference between two texts", () => {
  it("rebuilds the new text, and keeps every common line it can", () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
    for (let i = 0; i < 400; i++) {
      const line = () => "abcd"[rnd(4)]!, a = Array.from({ length: rnd(9) }, line), b = Array.from({ length: rnd(9) }, line);
      expect(apply(a, b)).toEqual(b);
      // As short as the longest common subsequence says it can be.
      const L = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
      for (let x = a.length - 1; x >= 0; x--) for (let y = b.length - 1; y >= 0; y--) L[x]![y] = a[x] === b[y] ? L[x + 1]![y + 1]! + 1 : Math.max(L[x + 1]![y]!, L[x]![y + 1]!);
      expect(lineHunks(a, b).reduce((n, h) => n + h.a1 - h.a0 + h.b1 - h.b0, 0)).toBe(a.length + b.length - 2 * L[0]![0]!);
    }
  });
  it("says where a line went", () => {
    const h = lineHunks(textLines("a\nb\nc\nd\ne"), textLines("new\na\nB\nc\ne"));
    expect([1, 2, 3, 4, 5].map((n) => movedLine(h, n))).toEqual([2, 3, 4, undefined, 5]);
    expect([1, 2, 3, 4, 5].map((n) => movedLine(turned(h), n))).toEqual([undefined, 1, 2, 3, 5]);
  });
  it("gives texts with nothing in common as one change, in no time", () => {
    const a = Array.from({ length: 5000 }, (_, i) => `a${i}`), b = Array.from({ length: 5000 }, (_, i) => `b${i}`);
    expect(lineHunks(a, b)).toEqual([{ a0: 0, a1: 5000, b0: 0, b1: 5000 }]);
  });
});

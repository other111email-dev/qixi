import { expect, it } from "vitest";
import { SerialLines } from "./serial-lines.ts";

const line = (n: number | string) => ({ t: 0, bytes: [...Buffer.from(String(n))] });
const said = (s: SerialLines, n = 99) => s.newest(n).map((l) => Buffer.from(l.bytes).toString());
it("going back hides the later lines, and a jump forward shows them again", () => {
  const s = new SerialLines(8);
  for (const w of ["a", "b", "c"]) s.push(line(w));
  s.goTo(1);
  expect([said(s), s.count]).toEqual([["a"], 1]);
  s.goTo(3);
  expect(said(s)).toEqual(["a", "b", "c"]);
  expect(said(s, 2)).toEqual(["b", "c"]);
});
it("another way on: its own lines, none of the old", () => {
  const s = new SerialLines(8);
  for (const w of ["a", "b", "c"]) s.push(line(w));
  s.goTo(1);
  s.push(line("x"));
  expect(said(s)).toEqual(["a", "x"]);
});
it("back past what was let go, and on again: every line in its own place", () => {
  const s = new SerialLines(8), from = (n: number) => { for (let i = n; i < 12; i++) s.push(line(i)); };
  from(0);
  const whole = said(s);
  s.goTo(2);
  expect([said(s), s.count]).toEqual([[], 2]);
  from(2);
  expect([said(s), s.count]).toEqual([whole, 12]);
  // Another way on: only counted until past what was let go, then the new lines.
  s.goTo(2);
  for (const w of ["a", "b", "c"]) s.push(line(w));
  expect([said(s), s.count]).toEqual([["c"], 5]);
});
it("the oldest are let go, also while later ones are hidden, and an aside leaves no trace", () => {
  const s = new SerialLines(8);
  for (let i = 0; i < 12; i++) s.push(line(i));
  expect([said(s), s.count]).toEqual([["4", "5", "6", "7", "8", "9", "10", "11"], 12]);
  const back = s.keep();
  s.goTo(6);
  s.push(line("x"));
  back();
  expect([said(s, 2), s.count]).toEqual([["10", "11"], 12]);
  s.goTo(0);
  expect(said(s)).toEqual([]);
});

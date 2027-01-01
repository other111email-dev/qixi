/** What is circled and pointed at while talking (Q0530): the plain-code parts. In a browser: tests/e2e/b58-point-and-talk.spec.ts. */
import { afterEach, describe, expect, it } from "vitest";
import { drawMode } from "../ink/draw-mode.ts";
import { talkInk } from "./talk-ink.ts";
import { loopAtEnd, namesInLoop } from "./talk-points.ts";
import { finishTalk, planRelease } from "./talk-send.ts";

const round = (turns: number, r = 40, n = 40, squash = 1) => Array.from({ length: n + 1 }, (_, i) => ({ x: 200 + r * Math.cos((i / n) * turns * 2 * Math.PI), y: 200 + r * squash * Math.sin((i / n) * turns * 2 * Math.PI) }));
afterEach(() => { talkInk.end(); drawMode.set(false); });

describe("loopAtEnd", () => {
  it("a circle, an oval, and one that a hand came to in a line", () => {
    expect(loopAtEnd(round(1))).toBeDefined();
    expect(loopAtEnd(round(1, 60, 40, 0.5))).toBeDefined();
    const loop = loopAtEnd([...Array.from({ length: 20 }, (_, i) => ({ x: 640 - i * 20, y: 200 })), ...round(1)])!;
    expect(Math.max(...loop.map((p) => p.x))).toBeLessThan(300); // without the way there
  });
  it("no half circle, line there and back, S or tiny one", () => {
    expect(loopAtEnd(round(0.6))).toBeUndefined();
    const line = Array.from({ length: 30 }, (_, i) => ({ x: i * 10, y: i * 4 }));
    expect(loopAtEnd([...line, ...[...line].reverse()])).toBeUndefined();
    expect(loopAtEnd(Array.from({ length: 40 }, (_, i) => ({ x: 60 * Math.sin((i / 40) * 2 * Math.PI), y: i * 5 })))).toBeUndefined();
    expect(loopAtEnd(round(1, 8))).toBeUndefined();
    expect(loopAtEnd([])).toBeUndefined();
  });
});

describe("namesInLoop", () => {
  const knob = (x: number, y: number) => (Math.hypot(x - 200, y - 200) < 30 ? "Knob" : "Lid");
  it("what ends inside the circle, not what it sits on", () => expect(namesInLoop(round(1), knob)).toEqual(["Knob"]));
  it("what goes on beyond it when there is nothing else, and nothing over nothing", () => {
    expect(namesInLoop(round(1), () => "Lid")).toEqual(["Lid"]);
    expect(namesInLoop(round(1), () => undefined)).toEqual([]);
  });
  it("stops asking when that takes long", () => {
    let t = 0, asked = 0;
    namesInLoop(round(1), () => (asked++, (t += 50), "Lid"), () => t);
    expect(asked).toBe(2);
  });
});

describe("the message", () => {
  const point = { start: 0.2, end: 0.3, chip: "tapped R4", point: true as const };
  const words = [{ word: "make", start: 0, end: 0.1 }, { word: "this", start: 0.15, end: 0.4 }, { word: "10k", start: 1.8, end: 2 }];
  it("the chip stands where it was said, and the message goes at once without a picture", () => {
    expect(planRelease({ text: "make this 10k", words, strokes: [point], auto: true })).toEqual({ kind: "send", text: "make this ⟨tapped R4⟩ 10k", refs: [], plain: "make this 10k" });
    expect(planRelease({ text: "make this 10k", words, strokes: [point], auto: false }).kind).toBe("review");
  });
  it("a stray tap with nothing said is nothing; a spoken command keeps its own words", () => {
    expect(planRelease({ text: " ", strokes: [point], auto: true })).toEqual({ kind: "nothing" });
    expect(planRelease({ text: "undo", strokes: [point], auto: true })).toMatchObject({ plain: "undo" });
  });
  it("the words' times are asked for only when there is something to place, and old ink isn't fetched", async () => {
    let asked: boolean | undefined;
    talkInk.begin(0);
    await finishTalk(async (w) => ((asked = w), { text: "hello" }), { auto: true });
    expect(asked).toBe(false);
    talkInk.begin(0);
    talkInk.point(200, 300, "tapped R4");
    const r = await finishTalk(async (w) => ((asked = w), { text: "make this 10k", words }), { auto: true });
    expect(asked).toBe(true);
    expect(r).toMatchObject({ kind: "send", text: "make this ⟨tapped R4⟩ 10k" });
    expect("ink" in r).toBe(false);
  });
});

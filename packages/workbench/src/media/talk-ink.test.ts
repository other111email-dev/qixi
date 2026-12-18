/** Speech while drawing (D0165): words and strokes placed by their times, plain code. */
import { describe, expect, it } from "vitest";
import { alignTalk, placeStrokes, talkInk, type TimedStroke } from "./talk-ink.ts";

// Word times as faster-whisper's word_timestamps gives them (seconds from the start of the clip),
// for "this should be 10k, and move it here": circling R4 while saying "this", an arrow while saying "here".
const words = [
  { word: "this", start: 0.32, end: 0.58 },
  { word: "should", start: 0.7, end: 0.94 },
  { word: "be", start: 0.94, end: 1.06 },
  { word: "10k,", start: 1.06, end: 1.7 },
  { word: "and", start: 2.4, end: 2.56 },
  { word: "move", start: 2.56, end: 2.84 },
  { word: "it", start: 2.84, end: 2.96 },
  { word: "here", start: 3.1, end: 3.42 },
];
const circle: TimedStroke = { start: 0.2, end: 0.9, chip: "circled R4" };
const arrow: TimedStroke = { start: 3.0, end: 3.6, chip: "arrow to (120, 80) on sheet 1" };

describe("alignTalk", () => {
  it("puts each stroke's chip after the first word said while it was drawn", () => {
    expect(alignTalk("this should be 10k, and move it here", words, [circle, arrow])).toBe("this ⟨circled R4⟩ should be 10k, and move it here ⟨arrow to (120, 80) on sheet 1⟩");
  });

  it("a stroke drawn in a pause goes next to the nearest word within the slack", () => {
    // Drawn 0.3 s after "10k," ended and before "and": nearer the end of "10k,".
    expect(placeStrokes(words, [{ start: 2.0, end: 2.1 }])).toEqual([4]);
    // Drawn just before speech starts: before the first word.
    expect(placeStrokes(words, [{ start: 0, end: 0.1 }])).toEqual([0]);
  });

  it("strokes further than the slack from every word go at the end, in the order drawn", () => {
    const late = { start: 6, end: 6.5, chip: "crossed out C2" }, later = { start: 7, end: 7.2, chip: "circled U1" };
    expect(alignTalk("x", words, [later, late, circle])).toBe("this ⟨circled R4⟩ should be 10k, and move it here ⟨crossed out C2⟩ ⟨circled U1⟩");
  });

  it("without word times, lists the strokes in the order drawn after the words", () => {
    expect(alignTalk("make these two 1%", undefined, [arrow, circle])).toBe("make these two 1% ⟨circled R4⟩ ⟨arrow to (120, 80) on sheet 1⟩");
    expect(alignTalk("", [], [circle])).toBe("⟨circled R4⟩");
  });

  it("two strokes of one mark at the same place read once", () => {
    expect(alignTalk("", words, [circle, { ...circle, start: 0.5, end: 0.8 }])).toBe("this ⟨circled R4⟩ should be 10k, and move it here");
  });
});

describe("talkInk", () => {
  it("keeps strokes only between begin and end, in seconds from when the microphone started", () => {
    talkInk.add(0, 1, "before");
    expect(talkInk.end()).toEqual([]);
    talkInk.begin(1000);
    talkInk.add(1100, 1500, "early", { id: "s1" });
    talkInk.zero(1200);
    talkInk.add(2200, 2700, "circled R4");
    expect(talkInk.end()).toEqual([
      { start: 0, end: 0.3, chip: "early", ref: { id: "s1" } },
      { start: 1, end: 1.5, chip: "circled R4" },
    ]);
    expect(talkInk.active).toBe(false);
  });
});

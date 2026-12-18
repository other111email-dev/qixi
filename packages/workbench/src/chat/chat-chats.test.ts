import { describe, expect, it } from "vitest";
import { touchesHere } from "./ChatChats.tsx";

describe("the chat list's \"This cell\" filter (Qixi Q0019)", () => {
  it("matches a cell by its folder too: a chat from index v3 knows its cell only by folder (batch 32 review fix)", () => {
    const row = { id: "a", title: "t", titleBy: "question" as const, created: "", last: "", model: "m", by: "Ben", exchanges: 1, cells: [{ name: "ecc83-pp", folder: "ecc83-pp" }] };
    expect(touchesHere(row, { id: "demo/ecc83", name: "KiCad demo: ecc83-pp", folder: "ecc83-pp" })).toBe(true);
    expect(touchesHere(row, { id: "demo/ecc83", name: "KiCad demo: ecc83-pp" })).toBe(false);
    expect(touchesHere({ ...row, cells: [{ id: "demo/ecc83", name: "x" }] }, { id: "demo/ecc83", name: "KiCad demo: ecc83-pp" })).toBe(true);
    expect(touchesHere(row, undefined)).toBe(false);
  });
});

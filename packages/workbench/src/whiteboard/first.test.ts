/** Whiteboards opens with one ready (Zhinü D0161, D0348; batch 15 item 3): once per home, edit rights only, after the list is read. */
import { describe, expect, it } from "vitest";
import { wantFirstWhiteboard } from "./first.ts";

describe("the first whiteboard on open", () => {
  it("is made once per design or item, only when it has none of its own", () => {
    const made = new Set<string>();
    const s = { key: "floss-pick", ready: true, canEdit: true, count: 0 };
    expect(wantFirstWhiteboard(s, made)).toBe(true);
    // Closing and reopening the window (or undoing the new board): not again in this page.
    expect(wantFirstWhiteboard(s, made)).toBe(false);
    // Another item: its own first board.
    expect(wantFirstWhiteboard({ ...s, key: "lid" }, made)).toBe(true);
    // An item that has one already: none made.
    expect(wantFirstWhiteboard({ ...s, key: "base", count: 1 }, made)).toBe(false);
    expect(made.has("base")).toBe(false);
  });

  it("waits for the list, and never makes one for a viewer or with nothing open", () => {
    const made = new Set<string>();
    expect(wantFirstWhiteboard({ key: "a", ready: false, canEdit: true, count: 0 }, made)).toBe(false);
    expect(wantFirstWhiteboard({ key: "a", ready: true, canEdit: false, count: 0 }, made)).toBe(false);
    expect(wantFirstWhiteboard({ key: undefined, ready: true, canEdit: true, count: 0 }, made)).toBe(false);
    // Still possible once the list is in, for someone who can edit.
    expect(wantFirstWhiteboard({ key: "a", ready: true, canEdit: true, count: 0 }, made)).toBe(true);
  });
});

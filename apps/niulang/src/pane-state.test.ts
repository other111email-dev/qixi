import { describe, expect, it } from "vitest";
import { isOneEntry, paneOpen } from "./pane-state.ts";

describe("the feature pane (batch 26 d5b, d6)", () => {
  it("open by default in a wide window on a cell with several entries", () => {
    expect(paneOpen({ pref: true, width: 900, oneEntry: false })).toBe(true);
  });
  it("d5b: folds away in a window narrower than 500 px, back when wider", () => {
    expect(paneOpen({ pref: true, width: 220, oneEntry: false })).toBe(false);
    expect(paneOpen({ pref: true, width: 499, oneEntry: false })).toBe(false);
    expect(paneOpen({ pref: true, width: 500, oneEntry: false })).toBe(true);
    // Not measured yet: no folding on a guess.
    expect(paneOpen({ pref: true, width: 0, oneEntry: false })).toBe(true);
  });
  it("d5b: stays folded when wider if the person folded it", () => {
    expect(paneOpen({ pref: false, width: 900, oneEntry: false })).toBe(false);
  });
  it("d6: a one-entry cell opens with the pane folded; the › strip opens it", () => {
    expect(paneOpen({ pref: true, width: 900, oneEntry: true })).toBe(false);
    expect(paneOpen({ pref: true, width: 900, oneEntry: true, force: true })).toBe(true);
    expect(paneOpen({ pref: true, width: 900, oneEntry: undefined })).toBe(true);
  });
  it("the person's click in a narrow window wins", () => {
    expect(paneOpen({ pref: true, width: 300, oneEntry: false, force: true })).toBe(true);
    expect(paneOpen({ pref: true, width: 900, oneEntry: false, force: false })).toBe(false);
  });
  it("a New part… waiting opens it", () => {
    expect(paneOpen({ pref: false, width: 300, oneEntry: true, waiting: true })).toBe(true);
  });
  it("one entry: an import alone, one part, a board; not a part being modelled", () => {
    const c = { kind: "mechanical", features: 0, imports: 0, bodies: 0, named: 0, parts: 0, mates: 0 };
    expect(isOneEntry({ ...c, features: 1, imports: 1, bodies: 1 })).toBe(true); // an imported STEP
    expect(isOneEntry({ ...c, bodies: 2 })).toBe(true); // a STEP read as is, no tree
    expect(isOneEntry({ ...c, bodies: 2, named: 3 })).toBe(false); // with faces named by you
    expect(isOneEntry({ ...c, features: 1, bodies: 1 })).toBe(false); // one pad: being modelled
    expect(isOneEntry({ ...c, features: 2, imports: 1, bodies: 1 })).toBe(false); // a STEP with a direct edit
    expect(isOneEntry(c)).toBe(false); // a new, empty part needs Pad a sketch
    expect(isOneEntry({ ...c, kind: "assembly", parts: 1 })).toBe(true);
    expect(isOneEntry({ ...c, kind: "assembly", parts: 2, mates: 1 })).toBe(false);
    expect(isOneEntry({ ...c, kind: "board" })).toBe(true);
    expect(isOneEntry({ ...c, kind: undefined })).toBeUndefined();
  });
});

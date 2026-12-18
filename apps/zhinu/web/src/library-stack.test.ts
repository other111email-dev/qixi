/** The stack edits the Library view's Library column sends (D0214, D0239): pure, so the rules are checked here once. */
import type { StackEntry } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { moved, policiesFor, withLibrary, without, withPolicy } from "./library-stack.ts";

const S: StackEntry[] = [{ library: "jlc", policy: "prefer" }, { library: "adi", policy: "fallback" }, { library: "generic", policy: "prefer" }];
const names = (s: StackEntry[]) => s.map((e) => `${e.library}:${e.policy}`);

describe("library stack edits (D0239)", () => {
  it("moves a library up or down, and not past either end", () => {
    expect(names(moved(S, 1, -1))).toEqual(["adi:fallback", "jlc:prefer", "generic:prefer"]);
    expect(names(moved(S, 1, 1))).toEqual(["jlc:prefer", "generic:prefer", "adi:fallback"]);
    expect(moved(S, 0, -1)).toBe(S);
    expect(moved(S, 2, 1)).toBe(S);
  });

  it("changes a policy; the generic library is never 'never'", () => {
    expect(names(withPolicy(S, 0, "never"))).toEqual(["jlc:never", "adi:fallback", "generic:prefer"]);
    expect(names(withPolicy(S, 2, "fallback"))).toEqual(["jlc:prefer", "adi:fallback", "generic:fallback"]);
    expect(withPolicy(S, 2, "never")).toBe(S);
    expect(policiesFor("generic").map((p) => p.id)).toEqual(["prefer", "fallback"]);
    expect(policiesFor("jlc").map((p) => p.id)).toEqual(["prefer", "fallback", "never"]);
  });

  it("takes a library out of the stack; the generic library stays", () => {
    expect(names(without(S, 1))).toEqual(["jlc:prefer", "generic:prefer"]);
    expect(without(S, 2)).toBe(S);
  });

  it("adds a library as prefer: above the generic one when that is last, else at the end; never twice", () => {
    expect(names(withLibrary(S, "bench"))).toEqual(["jlc:prefer", "adi:fallback", "bench:prefer", "generic:prefer"]);
    const genericFirst: StackEntry[] = [{ library: "generic", policy: "fallback" }, { library: "jlc", policy: "prefer" }];
    expect(names(withLibrary(genericFirst, "bench"))).toEqual(["generic:fallback", "jlc:prefer", "bench:prefer"]);
    expect(names(withLibrary([], "bench"))).toEqual(["bench:prefer"]);
    expect(withLibrary(S, "adi")).toBe(S);
  });

  it("keeps KiCad 9's installed library last when adding one (D0335)", () => {
    const kicad: StackEntry = { library: "kicad9", policy: "fallback" };
    expect(names(withLibrary([{ library: "generic", policy: "prefer" }, kicad], "bench"))).toEqual(["bench:prefer", "generic:prefer", "kicad9:fallback"]);
    expect(names(withLibrary([{ library: "generic", policy: "fallback" }, { library: "jlc", policy: "prefer" }, kicad], "bench"))).toEqual(["generic:fallback", "jlc:prefer", "bench:prefer", "kicad9:fallback"]);
    // Moved up by the person: no longer last, so it isn't treated specially.
    expect(names(withLibrary([kicad, { library: "generic", policy: "prefer" }], "bench"))).toEqual(["kicad9:fallback", "bench:prefer", "generic:prefer"]);
  });
});

/**
 * Lines ngspice runs although they look harmless (batch 43 l1, found while writing the shared library's checks): a
 * `*#` or `##` comment, `*ng_script`, and a line break inside a check's analysis or vector. Each of the refused texts
 * here ran `shell` in ngspice 47 before the guard.
 */
import { describe, expect, it } from "vitest";
import { buildRunDeck, includePathOf, simFileRisks } from "./sim-files.ts";
import { spiceDeck } from "./debug-sim.ts";
import { unsafeAnalysis, unsafeSpice, unsafeVector } from "./sim-models.ts";

const model = (line: string) => `.subckt m a b\nR1 a b 1k\n${line}\n.ends`;

describe("commands hidden in SPICE text", () => {
  it("refuses comments that ngspice runs", () => {
    for (const l of ["*#shell touch x", "##shell touch x", "\uFEFF##shell touch x", "  *# shell touch x", "*##source x", "*ng_script"]) {
      expect(unsafeSpice(model(l)), l).toMatch(/command/);
    }
    expect(unsafeSpice(`* title\r*#shell touch x`)).toMatch(/command/);
    // ngspice drops the carriage return, so this is "*#shell" to it (batch 43 rl: it ran).
    expect(unsafeSpice(model("*\r#shell touch x"))).toMatch(/command/);
  });
  it("knows a .control block as ngspice does: by its first letters, ended only by a real .endc (batch 43 rl: each ran)", () => {
    for (const l of [".controlled\nshell touch x\n.endc", ".CONTROL;x\nshell touch x\n.endc", ".con\rtrol\nshell touch x\n.endc"]) {
      expect(unsafeSpice(model(l)), l).toMatch(/\.control/);
      expect(simFileRisks(`t\n${l}\n.end`).length, l).toBeGreaterThan(0);
    }
    for (const fake of ["\v.endc", "\f.endc", "\u00a0.endc", "+.endc"]) {
      const text = `t\n.control\n${fake}\nshell touch x\n.endc\n.end`;
      expect(simFileRisks(text).map((r) => r.text), JSON.stringify(fake)).toContain("shell touch x");
    }
    expect(simFileRisks("t\n.control\n* a note\n.endc\nR1 a 0 1k\n.end")).toEqual([]);
  });
  it("knows an include by its first letters too", () => {
    expect(["incpslt", "included", "inc", "include"].map((w) => includePathOf(`.${w} "/etc/x y"`))).toEqual(Array(4).fill("/etc/x y"));
    expect(includePathOf(".inc\rlude /etc/passwd")).toBe("/etc/passwd");
    expect(includePathOf(".lib tt")).toBeUndefined();
    expect(simFileRisks("t\n.incfoo /etc/passwd\n.end")).toHaveLength(1);
    expect(unsafeSpice(model(".incfoo x.lib"))).toMatch(/self-contained/);
  });
  it("leaves comments and banners alone", () => {
    for (const l of ["* a # b", "* # note", "*######", "*#-----#", "####", "R2 a b 1k ; *# not a line start"]) expect(unsafeSpice(model(l)), l).toBeUndefined();
  });
  it("refuses a line break in an analysis or a vector", () => {
    expect(unsafeAnalysis("tran 1n 10u\nshell ls")).toMatch(/one line/);
    expect(unsafeVector("v(a)\nshell touch x")).toMatch(/one line/);
    expect(unsafeAnalysis("tran 1n 10u")).toBeUndefined();
    expect(unsafeVector("log10(i(v2)/i(v1))")).toBeUndefined();
  });
  it("shows them as risks of a sim file an agent wrote", () => {
    expect(simFileRisks("title\nR1 a 0 1k\n*#shell ls\n.end").map((r) => r.line)).toEqual([2]);
    expect(simFileRisks("*ng_script\n.end")).toHaveLength(1);
    expect(simFileRisks("*####\n* note\nR1 a 0 1k\n.end")).toEqual([]);
  });
  it("refuses an analysis line that is more than an analysis (batch 43 rs: `.op > name` wrote a file)", () => {
    const file = (l: string) => `t\n.include circuit.cir\n${l}\n.end`;
    const circuit = "c\nV1 in 0 1\nR1 in 0 1k\n.end\n";
    for (const l of [".op > deck", ".op >> deck", ".op>deck", ".op < deck", ".op & x", ".op | x", ".tran 1u 1m > a", ".op $(x)", ".dc V1 0 1 0.1 !x"]) {
      expect(simFileRisks(file(l)).map((r) => r.line), l).toEqual([2]);
      expect(() => buildRunDeck(file(l), circuit), l).toThrow(/can't run/);
    }
    // A point's value takes the same way in.
    expect(() => buildRunDeck(`t\n.include circuit.cir\n.param a = 1\n.op\n.end`, circuit, { point: { params: [["a", "{1 > x}"]], alters: [] } })).toThrow();
    // An analysis as people write it, with a comment after it: runs, without the comment.
    for (const [l, cmd] of [[".op ; bias", "op"], [".tran 1u 1m $ start-up > later", "tran 1u 1m"], [".noise v(out) V1 dec 10 1 1G", "noise v(out) V1 dec 10 1 1G"], [".dc V1 0 5 0.1", "dc V1 0 5 0.1"], [".tf v(a,b) V1", "tf v(a,b) V1"]] as const) {
      expect(simFileRisks(file(l)), l).toEqual([]);
      expect(buildRunDeck(file(l), circuit).commands, l).toEqual([[cmd]]);
    }
  });
  it("a designator with a line break stays on its line in the fault circuits' deck too (batch 43 rs)", () => {
    const c = { elements: [{ name: "R1\n.control\nshell touch x\n.endc", kind: "R", nodes: ["a", "0"], value: 1 }], pinNode: new Map(), nets: new Map(), skipped: [] };
    const deck = spiceDeck(c as never);
    expect(deck.split("\n").filter((l) => /^\s*(shell|\.control)/.test(l))).toEqual([".control"]);
  });
});

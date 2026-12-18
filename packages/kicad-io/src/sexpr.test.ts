import { describe, expect, it } from "vitest";
import { atom, child, children, hasFlag, num, parseSExpr, printSExpr, yesNo } from "./sexpr.ts";
import { unescapeName } from "./schematic.ts";

describe("parseSExpr", () => {
  it("parses lists, bare atoms, numbers and quoted strings", () => {
    const r = parseSExpr('(kicad_sch (version 20250114) (generator "eeschema") (at 1.27 -2.54 90))');
    expect(atom(child(r, "generator"))).toBe("eeschema");
    expect(num(child(r, "version"))).toBe(20250114);
    expect(num(child(r, "at"), 2)).toBe(-2.54);
  });

  it("handles escapes inside strings", () => {
    const r = parseSExpr('(a "say \\"hi\\"\\nnext \\\\ end")');
    expect(atom(r)).toBe('say "hi"\nnext \\ end');
  });

  it("keeps parentheses inside strings", () => {
    const r = parseSExpr('(label "Net-(R1-Pad1)")');
    expect(atom(r)).toBe("Net-(R1-Pad1)");
  });

  it("distinguishes old-style bare flags and new-style (flag yes)", () => {
    const old = parseSExpr("(pin power_in line (at 0 0 90) (length 0) hide)");
    const neu = parseSExpr("(pin power_in line (at 0 0 90) (length 0) (hide yes))");
    expect(hasFlag(old, "hide")).toBe(true);
    expect(yesNo(neu, "hide", false)).toBe(true);
    expect(yesNo(old, "hide", false)).toBe(false);
  });

  it("rejects unbalanced input", () => {
    expect(() => parseSExpr("(a (b)")).toThrow();
    expect(() => parseSExpr("(a))")).toThrow();
  });

  it("round-trips through printSExpr", () => {
    const src = '(kicad_sch (version 1) (lib_symbols (symbol "Device:R" (pin passive line (at 0 3.81 270)))) (wire (pts (xy 1 2) (xy 3 4))))';
    const once = printSExpr(parseSExpr(src));
    expect(printSExpr(parseSExpr(once))).toBe(once);
    expect(children(parseSExpr(once), "wire")).toHaveLength(1);
  });
});

describe("unescapeName", () => {
  it("decodes KiCad name escapes", () => {
    expect(unescapeName("VPP{slash}MCLR")).toBe("VPP/MCLR");
    expect(unescapeName("A{lt}B{gt}")).toBe("A<B>");
    expect(unescapeName("{unknown}")).toBe("{unknown}");
  });
});

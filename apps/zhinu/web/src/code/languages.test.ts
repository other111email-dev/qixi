import { Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { foldsOf, kindOf } from "./languages.ts";
import { LONG_LINE, tooBig } from "./size.ts";
import { lineAsked } from "./FindBar.tsx";

const folds = (kind: Parameters<typeof foldsOf>[1], ...lines: string[]) => [...foldsOf(Text.of(lines), kind)].sort((a, b) => a[0] - b[0]);

describe("the text viewer's colours and folds", () => {
  it("goes by the file's name, else what the explorer says", () => {
    expect(kindOf("views/code/knob/knob.ino")).toBe("c");
    expect(kindOf("sims/main.cir")).toBe("spice");
    expect(kindOf("table.jsonl", "json")).toBe("jsonl");
    expect(kindOf("a.kicad_sch")).toBe("sexpr");
    expect(kindOf("fp-lib-table", "sexpr")).toBe("sexpr");
    expect(kindOf("notes.txt")).toBe("text");
  });
  it("a KiCad netlist is .net too, but starts with a bracket", () => {
    expect(kindOf("a.net", "text", "(export (version D)")).toBe("sexpr");
    expect(kindOf("a.net", "text", "* deck")).toBe("spice");
  });
  it("folds subcircuits, nested, and long comments in SPICE", () => {
    expect(folds("spice", "* a", "* b", "* c", ".subckt X 1 2", "R1 1 2 1k", ".subckt Y 1", ".ends", ".ends", "* one", ".end")).toEqual([[1, 3], [4, 8], [6, 7]]);
  });
  it("folds modules, begin/end and comments in Verilog, not words in comments or strings", () => {
    expect(folds("verilog", "/* begin", " module */", "module m;", "initial begin // begin", '$display("end");', "end", "endmodule")).toEqual([[1, 2], [3, 7], [4, 6]]);
  });
  it("folds s-expressions by brackets outside strings", () => {
    expect(folds("sexpr", "(kicad_sch", '  (text ":)"', "    (at 1 2)", "  )", ")")).toEqual([[1, 5], [2, 4]]);
  });
  it("folds Markdown by headings and code fences", () => {
    expect(folds("markdown", "# A", "a", "## B", "```", "# not a heading", "```", "## C", "c")).toEqual([[1, 8], [3, 6], [4, 6], [7, 8]]);
  });
  it("unclosed blocks fold nothing and don't throw", () => {
    expect(folds("spice", ".subckt X 1", "R1 1 0 1")).toEqual([]);
    expect(folds("sexpr", ")", "(a")).toEqual([]);
  });
});

it(":120 asks for a line, other text is searched for", () => {
  expect(lineAsked(" :120 ")).toBe(120);
  expect(lineAsked("a:120")).toBeUndefined();
});

it("one very long line is too big for the folding viewer, many short ones aren't", () => {
  expect(tooBig("x".repeat(LONG_LINE + 1))).toBe(true);
  expect(tooBig("0123456789\n".repeat(LONG_LINE / 5))).toBe(false);
});

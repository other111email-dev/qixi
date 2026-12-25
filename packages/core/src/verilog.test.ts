/** Verilog on a part (D0527): reading modules, ports on pins by name, and the module written around the circuit's parts. */
import { describe, expect, it } from "vitest";
import { blankVerilog, chooseModule, matchVerilogPins, parseVerilog, parseVerilogPins, portBits, verilogLine, verilogMainOk, verilogNameOk, verilogPinsText, verilogTop, type VerilogUse } from "./verilog.ts";
import { xspiceRisk } from "./xspice.ts";

const ports = (text: string, i = 0) => {
  const m = parseVerilog(text)[i]!;
  return m.error ?? m.ports.map((p) => `${p.dir} ${p.name}${p.msb === undefined ? "" : `[${p.msb}:${p.lsb}]`}`);
};

describe("a module's ports", () => {
  it("in the header, with ranges from parameters and a direction that carries on", () => {
    expect(ports("module a #(parameter W = 4, parameter [3:0] N = W*2) (input wire clk, rst, input [W-1:0] d, output reg [$clog2(N):0] q, output [0:1] y); endmodule"))
      .toEqual(["input clk", "input rst", "input d[3:0]", "output q[3:0]", "output y[0:1]"]);
  });
  it("in the body, the old way, past functions that have inputs of their own", () => {
    expect(ports("module a(clk, q);\n parameter W=8'h08; input clk; output [W-1:0] q;\n function f; input x; f = x; endfunction\nendmodule")).toEqual(["input clk", "output q[7:0]"]);
  });
  it("not from comments and strings, whose lines still count", () => {
    const t = '// module no(input a);\n/* module no2;\n endmodule */ module yes(output q); initial $display("module x(; endmodule"); endmodule';
    expect(parseVerilog(t).map((m) => m.name)).toEqual(["yes"]);
    expect(blankVerilog(t).split("\n")).toHaveLength(3);
    expect(blankVerilog(t)).toHaveLength(t.length);
  });
  it.each([
    ["a macro", "module a(`PORTS); endmodule", /macro or `ifdef/],
    ["a type", "module a(input real x); endmodule", /isn't one that fits pins/],
    ["an array", "module a(input x [3:0]); endmodule", /array/],
    ["a range that isn't plain", "module a(input [FOO:0] x); endmodule", /isn't plain numbers/],
    ["a huge range", "module a(input [99999:0] x); endmodule", /isn't plain numbers/],
    ["no direction", "module a(x); endmodule", /no input or output/],
    ["no end", "module a(input x);", /no endmodule/],
    ["a port twice", "module a(input x, input x); endmodule", /same name/],
  ])("says when it can't: %s", (_n, text, why) => expect(ports(text)).toMatch(why));
  it("stays quick on nonsense", () => {
    const from = Date.now();
    for (const t of ["module a(".repeat(5000), "(".repeat(200_000), `module a(${"input x,".repeat(20_000)}); endmodule`, `module a(input ${"[".repeat(50_000)}`]) parseVerilog(t);
    expect(Date.now() - from).toBeLessThan(5000);
  });
  it("reads a whole file of nonsense at the size limit in seconds, not minutes", () => {
    const n = 1_000_000;
    const fill = (s: string) => s.repeat(Math.ceil(n / s.length));
    let i = 0;
    for (const t of [
      fill("module a "), fill("module a();endmodule\n").replace(/ a\(/g, () => ` m${i++}(`), `module a(input b);parameter ${fill("a")};endmodule`, `module a(input b);${fill("function ")};endmodule`,
      `module a(b);${fill("input ")}endmodule`, `module a(input ${fill("a ")});endmodule`,
    ]) {
      const from = Date.now();
      chooseModule(t, parseVerilog(t), undefined, []);
      // Under 2 s each here (2026-12-23). Before the bounds, the first took 2 s at 20 KB and grew with the square of the size.
      expect(Date.now() - from, t.slice(0, 40)).toBeLessThan(15_000);
    }
    expect(parseVerilog(`module a(${Array.from({ length: 2000 }, (_, k) => `input [1023:0] p${k}`).join()}); endmodule`)[0]!.error).toMatch(/more than 4096 bits/);
  }, 120_000);
  it("a label after endmodule is no use of the module", () => {
    const t = "module a(input x); endmodule : a\nmodule b(input x); a u(x); endmodule : b\n";
    expect(chooseModule(t, parseVerilog(t), undefined, [])).toMatchObject({ name: "b" });
  });
  it("picks the module the part is", () => {
    const two = "module sub(input a); endmodule module chip(input b); sub s(b); endmodule";
    expect(chooseModule(two, parseVerilog(two), undefined, [])).toMatchObject({ name: "chip" });
    const apart = "module a(input x); endmodule module b(input x); endmodule";
    expect(chooseModule(apart, parseVerilog(apart), undefined, ["none"])).toMatch(/several modules \(a, b\)/);
    expect(chooseModule(apart, parseVerilog(apart), undefined, ["B"])).toMatchObject({ name: "b" });
    expect(chooseModule(apart, parseVerilog(apart), "a", [])).toMatchObject({ name: "a" });
    expect(chooseModule(apart, parseVerilog(apart), "c", [])).toMatch(/no module c/);
  });
});

describe("ports on pins", () => {
  const m = parseVerilog("module a(input clk, input rst_n, input [1:0] d, output q, output spare); endmodule")[0]!;
  const pins = [{ number: "1", name: "I1/CLK" }, { number: "2", name: "~{RST}" }, { number: "3", name: "D_{0}" }, { number: "4", name: "D1" }, { number: "5", name: "Q" }, { number: "6", name: "~" }];
  const got = (hand = "") => {
    const r = matchVerilogPins(m, pins, parseVerilogPins(hand));
    return [r.matches.map((x) => `${x.label}=${x.pin ?? "-"}${x.how && x.how !== "name" ? ` ${x.how}` : ""}`).join(" "), r.problems.join()];
  };
  it("by name, either of a pin's names, bits, and active low", () => expect(got()).toEqual(["clk=1 rst_n=2 active low d[1]=4 d[0]=3 q=5 spare=-", ""]));
  it("never an active-low port on a pin that isn't", () => {
    const r = matchVerilogPins(m, [{ number: "1", name: "RST" }], new Map());
    expect(r.matches.find((x) => x.label === "rst_n")!.pin).toBeUndefined();
  });
  it("a flip-flop's q never lands on ~{Q}, whichever pin comes first", () => {
    const at = (ports: string, names: string[], hand = "") => matchVerilogPins(parseVerilog(`module a(${ports}); endmodule`)[0]!, names.map((name, i) => ({ number: String(i + 1), name })), parseVerilogPins(hand)).matches.map((x) => `${x.label}=${x.pin ?? "-"} ${x.how ?? ""}`.trim());
    expect(at("output q, output q_n", ["~{Q}", "Q"])).toEqual(["q=2 name", "q_n=1 active low"]);
    expect(at("output q", ["~{Q}", "Q"], "x=1")).toEqual(["q=2 name"]);
    // Q is taken by hand: q goes nowhere rather than on its opposite.
    expect(at("output q, output y", ["~{Q}", "Q"], "y=2")).toEqual(["q=-", "y=2 by hand"]);
    // Only an active-low pin of that name: taken, and the card says that they differ.
    expect(at("input rst", ["~{RST}"])).toEqual(["rst=1 active low"]);
    // The n of `en` is the word's own.
    expect(at("input en, input oen, input cs_n", ["~{E}", "~{OE}", "~{CS}"])).toEqual(["en=-", "oen=2 active low", "cs_n=3 active low"]);
  });
  it("by hand first; a pin has one port", () => {
    expect(got("spare=5 clk=-")).toEqual(["clk=- by hand rst_n=2 active low d[1]=4 d[0]=3 q=- spare=5 by hand", ""]);
    expect(got("spare=9")[1]).toMatch(/pin 9, which the part doesn't have/);
    expect(got("spare=1 q=1")[1]).toMatch(/two ports on pin 1/);
    expect(got("no=1")[1]).toMatch(/port no, which module a doesn't have/);
  });
  it("the field reads back", () => expect(verilogPinsText(parseVerilogPins("clk=5 d[3]=12 q=- junk ;x=1"))).toBe("clk=5 d[3]=12 q=-"));
});

it("file names are plain, and never one of Zhinü's", () => {
  expect(["pwm.v", "a-1_b.sv", "rom.hex", "x.mem", "d.vh"].map(verilogNameOk)).toEqual(new Array(5).fill(true));
  expect(["../a.v", "a/b.v", "a\\b.v", ".v", "a.v.exe", "a b.v", "", "a..v", "zhinu-top.v", "ZHINU-top.v", "verilog-a.v", "-o.v", "a\n.v", "$x.v"].map(verilogNameOk)).toEqual(new Array(14).fill(false));
  expect(verilogMainOk("rom.hex")).toBe(false);
});

describe("the module around the parts", () => {
  const module = parseVerilog("module a(input [1:0] d, output [1:0] q, input n); endmodule")[0]!;
  const nodes: Record<string, string> = { "d[1]": "dn1", "d[0]": "dn0", "q[0]": "qn0" };
  const use: VerilogUse = { ref: "U1", symbol: "s", file: "a.v", module: "a", hash: "h", key: "u1", ports: module.ports, bits: module.ports.flatMap(portBits).map((b) => ({ ...b, ...(nodes[b.label] ? { pin: "1", node: nodes[b.label]! } : {}) })) };
  it("has the d_cosim line's order, open inputs as z, and open output bits on a wire of their own", () => {
    expect(verilogLine([use])).toBe("AZHINU_VERILOG [dn1 dn0] [qn0] null zhinu_verilog_link");
    const t = verilogTop([use], "Zhinu runs 1");
    expect(t).toContain("module zhinu_top(input i0, input i1, output reg o0);");
    expect(t).toContain("a zhinu_u1(.d({c0, c1}), .q({zhinu_open_u1_q_1, w0}), .n(1'bz));");
    expect(() => verilogTop([use], 'x"); $system("ls')).toThrow(/plain words/);
  });
});

it("d_cosim stays refused in what people and agents write", () => {
  expect(xspiceRisk('* x\n.model m d_cosim(simulation="./a.so")\n')).toMatch(/set_verilog/);
});

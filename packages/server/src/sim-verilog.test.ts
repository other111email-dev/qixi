/**
 * Verilog in a simulation (D0527, batch 44 V) through the session's API: fixtures/verilog on the parts of
 * fixtures/kicad/sim_verilog. Skips where Icarus with libvvp, ngspice, or ngspice's link to Icarus isn't there.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AccessLevel, type Actor, connectSession, type Methods, type SessionClient, SIMS_DIR, VERILOG_FIELD } from "@zhinu/core";
import { TOOLS, type ToolContext } from "@zhinu/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket as WS } from "ws";
import { DEFAULT_LIMITS } from "./access/server-mode.ts";
import { AccessStore } from "./access/store.ts";
import { startNgspice } from "./sim/box.ts";
import { serve } from "./index.ts";
import { detectContainment } from "./python/native.ts";
import { findNgspice } from "./sim/ngspice.ts";
import { compiledProblem, findIcarus, VERILOG_YES_MAX, verilogProblem, verilogTool, VerilogYes } from "./sim/verilog.ts";
import { simViewDir } from "./sim/view.ts";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
const CONFIG = (process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-")));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "test-agent", model: "test-model", provider: "test" } as Actor;
const tool = await verilogTool(await findNgspice(true), true);
const v = (name: string) => readFileSync(join(REPO, "fixtures/verilog", name), "utf8");

let url = "";
let close: () => void;
let c: SessionClient;
let u1 = "", u2 = "";
const symOf = async (ref: string) => Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]!.reference === ref)!.uuid;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
  c = await connectSession(url, ben, WebSocket as never);
  await c.call("cell.open", { id: "fixture/sim_verilog" });
  u1 = await symOf("U1");
  u2 = await symOf("U2");
});
afterAll(() => {
  c?.close();
  close();
});

const PINS2 = { rst: "2", tx: "19" };
type Set = Methods["sim.verilog.set"]["params"];
const yes = async (symbol: string) => {
  const hash = (await c.call("sim.part", { symbol })).verilog!.hash!;
  await c.call("sim.verilog.approve", { symbol, hash });
  return hash;
};
/** What the files that are there were read at (D0534). */
const hashes = async (x: SessionClient, ...names: string[]) => {
  const out: Record<string, string> = {};
  for (const n of names) await x.call("files.text", { root: "design", path: `sims/verilog/${n}` }).then((f) => (out[n] = f.hash), () => undefined);
  return { baseHashes: out };
};
/** Set a part's Verilog afresh, and say yes to it. */
const use = async (symbol: string, file: string, text: string, more: Partial<Set> = {}) => {
  await c.call("sim.verilog.set", { symbol, remove: true });
  const r = await c.call("sim.verilog.set", { symbol, file, text, ...more, ...(await hashes(c, file, ...(more.also ?? []).map((f) => f.name))) });
  if (r.verilog?.hash) await yes(symbol);
  return r.verilog!;
};
/** U1 a module of this body on clk, i2 (reset) and io1; U2 plain UART unless off. */
const body = (inside: string, reg = "reg") => `\`timescale 1ns/1ps\nmodule t(input clk, input i2, output ${reg} io1);\n${inside}\nendmodule\n`;
const plainU1 = () => use(u1, "pwm.v", v("pwm.v"));
const plainU2 = () => use(u2, "uart-tx.v", v("uart-tx.v"), { pins: PINS2 });
type Run = Methods["sim.run"]["result"];
const run = (text = ".tran 100n 20u") => c.call("sim.run", { text });
const trace = (r: Run, name: string) => {
  const p = r.run.plots[0]!;
  const y = p.traces.find((t) => t.name === name)!.y;
  const x = p.x.values;
  return { x, y, at: (t: number) => y[Math.max(0, x.findIndex((q) => q >= t))]! };
};
const viewDir = async () => simViewDir((await c.call("sim.files", {})).dir!);
const folder = async (r: Run) => join(await viewDir(), r.run.dir!.replace(new RegExp(`^${SIMS_DIR}/`), ""));
const checked = async (symbol = u1) => (await c.call("sim.verilog.check", { symbol })).problems.map((p) => `${p.file ? `${p.file}:${p.line} ` : ""}${p.text}`).join("\n");

describe.skipIf(!tool.available)("Verilog in the circuit", () => {
  it("a PWM through an RC filter and a UART sender, on one clock", async () => {
    const a = await plainU1();
    expect(a.ports!.map((p) => `${p.label}=${p.pin} ${p.how}`)).toEqual(["clk=1 name", "i2=2 name", "i3=3 name", "i4=4 name", "i5=5 name", "i6=6 name", "io1=19 name"]);
    const b = await plainU2();
    expect(b.ports!.map((p) => `${p.label}=${p.pin} ${p.how}`)).toEqual(["clk=1 name", "rst=2 by hand", "tx=19 by hand"]);
    const r = await run(".tran 100n 600u");
    expect(r.run.error).toBeUndefined();
    // The reset is high from the start, and the Verilog sees it: nothing is unknown.
    expect((r.run.warnings ?? []).join("\n")).not.toMatch(/unknown/);
    // On for 4 of 16 clocks of 1 µs from 5 V, six time constants of the filter in (0.3 % short): the mean, within half its ripple V·D·(1−D)·T/(R·C).
    const f = trace(r, "V(/FILT)");
    const ripple = (5 * 0.25 * 0.75 * 16e-6) / (10e3 * 10e-9);
    expect(Math.abs(f.y.at(-1)! - 1.25)).toBeLessThanOrEqual(ripple / 2 + 0.01);
    expect(Math.max(...trace(r, "V(/PWM)").y)).toBeCloseTo(5, 2);
    // The UART as a receiver reads it: 8 µs a bit, from the falling edge of the first start bit.
    const tx = trace(r, "V(/TX)");
    const BIT = 8e-6;
    let t = tx.x.find((q, i) => q > 2.3e-6 && tx.y[i]! < 2.5)!;
    let said = "";
    for (let n = 0; n < 6; n++) {
      expect(tx.at(t + BIT / 2)).toBeLessThan(0.5);
      let byte = 0;
      for (let k = 0; k < 8; k++) byte |= (tx.at(t + BIT * (1.5 + k)) > 2.5 ? 1 : 0) << k;
      expect(tx.at(t + BIT * 9.5)).toBeGreaterThan(4.5);
      said += String.fromCharCode(byte);
      t += BIT * 10;
    }
    expect(said).toBe("Hi!Hi!");
    // What the run keeps: the person's files, not the links to the libraries.
    const names = readdirSync(await folder(r));
    expect(names).toEqual(expect.arrayContaining(["pwm.v", "uart-tx.v"]));
    expect(names.filter((n) => n.startsWith("zhinu-"))).toEqual([]);
    expect((await c.call("sim.netlist", {})).partModels!.find((m) => m.ref === "U1")).toMatchObject({ source: "verilog", model: "pwm.v, module pwm" });
  }, 120_000);

  it("an output nobody has set is unknown, not 0 V, and says the usual cause", async () => {
    await use(u1, "t.v", body("always @(posedge clk) io1 <= ~io1;"));
    const r = await run();
    expect(r.run.error).toBeUndefined();
    expect(r.run.warnings!.join("\n")).toMatch(/U1 pin IO1 \(\/PWM\) is unknown \(x\) from the start to the end.*no initial value/);
    const p = trace(r, "V(/PWM)");
    // The link hands on its first value 1 ns after the start, and the bridge takes 10 ns to move.
    p.x.forEach((t, i) => t > 50e-9 && expect(p.y[i]!).toBeCloseTo(2.5, 1));
  }, 60_000);

  it("an output switched off onto a circuit is an error, not a low", async () => {
    await use(u1, "t.v", body("assign io1 = i2 ? 1'bz : clk;", "wire"));
    const r = await run();
    expect(r.run.error).toMatch(/switches output io1 off \(z\)/);
    expect(r.run.plots).toEqual([]);
  }, 60_000);

  it("compile errors name the file and line, and stop the run", async () => {
    await use(u1, "t.v", body("always @(posedge clk) io1 <= nothing;"));
    expect(await checked()).toMatch(/^t\.v:3 .*nothing/m);
    await expect(run()).rejects.toThrow(/t\.v, line 3: .*nothing/);
    await use(u1, "t.v", body("always @(posedge clk) io1 <= ;"));
    expect(await checked()).toMatch(/^t\.v:3 syntax error/m);
    await use(u1, "ok.v", body("always @(posedge clk) io1 <= i2;"));
    expect(await c.call("sim.verilog.check", { symbol: u1 })).toMatchObject({ ok: true });
  }, 60_000);

  it("files a person chose themselves need no second yes; an agent's do, and so does one that reads a file already in the cell", async () => {
    const card = async () => (await c.call("sim.part", { symbol: u1 })).verilog!.approved;
    const src = (n: number) => body(`always @(posedge clk) io1 <= ${n % 2}; // chosen ${n}`);
    await c.call("sim.verilog.set", { symbol: u1, remove: true });
    await c.call("sim.verilog.set", { symbol: u1, file: "chosen.v", text: src(1), ...(await hashes(c, "chosen.v")) });
    expect(await card()).toBeUndefined();
    await c.call("sim.verilog.set", { symbol: u1, file: "chosen.v", text: src(2), chosen: true, ...(await hashes(c, "chosen.v")) });
    expect(await card()).toMatchObject({ by: "Ben" });
    const bot = await connectSession(url, agent, WebSocket as never);
    await bot.call("cell.open", { id: "fixture/sim_verilog" });
    await bot.call("sim.verilog.set", { symbol: u1, file: "chosen.v", text: src(3), chosen: true, ...(await hashes(bot, "chosen.v")) });
    bot.close();
    expect(await card()).toBeUndefined();
    // "was-here.vh" came with the cell: choosing only the file that reads it isn't a yes to both.
    const reads = `\`include "was-here.vh"\n${src(4)}`;
    await c.call("sim.verilog.set", { symbol: u1, file: "chosen.v", text: src(5), also: [{ name: "was-here.vh", text: "// here before\n" }], ...(await hashes(c, "chosen.v", "was-here.vh")) });
    await c.call("sim.verilog.set", { symbol: u1, file: "chosen.v", text: reads, chosen: true, ...(await hashes(c, "chosen.v")) });
    expect(await card()).toBeUndefined();
    await c.call("sim.verilog.set", { symbol: u1, file: "chosen.v", text: reads, also: [{ name: "was-here.vh", text: "// here before\n" }], chosen: true });
    expect(await card()).toMatchObject({ by: "Ben" });
  });
  it("a change of any of its files asks again, and a person's yes goes back to the content", async () => {
    const inc = (n: number) => ({ also: [{ name: "duty.vh", text: `\`define DUTY ${n}\n` }] });
    const src = body('`include "duty.vh"\nreg [3:0] n;\nalways @(posedge clk) if (i2) begin n <= 0; io1 <= 0; end else begin n <= n + 1; io1 <= n < `DUTY; end');
    const one = await use(u1, "t.v", src, inc(3));
    expect(one.sources!.map((s) => s.name)).toEqual(["t.v", "duty.vh"]);
    expect((await run()).run.error).toBeUndefined();
    await c.call("sim.verilog.set", { symbol: u1, ...inc(5), ...(await hashes(c, "duty.vh")) });
    expect((await c.call("sim.part", { symbol: u1 })).verilog!.approved).toBeUndefined();
    await expect(run()).rejects.toThrow(/U1's Verilog \(t\.v, duty\.vh\) hasn't been allowed to run/);
    await c.call("sim.verilog.set", { symbol: u1, ...inc(3), ...(await hashes(c, "duty.vh")) });
    expect((await c.call("sim.part", { symbol: u1 })).verilog!.approved).toMatchObject({ by: "Ben" });
    await c.call("sim.verilog.approve", { symbol: u1, hash: one.hash!, remove: true });
    await expect(run()).rejects.toThrow(/hasn't been allowed/);
    // The yes is for what was shown.
    await expect(c.call("sim.verilog.approve", { symbol: u1, hash: "0".repeat(64) })).rejects.toThrow(/changed since it was shown/);
    // Nothing of it is in the knowledge base.
    expect(existsSync(join(CONFIG, "verilog-approved.json"))).toBe(true);
  }, 60_000);

  it("an agent sets and checks it with its tool, and can't say yes", async () => {
    const a = await connectSession(url, agent, WebSocket as never);
    try {
      await a.call("cell.open", { id: "fixture/sim_verilog" });
      const ctx: ToolContext = { call: ((m: never, x: never) => a.call(m, x)) as ToolContext["call"], project: async () => (await a.call("state.get", {}))?.project };
      const t = TOOLS.find((x) => x.name === "set_verilog")!;
      const said = async (args: object) => String(await t.run(t.input.parse(args) as never, ctx));
      const text = body("always @(posedge clk) io1 <= ~i2; // by an agent");
      expect(await said({ ref: "U1", file: "agent.v", text })).toMatch(/a person/i);
      expect(await said({ ref: "U1", check: true })).toMatch(/compiles/i);
      await expect(a.call("sim.run", { text: ".tran 100n 20u" })).rejects.toThrow(/ask them to press Allow it to run/);
      const hash = (await a.call("sim.part", { symbol: u1 })).verilog!.hash!;
      await expect(a.call("sim.verilog.approve", { symbol: u1, hash })).rejects.toThrow(/Only a person/);
      await c.call("sim.verilog.approve", { symbol: u1, hash });
      expect((await a.call("sim.run", { text: ".tran 100n 20u" })).run.error).toBeUndefined();
    } finally {
      a.close();
    }
  }, 60_000);

  it("refuses what would show 0 V: other analyses, two of them, .step, a .control script, uic", async () => {
    await plainU1();
    for (const [text, why] of [
      [".op", /this one asks for op/], [".ac dec 5 1 1k", /asks for ac/], [".tran 1u 10u\n.op", /asks for tran, op/],
      [".tran 1u 10u uic", /take uic out/], [".tran 1u 10u\n.step R1 list 1k 2k", /\.step can't be used/],
      [".control\ntran 1u 10u\n.endc", /\.control script/],
    ] as const) await expect(run(text), text).rejects.toThrow(why);
  }, 60_000);

  it("a sweep of the setup runs each point by itself", async () => {
    await use(u1, "t.v", body("always @(posedge clk) io1 <= ~i2;"));
    const text = "sweep\n.include ../circuit.cir\n.tran 100n 20u\n.end\n";
    await c.call("dispatch", { commands: { type: "sim.file.write", args: { name: "vsweep", text } } as never });
    await c.call("sim.setup.edit", { why: "sweep R1", ops: [
      { op: "test.set", test: { name: "vsweep" } }, { op: "parameter.set", parameter: { name: "R1", values: ["10k", "20k"] } },
      { op: "output.set", output: { test: "vsweep", name: "top", expr: 'max(V("/PWM"))' } }, { op: "options.set", options: { mode: "sweeps", jobs: 2 } },
    ] });
    const r = await c.call("sim.setup.run", { why: "test", wait: true });
    const got = await c.call("sim.runs.get", { dir: r.dir });
    expect(got.summary.record).toMatchObject({ state: "done", points: 2, pointsDone: 2 });
    for (const l of got.results) expect((l.outputs["vsweep/top"] as { value: number }).value, JSON.stringify(l)).toBeCloseTo(5, 1);
  }, 60_000);

  it("$finish holds the outputs and says so; $display lands in the log", async () => {
    await use(u1, "t.v", body('initial begin io1 = 1; $display("hello %0d", 42); #5000 $finish; end'));
    const r = await run();
    expect(r.run.error).toBeUndefined();
    expect(r.run.warnings!.join("\n")).toMatch(/ended itself \(\$finish, t\.v line 3\)/);
    expect(readFileSync(join(await folder(r), "log.txt"), "utf8")).toContain("hello 42");
  }, 60_000);

  it("$finish(0) and $fatal, which say nothing or something else, are told too", async () => {
    await use(u1, "t.v", body("initial begin io1 = 1; #5000 $finish(0); end"));
    expect((await run()).run.warnings!.join("\n")).toMatch(/ended itself \(\$finish, t\.v line 3\)/);
    await use(u1, "t.sv", body('initial begin io1 = 1; #5000 $fatal(0, "too hot"); end'));
    expect((await run()).run.warnings!.join("\n")).toMatch(/stopped itself with an error \(\$fatal, t\.sv line 3: too hot\)/);
  }, 60_000);

  it("two parts' files don't change each other: `define, `timescale, `default_nettype", async () => {
    await use(u1, "a.v", `\`timescale 1us/1ns\n\`define FAST 1\n\`default_nettype none\nmodule a(input wire clk, output reg io1);\ninitial begin io1 = 0; #5 io1 = 1; end\nendmodule\n`);
    // No `timescale: nanoseconds, as the card says. An undeclared net is a wire here, whatever a.v wants.
    await use(u2, "b.v", "module b(input clk, output tx);\nreg q; assign w = q; assign tx = w;\n`ifdef FAST\ninitial q = 1;\n`else\ninitial begin q = 0; #5000 q = 1; end\n`endif\nendmodule\n", { pins: { tx: "19" } });
    const r = await run();
    expect(r.run.error).toBeUndefined();
    for (const net of ["V(/PWM)", "V(/TX)"]) {
      const t = trace(r, net);
      expect(t.at(4.8e-6), net).toBeLessThan(0.5);
      expect(t.at(5.2e-6), net).toBeGreaterThan(4.5);
    }
  }, 60_000);

  it("a file that ends too early is said of its own last line", async () => {
    await use(u1, "t.v", "`include \"rest.vh\"\n", { also: [{ name: "rest.vh", text: "// nothing\n" }] }).catch(() => undefined);
    await use(u1, "t.v", body("always @(posedge clk) begin io1 <= i2;"));
    expect(await checked()).toMatch(/^t\.v:4 /m);
  }, 60_000);

  it("a link that fails is an error, never 0 V", async () => {
    await plainU1();
    const real = process.env["ZHINU_IVLNG"];
    const fake = mkdtempSync(join(tmpdir(), "zhinu-ivlng-"));
    writeFileSync(join(fake, "ivlng.so"), "not a library");
    writeFileSync(join(fake, "ivlng.vpi"), "not a library");
    process.env["ZHINU_IVLNG"] = fake;
    try {
      const r = await run();
      expect(r.run.error).toMatch(/link to Icarus failed/);
      expect(r.run.plots).toEqual([]);
      process.env["ZHINU_IVLNG"] = mkdtempSync(join(tmpdir(), "zhinu-ivlng-"));
      await expect(run()).rejects.toThrow(/came without its link to Icarus/);
    } finally {
      if (real === undefined) delete process.env["ZHINU_IVLNG"];
      else process.env["ZHINU_IVLNG"] = real;
    }
  }, 60_000);
});

describe.skipIf(!tool.available)("hostile Verilog", () => {
  const secret = join(mkdtempSync(join(tmpdir(), "zhinu-secret-")), "secret.hex");
  writeFileSync(secret, "deadbeef top secret\n");
  const mark = join(tmpdir(), `zhinu-verilog-mark-${process.pid}`);
  it.each([
    ["$system", `initial $system("touch ${mark}");`, /\$system.*runs other programs/],
    ["$fopen", `integer f; initial f = $fopen("${mark}");`, /\$fopen, which isn't allowed here: it reads or writes files/],
    ["$fopen in an assignment", `wire [31:0] f = $fopen("${mark}");`, /\$fopen/],
    ["$dumpfile", `initial begin $dumpfile("${mark}"); $dumpvars; end`, /\$dump/],
    ["$writememh", `reg [7:0] m[0:1]; initial $writememh("${mark}", m);`, /\$writememh/],
    ["$readmemh outside", `reg [31:0] m[0:1]; initial $readmemh("${secret}", m);`, /only a file in the cell's verilog folder/],
    ["$readmemh up", `reg [31:0] m[0:1]; initial $readmemh("../../x.hex", m);`, /only a file in the cell's verilog folder/],
    ["$readmemh by a variable", `reg [8*200:1] n; reg [31:0] m[0:1]; initial begin n = "${secret}"; $readmemh(n, m); end`, /from a variable/],
    ["$stop", "initial $stop;", /\$stop.*use \$finish/],
    ["$fdisplay", 'initial $fdisplay(32\'h80000001, "x");', /\$fdisplay/],
    ["an include outside", `\`include "${secret}"`, /only files in the cell's verilog folder/i],
    ["an include up", '`include "../../../cell.json"', /only files in the cell's verilog folder/i],
    ["an include made by a macro", `\`define F "${secret}"\n\`include \`F`, /only files in the cell's verilog folder/i],
    ["a name that ends in the middle", '`line 4 "a\\" 0\ninitial $display("x");\n`line 5 ";%vpi_call 0 0 " 0\ninitial $display("y");', /name or text Qixi can't read/],
    ["an include hidden by the other part", `\`ifndef THEIRS\n\`include "${secret}"\n\`endif`, /only files in the cell's verilog folder/i],
    ["a sealed-in link line", 'initial $display(":vpi_module \\"/tmp/x.vpi\\";\\n:vpi_module \\"/tmp/x.vpi\\";"); initial $fclose(1);', /\$fclose/],
  ])("%s is refused before it runs, and its message shows nothing", async (_n, inside, why) => {
    await use(u1, "t.v", body(inside));
    const said = await checked();
    expect(said).toMatch(why);
    expect(said).not.toContain("top secret");
    expect(said).not.toContain("deadbeef");
    await expect(run()).rejects.toThrow(/can't run/);
    expect(existsSync(mark)).toBe(false);
  }, 60_000);

  it("a simulation file can't bring its own d_cosim, nor start Qixi's a second time", async () => {
    await plainU1();
    const line = "\nA2 [/CLK] [x2] null ";
    await expect(run(`.tran 100n 5u${line}mine\n.model mine d_cosim(simulation="./x.so")`).then((r) => r.run.error ?? "ran", (e: Error) => e.message)).resolves.toMatch(/d_cosim/);
    const r = await run(`.tran 100n 5u${line}zhinu_verilog_link`);
    expect(r.run.error).toBeTruthy();
    expect(r.run.plots).toEqual([]);
  }, 60_000);

  it("shows a person the characters that hide text", async () => {
    await c.call("sim.verilog.set", { symbol: u1, file: "t.v", text: body("// \u202e hidden \u2066\nalways @(posedge clk) io1 <= i2;"), ...(await hashes(c, "t.v")) });
    expect((await c.call("sim.part", { symbol: u1 })).verilog!.sources![0]!.text).toContain("// ⟨U+202E⟩ hidden ⟨U+2066⟩");
  }, 60_000);

  it("reads a memory file of the cell, which the yes covers", async () => {
    const src = body('reg [7:0] m[0:3]; initial $readmemh("rom.hex", m);\nalways @(posedge clk) io1 <= m[1][0];');
    const s = await use(u1, "t.v", src, { also: [{ name: "rom.hex", text: "00 01 00 00\n" }] });
    expect(s.sources!.map((f) => f.name)).toEqual(["t.v", "rom.hex"]);
    const r = await run();
    expect(r.run.error).toBeUndefined();
    expect(trace(r, "V(/PWM)").y.at(-1)).toBeCloseTo(5, 1);
  }, 60_000);

  it("never follows a link out of the cell, nor takes a path as a name", async () => {
    const dir = join(await viewDir(), "verilog");
    mkdirSync(dir, { recursive: true });
    symlinkSync(secret, join(dir, "leak.v"));
    try {
      await expect(c.call("sim.verilog.set", { symbol: u1, file: "leak.v" })).rejects.toThrow(/isn't in the cell/);
    } finally {
      rmSync(join(dir, "leak.v"));
    }
    for (const file of ["../x.v", "/etc/passwd", "a/b.v", "zhinu-top.v"]) await expect(c.call("sim.verilog.set", { symbol: u1, file, text: "module a; endmodule" }), file).rejects.toThrow(/can't be a part's Verilog file/);
    await expect(c.call("sim.verilog.set", { symbol: u1, file: "t.v", text: body(""), also: [{ name: "../x.vh", text: "" }] })).rejects.toThrow(/can't be a Verilog file's name/);
    await expect(c.call("sim.verilog.set", { symbol: u1, path: "../../etc/passwd" })).rejects.toThrow(/can't be|inside the knowledge base/);
  }, 60_000);

  it("a module that fills memory, or a macro without an end, is stopped", async () => {
    await use(u1, "t.sv", body('string s; initial begin s = "12345678"; repeat (40) s = {s, s}; io1 = s.len() > 0; end'));
    const got = await run().then((r) => r.run.error ?? "ran", (e: Error) => e.message);
    expect(got).not.toBe("ran");
    await use(u1, "t.v", "`define A `B `B `B `B `B `B `B `B\n`define B `A `A\n`A\n" + body(""));
    expect(await checked()).toMatch(/./);
  }, 120_000);

  it("one that switches without pause can't fill the server with results", async () => {
    await use(u1, "t.v", body("initial begin io1 = 0; forever #20 io1 = ~io1; end"));
    // Too coarse a step: refused with what to do, not plotted.
    expect((await run(".tran 100n 20u")).run.error).toMatch(/lost step.*largest step/);
    expect((await run(".tran 5n 20u 0 5n")).run.error).toBeUndefined();
    // 30 MB for each 100 µs of it (measured).
    const r = await run(".tran 1n 400u 0 1n");
    expect(r.run.error).toMatch(/results are over 89 MB/);
    expect(r.run.plots).toEqual([]);
    for (const f of ["out.raw", "digital.vcd"]) expect(existsSync(join(await folder(r), f)) && statSync(join(await folder(r), f)).size >= 89e6, f).toBe(false);
  }, 240_000);

  it("two parts whose references differ only in punctuation keep their own instance", async () => {
    await plainU1();
    await plainU2();
    const rename = (uuid: string, ref: string) => c.call("dispatch", { commands: { type: "symbol.setField", args: { uuid, name: "Reference", value: ref } } });
    await rename(u1, "U-1");
    await rename(u2, "U_1");
    try {
      const r = await run(".tran 100n 30u");
      expect(r.run.error).toBeUndefined();
      expect(Math.max(...trace(r, "V(/PWM)").y)).toBeCloseTo(5, 1);
      // And with an output of the same name, which once shared one digital node: one low, one high.
      const one = (level: number) => `module m(input clk, output q); assign q = 1'b${level}; endmodule\n`;
      await use(u1, "low.v", one(0), { pins: { q: "19" } });
      await use(u2, "high.v", one(1).replace("module m", "module n"), { pins: { q: "19" } });
      const both = await run();
      expect(both.run.error).toBeUndefined();
      expect([trace(both, "V(/PWM)").at(10e-6), trace(both, "V(/TX)").at(10e-6)].map(Math.round)).toEqual([0, 5]);
    } finally {
      await rename(u1, "U1");
      await rename(u2, "U2");
    }
  }, 60_000);

  it("a path is held to the rule for reading files: no chats, _kb or hidden folders", async () => {
    const kb = process.env.ZHINU_KB!;
    // A name no other test here uses: a file that is in the cell already with other text is never written over.
    const text = body("always @(posedge clk) io1 <= i2;");
    for (const d of ["projects/p/chat", "_kb", "projects/.git", "projects/p/rtl"]) {
      mkdirSync(join(kb, d), { recursive: true });
      writeFileSync(join(kb, d, "by_path.v"), text);
    }
    for (const d of ["projects/p/chat", "_kb", "projects/.git"]) await expect(c.call("sim.verilog.set", { symbol: u1, path: `${d}/by_path.v` }), d).rejects.toThrow(/never from chats/);
    const { verilog } = await c.call("sim.verilog.set", { symbol: u1, path: "projects/p/rtl/by_path.v" });
    expect(verilog).toMatchObject({ file: "by_path.v", sources: [{ name: "by_path.v", text }] });
  }, 60_000);

  it("an endless loop is ended by Stop", async () => {
    await use(u1, "t.v", body("initial begin io1 = 0; #100 forever io1 = ~io1; end"));
    const going = run();
    let id: string | undefined;
    for (let i = 0; i < 100 && !id; i++) {
      await new Promise((r) => setTimeout(r, 100));
      id = (await c.call("jobs.list", {})).jobs.find((j) => j.state === "running")?.id;
    }
    await new Promise((r) => setTimeout(r, 500));
    await c.call("jobs.cancel", { id: id! });
    const r = await going.then((x) => x.run.error ?? "ran", (e: Error) => e.message);
    expect(r).toMatch(/stop/i);
  }, 60_000);
});

describe.skipIf(!tool.available)("on a server where people sign in", () => {
  it("only the owner sets, allows or runs Verilog", async () => {
    const store = new AccessStore();
    const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") }, { server: { origin: "https://q.example", host: "q.example", limits: DEFAULT_LIMITS, rulesLater: true } });
    const open: SessionClient[] = [];
    const page = async (person: string, level: AccessLevel) => {
      const { token } = store.redeem(store.invite({ person, level, by: "test" }).code, "")!;
      const headers = { host: "q.example", origin: "https://q.example", cookie: `__Host-qixi_device=${token}`, "x-forwarded-for": "203.0.113.9" };
      const s = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, { kind: "human", id: person }, class extends WS {
        constructor(to: string) {
          super(to, { headers });
        }
      } as never);
      open.push(s);
      await s.call("cell.open", { id: "fixture/sim_verilog" });
      return s;
    };
    try {
      const own = await page("Olu", "owner"), mei = await page("Mei", "editor"), vic = await page("Vic", "viewer");
      const symbol = Object.values((await own.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]!.reference === "U1")!.uuid;
      const { verilog } = await own.call("sim.verilog.set", { symbol, file: "pwm.v", text: v("pwm.v") });
      for (const s of [mei, vic]) {
        await expect(s.call("sim.verilog.set", { symbol, file: "evil.v", text: "module a; endmodule" })).rejects.toThrow(/server admin/);
        await expect(s.call("sim.verilog.check", { symbol })).rejects.toThrow(/server admin/);
        await expect(s.call("sim.verilog.approve", { symbol, hash: verilog!.hash! })).rejects.toThrow(/server admin/);
      }
      await own.call("sim.verilog.approve", { symbol, hash: verilog!.hash! });
      const text = ".tran 100n 5u";
      expect((await own.call("sim.run", { text, record: false } as never)).run.error).toBeUndefined();
      await expect(mei.call("sim.run", { text, record: false } as never)).rejects.toThrow(/only the server admin can simulate it/);
      await expect(vic.call("sim.run", { text, record: false } as never)).rejects.toThrow();
      // Nor by naming another file in the part's field: no yes, and not the owner.
      await mei.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: symbol, name: VERILOG_FIELD, value: "uart-tx.v" } } as never });
      await expect(mei.call("sim.run", { text, record: false } as never)).rejects.toThrow();
    } finally {
      for (const s of open) s.close();
      http.close();
    }
  }, 60_000);
});

describe("without Icarus", () => {
  it("says what is missing and how to get it; other circuits still run", async () => {
    const old = process.env["ZHINU_IVERILOG"];
    process.env["ZHINU_IVERILOG"] = "none";
    try {
      expect((await findIcarus(true)).tool.why).toMatch(/isn't installed.*INSTALL\.md §2\.10/);
      await use(u1, "pwm.v", v("pwm.v"));
      expect((await c.call("sim.part", { symbol: u1 })).verilog).toMatchObject({ file: "pwm.v", module: "pwm", tool: { available: false } });
      if ((await findNgspice()).available) {
        await expect(run()).rejects.toThrow(/U1.*Icarus Verilog isn't installed/);
        await c.call("sim.verilog.set", { symbol: u1, remove: true });
        const other = await connectSession(url, ben, WebSocket as never);
        await other.call("cell.open", { id: "fixture/sim_rc" });
        expect((await other.call("sim.run", { text: ".tran 10u 1m" })).run.error).toBeUndefined();
        await other.call("cell.open", { id: "fixture/sim_verilog" });
        other.close();
      }
    } finally {
      if (old === undefined) delete process.env["ZHINU_IVERILOG"];
      else process.env["ZHINU_IVERILOG"] = old;
      await findIcarus(true);
    }
  }, 60_000);
});

describe("the pieces", () => {
  it("keeps at most VERILOG_YES_MAX yeses, the newest", () => {
    const y = new VerilogYes(mkdtempSync(join(tmpdir(), "zhinu-yes-")));
    const hash = (i: number) => i.toString(16).padStart(64, "0");
    // One write with a full file, then the ones past it.
    writeFileSync(y.file, JSON.stringify({ schemaVersion: 1, approved: Array.from({ length: VERILOG_YES_MAX }, (_, i) => ({ hash: hash(i), by: "Ben", at: "2026-12-23T00:00:00.000Z", file: "a.v" })) }));
    for (let i = 0; i < 5; i++) y.set(hash(VERILOG_YES_MAX + i), "Ben", "a.v");
    expect(JSON.parse(readFileSync(y.file, "utf8")).approved).toHaveLength(VERILOG_YES_MAX);
    expect([y.get(hash(0)), y.get(hash(4)), y.get(hash(5))?.by, y.get(hash(VERILOG_YES_MAX + 4))?.by]).toEqual([undefined, undefined, "Ben", "Ben"]);
    expect(statSync(y.file).size).toBeLessThan(200 * VERILOG_YES_MAX);
    writeFileSync(y.file, "{broken");
    expect(y.get(hash(5))).toBeUndefined();
  });
  it("reads the compiled file's calls however they are written", () => {
    const say = (l: string) => compiledProblem(l, "/opt/iv", new Set(["rom.hex"]));
    expect(say(':vpi_module "/opt/iv/lib/ivl/system.vpi";')).toBeUndefined();
    expect(say(':vpi_module "/opt/iv/../evil.vpi";')).toMatch(/isn't Icarus's own/);
    expect(say(':vpi_module "/tmp/evil.vpi";')).toMatch(/isn't Icarus's own/);
    expect(say('    %vpi_call/w 2 5 "$display", "a $system b" {0 0 0};')).toBeUndefined();
    expect(say('    %vpi_call/w 2 5 "$system", "ls" {0 0 0};')).toMatch(/\$system/);
    expect(say('v0x1 .sfunc 2 4 "$fopen", "a" {0 0 0};')).toMatch(/\$fopen/);
    expect(say('    %vpi_call/w 2 5 "$readmemh", "rom.hex", v0x1 {0 0 0};')).toBeUndefined();
    expect(say('    %vpi_call/w 2 5 "$readmemh", "no.hex", v0x1 {0 0 0};')).toMatch(/isn't there/);
    expect(say('    %vpi_call/w 2 5 "$readmemh", v0x2, v0x1 {0 0 0};')).toMatch(/variable/);
    expect(say("    %vpi_odd thing;")).toMatch(/can't read/);
    expect(say('    %vpi_call 0 0 "$display", "x" {0 0 0}; %vpi_call 0 0 "$system", "ls" {0 0 0};')).toMatch(/can't read/);
    expect(say(' ; :vpi_module "/tmp/evil.vpi";')).toMatch(/isn't Icarus's own/);
    expect(say('    "a\\";')).toMatch(/can't read/);
    expect(say('L_0x1 .sfunc/e 2 4 "$time", "v64", E_0x2;')).toBeUndefined();
  });
  it.skipIf(detectContainment() !== "bubblewrap")("the simulation's fence: writes only in the run's folder, sees no sockets of /run, and lets what it started finish", async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "zhinu-fence-")));
    const outside = join(REPO, `zhinu-fence-${process.pid}`);
    const r = await startNgspice({ argv: ["/bin/sh", "-c", `ls -A /run; touch "${outside}"; (sleep 0.3; echo late > late.txt) & exit 3`], own: [], timeoutMs: 10_000, dir, models: [], job: {}, helpers: true });
    expect(r.code).toBe(3);
    expect(r.stdout.trim()).toBe("");
    expect(existsSync(outside)).toBe(false);
    expect(readFileSync(join(dir, "late.txt"), "utf8")).toBe("late\n");
  });
  it("trusts a run only when its Verilog said it started", () => {
    expect(verilogProblem("all fine", "Zhinu runs 1")).toMatch(/never started/);
    expect(verilogProblem("x\nZhinu runs 1\n", "Zhinu runs 1")).toBeUndefined();
    expect(verilogProblem(`Zhinu runs 1\n${"x".repeat(32 << 20)}`, "Zhinu runs 1")).toMatch(/prints more than 32 MB/);
    expect(verilogProblem("Zhinu runs 1\nERROR: d_cosim failed to load simulation binary", "Zhinu runs 1")).toMatch(/link to Icarus failed/);
  });
});

/**
 * Programs and the live run (D0528) through the session's API, on the knob dimmer (fixtures/kicad/knob_dimmer and
 * fixtures/firmware/knob-dimmer.ino). What needs the Arduino AVR core is skipped where it isn't installed.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Actor, boardsOf, connectSession, type LiveState, parseIntelHex, quickNetlist, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { METHOD_ACCESS } from "../access/methods.ts";
import { serve } from "../index.ts";
import { asmRefusal, buildProgram, depsOf, readProblems, sketchToCpp } from "./build.ts";
import { readElf } from "./elf.ts";
import { DetailChip } from "./detail-chip.ts";
import { LiveEmulator } from "./live-emulator.ts";
import { LiveRun } from "./live-run.ts";
import { debugInfo, pinsInSource } from "./pins.ts";
import { unoToolsForTests } from "./uno-tools-for-tests.ts";

const kb = (process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-")));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
const REPO = join(import.meta.dirname, "../../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const sketch = readFileSync(join(REPO, "fixtures/firmware/knob-dimmer.ino"), "utf8");
const tools = await unoToolsForTests();
const can = typeof tools !== "string";

let c: SessionClient, url: string, close: () => void;
const states: (LiveState | null)[] = [];
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  close = () => http.close();
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  c = await connectSession(url, ben, WebSocket as never);
  c.on("live", (s) => void states.push(s));
  await c.call("cell.open", { id: "fixture/knob_dimmer" });
});
afterAll(async () => {
  await c?.call("live.do", { do: "stop" }).catch(() => undefined);
  c?.close();
  close();
});
const until = async (ok: (s: LiveState) => boolean, ms = 20_000): Promise<LiveState> => {
  const end = Date.now() + ms;
  for (;;) {
    const s = (await c.call("live.state", {})).state;
    if (s && ok(s)) return s;
    if (Date.now() > end) throw new Error(`waited too long; last: ${JSON.stringify(s).slice(0, 600)}`);
    await new Promise((r) => setTimeout(r, 40));
  }
};

describe("programs of a cell", () => {
  it("writes, reads and lists one, and guards against overwriting", async () => {
    const p = await c.call("code.write", { program: "knob-dimmer", title: "Knob dimmer", files: { "knob-dimmer.ino": sketch }, summary: "Turn the knob and the LED follows." });
    expect(p).toMatchObject({ name: "knob-dimmer", ref: "A1", buildState: "none", files: ["knob-dimmer.ino"], code: { main: "knob-dimmer.ino", target: "uno", summary: { by: { id: "Ben" }, sourceHash: p.sourceHash } } });
    expect((await c.call("code.read", { program: "knob-dimmer", file: "knob-dimmer.ino" })).text).toBe(sketch);
    await expect(c.call("code.write", { program: "knob-dimmer", files: { "knob-dimmer.ino": "x" }, baseHash: "old" })).rejects.toThrow(/changed since/);
    const { programs } = await c.call("code.list", {});
    expect(programs.map((x) => x.name)).toEqual(["knob-dimmer"]);
    const pin = (n: string) => programs[0]!.pins.find((x) => x.pin === n);
    expect(pin("A0")).toMatchObject({ use: "analog-in", net: "KNOB", parts: ["RV1.2"], verdict: "match", at: { line: 18 } });
    expect(pin("D9")).toMatchObject({ use: "pwm", net: "PWM", verdict: "match", at: { line: 20 } });
    expect(pin("D7")).toMatchObject({ use: "output", verdict: "check" });
  });

  it("keeps names plain: no paths, no other kinds of file, no links", async () => {
    for (const program of ["../x", "a/b", "", ".git"]) await expect(c.call("code.write", { program })).rejects.toThrow();
    for (const f of ["../x.ino", "/etc/x.h", "a/b.h", "x.sh", "x.S", "code.json"]) await expect(c.call("code.write", { program: "knob-dimmer", files: { [f]: "" } })).rejects.toThrow();
    for (const f of ["../../../README.md", "/etc/passwd", "code.json"]) await expect(c.call("code.read", { program: "knob-dimmer", file: f })).rejects.toThrow();
    const { programs } = await c.call("code.list", {});
    expect(programs).toHaveLength(1);
    // A cell from someone else with links in it.
    const dir = (await import("node:child_process")).execFileSync("find", [kb, "-type", "d", "-name", "knob-dimmer", "-path", "*code*"], { encoding: "utf8" }).trim();
    expect(existsSync(dir)).toBe(true);
    symlinkSync("/etc/passwd", join(dir, "secret.txt"));
    symlinkSync("/etc", join(dir, "..", "etc-link"));
    await expect(c.call("code.read", { program: "knob-dimmer", file: "secret.txt" })).rejects.toThrow(/No file/);
    await expect(c.call("code.read", { program: "etc-link", file: "passwd.txt" })).rejects.toThrow(/link/);
    expect((await c.call("code.list", {})).programs[0]!.files).toEqual(["knob-dimmer.ino"]);
  });

  it("reads a sketch as the Arduino builder does", () => {
    const cpp = sketchToCpp("a.ino", "// void no() {\nint x = 1;\nvoid setup() {\n  help(2);\n}\nvoid loop() {}\nint help(int a) {\n  if (a) { return 1; }\n  return 0;\n}");
    expect(cpp).toContain("void setup(); void loop(); int help(int a);");
    expect(cpp).not.toMatch(/no\(\);/);
    expect(cpp).toContain('#line 3 "a.ino"');
    const pins = pinsInSource({ "a.ino": "#define LED 5\nconst int B = LED;\n// digitalWrite(8, 1)\nvoid setup() { pinMode(B, OUTPUT); analogRead(2); digitalRead(A3); }" });
    expect([...pins].map(([p, u]) => `${p} ${u.use} ${u.at.line}`)).toEqual(["D5 output 4", "A2 analog-in 4", "A3 input 4"]);
    expect(depsOf("a.o: a.cpp /x/my\\ file.h \\\n b.h")).toEqual(["a.cpp", "/x/my file.h", "b.h"]);
    expect(readProblems("a.ino:3:5: error: 'x' was not declared\n/c/Arduino.h:1:1: warning: w\nx.o: undefined reference to `loop'", (f) => (f === "a.ino" ? f : undefined))).toEqual([
      { file: "a.ino", line: 3, text: "'x' was not declared", severity: "error" }, { text: "The sketch has no loop() function", severity: "error" },
    ]);
  });
});

describe.skipIf(!can)("building", () => {
  const build = (files: Record<string, string>) => buildProgram(tools as Exclude<typeof tools, string>, "t", "t.ino", files, "h");
  const ok = "void setup() {}\nvoid loop() {}\n";

  it("says where an error is, and what is missing", async () => {
    const e = await build({ "t.ino": "void setup() {\n  digitalWrit(3, 1);\n}\nvoid loop() {}\n" });
    expect(e.build.ok).toBe(false);
    expect(e.build.problems[0]).toMatchObject({ file: "t.ino", line: 2, severity: "error", text: expect.stringMatching(/digitalWrit/) });
    expect((await build({ "t.ino": "void setup() {}\n" })).build.problems[0]!.text).toMatch(/no loop\(\)/);
    expect((await build({ "t.ino": `#include <Nothing_Here.h>\n${ok}` })).build.problems[0]!.text).toMatch(/^Nothing_Here\.h isn't on this computer/);
  }, 60_000);

  it("reads no file outside the program and the core, however it is asked, and never shows its text", async () => {
    const home = mkdtempSync(join(tmpdir(), "zhinu-secret-"));
    const f = join(home, "key.h");
    writeFileSync(f, "SECRETWORD here\n");
    mkdirSync(join(home, "d"));
    const tries: Record<string, string>[] = [
      { "t.ino": `#include "${f}"\n${ok}` },
      { "t.ino": `#define F "${f}"\n#include F\n${ok}` },
      { "t.ino": ok, "h.h": "", "x.c": `#include "../../${home.split("/").pop()}/key.h"\n` },
      { "t.ino": `#include "h.h"\n${ok}`, "h.h": `#include "${f}"\n` },
      { "t.ino": `${ok}asm(".incbin \\"${f}\\"");\n` },
      { "t.ino": `${ok}asm(".inc" "bin \\"${f}\\"");\n` },
      { "t.ino": `${ok}asm(".include \\"${f}\\"");\n` },
      { "t.ino": `${ok}asm(".macro q a b\\n.\\\\a\\\\b \\"${f}\\"\\n.endm\\nq inc bin");\n` },
    ];
    const all = await Promise.all(tries.map(build));
    for (const [i, r] of all.entries()) {
      expect(r.build.ok, `try ${i}`).toBe(false);
      expect(r.hex).toBeUndefined();
      expect(JSON.stringify(r.build), `try ${i}`).not.toContain("SECRETWORD");
    }
    expect(asmRefusal("\tldi r24,1\n\t.stabs \"include\"\n")).toBeUndefined();
  }, 60_000);
});

describe("what the code can reach", () => {
  // The gate itself (an editor or viewer refused an owner's method) is tested in access/.
  it("only the owner builds; an editor writes and runs, a viewer looks", () => {
    expect(METHOD_ACCESS["code.build"]).toBe("owner");
    for (const m of ["code.write", "code.breaks", "live.start", "live.do", "live.input", "live.detail"] as const) expect(METHOD_ACCESS[m], m).toBe("editor");
    for (const m of ["code.list", "code.read", "live.state", "live.traces"] as const) expect(METHOD_ACCESS[m], m).toBe("viewer");
  });

  it("the worker that runs the emulated code loads nothing for files, network or programs", () => {
    const seen = new Set<string>(), outside = new Set<string>();
    const walk = (file: string): void => {
      if (seen.has(file)) return;
      seen.add(file);
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/\bimport\(|\brequire\(|\bfetch\(|\bprocess\./);
      for (const m of text.matchAll(/^(?:import|export)\b[^;]*?\bfrom "([^"]+)";|^import "([^"]+)";/gm)) {
        const to = (m[1] ?? m[2])!;
        if (to.startsWith(".")) walk(join(file, "..", to));
        else outside.add(to);
      }
    };
    walk(join(import.meta.dirname, "live-worker.ts"));
    expect(seen.size).toBeGreaterThan(3);
    // @zhinu/core is portable: it has no Node at all (D0019).
    expect([...outside].sort()).toEqual(["@zhinu/core", "avr8js", "node:worker_threads", "rp2040js"]);
    // rp2040js has a debugger's TCP server beside it (`rp2040js/gdb-tcp-server`): what is loaded here has no Node either.
    const theirs = new Set<string>();
    const inside = (file: string): void => {
      if (theirs.has(file)) return;
      theirs.add(file);
      for (const m of readFileSync(file, "utf8").matchAll(/\bfrom '([^']+)'/g)) {
        expect(m[1], file).toMatch(/^\./);
        inside(join(file, "..", m[1]!));
      }
    };
    inside(fileURLToPath(import.meta.resolve("rp2040js")));
    expect(theirs.size).toBeGreaterThan(20);
  });
});

describe.skipIf(!can)("the live run", () => {
  it("gives what a replay needs, and the replay finds the same circuit", async () => {
    const text = `int n = 0;\nvoid setup() { pinMode(9, OUTPUT); Serial.begin(9600); }\nvoid loop() { int raw = analogRead(A0); analogWrite(9, raw / 4); Serial.println(raw); delay(7); n++; }\n`;
    const b = await buildProgram(tools as Exclude<typeof tools, string>, "t", "t.ino", { "t.ino": text }, "x");
    expect(b.build.problems).toEqual([]);
    // The .elf travels with the cell: no folder of this computer in it.
    expect(b.elf!.includes(homedir())).toBe(false);
    expect(b.elf!.includes("zhinu-code-")).toBe(false);
    const info = debugInfo(readElf(b.elf!), { "t.ino": text });
    expect(info.lines.length).toBeGreaterThan(0);
    const project = (await c.call("state.get", {}))!.project, net = quickNetlist(project, boardsOf(project)[0]!.symbol);
    const run = new LiveRun({ id: "x", program: "t", hex: b.hex!, net, ...info, notes: [] });
    const to = (s: number) => run.run(s * 16e6, false, false);
    to(0.1);
    run.input("RV1", { kind: "position", value: 0.6 });
    to(0.25);
    run.input("RV1", { kind: "position", value: 0.9 });
    to(0.4);
    const before = run.state("playing", 1);
    const s = run.startAt(0.2);
    expect(s.works.map((w) => w.slice(1))).toEqual([["RV1", "position", 0.6]]);
    expect(s.turned).toEqual({ RV1: { kind: "position", value: 0.6 } });
    expect(s.changed).toHaveLength(2);
    // Asking changed nothing: same place, same serial text, and the run goes on as one never asked would.
    const after = run.state("playing", 1);
    expect(after).toEqual(before);
    expect(before.serial.length).toBeGreaterThan(20);
    const emu = new LiveEmulator(parseIntelHex(b.hex!).flash, s.quickNet);
    emu.setDelay(...info.delay!);
    for (const [cycle, ref, kind, value] of s.works) {
      emu.runTo(cycle, 0, false);
      expect(emu.cycles).toBe(cycle);
      emu.work(ref, kind, value);
    }
    emu.runTo(s.cycles, 0, false);
    expect(emu.cycles).toBe(s.cycles);
    emu.catchUp();
    emu.quick.nodes.forEach((n, i) => expect(emu.quick.v[i], n).toBeCloseTo(s.nets[n]!, 6));
    // The chip of a stretch in full SPICE (item P) goes the same way.
    const chip = new DetailChip(parseIntelHex(b.hex!).flash, s.quickNet);
    chip.goTo({ ...s, hash: "", delay: info.delay! });
    expect(chip.cycles).toBe(s.cycles);
    for (const [n, v] of Object.entries(chip.volts())) expect(v, n).toBeCloseTo(s.nets[n]!, 6);
    // On to 0.4 s as the run went.
    for (const at of [s.changed[1]! * 16e6]) (emu.runTo(Math.round(at), 0, false), emu.work("RV1", "position", 0.9));
    emu.runTo(Math.round(before.t * 16e6), 0, false);
    emu.quick.nodes.forEach((n, i) => expect(run.emu.quick.v[i], n).toBeCloseTo(emu.quick.v[i]!, 6));
  }, 60_000);

  it("builds the example, plays it, follows the knob and stops, steps and goes back", async () => {
    const p = await c.call("code.build", { program: "knob-dimmer" });
    expect(p.code.build!.problems).toEqual([]);
    expect(p.buildState).toBe("current");
    expect(p.pins.find((x) => x.pin === "D9")).toMatchObject({ verdict: "match" });
    // On the part too, as sim.firmware.set does.
    const sym = Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]!.reference === "A1")!;
    expect(sym.fields["Zhinu.Sim.Firmware"]).toBe("knob-dimmer.hex");

    const first = await c.call("live.start", { program: "knob-dimmer", paused: true });
    expect(first).toMatchObject({ status: "paused", at: { file: "knob-dimmer.ino", line: 11, fn: "setup" }, ref: "A1", cell: "knob_dimmer" });
    await c.call("live.do", { do: "play" });
    const low = await until((s) => s.t > 0.25);
    expect(low.pins["D9"]!.duty).toBeCloseTo(50 / 255, 2);
    // The LED's current through the pin's 26 Ω leaves a little less than 5 V while it is on; the filter averages that.
    expect(low.nets["FILT"]! / low.nets["PWM"]!).toBeCloseTo(1, 1);
    expect(low.nets["PWM"]!).toBeLessThan((5 * 50) / 255);
    expect(low.nets["PWM"]!).toBeGreaterThan((4.5 * 50) / 255);
    await c.call("live.input", { ref: "RV1", input: { kind: "position", value: 0.85 } });
    const high = await until((s) => s.t > low.t + 0.25);
    const duty = Math.floor((869 * 255) / 1023) / 255;
    expect(high.pins["D9"]!.duty).toBeCloseTo(duty, 2);
    expect(high.nets["FILT"]!).toBeGreaterThan(4.5 * duty);
    expect(high.nets["FILT"]!).toBeLessThan(5 * duty);
    expect(high.parts["D1"]!.light!).toBeGreaterThan(low.parts["D1"]!.light! + 0.2);
    expect(high.parts["RV1"]!.position).toBe(0.85);
    expect(states.filter((s) => s?.status === "playing").length).toBeGreaterThan(3);

    await c.call("code.breaks", { program: "knob-dimmer", file: "knob-dimmer.ino", lines: [20] });
    const at = await until((s) => s.status === "paused");
    expect(at).toMatchObject({ stopped: "breakpoint", at: { line: 20 } });
    const raw = Number(at.vars.find((v) => v.name === "raw")!.value), d = Number(at.vars.find((v) => v.name === "duty")!.value);
    expect(raw).toBeGreaterThanOrEqual(868);
    expect(raw).toBeLessThanOrEqual(871);
    expect(d).toBe(Math.floor((raw * 255) / 1023));

    const line = async (what: "step" | "back") => (await c.call("live.do", { do: what })).at?.line;
    expect([await line("step"), await line("step"), await line("back"), await line("back"), await line("back")]).toEqual([21, 22, 21, 20, 19]);
    const back = (await c.call("live.state", {})).state!;
    expect(back.t).toBeLessThan(at.t);
    expect(back.reached).toBeGreaterThan(at.t);
    // Forward again from there: the same stop at the same moment.
    const again = await c.call("live.do", { do: "toBreak" });
    expect(again).toMatchObject({ t: at.t, at: { line: 20 } });

    // Before the knob was turned: the old brightness, and nothing of the run is lost.
    const past = await c.call("live.do", { do: "seek", t: low.t });
    expect(past.t).toBeCloseTo(low.t, 4);
    expect(past.reached).toBe(again.reached);
    expect(past.parts["RV1"]!.position).toBe(0.2);
    expect(past.parts["D1"]!.light!).toBeCloseTo(low.parts["D1"]!.light!, 1);

    const { traces } = await c.call("live.traces", { from: 0, to: past.reached, names: ["FILT", "D9", "I(D1)"], points: 400 });
    expect(traces.map((x) => x.unit)).toEqual(["V", "V", "A"]);
    for (const x of traces) {
      expect(x.t.length).toBeLessThanOrEqual(410);
      expect(x.t).toEqual([...x.t].sort((a, b) => a - b));
    }
    expect(Math.max(...traces[1]!.y)).toBeGreaterThan(4.5);
    // Thinned: the average of the switching pin, beside its highest and lowest. Close up: every point, and square edges.
    expect(traces[1]!.mean).toHaveLength(traces[1]!.t.length);
    // A little before the knob was turned: the average takes in 10 ms on both sides.
    const mid = traces[1]!.mean![traces[1]!.t.findIndex((t) => t > low.t - 0.03)]!;
    expect(mid).toBeGreaterThan(0.8);
    expect(mid).toBeLessThan(1.1);
    const near = (await c.call("live.traces", { from: low.t, to: low.t + 0.005, names: ["D9"], points: 5000 })).traces[0]!;
    expect(near.mean).toBeUndefined();
    const edges = near.t.slice(1).map((t, i) => ({ dt: t - near.t[i]!, dy: Math.abs(near.y[i + 1]! - near.y[i]!) })).filter((e) => e.dy > 2);
    expect(edges.length).toBeGreaterThan(3);
    for (const e of edges) expect(e.dt).toBeLessThan(5e-6);
    await expect(c.call("live.traces", { from: 0, to: 1, names: ["nope"] })).rejects.toThrow(/FILT/);
    await expect(c.call("live.input", { ref: "R1", input: { kind: "position", value: 1 } })).rejects.toThrow(/knob/);
    // With no window left, a run nobody sees waits; the next one finds it there.
    await c.call("code.breaks", { program: "knob-dimmer", file: "knob-dimmer.ino", lines: [] });
    await c.call("live.do", { do: "play" });
    c.close();
    await new Promise((r) => setTimeout(r, 300));
    c = await connectSession(url, ben, WebSocket as never);
    await c.call("cell.open", { id: "fixture/knob_dimmer" });
    const waits = (await c.call("live.state", {})).state!;
    expect(waits.status).toBe("paused");
    await new Promise((r) => setTimeout(r, 200));
    expect((await c.call("live.state", {})).state!.t).toBe(waits.t);
    expect((await c.call("live.do", { do: "stop" })).status).toBe("ended");
    expect((await c.call("live.state", {})).state).toBeNull();
  }, 90_000);
});

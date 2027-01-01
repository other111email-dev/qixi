import type { CodeProgram, LiveState } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { runWords } from "./RunControls.tsx";
import { buildWords, cantBuildWords, fileOfRun, pinValues, summaryWords, valuesBeside, wiredWords } from "./words.ts";

/** Made up: no program or run of anyone's. */
const program = (over: Partial<CodeProgram> = {}): CodeProgram => ({
  name: "knob", files: ["knob.ino"], sourceHash: "a", buildState: "none",
  code: { schemaVersion: 3, title: "Knob", target: "uno", main: "knob.ino" },
  pins: [{ pin: "A0", use: "analog-in", net: "WIPER", parts: ["RV1.2"], verdict: "match" }, { pin: "D9", use: "pwm", parts: [], verdict: "check" }],
  ...over,
});
const run = (over: Partial<LiveState> = {}): LiveState => ({
  id: "1", program: "knob", ref: "A1", status: "paused", t: 1.2, reached: 1.2, speed: 1, vars: [], pins: {}, nets: {}, parts: {}, serial: [], detail: [], notes: [], ...over,
});

describe("the Code window's words", () => {
  it("a summary says who wrote it, and when the source has changed since", () => {
    expect(summaryWords(program())).toBeUndefined();
    const code = { ...program().code, summary: { text: "x", by: { kind: "human" as const, id: "Ben" }, at: "2026-12-24T12:00:00Z", sourceHash: "a" } };
    expect(summaryWords(program({ code }))).toEqual({ by: "Written by Ben, 2026-12-24.", old: false });
    expect(summaryWords(program({ code, sourceHash: "b" }))!.old).toBe(true);
  });
  it("where nothing can be built it says what runs, before and after a change to the sketch", () => {
    const code = { ...program().code, build: { ok: true, at: "2026-12-29T12:00:00Z", sourceHash: "a", tool: "t", problems: [] } }, say = (buildState: CodeProgram["buildState"], unsaved = false) => cantBuildWords(program({ code, buildState }), "No compiler", unsaved);
    expect(say("current")).toBe("No compiler. This program is built already, so it runs. A change to its sketch can't be built here: Run would go on playing it without the change.");
    for (const s of [say("current", true), say("old")]) expect(s).toBe("No compiler. Run plays the program as it was last built, without the change.");
    expect(say("none")).toBe("No compiler.");
    expect(cantBuildWords(program(), "No compiler", true)).toBe("No compiler.");
  });
  it("never calls an old or failed build up to date", () => {
    expect((["none", "old", "failed", "current"] as const).map((buildState) => buildWords(program({ buildState })).tone)).toEqual(["muted", "warn", "bad", "good"]);
  });
  it("a loaded program with its notes is ready to play; with a sketch of its own it is one to build", () => {
    const code = { ...program().code, target: "pico" as const, main: "about.md", build: { ok: true, at: "", sourceHash: "a", tool: "blink.uf2, built elsewhere", image: "build/blink.uf2", problems: [] } };
    expect(buildWords(program({ code, files: ["about.md"], buildState: "current" })).text).toBe("Ready to play");
    expect(buildWords(program({ code, files: ["about.md", "b2.ino"], buildState: "old" })).text).toBe("Out of date: the source has changed since");
    expect(buildWords(program({ code: { ...code, build: { ...code.build, elf: "build/x.elf", image: "build/x.elf" } }, files: ["x.ino"], buildState: "current" })).text).toBe("Up to date with the source");
  });
  it("a pin on a net with nothing else isn't called unconnected", () => {
    expect(wiredWords({ pin: "D7", use: "output", net: "X", parts: [], verdict: "check" })).toBe("Net X, no other part");
    expect(wiredWords({ pin: "D7", use: "output", parts: [], verdict: "check" })).toBe("Not connected");
  });
  it("a switching pin shows its share of time on, a steady one its volts", () => {
    const s = run({ pins: { A0: { mode: "input", volts: 1 }, D9: { mode: "output", volts: 5, duty: 0.42 } } });
    expect(pinValues(program(), s)).toEqual([{ name: "A0", value: "1.00 V" }, { name: "D9", value: "42 % on" }]);
    expect(pinValues(program(), run({ pins: { D9: { mode: "output", volts: 5, duty: 1 } } }))).toEqual([{ name: "D9", value: "5.00 V" }]);
  });
  it("finds the run's file by its name when the run gives a path", () => {
    expect(fileOfRun(["knob.ino", "a.h"], "/tmp/build/knob.ino")).toBe("knob.ino");
    expect(fileOfRun(["knob.ino"], "wiring.c")).toBeUndefined();
  });
});

describe("values beside lines", () => {
  const lines = ["void loop() {", "  raw = analogRead(KNOB);", "  if (raw == 3) duty++;", "  // duty = 4", "  analogWrite(LED, duty);", "  raw += 1;", "}"];
  const vars = [{ name: "raw", value: "10" }, { name: "duty", value: "2" }];
  it("only where a line set it, above the line the run is on", () => {
    expect([...valuesBeside(lines, 1, 6, vars)]).toEqual([[2, "raw = 10"], [3, "duty = 2"]]);
    expect([...valuesBeside(lines, 1, 2, vars)]).toEqual([]);
  });
  it("part of a longer name or a member isn't the variable", () => {
    expect([...valuesBeside(["drawing = 1; x.raw = 2;", ""], 1, 2, vars)]).toEqual([]);
  });
});

describe("the clock", () => {
  it("says why it stopped, and a speed that isn't real time", () => {
    expect(runWords(run({ stopped: "breakpoint", at: { file: "knob.ino", line: 20 } }))).toBe("1.2000 s · paused (breakpoint), before line 20");
    expect(runWords(run({ stopped: "you paused", at: { file: "knob.ino", line: 22 } }))).toBe("1.2000 s · paused, in line 22");
    expect(runWords(run({ status: "playing", speed: 0.4 }))).toBe("1.2000 s · playing, about 2.5 times slower than real time");
    expect(runWords(run({ status: "playing", speed: 0.0357 }))).toBe("1.2000 s · playing, about 28 times slower than real time");
    expect(runWords(run({ status: "playing", speed: 0.7 }))).toBe("1.2000 s · playing, 0.7 × real time");
    expect(runWords(run({ status: "playing" }))).toBe("1.2000 s · playing");
    expect(runWords(run({ status: "error", error: "The run stopped: x" }))).toBe("1.2000 s · The run stopped: x");
  });
});

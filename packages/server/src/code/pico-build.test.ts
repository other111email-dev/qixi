/**
 * An Arduino sketch built for a Raspberry Pi Pico and played with its circuit (batch 48 item 1, D0538), through the
 * session's API on fixtures/kicad/pico_button. Skipped where the Pico's Arduino core isn't installed.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { boardsOf, connectSession, quickNetlist, type SessionClient } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { serve } from "../index.ts";
import { buildProgram, type Toolchain, unnamed } from "./build.ts";
import { findPicoToolchain } from "./build-pico.ts";
import { readElf } from "./elf.ts";
import { LivePico } from "./live-pico.ts";
import { picoFlash } from "./live-pico-image.ts";
import { debugInfo } from "./pins.ts";

vi.setConfig({ testTimeout: 60_000 });
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-picob-kb-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-picob-cfg-"));
const REPO = join(import.meta.dirname, "../../../..");
const tools = await findPicoToolchain(), can = typeof tools !== "string";
const SKETCH = `const int BUTTON = 2, LED = 16;
int presses = 0;
unsigned long last = 0;
float half = 0.5;
void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(LED, OUTPUT);
  Serial.begin(115200);
}
void loop() {
  bool down = digitalRead(BUTTON) == LOW;
  digitalWrite(LED, down);
  if (down) presses++;
  last = millis();
  Serial.print("presses ");
  Serial.println(presses * half);
  delay(20);
}
`;

it("says what to install where there is no compiler", async () => {
  expect(await findPicoToolchain({ ARDUINO_PACKAGES: "/nowhere" })).toMatch(/Boards Manager: Arduino Mbed OS RP2040 Boards/);
});

it("a folder's path is written over wherever it stands, on Windows in any letter case", () => {
  const folder = "C:\\Users\\Ann\\packages", text = "x\0C:\\Users\\Ann\\packages\\a.h\0c:/users/ann/packages/crt0.o\0y";
  const out = unnamed(Buffer.from(text), folder, true).toString();
  expect(out).toHaveLength(text.length);
  expect(out).not.toMatch(/ann/i);
  expect(out).toMatch(/arduino\/+\\a\.h/);
  expect(unnamed(Buffer.from(text), folder, false).toString()).toContain("c:/users/ann"); // elsewhere case counts
});

it("an .elf with a great many sections is refused, and one at the limit holds nothing up", () => {
  const elf = (machine: number, n: number) => {
    const b = Buffer.alloc(52 + 40 * n + 400, 65);
    b.fill(0, 0, 52 + 40 * n);
    b.writeUInt32BE(0x7f454c46, 0);
    b[4] = b[5] = 1;
    b.writeUInt16LE(machine, 18);
    b.writeUInt32LE(52, 32);
    b.writeUInt16LE(40, 46);
    b.writeUInt16LE(n, 48);
    for (let i = 0; i < n; i++) b.writeUInt32LE(52 + 40 * n, 52 + 40 * i + 16);
    return b;
  };
  expect(() => readElf(elf(40, 5001))).toThrow(/can't be read/);
  expect(() => readElf(elf(83, 1001))).toThrow(/can't be read/); // an AVR's, as before
  const t0 = performance.now();
  expect(readElf(elf(40, 5000)).lines).toEqual([]);
  expect(performance.now() - t0).toBeLessThan(500);
});

describe.skipIf(!can)("a sketch for the Pico", () => {
  let c: SessionClient, close: () => void;
  beforeAll(async () => {
    const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
    close = () => http.close();
    c = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never);
    await c.call("cell.open", { id: "fixture/pico_button" });
  });
  afterAll(() => { c?.close(); close?.(); });

  it("is built, plays with its button and LED, writes over USB, and stops at a line with its values", { timeout: 300_000 }, async () => {
    expect((await c.call("code.list", {})).noBuild).toBeUndefined();
    await c.call("code.write", { program: "press", files: { "press.ino": SKETCH } });
    const p = await c.call("code.build", { program: "press" });
    expect(p.code.build).toMatchObject({ ok: true, elf: "build/press.elf", image: "build/press.elf", problems: [] });
    expect(p).toMatchObject({ buildState: "current", code: { target: "pico" } });
    expect(p.pins.map((x) => [x.pin, x.use, x.verdict])).toEqual([["GP2", "input", "match"], ["GP16", "output", "match"]]);
    await c.call("live.start", { program: "press" });
    const state = async () => (await c.call("live.state", {})).state!;
    await expect.poll(async () => (await state()).serial.at(-1)?.text, { timeout: 30_000 }).toBe("presses 0.00");
    await c.call("live.input", { ref: "SW1", input: { kind: "pressed", value: true } });
    await expect.poll(async () => (await state()).parts["D1"]?.amps ?? 0, { timeout: 30_000 }).toBeGreaterThan(0.002);
    const line = SKETCH.split("\n").findIndex((l) => l.includes("last = millis()")) + 1;
    await c.call("code.breaks", { program: "press", file: "press.ino", lines: [line] });
    await expect.poll(async () => (await state()).at?.line, { timeout: 30_000 }).toBe(line);
    const s = await state(), value = (n: string) => Number(s.vars.find((v) => v.name === n)?.value);
    expect(value("presses")).toBeGreaterThan(0);
    expect(value("half")).toBe(0.5);
    const next = await c.call("live.do", { do: "step" });
    expect(next.at?.line).toBe(line + 1);
    // The compiler puts the new value away a line later. millis() begins once the core has started, some 0.11 s in.
    const after = await c.call("live.do", { do: "step" }), last = Number(after.vars.find((v) => v.name === "last")?.value) / 1000;
    expect(last).toBeGreaterThan(value("last") / 1000);
    expect(after.t - last).toBeGreaterThan(0);
    expect(after.t - last).toBeLessThan(0.2);
    await c.call("live.do", { do: "stop" });
  });

  it("a loaded program that gets a sketch is built from it", { timeout: 300_000 }, async () => {
    const file = readFileSync(join(REPO, "fixtures/firmware/pico/blink.uf2")).toString("base64");
    const loaded = await c.call("code.load", { program: "grows", file: "blink.uf2", data: file });
    await c.call("code.write", { program: "grows", files: { "b2.ino": SKETCH }, baseHash: loaded.sourceHash });
    expect(await c.call("code.build", { program: "grows" })).toMatchObject({ buildState: "current", code: { main: "b2.ino", build: { ok: true, elf: "build/grows.elf", image: "build/grows.elf" } } });
  });

  it("runs the same with and without the skipping of idle passes: every edge of every pin, at the same nanosecond", { timeout: 300_000 }, async () => {
    const b = await buildProgram(tools as Toolchain, "t", "t.ino", { "t.ino": SKETCH.replace("delay(20);", "analogWrite(15, millis() & 255);\n  delay(20);") }, "x", { target: "pico", libraries: [] });
    const project = await importKicadSchematic("pico_button.kicad_sch", async (f) => readFileSync(join(REPO, "fixtures/kicad/pico_button", f), "utf8"));
    const go = (skipIdle: boolean) => {
      const chip = new LivePico(picoFlash("t.elf", new Uint8Array(b.elf!)), quickNetlist(project, boardsOf(project)[0]!.symbol)), edges: [number, number, number][] = [];
      chip.skipIdle = skipIdle;
      chip.chip.gpio.forEach((g, n) => g.addListener((s) => edges.push([chip.cycles, n, s])));
      for (let ms = 1; ms <= 500; ms++) {
        if (ms === 200 || ms === 330) chip.work("SW1", "pressed", ms === 200 ? 1 : 0);
        chip.runTo(ms * 1e6, 0, false);
      }
      return { edges, t: chip.cycles, cycles: chip.chip.core.cycles, text: chip.serialSince(100), ram: Buffer.from(chip.memory).toString("base64"), v: [...chip.quick.v] };
    };
    const slow = go(false);
    expect(slow.edges.length).toBeGreaterThan(300);
    expect(go(true)).toEqual(slow);
  });

  it("is held to the same checks as an Uno's, and no folder of this computer is in what is built", { timeout: 300_000 }, async () => {
    const t = tools as Toolchain, build = (text: string) => buildProgram(t, "t", "t.ino", { "t.ino": text }, "x", { target: "pico", libraries: [] });
    const said = async (text: string) => (await build(text)).build.problems.map((p) => p.text).join("\n");
    const end = "\nvoid setup() {}\nvoid loop() {}\n";
    expect(await said(`#include "${homedir()}/.bashrc"${end}`)).toMatch(/reads or asks about a file/);
    // No way of asking about a file is ever answered "there": it is refused, or the answer is "no" for every file (the
    // compiler's own sys/cdefs.h says so once the name is taken away), the same for one that is there and one that isn't.
    const asks = async (ask: string, file: string) => (await buildProgram(t, "t", "t.ino", { "t.ino": `#define C(a, b) a##b\n${ask.replace("FILE", file)}\n#error there\n#endif${end}`, "a.h": "\n" }, "x", { target: "pico", libraries: [] })).build;
    for (const [ask, ok] of [["#if __has_include(FILE)", true], ["#undef __has_include\n#if __has_include(FILE)", false], ["#if __has_include_next(FILE)", false], ["#if __has_include__(FILE)", false], ["#if C(__has_,include__)(FILE)", false]] as const) {
      const [is, isnt] = [await asks(ask, '"/etc/passwd"'), await asks(ask, '"/etc/nothing"')];
      expect(is.ok, ask).toBe(ok);
      expect(is.problems.map((p) => p.text), ask).toEqual(isnt.problems.map((p) => p.text));
      expect(JSON.stringify(is.problems), ask).not.toMatch(/there"/);
    }
    for (const file of ['"a.h"', "<Arduino.h>"]) expect((await asks("#if __has_include(FILE)", file)).ok, file).toBe(true);
    // Nothing is read before the guard: not a header the core only asks for, from the program or from a library.
    const bad = `#if __has_include__("/etc/passwd")\n#endif\n#pragma GCC pch_preprocess "/etc/passwd"\n`, lib = mkdtempSync(join(tmpdir(), "zhinu-picolib-"));
    for (const h of ["RPC.h", "SerialRPC.h", "sys/stat.h"]) {
      mkdirSync(join(lib, "Sly/sys"), { recursive: true });
      writeFileSync(join(lib, "Sly/Sly.h"), "");
      writeFileSync(join(lib, "Sly", h), bad);
      const text = `#define RPC_SERIAL\n#include <Sly.h>\n#include <${h}>${end}`;
      const b = (await buildProgram(t, "t", "t.ino", { "t.ino": text }, "x", { target: "pico", libraries: [lib] })).build;
      expect(b.ok, h).toBe(false);
      expect(b.problems.map((p) => p.text).join(), h).toMatch(/reads or asks about a file/);
      rmSync(join(lib, "Sly"), { recursive: true });
    }
    rmSync(lib, { recursive: true, force: true });
    const own = (await buildProgram(t, "t", "t.ino", { "t.ino": `#define RPC_SERIAL\n#include "RPC.h"${end}`, "RPC.h": bad }, "x", { target: "pico", libraries: [] })).build;
    expect(own.ok).toBe(false);
    expect(own.problems.map((p) => p.text).join()).toMatch(/reads or asks about a file/);
    expect(await said(`asm(".incbin \\"/etc/passwd\\"");${end}`)).toMatch(/assembler directive \.incbin/);
    expect(await said(`int x = nothing;${end}`)).toMatch(/nothing/);
    expect(await said(`char big[400000];\nvoid setup() { big[millis()] = 1; }\nvoid loop() { Serial.print(big[5]); }\n`)).toMatch(/too big for the Pico's memory/);
    const c = await buildProgram(t, "t", "t.ino", { "t.ino": `extern "C" int twice(int);\nvoid setup() { Serial.println(twice(4)); }\nvoid loop() {}\n`, "twice.c": "#include <sys/stat.h>\nint twice(int x) { return 2 * x; }\n" }, "x", { target: "pico", libraries: [] });
    expect(c.build.problems).toEqual([]);
    expect(c.build.ok).toBe(true);
    const b = await build(SKETCH), ring = await build("#include <mbed.h>\nmbed::CircularBuffer<int, 8> ring;\nvoid setup() { ring.push(1); }\nvoid loop() { int x = 0; ring.pop(x); Serial.println(x); }\n");
    expect(ring.build.problems).toEqual([]);
    expect(ring.elf!.includes("CircularBuffer.h")).toBe(true); // its assert names the file, and only that
    expect(ring.elf!.includes(homedir())).toBe(false);
    expect(b.elf!.includes(homedir())).toBe(false);
    expect(b.elf!.includes("zhinu-code-")).toBe(false);
    expect(b.elf!.toString("latin1").toLowerCase()).not.toContain(homedir().toLowerCase());
    const info = debugInfo(readElf(b.elf!), { "t.ino": SKETCH });
    expect(info.vars.map((v) => [v.name, v.type, v.bytes])).toEqual([["presses", "signed", 4], ["last", "unsigned", 4], ["half", "float", 4]]);
  });
});

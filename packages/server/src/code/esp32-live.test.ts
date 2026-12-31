/**
 * An ESP32 in the live run (batch 53, Q0114), on fixtures/kicad/esp32_board: the sketches of fixtures/firmware/esp32-*.ino,
 * built here and played with their circuit. The build is skipped where Espressif's Arduino core isn't installed.
 */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boardsOf, connectSession, esp32Lacks, esp32OtherCore, quickNetlist, type SessionClient, upgradeCode } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { serve } from "../index.ts";
import { asksInSource, buildProgram, type Built, type Toolchain } from "./build.ts";
import { esp32Kit, findEsp32Toolchain } from "./build-esp32.ts";
import { readElf } from "./elf.ts";
import { esp32Files } from "./esp32-files.ts";
import { esp32Flash, espImage } from "./live-esp32-image.ts";
import { checkEsp32Flash, LiveEsp32 } from "./live-esp32.ts";
import { debugInfo, pinRows, pinsInSource } from "./pins.ts";
import { sourceHashOf } from "./programs.ts";

vi.setConfig({ testTimeout: 300_000 });
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-esp32-kb-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-esp32-cfg-"));
const REPO = join(import.meta.dirname, "../../../..");
const project = await importKicadSchematic("esp32_board.kicad_sch", async (f) => readFileSync(join(REPO, "fixtures/kicad/esp32_board", f), "utf8"));
const net = quickNetlist(project, boardsOf(project)[0]!.symbol);
const tools = await findEsp32Toolchain(), can = typeof tools !== "string";
const sketch = (n: string) => ({ [`esp32-${n}.ino`]: readFileSync(join(REPO, `fixtures/firmware/esp32-${n}.ino`), "utf8") });
const made = new Map<string, Promise<Built>>();
const build = (n: string) => {
  const s = sketch(n), old = made.get(n);
  if (old) return old;
  const p = buildProgram(tools as Toolchain, `esp32-${n}`, `esp32-${n}.ino`, s, sourceHashOf(s), { target: "esp32" });
  made.set(n, p);
  return p;
};
const S = 240e6;
/** A tiny Xtensa .elf: its segments, each an address and bytes. */
const elf = (...parts: [number, Buffer][]) => {
  const head = Buffer.alloc(52 + 32 * parts.length);
  head.writeUInt32BE(0x7f454c46, 0);
  head[4] = head[5] = 1;
  head.writeUInt16LE(94, 18);
  head.writeUInt32LE(0x40080000, 24);
  head.writeUInt32LE(52, 28);
  head.writeUInt16LE(32, 42);
  head.writeUInt16LE(parts.length, 44);
  let at = head.length;
  parts.forEach(([a, b], i) => { [1, at, a, a, b.length, b.length].forEach((x, k) => head.writeUInt32LE(x, 52 + 32 * i + 4 * k)); at += b.length; });
  return Buffer.concat([head, ...parts.map((p) => p[1])]);
};

describe("the board and its program, without a compiler", () => {
  it("the DevKitC's pins go by their own names, and what the board says about itself is said", () => {
    expect(boardsOf(project)[0]).toMatchObject({ ref: "A1", pins: { chip: "esp32" } });
    expect(net.chip).toBe("esp32");
    expect(net.pins.filter((p) => p.net).map((p) => [p.name, p.bit, p.net])).toEqual([["IO4", 4, "LED"], ["IO18", 18, "SERVO"], ["IO23", 23, "BUTTON"], ["IO34", 34, "KNOB"]]);
    expect(net.fixed).toMatchObject({ "+5V": 5, "+3V3": 3.3, GND: 0 });
  });
  it("names the pins a program uses, and says when one can't do that", () => {
    const named = pinsInSource({ "a.ino": "void setup(){ pinMode(4, OUTPUT); ledcAttach(34, 50, 16); analogRead(A6); analogRead(23); }" }, "esp32");
    expect([...named.keys()]).toEqual(["IO4", "IO34", "IO23"]);
    const rows = pinRows(named, net, () => []);
    expect(rows.find((r) => r.pin === "IO34")?.why).toMatch(/input only/);
    expect(rows.find((r) => r.pin === "IO23")?.why).toMatch(/can't be read with analogRead/);
  });
  it("what isn't simulated is said by the headers a program includes", () => {
    expect(esp32Lacks({ "a.ino": "#include <WiFi.h>\n# include \"Wire.h\"" }).join()).toMatch(/Wi-Fi isn't simulated.*I2C, SPI/);
    expect(esp32Lacks({ "a.ino": "// WiFi.h\nint x;", "n.md": "#include <WiFi.h>" })).toEqual([]);
    expect(esp32Lacks({ "a.ino": "#include <SPIFFS.h>" })).toEqual([]);
  });
  it("and by the libraries it was built with, and by what it calls", () => {
    expect(esp32Lacks({ "a.ino": "#include <Some_Display.h>" }, "Arduino core for the ESP32 3.3.8, Some Display 1.0.0, Wire library 3.3.8").join()).toMatch(/^I2C, SPI/);
    const calls = (code: string) => esp32Lacks({ "a.ino": `void setup() { ${code} }` }).join();
    expect(calls("touchRead(4);")).toMatch(/Touch pins/);
    expect(calls("sigmaDeltaAttach(4, 1000);")).toMatch(/Sigma-delta/);
    expect(calls("noInterrupts(); while (1);")).toMatch(/watchdogs aren't simulated/);
    expect(calls("temperatureRead();")).toMatch(/temperature/);
    expect(calls("/* touchRead(4) */ Serial.print(\"touchRead()\"); // noInterrupts()")).toBe("");
  });
  it("a build with another core than the one tried says so", () => {
    expect(esp32OtherCore("Arduino core for the ESP32 4.0.0, Wire library 4.0.0")).toMatch(/version 4\.0\.0.*only tried with 3\.3\.8/);
    expect(esp32OtherCore("Arduino core for the ESP32 3.3.8")).toBeUndefined();
    expect(esp32Kit({ core: "/c", coreVersion: "4.0.0", bin: "/b", gcc: "/g", sdk: "/s", label: "Arduino core for the ESP32 4.0.0" }).note).toMatch(/4\.0\.0/);
  });
  it("a program that asks for files is told, whatever way it is written", () => {
    for (const t of ["#if __has_include(<a.h>)", "#if __has_\\\ninclude(\"/etc/passwd\")", "#if __has_embed(\"x\")", "  # embed </etc/passwd>", "%:embed \"x\""]) expect(asksInSource(t), t).toBe(true);
    for (const t of ["// __has_include", "/* #embed */", 'Serial.println("__has_include");', "int embed;"]) expect(asksInSource(t), t).toBe(false);
  });
  it("a flash has its three parts in place, with checksum and hash; anything else is refused", () => {
    const code = Buffer.from("0123456789"), text = Buffer.alloc(100, 7), app = elf([0x3f400020, text], [0x40080000, code]);
    const image = espImage(app);
    expect(createHash("sha256").update(image.subarray(0, -32)).digest().equals(image.subarray(-32))).toBe(true);
    // What stays in flash is at the same place in its 64 KB page as in memory.
    expect(image.indexOf(text) % 0x10000).toBe(0x20);
    const flash = esp32Flash(app, app);
    expect([flash[0x1000], flash.readUInt16BE(0x8000), flash[0x10000]]).toEqual([0xe9, 0xaa50, 0xe9]);
    expect(checkEsp32Flash("a.bin", flash)).toBe(flash);
    expect(() => checkEsp32Flash("a.bin", flash.subarray(0, 0x9000))).toThrow(/isn't a whole flash/);
    expect(() => checkEsp32Flash("a.bin", Buffer.alloc(5 << 20))).toThrow(/4 MB/);
    expect(() => espImage(Buffer.alloc(100))).toThrow(/isn't a program for an ESP32/);
  });
  it("a program kept by an older Qixi is read", () => {
    expect(upgradeCode({ schemaVersion: 2, target: "pico" })).toEqual({ schemaVersion: 3, target: "pico" });
  });
  it("says what to install where there is no compiler", async () => {
    expect(await findEsp32Toolchain({ ARDUINO_PACKAGES: "/nowhere/arduino" })).toMatch(/isn't on this computer.*Boards Manager: esp32 by Espressif Systems/);
  });
  it("a core that Qixi can't build with is named, not called missing", async () => {
    const packages = mkdtempSync(join(tmpdir(), "zhinu-esp32-old-"));
    mkdirSync(join(packages, "esp32/hardware/esp32/2.0.17"), { recursive: true });
    expect(await findEsp32Toolchain({ ARDUINO_PACKAGES: join(packages, "arduino") })).toMatch(/^Espressif's Arduino core 2\.0\.17 is on this computer, but Qixi can't build with it.*version 3\.3\.8$/);
  });
});

describe.skipIf(!can)("sketches built here", () => {
  it("Blink: the LED goes on and off each half second, the button is read, and going back gives the same again", async () => {
    const b = await build("blink");
    expect(b.build.problems).toEqual([]);
    expect(b.build).toMatchObject({ ok: true, elf: "build/esp32-blink.elf", image: "build/esp32-blink.bin" });
    const chip = new LiveEsp32(checkEsp32Flash("b.bin", b.image!), net, esp32Files());
    const led = net.pins.findIndex((p) => p.name === "IO4"), k = chip.wired.indexOf(led), node = chip.quick.pinNode[led]!;
    const rises: number[] = [];
    chip.side.onRise = (i) => { if (i === led) rises.push(chip.cycles / S); };
    const to = (t: number) => { while (chip.cycles < t * S) chip.runTo(Math.min(t * S, chip.cycles + 0.01 * S)); chip.catchUp(); };
    to(2);
    const there = chip.save();
    to(3.3);
    expect(rises.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < rises.length; i++) expect(rises[i]! - rises[i - 1]!).toBeCloseTo(1, 2);
    expect(chip.side.up[k]).toBeGreaterThan(0.9);
    const said = JSON.stringify(chip.serialSince(50)), end = [chip.cycles, chip.quick.v[node], chip.side.up[k]];
    expect(said).toMatch(/blink 1/);
    chip.load(there);
    to(3.3);
    expect([chip.cycles, chip.quick.v[node], chip.side.up[k]]).toEqual(end);
    expect(JSON.stringify(chip.serialSince(50))).toBe(said);
    chip.work("SW1", "pressed", 1);
    to(4.6);
    expect(chip.serialSince(50).some((l) => l.text === "button")).toBe(true);
    expect(chip.seen.get("IO23")).toContain("pullup");
    expect(debugInfo(readElf(b.elf!), sketch("blink")).vars.map((v) => v.name)).toContain("blinks");
  });
  it("the knob is read as its voltage says, and dims the LED", async () => {
    const b = await build("knob");
    expect(b.build.problems).toEqual([]);
    const chip = new LiveEsp32(b.image!, net, esp32Files()), k = chip.wired.indexOf(net.pins.findIndex((p) => p.name === "IO4"));
    const to = (t: number) => { chip.runTo(t * S); chip.catchUp(); };
    const share = (t: number) => { const was = chip.side.up[k]!, from = chip.cycles; to(t); return (chip.side.up[k]! - was) / ((chip.cycles - from) / S); };
    chip.work("RV1", "position", 0.25);
    to(1.5);
    const low = share(1.7);
    chip.work("RV1", "position", 0.75);
    to(1.8);
    const high = share(2);
    // What is read is what sets the LED, whatever the converter makes of the voltage.
    const read = Number(chip.serialSince(2)[0]!.text);
    expect(high).toBeCloseTo(read / 4096, 2);
    expect(high).toBeGreaterThan(low + 0.3);
  });
  it("the servo's pulses are as long as the sketch says, 50 a second", async () => {
    const b = await build("servo");
    expect(b.build.problems).toEqual([]);
    const chip = new LiveEsp32(b.image!, net, esp32Files()), servo = net.pins.findIndex((p) => p.name === "IO18"), k = chip.wired.indexOf(servo);
    let rises = 0;
    chip.side.onRise = (i) => { if (i === servo) rises++; };
    chip.work("RV1", "position", 1);
    chip.runTo(1.5 * S);
    chip.catchUp();
    const was = chip.side.up[k]!, n = rises;
    chip.runTo(2.5 * S);
    chip.catchUp();
    expect(rises - n).toBeGreaterThanOrEqual(49);
    expect(rises - n).toBeLessThanOrEqual(51);
    // With the knob at its end the converter doesn't read its full 4095, so what counts is what the program asked for.
    const v = debugInfo(readElf(b.elf!), sketch("servo")).vars.find((x) => x.name === "pulse")!, asked = Buffer.from(chip.memory).readInt32LE(v.address - chip.memoryFrom);
    expect(asked).toBeGreaterThan(2200);
    expect(asked).toBeLessThanOrEqual(2420);
    // The period is 65,536 steps: 0.3 µs each.
    expect(Math.abs(1e6 * (chip.side.up[k]! - was) / (rises - n) - asked)).toBeLessThan(0.6);
  });
});

describe.skipIf(!can)("the include guard, with Espressif's core", () => {
  const LOOP = "\nvoid setup() { Serial.begin(115200); }\nvoid loop() { delay(10); }\n";
  const of = (sources: Record<string, string>) => buildProgram(tools as Toolchain, "p", "p.ino", sources, sourceHashOf(sources), { target: "esp32" });
  it("the core's own libraries build, and so does a source of the person's with the standard library", async () => {
    const wire = await of({ "p.ino": `#include <Wire.h>\n#include <SPI.h>${LOOP}`, "more.cpp": "#include <vector>\n#include <algorithm>\nint most() { std::vector<int> v{3, 1}; std::sort(v.begin(), v.end()); return v.back(); }\n" });
    expect(wire.build.problems).toEqual([]);
    expect(wire.build).toMatchObject({ ok: true });
    expect(esp32Lacks({}, wire.build.tool).join()).toMatch(/I2C, SPI/);
  });
  it("Wi-Fi's too", async () => {
    const wifi = await of({ "p.ino": `#include <WiFi.h>\nvoid setup() { WiFi.begin("a", "b"); }\nvoid loop() { delay(10); }\n` });
    expect(wifi.build.problems).toEqual([]);
  });
  it("a program in several files with headers of its own, and a library from outside the core", async () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-esp32-libs-"));
    mkdirSync(join(dir, "Wheels"));
    writeFileSync(join(dir, "Wheels/Wheels.h"), "#pragma once\nint turn(int);\n");
    writeFileSync(join(dir, "Wheels/Wheels.cpp"), '#include <Arduino.h>\n#include "Wheels.h"\nint turn(int v) { return constrain(v, -255, 255); }\n');
    const s = {
      "p.ino": '#include <Wheels.h>\n#include "motor.h"\nvoid setup() { Serial.begin(115200); Serial.println(speed(turn(300))); }\nvoid loop() { delay(10); }\n',
      "motor.h": '#pragma once\n#include "pins.h"\nint speed(int);\n', "pins.h": "#pragma once\n#define LEFT 14\n",
      "motor.cpp": '#include <Arduino.h>\n#include "motor.h"\nint speed(int v) { ledcWrite(LEFT, v); return v; }\n',
    };
    const b = await buildProgram(tools as Toolchain, "p", "p.ino", s, sourceHashOf(s), { target: "esp32", libraries: [dir, join((tools as Toolchain).core, "libraries")] });
    expect(b.build.problems).toEqual([]);
    expect(b.build).toMatchObject({ ok: true });
    expect(b.build.tool).toMatch(/Wheels library/);
  });
  it("a program learns nothing about files by asking: the answer is the same for one that is there and one that isn't", async () => {
    const ways: ((f: string) => string)[] = [
      (f) => `#define C(a, b) a##b\n#if C(__has_, include)(${f})\n#error YES\n#else\n#error NO\n#endif`,
      (f) => `#define C(a, b) a##b\n#pragma pop_macro("__has_include")\n#pragma push_macro("__has_include")\n#pragma pop_macro("__has_include")\n#if C(__has_, include)(${f})\n#error YES\n#else\n#error NO\n#endif`,
      (f) => `#define C(a, b) a##b\n#if C(__has_, include_next)(${f})\n#error YES\n#else\n#error NO\n#endif`,
      (f) => `#define C(a, b) a##b\n#if C(__has_, embed)(${f})\n#error YES\n#else\n#error NO\n#endif`,
      (f) => `#define C(a, b) a##b\n#if C(__has_include, __)(${f})\n#error YES\n#else\n#error NO\n#endif`,
      (f) => `#if __has_include(${f})\n#endif`,
      (f) => `#include ${f}`,
    ];
    for (const way of ways) {
      const [there, not] = await Promise.all(['"/etc/passwd"', '"/etc/no-such-file"'].map((f) => of({ "p.ino": way(f) + LOOP })));
      expect(there!.build.ok, way("F")).toBe(false);
      expect(JSON.stringify(there!.build.problems), way("F")).not.toMatch(/YES|root:/);
      expect(there!.build.problems, way("F")).toEqual(not!.build.problems);
    }
  });
});

describe.skipIf(!can)("pins that need a program of their own", () => {
  it("an open drain pulls down and never up, and the converter's top is read as Espressif's conversion has it", async () => {
    const s = { "p.ino": `void setup() {
  Serial.begin(115200);
  pinMode(4, OUTPUT_OPEN_DRAIN);
  pinMode(23, OUTPUT_OPEN_DRAIN | PULLUP);
}
void loop() {
  digitalWrite(4, HIGH); digitalWrite(23, HIGH);
  delay(20);
  Serial.printf("%d %d\\n", analogRead(34), (int)analogReadMilliVolts(34));
  digitalWrite(23, LOW);
  delay(20);
}
` };
    const b = await buildProgram(tools as Toolchain, "p", "p.ino", s, sourceHashOf(s), { target: "esp32" });
    expect(b.build.problems).toEqual([]);
    const chip = new LiveEsp32(b.image!, net, esp32Files()), at = (n: string) => chip.quick.pinNode[net.pins.findIndex((p) => p.name === n)]!;
    const seen = { led: 0, low: 9, high: 0 };
    const to = (t: number) => { while (chip.cycles < t * S) { chip.runTo(chip.cycles + 0.002 * S); chip.catchUp(); if (chip.cycles > 0.3 * S) { const v = chip.quick.v; seen.led = Math.max(seen.led, v[at("IO4")]!); seen.low = Math.min(seen.low, v[at("IO23")]!); seen.high = Math.max(seen.high, v[at("IO23")]!); } } };
    const reading = () => chip.serialSince(1)[0]!.text.split(" ").map(Number);
    chip.work("RV1", "position", 1);
    to(0.6);
    expect(seen.led).toBeLessThan(0.1); // before: 3.18 V, and the LED on
    expect(seen.high).toBeGreaterThan(3.2);
    expect(seen.low).toBeLessThan(0.1);
    expect(reading()).toEqual([4095, 3134]); // the most Espressif's conversion gives at a reference of 1100 mV
    chip.work("RV1", "position", 2.8 / 3.3);
    to(0.8);
    expect(Math.abs(reading()[1]! - 2800)).toBeLessThanOrEqual(3);
  });
  it("a PWM that gets too fast while it runs is said then, not only one that starts so", async () => {
    const s = { "p.ino": "void setup() { ledcAttach(4, 20000, 4); ledcWrite(4, 8); delay(300); ledcChangeFrequency(4, 2000000, 4); }\nvoid loop() {}\n" };
    const b = await buildProgram(tools as Toolchain, "p", "p.ino", s, sourceHashOf(s), { target: "esp32" });
    expect(b.build.problems).toEqual([]);
    const chip = new LiveEsp32(b.image!, net, esp32Files()), fast = () => chip.noteList.filter((n) => n.includes("faster than 1 MHz"));
    const at: number[] = [];
    while (chip.cycles < 1.5 * S && !fast().length) { chip.runTo(chip.cycles + 0.002 * S); at.push(chip.cycles / S); }
    expect(fast()).toEqual([expect.stringContaining("GPIO 4 ")]);
    // Not at its start: the slow PWM ran a while first.
    expect(at.at(-1)).toBeGreaterThan(0.3);
  });
});

/** Built by fixtures/firmware/build-esp32.ts, so this runs also where Espressif's core isn't installed. */
describe("Blink as it was built", () => {
  it("runs: the LED goes on and off each half second, and going back gives the same again", () => {
    const chip = new LiveEsp32(checkEsp32Flash("esp32-blink.bin", readFileSync(join(REPO, "fixtures/firmware/esp32-blink.bin"))), net, esp32Files());
    const led = net.pins.findIndex((p) => p.name === "IO4"), node = chip.quick.pinNode[led]!, rises: number[] = [];
    chip.side.onRise = (i) => { if (i === led) rises.push(chip.cycles / S); };
    const to = (t: number) => { while (chip.cycles < t * S) chip.runTo(Math.min(t * S, chip.cycles + 0.01 * S)); chip.catchUp(); };
    to(1.2);
    const there = chip.save();
    to(2.3);
    expect(rises.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < rises.length; i++) expect(rises[i]! - rises[i - 1]!).toBeCloseTo(1, 2);
    const said = JSON.stringify(chip.serialSince(50)), end = [chip.cycles, chip.quick.v[node]];
    expect(said).toMatch(/blink 1/);
    chip.load(there);
    to(2.3);
    expect([chip.cycles, chip.quick.v[node]]).toEqual(end);
    expect(JSON.stringify(chip.serialSince(50))).toBe(said);
  });
});

describe.skipIf(!can)("through the session", () => {
  let c: SessionClient, close: () => void;
  beforeAll(async () => {
    const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
    close = () => http.close();
    c = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never);
    await c.call("cell.open", { id: "fixture/esp32_board" });
  });
  afterAll(() => { c?.close(); close?.(); });
  const state = async () => (await c.call("live.state", {})).state!;

  it("Blink is written, built and played: the LED carries its current, the button is read, a variable shows, and going back works", async () => {
    expect((await c.call("wiring.get", {})).noRun).toBeUndefined();
    await c.call("code.write", { program: "esp32-blink", files: sketch("blink"), title: "Blink" });
    const p = await c.call("code.build", { program: "esp32-blink" });
    expect(p).toMatchObject({ ref: "A1", buildState: "current", code: { target: "esp32", build: { ok: true, image: "build/esp32-blink.bin" } } });
    expect(p.pins.find((x) => x.pin === "IO4")).toMatchObject({ use: "output", net: "LED", verdict: "match" });
    await c.call("live.start", { program: "esp32-blink" });
    await expect.poll(async () => (await state()).parts["D1"]?.amps ?? 0, { timeout: 60_000 }).toBeGreaterThan(0.002);
    await c.call("live.input", { ref: "SW1", input: { kind: "pressed", value: true } });
    await expect.poll(async () => JSON.stringify((await state()).serial), { timeout: 60_000 }).toMatch(/button/);
    const now = await c.call("live.do", { do: "pause" });
    expect(Number(now.vars.find((v) => v.name === "blinks")?.value)).toBeGreaterThanOrEqual(1);
    await expect(c.call("live.do", { do: "step" })).rejects.toThrow(/source lines/);
    // On from 0.06 s, when the chip has started, for half a second.
    expect((await c.call("live.do", { do: "seek", t: 0.3 })).parts["D1"]?.amps).toBeGreaterThan(0.002);
    const back = await c.call("live.do", { do: "seek", t: 0.75 });
    expect(back.t).toBeCloseTo(0.75, 2);
    expect(back.parts["D1"]?.amps ?? 0).toBeLessThan(1e-4);
    await c.call("live.do", { do: "stop" });
  });
  it("the knob turns the servo", async () => {
    await c.call("code.write", { program: "esp32-servo", files: sketch("servo"), title: "Servo" });
    expect((await c.call("code.build", { program: "esp32-servo" })).buildState).toBe("current");
    await c.call("live.start", { program: "esp32-servo" });
    const angle = async () => (await state()).parts["M1"]?.servo?.angle ?? NaN;
    await c.call("live.input", { ref: "RV1", input: { kind: "position", value: 0 } });
    await expect.poll(angle, { timeout: 60_000 }).toBeLessThan(10);
    await c.call("live.input", { ref: "RV1", input: { kind: "position", value: 1 } });
    await expect.poll(angle, { timeout: 60_000 }).toBeGreaterThan(150);
    await c.call("live.do", { do: "stop" });
  });
});

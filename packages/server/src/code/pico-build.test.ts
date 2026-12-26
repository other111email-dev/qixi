/**
 * An Arduino sketch built for a Raspberry Pi Pico and played with its circuit (batch 48 item 1, D0538), through the
 * session's API on fixtures/kicad/pico_button. Skipped where the Pico's Arduino core isn't installed.
 */
import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { connectSession, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { serve } from "../index.ts";
import { buildProgram, type Toolchain } from "./build.ts";
import { findPicoToolchain } from "./build-pico.ts";
import { readElf } from "./elf.ts";
import { debugInfo } from "./pins.ts";

vi.setConfig({ testTimeout: 60_000 });
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-picob-kb-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-picob-cfg-"));
const REPO = join(import.meta.dirname, "../../../..");
const tools = findPicoToolchain(), can = typeof tools !== "string";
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

it("says what to install where there is no compiler", () => {
  expect(findPicoToolchain({ ARDUINO_PACKAGES: "/nowhere" })).toMatch(/Boards Manager: Arduino Mbed OS RP2040 Boards/);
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
    expect(Math.abs(Number(next.vars.find((v) => v.name === "last")?.value) / 1000 - next.t)).toBeLessThan(0.05);
    await c.call("live.do", { do: "stop" });
  });

  it("is held to the same checks as an Uno's, and no folder of this computer is in what is built", { timeout: 300_000 }, async () => {
    const t = tools as Toolchain, build = (text: string) => buildProgram(t, "t", "t.ino", { "t.ino": text }, "x", { target: "pico", libraries: [] });
    const said = async (text: string) => (await build(text)).build.problems.map((p) => p.text).join("\n");
    const end = "\nvoid setup() {}\nvoid loop() {}\n";
    expect(await said(`#include "${homedir()}/.bashrc"${end}`)).toMatch(/reads or asks about a file/);
    expect(await said(`#if __has_include("/etc/passwd")\n#endif${end}`)).toMatch(/reads or asks about a file/);
    expect(await said(`asm(".incbin \\"/etc/passwd\\"");${end}`)).toMatch(/assembler directive \.incbin/);
    expect(await said(`int x = nothing;${end}`)).toMatch(/nothing/);
    expect(await said(`char big[400000];\nvoid setup() { big[millis()] = 1; }\nvoid loop() { Serial.print(big[5]); }\n`)).toMatch(/too big for the Pico's memory/);
    const b = await build(SKETCH);
    expect(b.elf!.includes(homedir())).toBe(false);
    expect(b.elf!.includes("zhinu-code-")).toBe(false);
    const info = debugInfo(readElf(b.elf!), { "t.ino": SKETCH });
    expect(info.vars.map((v) => [v.name, v.type, v.bytes])).toEqual([["presses", "signed", 4], ["last", "unsigned", 4], ["half", "float", 4]]);
  });
});

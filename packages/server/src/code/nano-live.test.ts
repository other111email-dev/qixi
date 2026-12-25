/**
 * An Arduino Nano in the live run (batch 46 item 5), on fixtures/kicad/nano_knob: a knob on A6, which only the Nano's
 * analog converter reaches, dims the LED on D9. And a board that is for wiring only (fixtures/kicad/pico_button) says so.
 * What needs the Arduino AVR core is skipped where it isn't installed.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boardsOf, connectSession, quickNetlist, type SessionClient } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { serve } from "../index.ts";
import { buildProgram, findToolchain } from "./build.ts";
import { readElf } from "./elf.ts";
import { LiveRun } from "./live-run.ts";
import { debugInfo, pinRows, pinsInSource } from "./pins.ts";

vi.setConfig({ testTimeout: 60_000 });
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "nano-kb-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "nano-cfg-"));
const REPO = join(import.meta.dirname, "../../../..");
const text = readFileSync(join(REPO, "fixtures/firmware/nano-knob.ino"), "utf8");
const load = (name: string) => importKicadSchematic(`${name}.kicad_sch`, async (f) => readFileSync(join(REPO, "fixtures/kicad", name, f), "utf8"));
const tools = await findToolchain(), can = typeof tools !== "string";
const build = (source: string, target: "uno" | "nano") => buildProgram(tools as Exclude<typeof tools, string>, "t", "t.ino", { "t.ino": source }, "x", { target });

it("the Nano's schematic is a quick circuit with its own pins: A6 is only an analog input", async () => {
  const p = await load("nano_knob"), boards = boardsOf(p);
  expect(boards).toMatchObject([{ ref: "A1", pins: { chip: "nano" } }]);
  const net = quickNetlist(p, boards[0]!.symbol);
  expect(net.analog).toEqual([{ name: "A6", channel: 6, net: "KNOB" }, { name: "A7", channel: 7 }]);
  expect(net.pins.map((x) => x.name)).not.toContain("A6");
  expect(net.pins.find((x) => x.name === "D9")!.net).toBe("PWM");
  const rows = (source: string, n = net) => Object.fromEntries(pinRows(pinsInSource({ "a.ino": source }), n, () => ["RV1.2"]).map((r) => [r.pin, r.why ?? r.verdict]));
  expect(rows(text)).toMatchObject({ A6: "match", D9: "match" });
  expect(rows("void setup() { pinMode(A6, OUTPUT); digitalWrite(A6, HIGH); }")["A6"]).toMatch(/analog input only/);
  const { analog: _, ...uno } = net;
  expect(rows("void loop() { analogRead(A6); }", uno)["A6"]).toMatch(/This board has no A6/);
});

describe.skipIf(!can)("built for a Nano", () => {
  it("has the Nano's name and its eight analog inputs, and the Uno still has its own", async () => {
    const asks = (define: string, n: number) => `#if !defined(${define}) || NUM_ANALOG_INPUTS != ${n}\n#error "not this board"\n#endif\nvoid setup() {}\nvoid loop() {}\n`;
    expect((await build(asks("ARDUINO_AVR_NANO", 8), "nano")).build.problems).toEqual([]);
    expect((await build(asks("ARDUINO_AVR_UNO", 6), "uno")).build.problems).toEqual([]);
    expect((await build(asks("ARDUINO_AVR_UNO", 6), "nano")).build.ok).toBe(false);
  });

  it("the knob on A6 dims the LED on D9", async () => {
    const p = await load("nano_knob"), net = quickNetlist(p, boardsOf(p)[0]!.symbol), b = await build(text, "nano");
    expect(b.build.problems).toEqual([]);
    const lit = (position: number) => {
      const parts = net.parts.map((x) => (x.kind === "pot" ? { ...x, position } : x));
      const run = new LiveRun({ id: "x", program: "t", hex: b.hex!, net: { ...net, parts }, ...debugInfo(readElf(b.elf!), { "t.ino": text }), notes: [] });
      run.run(Math.round(0.5 * 16e6), false, false);
      const s = run.state("paused", 1);
      expect(s.pins["A6"]).toMatchObject({ mode: "input" });
      expect(s.pins["A6"]!.volts).toBeCloseTo(5 * position, 1);
      expect(s.notes?.join() ?? "").not.toMatch(/A6/);
      return s.parts["D1"]!.amps!;
    };
    const dim = lit(0.2), bright = lit(0.8);
    // The duty is a quarter of what analogRead gives: 0.2 and 0.8 of the time, so four times the current.
    expect(bright / dim).toBeCloseTo(4, 0);
    expect(bright).toBeGreaterThan(0.005);
  });
});

describe("through the session", () => {
  let c: SessionClient, close: () => void;
  beforeAll(async () => {
    const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
    close = () => http.close();
    c = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never);
  });
  afterAll(() => { c?.close(); close(); });

  it("a program for the Nano is one for a Nano, without anyone saying so", async () => {
    await c.call("cell.open", { id: "fixture/nano_knob" });
    const p = await c.call("code.write", { program: "nano-knob", files: { "nano-knob.ino": text } });
    expect(p).toMatchObject({ ref: "A1", code: { target: "nano" } });
    expect(p.pins.find((x) => x.pin === "A6")).toMatchObject({ net: "KNOB", parts: ["RV1.2"], verdict: "match" });
    expect((await c.call("wiring.get", {})).noRun).toBeUndefined();
    if (!can) return;
    await c.call("code.build", { program: "nano-knob" });
    await c.call("live.start", { program: "nano-knob" });
    await expect.poll(async () => (await c.call("live.state", {})).state?.parts["D1"]?.amps ?? 0, { timeout: 20_000 }).toBeGreaterThan(0.0005);
    await c.call("live.do", { do: "stop" });
  });

  it("a Pico is for wiring only: every way to run says so in words", async () => {
    await c.call("cell.open", { id: "fixture/pico_button" });
    const says = /can't run a program on Raspberry Pi Pico yet: it is here for wiring only/;
    const v = await c.call("wiring.get", {});
    expect(v.noRun).toMatch(says);
    expect(v).not.toHaveProperty("differs");
    await expect(c.call("code.write", { program: "p", ref: "A1", files: { "p.ino": "" } })).rejects.toThrow(says);
    if (!can) return;
    await c.call("code.write", { program: "p", files: { "p.ino": "void setup() {}\nvoid loop() {}\n" } });
    await c.call("code.build", { program: "p" });
    await expect(c.call("live.start", { program: "p" })).rejects.toThrow(says);
  });
});

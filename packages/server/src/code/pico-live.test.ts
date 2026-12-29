/**
 * A Raspberry Pi Pico in the live run (batch 48 item 1, D0538), on fixtures/kicad/pico_button with programs written by
 * hand (fixtures/firmware/pico): no compiler is needed.
 */
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GPIOPinState } from "rp2040js";
import { boardsOf, connectSession, type QuickNetlist, quickNetlist, type SessionClient } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { blink, image, knob, uf2 } from "../../../../fixtures/firmware/pico/programs.ts";
import { serve } from "../index.ts";
import { picoFlash } from "./live-pico-image.ts";
import { LivePico } from "./live-pico.ts";
import { pinRows, PROBE_S } from "./pins.ts";
import { ROM, romFunction } from "./live-pico-rom.ts";
import { LiveRun } from "./live-run.ts";

vi.setConfig({ testTimeout: 60_000 });
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-pico-kb-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-pico-cfg-"));
const REPO = join(import.meta.dirname, "../../../..");

const project = await importKicadSchematic("pico_button.kicad_sch", async (f) => readFileSync(join(REPO, "fixtures/kicad/pico_button", f), "utf8"));
const plain = quickNetlist(project, boardsOf(project)[0]!.symbol);
/** With a knob on GP26 between 3.3 V and ground, and a resistor on GP15. */
const withKnob = (position: number): QuickNetlist => ({
  ...plain, fixed: { ...plain.fixed, V33: 3.3, G: 0 },
  parts: [...plain.parts, { kind: "pot", ref: "RV1", a: "V33", w: "KNOB", b: "G", ohms: 10_000, position }, { kind: "R", ref: "R9", a: "DIM", b: "G", ohms: 10_000 }],
  pins: plain.pins.map((p) => (p.name === "GP26" ? { ...p, net: "KNOB" } : p.name === "GP15" ? { ...p, net: "DIM" } : p)),
  nets: [...plain.nets, "V33", "KNOB", "DIM"],
});
const start = (flash: Uint8Array, net = plain) => new LiveRun({ id: "x", program: "t", hex: "", image: { name: "t.uf2", bytes: uf2(flash) }, net, lines: [], vars: [], notes: [] });
const S = 1e9;

describe("the program file", () => {
  const good = blink();
  it("a .uf2, .elf and .bin fill the same flash", () => {
    const bin = picoFlash("a.bin", good);
    const n = good.length; // a .uf2 fills its last block
    expect(Buffer.compare(picoFlash("a.uf2", uf2(good)).subarray(0, n), bin.subarray(0, n))).toBe(0);
    const elf = new Uint8Array(84 + good.length), d = new DataView(elf.buffer);
    elf.set([0x7f, 0x45, 0x4c, 0x46, 1, 1, 1]);
    d.setUint16(18, 40, true);
    d.setUint32(28, 52, true);
    d.setUint16(42, 32, true);
    d.setUint16(44, 1, true);
    [1, 84, 0x10000000, 0x10000000, good.length, good.length].forEach((x, i) => d.setUint32(52 + 4 * i, x, true));
    elf.set(good, 84);
    expect(Buffer.compare(picoFlash("a.elf", elf), bin)).toBe(0);
    d.setUint32(68, 0xffffff, true);
    expect(() => picoFlash("a.elf", elf)).toThrow(/cut short/);
    // Many parts over the same place would be a lot of work from a small file.
    const many = (n: number) => {
      const e = new Uint8Array(52 + 32 * n + 512), v = new DataView(e.buffer);
      e.set(elf.subarray(0, 52));
      v.setUint16(44, n, true);
      for (let k = 0; k < n; k++) [1, 52 + 32 * n, 0x10000000, 0x10000000, 512, 512].forEach((x, i) => v.setUint32(52 + 32 * k + 4 * i, x, true));
      return () => picoFlash("a.elf", e);
    };
    expect(many(2)).toThrow(/lie over each other/);
    expect(many(65_000)).toThrow(/65000 parts/);
  });
  it("what a real Pico wouldn't start is refused, with the reason", () => {
    const of = (change: (d: DataView) => void) => {
      const u = uf2(good);
      change(new DataView(u.buffer));
      return () => picoFlash("a.uf2", u);
    };
    expect(of((d) => d.setUint8(40, 0x55))).toThrow(/wrong checksum/);
    expect(of((d) => d.setUint32(0, 1, true))).toThrow(/isn't a UF2 file/);
    expect(of((d) => { for (let i = 0; i < d.byteLength; i += 512) d.setUint32(i + 28, 0xe48bff59, true); })).toThrow(/Pico 2 \(RP2350\)/);
    expect(of((d) => { for (let i = 0; i < d.byteLength; i += 512) d.setUint32(i + 12, 0x20000000 + i, true); })).toThrow(/from memory \(RAM\)/);
    expect(of((d) => d.setUint32(12, 0x10ffff00, true))).toThrow(/2 MB of flash/);
    expect(() => picoFlash("a.uf2", uf2(good).subarray(0, 700))).toThrow(/cut short/);
    expect(() => picoFlash("a.hex", good)).toThrow(/isn't a Pico's program/);
  });
});

describe("the chip and its circuit", () => {
  it("blinks: half a second on, half off, at 3.3 V through the LED", () => {
    const run = start(blink());
    run.run(0.25 * S, false, false);
    const on = run.state("paused", 1);
    expect(on.pins["GP16"]).toMatchObject({ mode: "output" });
    expect(on.pins["GP16"]!.volts).toBeGreaterThan(2.9);
    expect(on.pins["GP16"]!.volts).toBeLessThan(3.3);
    expect(on.pins["GP25"]).toEqual({ mode: "output", volts: 3.3 });
    expect(on.parts["D1"]!.amps).toBeGreaterThan(0.002);
    run.run(0.75 * S, false, false);
    expect(run.state("paused", 1).parts["D1"]!.amps).toBeLessThan(1e-6);
    run.run(2.2 * S, false, false);
    const [led] = run.traces(0, 2.2, ["GP16"], 100_000), edges: number[] = [];
    led!.y.forEach((y, i) => i && (y > 1.5) !== (led!.y[i - 1]! > 1.5) && edges.push(led!.t[i]!));
    expect(edges.length).toBe(5); // up, down, up, down, up
    for (let i = 1; i < edges.length; i++) expect(edges[i]! - edges[i - 1]!).toBeCloseTo(0.5, 4);
  });

  it("reads the button on GP2 through its own pull-up, and says 'adc' over serial with the knob's value", () => {
    const run = start(knob(), withKnob(0.25));
    run.run(0.05 * S, false, false);
    expect(run.state("paused", 1)).toMatchObject({ pins: { GP2: { mode: "pullup" } }, parts: { SW1: { pressed: false } } });
    expect(run.state("paused", 1).pins["GP16"]!.volts).toBeLessThan(0.01);
    expect(run.input("SW1", { kind: "pressed", value: true })).toBe(true);
    run.run(0.1 * S, false, false);
    expect(run.state("paused", 1).pins["GP16"]!.volts).toBeGreaterThan(2.9);
    run.input("SW1", { kind: "pressed", value: false });
    run.run(0.3 * S, false, false);
    const s = run.state("paused", 1);
    expect(s.pins["GP16"]!.volts).toBeLessThan(0.01);
    const v = s.nets["KNOB"]!, said = Number(/^adc (\d{4})$/.exec(s.serial.at(-1)!.text)![1]);
    expect(Math.abs(said - (4096 * v) / 3.3)).toBeLessThan(3);
    expect([v / 3.3, 1 - v / 3.3].some((x) => Math.abs(x - 0.25) < 0.01)).toBe(true);
    // The PWM on GP15 follows it.
    expect(s.pins["GP15"]!.duty).toBeCloseTo(v / 3.3, 1);
    expect(s.notes.join()).not.toMatch(/isn't connected/);
    run.input("RV1", { kind: "position", value: 0.5 });
    run.run(0.6 * S, false, false);
    expect(Number(run.state("paused", 1).serial.at(-1)!.text.slice(4))).toBeCloseTo(2047, -1);
  });

  it("goes back in time, and the same run comes again to the bit", () => {
    const run = start(knob(), withKnob(0.3));
    run.run(0.2 * S, false, false);
    run.input("SW1", { kind: "pressed", value: true });
    run.input("RV1", { kind: "position", value: 0.7 });
    run.run(0.61 * S, false, false);
    const end = run.emu.cycles, look = () => ({ ...run.state("paused", 1), reached: 0 }), v = run.emu.quick.v.slice(), was = look(), ram = run.emu.memory.slice();
    run.goTo(0.31 * S);
    expect(run.t).toBeCloseTo(0.31, 3);
    expect(look().serial.length).toBeLessThan(was.serial.length);
    run.run(0.42 * S, false, false); // in other slices than before
    run.run(0.505 * S, false, false);
    run.goTo(end);
    expect(run.emu.cycles).toBe(end);
    expect(run.emu.quick.v).toEqual(v);
    expect(Buffer.compare(run.emu.memory, ram)).toBe(0);
    expect(look()).toEqual(was);
  });

  it("a PIO state machine drives a pin by its own clock, also after going back", () => {
    // SET pins, 1 [1]; SET pins, 0 [1]: four clocks a period, each 65 000 of the 6.5 MHz the chip starts on: 40 ms.
    const run = start(image((t) => {
      const put = (a: number, v: number) => t.ldc(0, a).ldc(1, v >>> 0).str(1, 0), PIO = 0x50200000;
      t.label("start");
      put(0x4000c000 + 0x3000, (1 << 10) | (1 << 5) | (1 << 8)); // PIO0, IO and pads out of reset
      put(0x40014000 + 8 * 16 + 4, 6); // GP16: PIO0
      put(PIO + 0x48, 0xe101);
      put(PIO + 0x4c, 0xe100);
      put(PIO + 0xc8, 65_000 << 16);
      put(PIO + 0xcc, 1 << 12);
      put(PIO + 0xdc, (1 << 26) | (16 << 5));
      put(PIO + 0xd8, 0xe081); // SET pindirs, 1
      put(PIO, 1);
      t.label("on").wfi().b("on");
    }));
    run.run(0.21 * S, false, false);
    const [led] = run.traces(0, 0.21, ["GP16"], 100_000), rises: number[] = [];
    led!.y.forEach((y, i) => i && y > 1.5 && led!.y[i - 1]! < 1.5 && rises.push(led!.t[i]!));
    expect(rises.length).toBeGreaterThanOrEqual(5);
    for (let i = 1; i < rises.length; i++) expect(rises[i]! - rises[i - 1]!).toBeCloseTo(0.04, 4);
    const v = run.emu.quick.v.slice(), end = run.emu.cycles;
    run.goTo(0.05 * S);
    run.goTo(end);
    expect(run.emu.quick.v).toEqual(v);
  });

  it("skipping the passes of an idle loop changes nothing: memory, circuit, clock", () => {
    // PWM on GP16 beside a loop that writes to memory and puts it back, at 125 MHz (8 ns a cycle).
    const flash = image((t) => {
      const put = (a: number, v: number) => t.ldc(0, a).ldc(1, v >>> 0).str(1, 0);
      t.label("start");
      put(0x4000c000 + 0x3000, (1 << 14) | (1 << 5) | (1 << 8)); // PWM, IO and pads out of reset
      put(0x40014000 + 8 * 16 + 4, 4); // GP16: PWM 0 A
      put(0x40050000 + 0x10, 999); // TOP: 6.5 kHz, by the clock it starts on
      put(0x40050000 + 0x0c, 345); // compare
      put(0x40050000, 1);
      t.ldc(4, 0x20000100).ldc(5, 77);
      t.label("on").movs(0, 1).str(0, 4).ldr(6, 4).movs(0, 0).str(0, 4).b("on");
    });
    const go = (skipIdle: boolean, step: number) => {
      const run = start(flash), chip = run.emu as LivePico, edges: [number, boolean][] = [];
      chip.chip.gpio[16]!.addListener((s) => edges.push([chip.cycles, s === GPIOPinState.High]));
      chip.skipIdle = skipIdle;
      chip.chip.clkSys = 125e6;
      for (let t = step; t < 0.02 * S; t += step) chip.runTo(t, 0, false);
      chip.runTo(0.02 * S, 0, false);
      return { t: chip.cycles, pc: chip.chip.core.PC, cycles: chip.chip.core.cycles, ram: Buffer.from(chip.memory).toString("base64"), v: [...run.emu.quick.v], duty: [...chip.side.up], edges };
    };
    const slow = go(false, 1e6);
    expect(slow.duty.some((x) => x > 0.001)).toBe(true);
    expect(slow.edges.length).toBeGreaterThan(200); // up and down for 20 ms
    expect(go(true, 1e6)).toEqual(slow);
    expect(go(true, 3.7e6 + 1)).toEqual(slow);
  });

  it("a program that stops itself stands still, and the run says so", () => {
    const run = start(image((t) => t.label("start").movs(0, 1).bkpt(0)));
    run.run(0.01 * S, false, false);
    expect(run.t).toBeGreaterThanOrEqual(0.01);
    expect(run.state("paused", 1).notes.join()).toMatch(/stopped itself \(a breakpoint instruction/);
    const lost = start(image((t) => t.label("start").ldc(0, 0x30000000).ldr(1, 0).label("on").b("on")));
    lost.run(0.001 * S, false, false);
    expect(lost.state("paused", 1).notes.join()).toMatch(/memory address that doesn't exist/);
  });

  describe("what isn't simulated ends with a message, never a run that hangs (review of b46ff4a35)", () => {
    const DMA = 0x50000000, MS = 0x100;
    /** The notes after 10 ms, which must be reached. */
    const after = (write: (t: Parameters<Parameters<typeof image>[0]>[0], put: (a: number, v: number) => void) => void) => {
      const run = start(image((t) => {
        t.label("start");
        write(t, (a, v) => t.ldc(0, a).ldc(1, v >>> 0).str(1, 0));
        t.label("on").b("on");
      }));
      run.run(0.01 * S, false, false);
      expect(run.t).toBeGreaterThanOrEqual(0.01);
      return run.state("paused", 1).notes.join("\n");
    };
    it("a watchdog that runs out, and a restart", () => {
      expect(after((_, put) => { put(0x40058004, 200); put(0x40058000, 1 << 30); })).toMatch(/watchdog ran out/);
      expect(after((_, put) => put(0xe000ed0c, 0x05fa0004))).toMatch(/restarted the chip/);
    });
    it("DMA channels that start each other for ever, and a timer of no length", () => {
      const chained = after((_, put) => {
        put(0x4000c000 + 0x3000, 1 << 2);
        for (const [n, to] of [[0, 1], [1, 0]] as const) {
          put(DMA + 0x40 * n, 0x20000000);
          put(DMA + 0x40 * n + 4, 0x20000100);
          put(DMA + 0x40 * n + 8, 1);
          put(DMA + 0x40 * n + 0x10, (0x3f << 15) | (to << 11) | (2 << 2) | 1); // no pacing, chained, words
        }
        put(DMA + 0x430, 1);
      });
      expect(chained).toMatch(/more than 3 million things in one moment/);
      // One long transfer isn't that: all of the flash, byte by byte, as for a checksum.
      const long = after((t, put) => {
        put(0x4000c000 + 0x3000, 1 << 2);
        put(DMA, 0x10000000);
        put(DMA + 4, 0x20000100);
        put(DMA + 8, 2 << 20);
        put(DMA + 0x0c, (0x3f << 15) | (1 << 4) | 1); // no pacing, reading on, bytes
        t.ldc(0, DMA + 8).ldr(1, 0).ldc(0, 0x20000200).str(1, 0);
      });
      expect(long).not.toMatch(/stands still/);
      after((_, put) => {
        put(0x4000c000 + 0x3000, (1 << 14) | (1 << 5));
        put(0x40050000 + 0x10, 0);
        put(0x40050000, 3); // phase-correct, on
      });
    });
    it("the second core, by its reset or by its mailbox", () => {
      expect(after((_, put) => put(0x40010004 + 0x2000, 1 << 16))).toMatch(/second core.*stands still/);
      expect(after((_, put) => put(0xd0000054, 0))).toMatch(/second core.*stands still/);
    });
    it("a fill longer than the memory; writes to the flash change nothing; the flash cache's settings are there", () => {
      const said: string[] = [], r = new Uint32Array(16), bytes = new DataView(ROM.buffer);
      r.set([0x20000000, 0, 0xffffffff]);
      for (let a = MS; a < MS + 0x40; a += 4) romFunction(a)?.({ r, read8: () => 0, read16: (x) => bytes.getUint16(x & 0x3ffe, true), read32: () => 0, write8: () => undefined, write32: () => undefined, halt: (w) => said.push(w) });
      expect(said.join()).toMatch(/4294967295 bytes at once/);
      const flash = after((_, put) => put(0x10000200, 0));
      expect(flash).toMatch(/flash or boot memory/);
      const cache = after((t) => t.ldc(0, 0x14000000).ldr(1, 0));
      expect(cache).toMatch(/flash cache's settings/);
      expect(cache).not.toMatch(/hard fault/);
    });
  });

  it("the pin check knows inputs, and claims no more of a loaded program than its first moments showed", () => {
    const run = start(knob(), withKnob(0.5)), seen = run.probe(PROBE_S);
    expect(seen.find((x) => x.pin === "GP2")!.uses).toContain("input");
    const net = withKnob(0.5), rows = pinRows(new Map(), { ...net, pins: net.pins.map((p) => (p.name === "GP5" ? { ...p, net: "V33" } : p)) }, () => ["R1.1"], seen, true);
    expect(rows.find((r) => r.pin === "GP2")).toMatchObject({ use: "input", verdict: "match" });
    expect(rows.find((r) => r.pin === "GP5")!.why).toBe("The schematic wires GP5 to R1.1, and the program wasn't seen to use it in its first 0.3 s.");
  });

  it("5 V on a pin is said: a Pico's takes 3.8 V at most", () => {
    const net = withKnob(0.5);
    const run = start(blink(), { ...net, fixed: { ...net.fixed, V33: 5 }, parts: net.parts.map((p) => (p.ref === "RV1" ? { ...p, position: 0.01 } : p)).concat({ kind: "R", ref: "R8", a: "V33", b: "KNOB", ohms: 10 }) });
    run.run(0.05 * S, false, false);
    expect(run.state("paused", 1).parts["A1"]!.warning).toMatch(/GP26: 5\.0 V, more than the 3\.8 V/);
  });
});

describe("the boot ROM's stand-in", () => {
  const bytes = new DataView(ROM.buffer), f32 = (x: number) => new Uint32Array(new Float32Array([x]).buffer)[0]!, back = (r: number) => new Float32Array(new Uint32Array([r]).buffer)[0]!;
  const mem = new Uint8Array(64);
  const call = (pc: number, ...args: number[]) => {
    const r = new Uint32Array(16);
    let why = "";
    r.set(args);
    romFunction(pc & ~1)!({
      r, read8: (a) => mem[a]!, read16: (a) => bytes.getUint16(a, true), read32: (a) => bytes.getUint32(a, true),
      write8: (a, v) => void (mem[a] = v), write32: () => undefined, halt: (w) => (why = w),
    });
    return { r, why };
  };
  /** As a program does it: the table's address at 0x14 or 0x16, the look-up function's at 0x18. */
  const find = (table: number, code: string) => call(bytes.getUint16(0x18, true), bytes.getUint16(table, true), code.charCodeAt(0) | (code.charCodeAt(1) << 8)).r[0]!;
  const maths = (offset: number, double = false) => bytes.getUint32(find(0x16, double ? "SD" : "SF") + offset, true);

  it("begins as the datasheet has it, and functions are found by their letters", () => {
    expect([bytes.getUint8(0x10), bytes.getUint8(0x11), bytes.getUint8(0x12)]).toEqual([0x4d, 0x75, 1]);
    expect(find(0x14, "ZZ")).toBe(0);
    expect(call(find(0x14, "P3"), 0xf0f0_0001).r[0]).toBe(9);
    expect(call(find(0x14, "R3"), 1).r[0]).toBe(0x80000000);
    expect(call(find(0x14, "L3"), 0x00010000).r[0]).toBe(15);
    expect(call(find(0x14, "T3"), 0x00010000).r[0]).toBe(16);
    expect(call(find(0x14, "MS"), 8, 7, 3).r[0]).toBe(8);
    expect([...mem.slice(7, 12)]).toEqual([0, 7, 7, 7, 0]);
    expect(call(find(0x14, "UB")).why).toMatch(/BOOTSEL/);
  });
  it("floating point, single and double", () => {
    const f = (o: number, ...a: number[]) => call(maths(o), ...a).r[0]!;
    expect(back(f(0x00, f32(1.5), f32(2.25)))).toBe(3.75);
    expect(back(f(0x0c, f32(1), f32(3)))).toBe(Math.fround(1 / 3));
    expect(back(f(0x18, f32(-1)))).toBe(-Infinity);
    expect(f(0x1c, f32(-1.5)) | 0).toBe(-2); // towards minus infinity
    expect(f(0x24, f32(-5))).toBe(0);
    expect(f(0x24, f32(1e20))).toBe(0xffffffff);
    expect(f(0x20, f32(0.5), 16)).toBe(0x8000);
    expect(back(f(0x30, 0x8000, 16))).toBe(0.5);
    expect(f(0x54, f32(1), f32(2)) | 0).toBe(-1);
    // 2^60 + 2^36 + 1 lies just above halfway between two floats: rounded once, it goes up.
    const n = (1n << 60n) + (1n << 36n) + 1n;
    expect(BigInt(back(f(0x5c, Number(n & 0xffffffffn), Number(n >> 32n))))).toBe((1n << 60n) + (1n << 37n));
    const d = (x: number) => [...new Uint32Array(new Float64Array([x]).buffer)], ofD = (r: Uint32Array) => new Float64Array(new Uint32Array([r[0]!, r[1]!]).buffer)[0]!;
    expect(ofD(call(maths(0x08, true), ...d(1.1), ...d(3)).r)).toBe(1.1 * 3);
    expect(ofD(call(maths(0x7c), f32(0.1)).r)).toBe(Math.fround(0.1));
    expect(back(call(maths(0x7c, true), ...d(0.1)).r[0]!)).toBe(Math.fround(0.1));
  });
});

it("the look at a program after its build ends by the clock on the wall too, with the pins seen till then", () => {
  const t = performance.now(), seen = start(blink()).probe(1e6, 300);
  expect(performance.now() - t).toBeLessThan(10_000);
  expect(seen.find((p) => p.pin === "GP16")?.uses).toContain("output");
});

describe("through the session", () => {
  let c: SessionClient, close: () => void;
  beforeAll(async () => {
    const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
    close = () => http.close();
    c = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never);
    await c.call("cell.open", { id: "fixture/pico_button" });
  });
  afterAll(() => { c?.close(); close(); });
  const data = (b: Uint8Array) => Buffer.from(b).toString("base64");

  it("a program built elsewhere is loaded, compared with the schematic, and plays; the button works it", async () => {
    expect((await c.call("wiring.get", {})).noRun).toBeUndefined();
    const p = await c.call("code.load", { program: "knob", file: "knob.uf2", data: data(uf2(knob())), title: "Button and knob", why: "a test" });
    expect(p).toMatchObject({ name: "knob", ref: "A1", buildState: "current", files: ["about.md"], code: { schemaVersion: 3, target: "pico", title: "Button and knob", build: { image: "build/knob.uf2" } }, built: { what: "build", why: "Loaded knob.uf2: a test", by: { id: "Ben" } } });
    const pin = (n: string) => p.pins.find((x) => x.pin === n);
    expect(pin("GP2")).toMatchObject({ use: "input", net: "BUTTON", verdict: "match" });
    expect(pin("GP16")).toMatchObject({ use: "output", net: "LED", verdict: "match" });
    expect(pin("GP26")).toMatchObject({ use: "analog-in", verdict: "check", why: expect.stringMatching(/nothing is wired to it/) });
    await c.call("live.start", { program: "knob" });
    await c.call("live.input", { ref: "SW1", input: { kind: "pressed", value: true } });
    await expect.poll(async () => (await c.call("live.state", {})).state?.parts["D1"]?.amps ?? 0, { timeout: 20_000 }).toBeGreaterThan(0.002);
    await expect(c.call("live.do", { do: "step" })).rejects.toThrow(/source lines aren't known/);
    await expect(c.call("live.detail", { from: 0, to: 0.001 })).rejects.toThrow(/quick circuit only/);
    await c.call("live.do", { do: "pause" });
    const back = await c.call("live.do", { do: "seek", t: 0 });
    expect(back.pins["GP16"]!.volts).toBeLessThan(0.01);
    await c.call("live.do", { do: "stop" });
  });

  it("a code.json of version 1 is read as it is, and becomes version 3 when it is next written", async () => {
    await c.call("cell.open", { id: "fixture/nano_knob" });
    await c.call("code.write", { program: "older", files: { "older.ino": "void setup() {}\nvoid loop() {}\n" } });
    const kb = process.env.ZHINU_KB!, path = join(kb, (readdirSync(kb, { recursive: true }) as string[]).find((f) => f.endsWith(join("older", "code.json")))!);
    const now = JSON.parse(readFileSync(path, "utf8")) as object;
    expect(now).toMatchObject({ schemaVersion: 3, target: "nano" });
    writeFileSync(path, JSON.stringify({ ...now, schemaVersion: 1 }));
    expect((await c.call("code.list", {})).programs.find((p) => p.name === "older")).toMatchObject({ code: { target: "nano", title: "older" } });
    expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({ schemaVersion: 1 });
    await c.call("code.write", { program: "older", title: "Newer" });
    expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({ schemaVersion: 3, title: "Newer" });
    await c.call("cell.open", { id: "fixture/pico_button" });
  });

  it("from a file of this computer, and what can't be is said in words", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "zhinu-pico-file-")), "blink.uf2");
    writeFileSync(path, uf2(blink()));
    expect(await c.call("code.load", { program: "blink", path })).toMatchObject({ buildState: "current", code: { title: "blink" } });
    await expect(c.call("code.load", { program: "x", path: "blink.uf2" })).rejects.toThrow(/give its whole path/);
    await expect(c.call("code.load", { program: "x", file: "../x.uf2", data: "" })).rejects.toThrow(/plain name/);
    await expect(c.call("code.load", { program: "x", file: "x.uf2", data: data(new Uint8Array(512)) })).rejects.toThrow(/isn't a UF2 file/);
    await expect(c.call("code.build", { program: "blink" })).rejects.toThrow(/built elsewhere, and its source isn't here/);
    // Its record is as it was, and it still plays; then it gets a sketch, which is what is built from then on.
    const kept = (await c.call("code.list", {})).programs.find((p) => p.name === "blink")!;
    expect(kept).toMatchObject({ files: ["about.md"], buildState: "current", code: { main: "about.md", build: { ok: true, image: "build/blink.uf2" } } });
    const grown = await c.call("code.write", { program: "blink", files: { "b2.ino": "void setup() { pinMode(16, OUTPUT); }\nvoid loop() {}\n" }, baseHash: kept.sourceHash });
    expect(grown).toMatchObject({ files: ["about.md", "b2.ino"], buildState: "old", code: { main: "b2.ino" } });
    await expect(c.call("code.load", { program: "blink", path })).rejects.toThrow(/has its own source/);
    await c.call("code.write", { program: "own", files: { "own.ino": "void setup() { pinMode(16, OUTPUT); }\nvoid loop() { int on = digitalRead(2); digitalWrite(LED_BUILTIN, on); }\n" } });
    const own = (await c.call("code.list", {})).programs.find((p) => p.name === "own")!;
    expect(own).toMatchObject({ buildState: "none", code: { target: "pico" } });
    expect(own.pins.map((x) => [x.pin, x.verdict])).toEqual([["GP2", "match"], ["GP16", "match"], ["GP25", "match"]]);
    // Where the compiler isn't there, that is what it says; with it, to build first.
    const { noBuild } = await c.call("code.list", {});
    await expect(c.call("live.start", { program: "own" })).rejects.toThrow(`own isn't built yet${noBuild ? `. ${noBuild}` : ": build it first"}`);
    await expect(c.call("code.load", { program: "own", path })).rejects.toThrow(/has its own source/);
    await c.call("cell.open", { id: "fixture/knob_dimmer" });
    await expect(c.call("code.load", { program: "x", path })).rejects.toThrow(/no Raspberry Pi Pico in the open schematic/);
  });
});

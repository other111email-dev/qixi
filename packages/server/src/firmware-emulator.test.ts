/**
 * The emulator half of firmware (D0526) by itself, against a circuit made here: what the code does is a few words of
 * machine code, and what should come of it is worked out from the ATmega328P's datasheet.
 */
import { describe, expect, it } from "vitest";
import { firmwareSubckt } from "@zhinu/core";
import { type Circuit, Ended, FirmwareEmulator } from "./sim/firmware-emulator.ts";

const { layout } = firmwareSubckt("t", [{ role: "pb5", name: "D13" }, { role: "pd1", name: "D1" }, { role: "pc0", name: "A0" }], { avcc: false, aref: false }, "test");
const pin = (name: string) => layout.pins.find((p) => p.name === name)!;

/** Load a constant into r16..r31; store and load a register at a data address. */
const ldi = (d: number, k: number) => 0xe000 | ((k & 0xf0) << 4) | ((d - 16) << 4) | (k & 0xf);
const sts = (a: number, d: number) => [0x9200 | (d << 4), a];
const put = (a: number, k: number) => [ldi(16, k), ...sts(a, 16)];
const HERE = 0xcfff; // rjmp .-2
const NOP = 0;

/** Run words for `cycles` in a circuit whose A0 is at `volts` of a 5 V supply. */
function run(words: number[], cycles: number, volts = 0) {
  const flash = new Uint8Array(32768).fill(0xff);
  words.forEach((w, i) => flash.set([w & 255, w >> 8], 2 * i));
  const inputs = new Uint8Array(layout.inputs);
  const seen: { at: number; s: Uint8Array }[] = [];
  let at = 0, held = 0, sampled = 0;
  const circuit: Circuit = {
    start: 0,
    advance(signals, n) {
      seen.push({ at, s: signals.slice() });
      at += n;
      if (at >= cycles) throw new Ended();
      if (signals[layout.adc.channels[0]!.signal]) [held, sampled] = [volts, at];
      let code = 0;
      for (let i = 0; i < 10; i++) code |= signals[layout.adc.bits + i]! << i;
      inputs[layout.adc.compare] = 1024 * held >= 5 * code ? 1 : 0;
      return inputs;
    },
  };
  const chip = new FirmwareEmulator(flash, layout, circuit, inputs);
  try {
    chip.run(1e9);
  } catch (e) {
    if (!(e instanceof Ended)) throw e;
  }
  /** A signal at a cycle. */
  const when = (signal: number, cycle: number) => seen.findLast((x) => x.at <= cycle)!.s[signal];
  return { chip, result: chip.result(), when, sampled };
}

describe("the serial port", () => {
  // UBRR0 = 1, transmitter on: a bit is 2 · 16 = 32 clocks, a character (8N1) 320.
  const on = [...put(0xc4, 1), ...put(0xc1, 0x08)];
  it("takes one byte to send and one to wait; more are dropped, and it says so", () => {
    const { result, when } = run([...on, ...put(0xc6, 0x55), ...put(0xc6, 0x0f), ...put(0xc6, 0x41), ...put(0xc6, 0x42), HERE], 20_000);
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]!.text).toBe("U\u000f");
    expect(result.notes.join()).toMatch(/buffer was full/);
    // On D1, the second straight after the first: start bit, eight bits from the lowest, stop bit.
    const start = 9; // the first byte's STS begins at clock 9: twice LDI (1) and STS (2), then LDI
    const bits = (n: number) => Array.from({ length: 10 }, (_, i) => when(pin("D1").high, start + 320 * n + 32 * i + 16));
    expect(bits(0)).toEqual([0, 1, 0, 1, 0, 1, 0, 1, 0, 1]);
    expect(bits(1)).toEqual([0, 1, 1, 1, 1, 0, 0, 0, 0, 1]);
  });
  it("a flood sends no more than the line carries, and costs no more", () => {
    const t0 = Date.now();
    const cycles = 1_600_000;
    // The slowest line (UBRR0 = 4095, a character is 655 360 clocks) and a store every 4 clocks: once 400 000 waiting events.
    const { result } = run([...put(0xc5, 0x0f), ...put(0xc4, 0xff), ...put(0xc1, 0x08), ...sts(0xc6, 16), 0xcffd], cycles);
    const sent = result.lines.reduce((a, l) => a + l.text.length, 0);
    expect(sent).toBeGreaterThanOrEqual(2);
    expect(sent).toBeLessThanOrEqual(Math.floor(cycles / 655_360) + 2);
    expect(Date.now() - t0).toBeLessThan(20_000);
  });
  it("sends nothing while its transmitter is off", () => {
    expect(run([...put(0xc6, 0x55), HERE], 10_000).result.lines).toEqual([]);
  });
});

describe("the ADC", () => {
  it("gives 1024 · V / Vref, cut to a whole number from 0 to 1023, at the datasheet's moments", () => {
    // AVCC as reference, channel 0, divider 128, started with the ADC's first enable: 25 ADC clocks, sampled at 13.5.
    const code = [...put(0x7c, 0x40), ...put(0x7a, 0xc7), HERE];
    for (const v of [-0.3, 0, 0.0048, 0.0049, 1.2549, 2.5, 4.99, 4.9952, 5, 5.4]) {
      const { chip, sampled } = run(code, 6000, v);
      const n = chip.cpu.data[0x78]! | (chip.cpu.data[0x79]! << 8);
      expect(n, `${v} V`).toBe(Math.max(0, Math.min(1023, Math.floor((1024 * v) / 5))));
      expect(chip.cpu.data[0x7a]! & 0x40).toBe(0);
      expect(Math.abs(sampled - 13.5 * 128)).toBeLessThan(10);
    }
    // The code waits for ADSC to go off, then sets D13: done 25 ADC clocks after the start, itself a few clocks in.
    const { when } = run([...put(0x24, 0x20), ...put(0x7c, 0x40), ...put(0x7a, 0xc7), 0x9110, 0x7a, 0xfd16, 0xcffc, ...put(0x25, 0x20), HERE], 9000, 2);
    expect([when(pin("D13").high, 25 * 128), when(pin("D13").high, 25 * 128 + 30)]).toEqual([0, 1]);
  });
});

describe("a reset by the watchdog", () => {
  it("lets go of the pins and stops the serial port, as every I/O register goes back to its first value", () => {
    // If MCUSR says the watchdog did it (WDRF, bit 3): stay here. Else D13 high, the port on, the watchdog at 16 ms.
    const words = [0x9120, 0x54, 0xfd23, HERE, ...put(0x24, 0x20), ...put(0x25, 0x20), ...put(0xc1, 0x08), ldi(16, 0x18), ldi(17, 0x08), ...sts(0x60, 16), ...sts(0x60, 17), HERE, NOP];
    const { chip, when, result } = run(words, 400_000);
    const at = 16e6 * 0.016;
    expect([when(pin("D13").high, at - 5000), when(pin("D1").high, at - 5000)]).toEqual([1, 1]);
    expect([when(pin("D13").high, at + 5000), when(pin("D1").high, at + 5000)]).toEqual([0, 0]);
    expect(chip.cpu.data[0x54]! & 8).toBe(8);
    expect(chip.cpu.data[0xc0]).toBe(0x20);
    expect(result.notes.join()).toMatch(/watchdog reset/);
  });
});

it("says so when the code goes to sleep", () => {
  expect(run([...put(0x53, 0x01), 0x9588, HERE], 5000).result.notes.join()).toMatch(/sleep/);
});

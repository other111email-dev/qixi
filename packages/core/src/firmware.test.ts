/** Firmware on a part (D0526): the .hex reader (hostile files too), which parts run it, and the circuit written for them. */
import { describe, expect, it } from "vitest";
import { FLASH_BYTES, firmwareNameOk, firmwarePins, firmwareSpeed, HEX_MAX_BYTES, parseIntelHex, readFirmwareJson, serialText, SERIAL_LINE_SHOWN, shortLine } from "./firmware.ts";

const rec = (b: number[]) => `:${[...b, -b.reduce((a, x) => a + x, 0) & 255].map((x) => x.toString(16).padStart(2, "0").toUpperCase()).join("")}`;
const END = ":00000001FF";
const hex = (...r: number[][]) => [...r.map(rec), END].join("\r\n");

describe("Intel HEX", () => {
  it("reads data records, either line end, and leaves the rest erased", () => {
    const h = parseIntelHex(hex([2, 0, 0, 0, 0x0c, 0x94], [1, 0x01, 0x00, 0, 0x55]));
    expect([h.flash[0], h.flash[1], h.flash[2], h.flash[256]]).toEqual([0x0c, 0x94, 0xff, 0x55]);
    expect(h).toMatchObject({ bytes: 3, from: 0, to: 257 });
    expect(h.flash).toHaveLength(FLASH_BYTES);
  });
  it("follows address bases inside the flash, and ignores start addresses", () => {
    expect(parseIntelHex(hex([2, 0, 0, 2, 0x01, 0x00], [1, 0, 0, 0, 7], [4, 0, 0, 3, 0, 0, 0x70, 0])).flash[0x1000]).toBe(7);
    expect(parseIntelHex(hex([2, 0, 0, 4, 0, 0], [1, 0, 5, 0, 7])).flash[5]).toBe(7);
  });
  it.each([
    ["a sketch", "void setup() {}\n", /isn't an Intel HEX record.*Export Compiled Binary/],
    ["a wrong checksum", ":0100000055AB\n" + END, /checksum/],
    ["a wrong length", rec([3, 0, 0, 0, 1, 2]) + "\n" + END, /says 3 data bytes and has 2/],
    ["another chip's address", hex([1, 0x80, 0, 0, 1]), /past an ATmega328P's 32 KB/],
    ["a far address base", hex([2, 0, 0, 4, 0xff, 0xff], [1, 0xff, 0xff, 0, 1]), /past an ATmega328P/],
    ["a record over the end", hex([2, 0x7f, 0xff, 0, 1, 2]), /past an ATmega328P/],
    ["two records for one address", hex([1, 0, 0, 0, 1], [1, 0, 0, 0, 2]), /again/],
    ["no end record", rec([1, 0, 0, 0, 1]), /cut short/],
    ["something after the end", `${rec([1, 0, 0, 0, 1])}\n${END}\n${rec([1, 0, 1, 0, 1])}`, /after the end record/],
    ["no code", END, /no code/],
    ["nothing", "", /no end record/],
    ["an unknown record", hex([0, 0, 0, 9]), /record type 9/],
    ["too much text", ":".padEnd(HEX_MAX_BYTES + 1, "0"), /KB of text/],
  ])("refuses %s", (_n, text, why) => expect(() => parseIntelHex(text)).toThrow(why));
  it("takes plain file names only", () => {
    expect(["blink.hex", "a-1_b.ino.hex", "X.HEX"].map(firmwareNameOk)).toEqual([true, true, true]);
    expect(["../a.hex", "a/b.hex", "a\\b.hex", ".hex", "a.hex.exe", "a b.hex", "", "a..hex"].map(firmwareNameOk)).toEqual(new Array(8).fill(false));
  });
});

describe("which parts run firmware", () => {
  const chip = [["7", "VCC"], ["8", "GND"], ["22", "GND"], ["20", "AVCC"], ["21", "AREF"], ["9", "XTAL1/PB6"], ["1", "~{RESET}/PC6"], ...[2, 3, 4, 5, 6, 11, 12, 13].map((n, i) => [String(n), `PD${i}`]), ...[14, 15, 16, 17, 18, 19].map((n, i) => [String(n), `PB${i}`]), ...[23, 24, 25, 26, 27, 28].map((n, i) => [String(n), `PC${i}`])].map(([number, name]) => ({ number: number!, name: name! }));
  it("an ATmega328P by its name and pin names", () => {
    const f = firmwarePins(["ATmega328P-PU"], chip)!;
    expect(f.chip).toBe("atmega328p");
    expect(f.roles.get("gnd")).toEqual(["8", "22"]);
    expect(f.roles.get("pd5")).toEqual(["11"]);
  });
  it("nothing else: another chip, or a name without the pins", () => {
    expect(firmwarePins(["ATmega2560"], chip)).toBeUndefined();
    expect(firmwarePins(["ATmega328PB"], chip)).toBeUndefined();
    expect(firmwarePins(["ATmega328P"], chip.slice(5))).toBeUndefined();
    expect(firmwarePins([undefined, "10k"], chip)).toBeUndefined();
  });
});

describe("an Uno by its name", () => {
  const uno = [...Array.from({ length: 14 }, (_, i) => `D${i}`), ...Array.from({ length: 6 }, (_, i) => `A${i}`), "+5V", "GND"].map((name, i) => ({ number: String(i + 1), name }));
  it("an R2 or R3, not the newer boards with another chip on the same pins", () => {
    for (const n of ["Arduino_UNO_R3", "Arduino_UNO_R2", "Arduino Uno 5V"]) expect(firmwarePins([n], uno)?.chip, n).toBe("uno");
    for (const n of ["Arduino_UNO_R4_WiFi", "Arduino_UNO_R4", "Arduino Uno WiFi Rev2", "Arduino Uno Q"]) expect(firmwarePins([n], uno), n).toBeUndefined();
  });
});

describe("a run's firmware.json", () => {
  const part = { ref: "A1", file: "a.hex", hash: "x", analysis: 0, lines: [{ t: 0.001, text: "hi" }], simulated: 0.01, cycles: 160_000, exchanges: 3, notes: [] };
  const run = { firmwareSchemaVersion: 1, parts: [part], warnings: [], seconds: 2 };
  it("is read as it was written, and nothing else is", () => {
    expect(readFirmwareJson(JSON.stringify(run))).toEqual(run);
    const bad: unknown[] = [null, 7, [], { ...run, firmwareSchemaVersion: 2 }, { ...run, parts: undefined }, { ...run, parts: [null] }, { ...run, seconds: "2" }, { ...run, warnings: [{}] },
      { ...run, parts: [{ ...part, lines: undefined }] }, { ...run, parts: [{ ...part, lines: [{ t: 1, text: {} }] }] }, { ...run, parts: [{ ...part, notes: "x" }] }];
    for (const b of bad) expect(readFirmwareJson(JSON.stringify(b)), JSON.stringify(b)).toBeUndefined();
    expect(readFirmwareJson("{")).toBeUndefined();
  });
  it("a line without an end is cut where it is shown", () => {
    expect(shortLine("short")).toBe("short");
    expect(shortLine("x".repeat(1_000_000)).length).toBeLessThan(SERIAL_LINE_SHOWN + 40);
    expect(shortLine("x".repeat(1_000_000))).toContain("(1000000 characters)");
  });
});

describe("words", () => {
  it("gives each line its time and says how slow it was", () => {
    expect(serialText({ lines: [{ t: 0.0101, text: "A0=257" }] })).toBe("   10.100 ms  A0=257");
    expect(firmwareSpeed(5.8, 0.013)).toBe("5.8 s for 13 ms simulated: about 450 times slower than the real board");
  });
});

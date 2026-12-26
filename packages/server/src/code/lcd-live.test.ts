/**
 * A 16×2 character display in a live run (D0542): a real program writes to an HD44780's pins, and what is on the glass is
 * in the run's state as text and as dots, also after going back in time.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { boardsOf, deviceOf, displayAsText, FIRMWARE_CLOCK_HZ as HZ, LCD_NUMBERS, LcdChip, lcdShape, quickNetlist, type QuickNetlist } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";
import { LiveRun } from "./live-run.ts";

const REPO = join(import.meta.dirname, "../../../..");
const circuit = async (name: string): Promise<QuickNetlist> => {
  const p = await importKicadSchematic(`${name}.kicad_sch`, async (f) => readFileSync(join(REPO, "fixtures/kicad", name, f), "utf8"));
  return quickNetlist(p, boardsOf(p)[0]!.symbol);
};
const start = (net: QuickNetlist, sketch = "lcd") => {
  const run = new LiveRun({ id: "t", program: "t", hex: readFileSync(join(REPO, "fixtures/firmware", `${sketch}.hex`), "utf8"), net, lines: [], vars: [], notes: [] });
  return { run, to: (t: number) => run.run(t * HZ, false, false), look: () => run.state("paused", 1).parts["DS1"]!.device! };
};
/** Is a dot of the glass dark? */
const dot = (dots: string, x: number, y: number) => ((parseInt(dots.slice((y * 10 + (x >> 3)) * 2, (y * 10 + (x >> 3)) * 2 + 2), 16) >> (7 - (x & 7))) & 1) === 1;
/** The display's own pins changed: `undefined` takes the wire away. */
const wired = (net: QuickNetlist, pins: Record<string, string | undefined>): QuickNetlist => ({
  ...net, parts: net.parts.map((p) => (p.kind === "device" ? { ...p, pins: Object.fromEntries(Object.entries({ ...p.pins, ...pins }).filter((x): x is [string, string] => x[1] !== undefined)) } : p)),
});

describe("a 16x2 display on an Uno", () => {
  it("shows what the program writes, its own character too", async () => {
    const net = await circuit("uno_lcd"), r = start(net);
    expect(net.notes.join("\n")).not.toMatch(/left out/);
    expect(r.look()).toMatchObject({ model: "LCD1602", why: "The program hasn't written to it yet.", display: { lines: ["", ""] } });
    r.to(0.3);
    const d = r.look();
    expect(d.why).toBeUndefined();
    expect(d.display).toMatchObject({ look: "lcd", lines: ["Hello, Qixi ▯", "up 00 s"], width: 80, height: 16, cell: [5, 8], light: 1 });
    // RV1 at three quarters: 1.25 V at VO, so 3.75 V across the glass; the sheet's typical is 3.7 V.
    expect(d.display!.contrast).toBe(1);
    // The H of "Hello" and the heart, dot for dot.
    lcdShape(72).forEach((row, y) => { for (let x = 0; x < 5; x++) expect(dot(d.display!.dots, x, y)).toBe((row & (16 >> x)) !== 0); });
    [0, 0b01010, 0b11111, 0b11111, 0b01110, 0b00100, 0, 0].forEach((row, y) => { for (let x = 0; x < 5; x++) expect(dot(d.display!.dots, 60 + x, y)).toBe((row & (16 >> x)) !== 0); });
  }, 60_000);

  it("goes back in time with the run", async () => {
    const r = start(await circuit("uno_lcd"));
    r.to(0.3);
    const then = r.look();
    r.to(1.1);
    expect(r.look().display!.lines![1]).toBe("up 01 s");
    r.run.goTo(0.3 * HZ);
    expect(r.look()).toEqual(then);
    r.run.goTo(0.02 * HZ);
    expect(r.look().display!.lines).toEqual(["", ""]);
    r.to(1.1);
    expect(r.look().display!.lines).toEqual(["Hello, Qixi ▯", "up 01 s"]);
  }, 60_000);

  it("says why nothing can be seen: contrast, R/W, supply", async () => {
    const net = await circuit("uno_lcd"), at = (n: QuickNetlist) => { const r = start(n); r.to(0.2); return r; };
    const r = at(net);
    r.run.input("RV1", { kind: "position", value: 0 });
    r.to(0.25);
    expect(r.look()).toMatchObject({ why: expect.stringMatching(/contrast pin VO is at 5\.0 V.*about 1\.3 V/), display: { contrast: 0, lines: ["Hello, Qixi ▯", "up 00 s"] } });
    expect(at(wired(net, { contrast: undefined })).look().why).toMatch(/VO isn't connected/);
    expect(at(wired(net, { rw: undefined })).look()).toMatchObject({ why: expect.stringMatching(/R\/W pin isn't connected/), display: { lines: ["", ""] } });
    expect(at(wired(net, { rw: "+5V" })).look().why).toMatch(/R\/W pin is high/);
    expect(at(wired(net, { supply: undefined })).look()).toMatchObject({ why: "It has no supply, or its ground isn't connected.", display: { lines: ["", ""] } });
  }, 60_000);

  it("shows what comes over I2C, forward and back, and says when nothing answers", async () => {
    const net = await circuit("uno_lcd_i2c"), r = start(net, "lcd-i2c");
    expect(r.look()).toMatchObject({ model: "LCD1602-I2C", why: expect.stringMatching(/listens at I2C address 0x27/) });
    r.to(0.3);
    const then = r.look();
    expect(then).toMatchObject({ display: { lines: ["Two wires, I2C", "up 00 s"], light: 1, contrast: 1 } });
    expect(then.why).toBeUndefined();
    r.to(0.4);
    r.run.goTo(0.3 * HZ);
    expect(r.look()).toEqual(then);
    // In the middle of a byte, then on: as if it had never stopped.
    r.run.goTo(0.09 * HZ);
    r.run.goTo(0.0902 * HZ);
    r.to(0.3);
    expect(r.look()).toEqual(then);
    const open = start(wired(net, { sda: undefined }), "lcd-i2c");
    open.to(0.3);
    expect(open.look().display!.lines).toEqual(["", ""]);
    expect(open.run.state("paused", 1).notes.join("\n")).toMatch(/calls I2C address 0x27 and nothing answers/);
  }, 60_000);

  it("draws what an OLED is sent, upright, and says what is missing", async () => {
    const net = await circuit("uno_oled"), r = start(net, "oled");
    expect(r.look()).toMatchObject({ model: "SSD1306", why: expect.stringMatching(/listens at I2C address 0x3C/) });
    r.to(0.1);
    const { display, why } = r.look(), on = (x: number, y: number) => ((parseInt(display!.dots.slice((y * 16 + (x >> 3)) * 2, (y * 16 + (x >> 3)) * 2 + 2), 16) >> (7 - (x & 7))) & 1) === 1;
    expect(why).toBeUndefined();
    expect(display).toMatchObject({ look: "oled", width: 128, height: 64 });
    expect(display!.lines).toBeUndefined();
    // The frame, the diagonal from the top left, the square at 70, and dark between.
    expect([[0, 0], [127, 0], [0, 63], [127, 63], [64, 0], [64, 63], [20, 20], [50, 50], [70, 24], [85, 39]].map(([x, y]) => on(x!, y!))).toEqual(Array(10).fill(true));
    expect([[20, 43], [69, 30], [86, 30], [75, 23], [75, 40], [100, 10]].map(([x, y]) => on(x!, y!))).toEqual(Array(6).fill(false));
    const text = displayAsText(display!);
    expect(text).toHaveLength(32);
    expect(text[0]).toMatch(/^██▀+█$/);
    r.to(0.25);
    expect(r.look().display!.dots).not.toBe(display!.dots);
    r.run.goTo(0.1 * HZ);
    expect(r.look().display!.dots).toBe(display!.dots);
  }, 60_000);

  it("does what the chip does with a program that doesn't look at its status, doesn't wait, or sets the pins as outputs", async () => {
    const r = start(await circuit("uno_oled"), "i2c-edges");
    r.to(0.05);
    const s = r.run.state("paused", 1), ok = (n: number) => Array(n).fill("28").join(" ");
    // Table 22-2: 8 START, 10 again, 18 / 20 address taken or not, 28 / 30 byte taken or not.
    expect(s.serial.map((x) => x.text.trim())).toEqual([`8 18 ${ok(11)}`, `8 18 ${ok(2)}`, "8 20 30 30", "8 10 done"]);
    expect(s.notes.join("\n")).toMatch(/calls I2C address 0x50 and nothing answers/);
    // Column 37, page 5, set by 05, 12 and B5 in horizontal addressing, as U8g2 does.
    const rows = r.look().display!.dots.match(/.{32}/g)!;
    expect(rows.map((x, y) => (/^0*$/.test(x) ? undefined : y)).filter((y) => y !== undefined)).toEqual([40, 41, 42, 43, 44, 45, 46, 47]);
    expect(rows[40]).toBe("0000000004".padEnd(32, "0"));
  }, 60_000);

  it("has its registers as after power once the watchdog resets it, also with its flag up", async () => {
    const r = start(await circuit("uno_oled"), "i2c-reset");
    r.to(0.1);
    // TWCR before; then TWCR, TWSR, TWDR after, and how often the interrupt came: never.
    expect(r.run.state("paused", 1).serial.map((x) => x.text.trim())).toEqual(["A4", "0 F8 FF 0"]);
  }, 60_000);

  it("doesn't stop a program whose display isn't there, has no ground, or listens elsewhere, and says so", async () => {
    const net = await circuit("uno_oled");
    const missing: [string, QuickNetlist][] = [["taken away", { ...net, parts: net.parts.filter((p) => p.kind !== "device") }], ["no ground", wired(net, { gnd: undefined })], ["no supply", wired(net, { supply: undefined })]];
    for (const [what, n] of missing) {
      const { run, to } = start(n, "oled");
      to(0.001);
      // `left`, the sketch's one number in memory with a first value: 70, and 5 more after each picture.
      const at = run.emu.memory.indexOf(70, 0x100);
      expect(at, what).toBeGreaterThan(0);
      to(0.3);
      expect(run.emu.memory[at], what).toBeGreaterThan(70);
      expect(run.state("paused", 1).notes.join("\n"), what).toMatch(/calls I2C address 0x3C and nothing answers/);
    }
    const other = start(await circuit("uno_lcd_i2c"), "oled");
    other.to(0.05);
    expect(other.look().why).toMatch(/listens at I2C address 0x27/);
    expect(other.run.state("paused", 1).notes.join("\n")).toMatch(/calls I2C address 0x3C/);
  }, 60_000);

  it("says that a write came too soon, until the program sets the display up again", () => {
    const chip = new LcdChip(new Float64Array(LCD_NUMBERS)), send = (t: number, rs: boolean, b: number) => { chip.rise(t, rs, false); chip.fall(t + 1e-6, rs, false, b); }, why = () => chip.why(5, 1.3, undefined);
    chip.power(0, 5);
    send(0.02, false, 0x38);
    send(0.021, false, 0x0c);
    send(0.022, true, 65);
    expect(why()).toBeUndefined();
    send(0.02201, true, 66);
    expect(why()).toMatch(/1 write came while it was still busy/);
    expect(chip.glass(0.03).lines).toEqual(["A", ""]);
    send(0.04, false, 0x38);
    expect(why()).toBeUndefined();
  });

  it("knows the display by its symbol or value", () => {
    for (const [lib, value] of [["Display_Character:WC1602A", "x"], ["Display_Character:HY1602E", ""], ["Connector_Generic:Conn_01x16", "LCD 16x2"], ["x", "HD44780"], ["x", "LCD1602"]] as const) expect(deviceOf(lib, value)?.id, `${lib} ${value}`).toBe("LCD1602");
    for (const value of ["LCD1602 I2C", "16x2 I2C LCD", "PCF8574 LCD 16x2"]) expect(deviceOf("Connector_Generic:Conn_01x04", value)?.id, value).toBe("LCD1602-I2C");
    expect(deviceOf("Connector_Generic:Conn_01x04", "LCD1602 I2C 0x3F")?.id).toBe("LCD1602-I2C-0x3F");
    for (const value of ["OLED SSD1306", "SSD1306", "0.96 OLED", "OLED 128x64"]) expect(deviceOf("Connector_Generic:Conn_01x04", value)?.id, value).toBe("SSD1306");
    expect(deviceOf("x:y", "OLED 128x32 SSD1306")).toBeUndefined();
    for (const value of ["R 1602", "LCD 20x4", "STM32F411", "BC16025"]) expect(deviceOf("x:y", value)?.id, value).toBeUndefined();
  });
});

describe("the HD44780's instructions", () => {
  /** A chip on eight data lines, written to with all the time it needs. */
  const chip = () => {
    const c = new LcdChip(new Float64Array(LCD_NUMBERS));
    let t = 0;
    c.power(0, 5);
    t = 0.05;
    const put = (byte: number, rs = false, wait = 2e-3) => { c.rise(t, rs, false); c.fall((t += 1e-6), rs, false, byte); t += wait; };
    const get = (rs: boolean) => { c.rise(t, rs, true); const v = c.out; c.fall((t += 1e-6), rs, true, 0); t += 50e-6; return v; };
    const say = (s: string) => [...s].forEach((x) => put(x.charCodeAt(0), true));
    return { c, put, get, say, lines: () => c.glass(t).lines, dots: (at = t) => c.glass(at).dots, now: () => t };
  };

  it("runs from line 1 to line 2 at 40 characters, shifts the display, and follows with entry mode S", () => {
    const x = chip();
    x.put(0x38); x.put(0x0c); x.put(0x80 | 38);
    x.say("ab12");
    expect(x.lines()).toEqual(["", "12"]);
    for (let i = 0; i < 25; i++) x.put(0x18); // to the left
    expect(x.lines()[0]).toBe(" ".repeat(13) + "ab");
    x.put(0x02);
    expect(x.lines()).toEqual(["", "12"]);
    x.put(0x01); x.put(0x07); x.say("xyz"); // S: the display moves as it is written
    expect(x.lines()).toEqual(["", ""]);
    x.put(0x02);
    expect(x.lines()).toEqual(["xyz", ""]);
  });

  it("reads back the busy flag, the address and its data", () => {
    const x = chip();
    x.put(0x38); x.put(0x0c);
    x.put(0x01, false, 0);
    expect(x.get(false)).toBe(0x80);
    x.put(0xc3);
    x.put(0x01); x.put(0xc3); x.say("Q");
    expect(x.get(false)).toBe(0x44);
    x.put(0xc3);
    expect(x.get(true)).toBe(0x51);
    expect(x.get(false)).toBe(0x44);
  });

  it("drops what comes while it is busy, and says so", () => {
    const x = chip();
    x.put(0x38); x.put(0x0c); x.put(0x01, false, 0);
    x.put(0x41, true);
    x.say("B");
    expect(x.lines()).toEqual(["B", ""]);
    expect(x.c.why(5, 1, undefined)).toMatch(/^1 write came while it was still busy/);
  });

  it("draws the cursor under a character, blinks it, and leaves line 2 dark in one-line mode", () => {
    const x = chip();
    x.put(0x38); x.put(0x0e);
    for (let i = 0; i < 5; i++) expect(dot(x.dots(), i, 7)).toBe(true);
    x.put(0x0d);
    const seen = new Set([0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6].map((d) => x.dots(x.now() + d)));
    expect(seen.size).toBe(2);
    x.put(0x30); x.put(0x0c); x.put(0xc0); x.say("hi");
    expect(x.lines()[1]).toBe("");
  });
});

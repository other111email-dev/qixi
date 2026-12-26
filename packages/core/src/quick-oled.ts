/**
 * A 128×64 OLED module over I2C in the quick circuit of a live run (D0542): an SSD1306 and its dots.
 *
 * The chip: Solomon Systech, "SSD1306", Rev 1.1 (Apr 2008): §8.1.5 for I2C, §8.5 for what a reset sets, table 9-1 for the
 * commands, §10.1 for the addressing modes, and its application note for the charge pump. The module, as the usual 0.96"
 * one with four pins is: address 0x3C, no other supply for the panel than the chip's charge pump, and the panel mounted so
 * that a picture stands upright with A1h and C8h, which is what its libraries send. Choice, from how those are used.
 *
 * Not in: the chip's own scrolling (it is said), its timing and drive settings, and the COM pins setting (DAh). Portable.
 */
import { i2cAddress, I2cTarget } from "./quick-i2c.ts";
import type { DeviceLook } from "./live-run.ts";
import type { DeviceModel, Drive, QuickDevice } from "./quick-devices.ts";
import { dotsHex, type LiveDisplay } from "./quick-lcd.ts";

const ADDRESS = 0x3c, W = 128, H = 64;
/** DC characteristics: the lowest VDD, its highest, which the module's regulator gives, and the input levels as parts of it. */
const VDD_MIN = 1.65, VDD_MAX = 3.3, VIL = 0.2, VIH = 0.8;
const P = { gnd: 0, supply: 1, scl: 2, sda: 3 } as const;

const S = { on: 0, called: 1, control: 2, more: 3, data: 4, command: 5, need: 6, got: 7, a: 8, show: 14, all: 15, inverse: 16, contrast: 17, pump: 18, mode: 19, col: 20, colFrom: 21, colTo: 22, page: 23, pageFrom: 24, pageTo: 25, start: 26, remap: 27, scan: 28, mux: 29, offset: 30, wrote: 31, scrolls: 32 } as const;
const BUS = 33, RAM = BUS + I2cTarget.NUMBERS;
/** How many bytes follow a command (table 9-1). */
const FOLLOW: Readonly<Record<number, number>> = { 0x20: 1, 0x21: 2, 0x22: 2, 0x26: 6, 0x27: 6, 0x29: 5, 0x2a: 5, 0x81: 1, 0x8d: 1, 0xa3: 2, 0xa8: 1, 0xd3: 1, 0xd5: 1, 0xd9: 1, 0xda: 1, 0xdb: 1 };

class Oled implements QuickDevice {
  readonly s = new Float64Array(RAM + W * 8);
  private readonly bus: I2cTarget;
  constructor() {
    const { s } = this;
    this.bus = new I2cTarget(s.subarray(BUS, RAM), ADDRESS, {
      called: () => (s[S.called] = s[S.control] = 1),
      write: (b) => this.take(b),
      // Status: bit 6 is "display off" (table 9-2).
      read: () => (s[S.show] ? 0 : 0x40),
    });
  }
  private reset(): void {
    const { s } = this;
    // What is in its memory after power isn't said: dark here. Choice.
    s.fill(0);
    s[S.on] = 1;
    s[S.contrast] = 0x7f;
    s[S.mode] = 2;
    s[S.colTo] = W - 1;
    s[S.pageTo] = 7;
    s[S.mux] = H;
  }
  /** §8.1.5.2: a control byte says what comes: Co (one byte, then a control byte again) and D/C (memory or command). */
  private take(b: number): void {
    const { s } = this;
    if (s[S.control]) {
      s[S.more] = b >> 7;
      s[S.data] = (b >> 6) & 1;
      s[S.control] = 0;
      return;
    }
    if (s[S.data]) this.store(b);
    else this.command(b);
    if (s[S.more]) s[S.control] = 1;
  }
  private store(b: number): void {
    const { s } = this;
    s[RAM + s[S.page]! * W + s[S.col]!] = b;
    s[S.wrote] = 1;
    // §10.1.3: page by page within one page, along the columns, or down the pages first.
    if (s[S.mode] === 2) s[S.col] = (s[S.col]! + 1) % W;
    else if (s[S.mode] === 1) {
      if (s[S.page] !== s[S.pageTo]) s[S.page] = (s[S.page]! + 1) & 7;
      else (s[S.page] = s[S.pageFrom]!), (s[S.col] = s[S.col] === s[S.colTo] ? s[S.colFrom]! : (s[S.col]! + 1) % W);
    } else if (s[S.col] !== s[S.colTo]) s[S.col] = (s[S.col]! + 1) % W;
    else (s[S.col] = s[S.colFrom]!), (s[S.page] = s[S.page] === s[S.pageTo] ? s[S.pageFrom]! : (s[S.page]! + 1) & 7);
  }
  private command(b: number): void {
    const { s } = this;
    if (s[S.need]) {
      s[S.a + s[S.got]!++] = b;
      if (--s[S.need]! === 0) this.setting(s[S.command]!, s[S.a]!, s[S.a + 1]!);
      return;
    }
    const follow = FOLLOW[b];
    if (follow) (s[S.command] = b), (s[S.need] = follow), (s[S.got] = 0);
    else if (b < 0x20) {
      // Table 9-1 has these two and B0 to B7 "only for page addressing mode". Real modules obey them in the others too: U8g2 sets
      // horizontal addressing (20, 00) and then places every tile with them (csrc/u8x8_d_ssd1306_128x64_noname.c).
      s[S.col] = b < 0x10 ? (s[S.col]! & 0x70) | b : (s[S.col]! & 0x0f) | ((b & 7) << 4);
    } else if (b >= 0x40 && b < 0x80) s[S.start] = b & 63;
    else if (b >= 0xb0 && b < 0xb8) s[S.page] = b & 7;
    else if (b === 0x2e || b === 0x2f) s[S.scrolls] = b & 1;
    else if (b === 0xa0 || b === 0xa1) s[S.remap] = b & 1;
    else if (b === 0xa4 || b === 0xa5) s[S.all] = b & 1;
    else if (b === 0xa6 || b === 0xa7) s[S.inverse] = b & 1;
    else if (b === 0xae || b === 0xaf) s[S.show] = b & 1;
    else if (b >= 0xc0 && b < 0xd0) s[S.scan] = (b >> 3) & 1;
  }
  private setting(command: number, a: number, b: number): void {
    const { s } = this;
    if (command === 0x20) s[S.mode] = (a & 3) === 3 ? s[S.mode]! : a & 3;
    else if (command === 0x21) (s[S.col] = s[S.colFrom] = a & 127), (s[S.colTo] = b & 127);
    else if (command === 0x22) (s[S.page] = s[S.pageFrom] = a & 7), (s[S.pageTo] = b & 7);
    else if (command === 0x81) s[S.contrast] = a;
    else if (command === 0x8d) s[S.pump] = (a >> 2) & 1;
    else if (command === 0xa8) { if ((a & 63) >= 15) s[S.mux] = (a & 63) + 1; }
    else if (command === 0xd3) s[S.offset] = a & 63;
  }

  next() { return Infinity; }
  happen() { return false; }
  point(_t0: number, _a: Float64Array, t1: number, b: Float64Array): boolean {
    const { s, bus } = this, supply = b[P.supply]!, pulled = bus.pulls;
    if (supply < VDD_MIN) {
      if (s[S.on]) s.fill(0);
      return pulled;
    }
    if (!s[S.on]) this.reset();
    const vdd = Math.min(supply, VDD_MAX);
    return bus.point(t1, VIL * vdd, VIH * vdd, b[P.scl]!, b[P.sda]!);
  }
  drives(): Drive[] { return this.bus.pulls ? [{ pin: P.sda, to: P.gnd, volts: 0 }] : []; }

  private dots(): Uint8Array {
    const { s } = this, out = new Uint8Array((W / 8) * H);
    if (!s[S.show] || !s[S.pump]) return out;
    for (let y = 0; y < H; y++) {
      // The panel's top row is COM63, its left column SEG127.
      const com = H - 1 - y, mux = s[S.mux]!, line = ((s[S.scan] ? mux - 1 - com : com) + s[S.offset]! + H) % H;
      if (line >= mux) continue;
      const row = (line + s[S.start]!) % H, from = RAM + (row >> 3) * W, bit = row & 7;
      for (let x = 0; x < W; x++) if (s[S.all] || ((s[from + (s[S.remap] ? x : W - 1 - x)]! >> bit) & 1) !== s[S.inverse]) out[y * (W / 8) + (x >> 3)]! |= 128 >> (x & 7);
    }
    return out;
  }
  look(_t: number, v: Float64Array): DeviceLook {
    const { s } = this, supply = v[P.supply]!;
    const why = !s[S.on] ? (supply < 0.1 ? "It has no supply, or its ground isn't connected." : `It has ${supply.toFixed(1)} V, too little for it to work.`)
      : !s[S.called] ? `Nothing has called it yet. It listens at I2C address ${i2cAddress(ADDRESS)}: the program must use that one.`
      : !s[S.show] ? "The program hasn't switched it on, or has switched it off."
      : !s[S.pump] ? "Its charge pump is off, so its dots have no voltage to light: the program must send 8D, 14 before AF (data sheet's application note)."
      : !s[S.wrote] ? "The program hasn't sent it a picture yet."
      : s[S.scrolls] ? "The program has the display scroll by itself, which isn't shown here: the picture stands still." : undefined;
    // §10.1.7: brighter as the value rises. How it looks at each: choice.
    return { display: { look: "oled", width: W, height: H, dots: dotsHex(this.dots()), contrast: s[S.on] ? 0.4 + (0.6 * s[S.contrast]!) / 255 : 0 }, ...(why ? { why } : {}) };
  }
}

/** A display's dots as text, two rows in a line, without what is empty at the right and below: for reading one without a picture. */
export function displayAsText(d: LiveDisplay): string[] {
  const row = Math.ceil(d.width / 8) * 2, on = (x: number, y: number) => y < d.height && ((parseInt(d.dots.slice(y * row + (x >> 3) * 2, y * row + (x >> 3) * 2 + 2), 16) >> (7 - (x & 7))) & 1) === 1;
  const lines = Array.from({ length: Math.ceil(d.height / 2) }, (_, j) => Array.from({ length: d.width }, (_x, x) => (on(x, 2 * j) ? (on(x, 2 * j + 1) ? "█" : "▀") : on(x, 2 * j + 1) ? "▄" : " ")).join("").trimEnd());
  while (lines.length && !lines.at(-1)) lines.pop();
  return lines;
}

export const OLED_SSD1306: DeviceModel = {
  id: "SSD1306", title: "128x64 OLED display", kind: "display",
  is: /^(?!.*128 ?x ?32).*(SSD1306|OLED.*(128 ?x ?64|0[.,]96)|(128 ?x ?64|0[.,]96).*OLED)/i,
  roles: [{ role: "gnd", names: /^(GND|VSS)$/ }, { role: "supply", names: /^(VCC|VDD|VIN|3V3|5V)$/ }, { role: "scl", names: /^(SCL|SCK)$/ }, { role: "sda", names: /^SDA$/ }],
  // GND, VCC, SCL, SDA: the usual order on these modules. Choice.
  byNumber: { 4: ["1", "2", "3", "4"] },
  senses: [],
  notes: [`It listens at I2C address ${i2cAddress(ADDRESS)}. The pull-ups many of these modules have on SDA and SCL aren't in: the Uno's own do.`],
  make: () => new Oled(),
};

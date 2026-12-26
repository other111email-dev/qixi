/**
 * A 16×2 character display in the quick circuit of a live run (D0542): what an HD44780U does with what the program puts on
 * its pins, and what is then on the glass, as dots for the picture and as text for tests and agents.
 *
 * The chip: Hitachi, "HD44780U (LCD-II)", ADE-207-272(Z), Rev. 0.0. The module: Winstar, "WH1602B-NYG-CT". What neither says
 * and had to be chosen is marked "choice". `LcdChip` is the chip alone, fed by E, RS, R/W and eight data lines, so what sits
 * between it and the pins (nothing, or an I2C expander) is another class. All its state is numbers in `s`, so a run can go
 * back. Portable.
 */
import { lcdChar, lcdShape } from "./lcd-font.ts";
import type { DeviceLook } from "./live-run.ts";
import type { DeviceModel, Drive, QuickDevice } from "./quick-devices.ts";

/** What a display shows now. Its text says it all but the program's own characters; `dots` is what is drawn. */
export interface LiveDisplay {
  /** Its lines as text, when it shows characters: □ for one with no drawing here, ▯ for one of the program's own. */
  lines?: string[];
  width: number;
  height: number;
  /** Row by row, the leftmost dot the highest bit: hex, each row filled up to whole bytes. */
  dots: string;
  /** Dots in one character, where there is a gap between characters. */
  cell?: [number, number];
  /** How well the dots can be seen, 0 to 1. */
  contrast: number;
  /** Its backlight, 0 to 1; absent: it has none. */
  light?: number;
  look: "lcd" | "oled";
}

/** Table 6, at the usual 270 kHz: every instruction, and returning home. Clearing has no time in it: the same as home's. Choice. */
const RUN = 37e-6, HOME = 1.52e-3;
/** "Reset Function", p. 23: busy this long after its supply has come. */
const RESET = 10e-3;
/** DC characteristics, pp. 48 and 51: the supply it works from, and the input levels from 4.5 V up; under it 0.7 VCC and 0.55 V. */
const SUPPLY_MIN = 2.7, SUPPLY = 4.5, SUPPLY_MAX = 5.5;
const VIH = 2.2;
/** AC characteristics, p. 52: the shortest E pulse (s). */
const E_MIN = 230e-9;
/** p. 26: the blink's half period at 270 kHz. */
const BLINK = 0.3792;
/** WH1602B, §5: VDD − VO at 25 °C, typical (V). */
export const LCD_GLASS = 3.7;

const S = { on: 0, busy: 1, wide: 2, two: 3, tall: 4, show: 5, cursor: 6, blink: 7, up: 8, follow: 9, at: 10, inCg: 11, shift: 12, half: 13, high: 14, e: 15, out: 16, dropped: 17, taken: 18, short: 19, moved: 20 } as const;
const DD = 24, CG = DD + 80;
export const LCD_NUMBERS = CG + 64;

export class LcdChip {
  readonly s: Float64Array;
  constructor(s: Float64Array) {
    this.s = s;
    this.off();
  }
  off(): void {
    this.s.fill(0);
    this.s[S.on] = this.s[S.e] = NaN;
    this.s[S.out] = -1;
  }
  /** Its supply (V) up to `t`. False: it is off. */
  power(t: number, volts: number): boolean {
    const { s } = this;
    if (volts < SUPPLY_MIN) {
      if (!Number.isNaN(s[S.on]!)) this.off();
      return false;
    }
    if (Number.isNaN(s[S.on]!)) {
      this.off();
      s[S.on] = t;
      s[S.wide] = s[S.up] = 1;
      s.fill(0x20, DD, CG);
      // What is in its CGRAM then isn't said: blank here. Choice.
      s[S.busy] = t + RESET;
    }
    return true;
  }
  static high(volts: number, supply: number): boolean {
    return volts >= (supply >= SUPPLY ? VIH : 0.7 * supply);
  }
  get started(): boolean { return !Number.isNaN(this.s[S.on]!); }
  /** The byte it puts on its data lines now (in 4-bit mode on the upper four), −1: none. */
  get out(): number { return this.s[S.out]!; }

  /** E rises: a read puts its answer on the lines. True when that changes what it drives. */
  rise(t: number, rs: boolean, read: boolean): boolean {
    const { s } = this;
    s[S.e] = t;
    if (!read) return false;
    // The busy flag reads 0 or 1 any time; data isn't there while it is busy (0 here, choice).
    const byte = rs ? (t < s[S.busy]! ? 0 : this.ram()) : (t < s[S.busy]! ? 0x80 : 0) | s[S.at]!;
    s[S.out] = s[S.wide] ? byte : s[S.half] ? (byte & 15) << 4 : byte & 0xf0;
    return true;
  }
  /** E falls: what is on the lines counts. True when it let go of them. */
  fall(t: number, rs: boolean, read: boolean, data: number): boolean {
    const { s } = this, since = s[S.e]!, drove = s[S.out]! >= 0;
    if (Number.isNaN(since)) return false;
    s[S.e] = NaN;
    s[S.out] = -1;
    if (t - since < E_MIN - 1e-12) s[S.short]!++;
    const first = !s[S.wide] && !s[S.half];
    if (first) {
      s[S.half] = 1;
      s[S.high] = data & 0xf0;
      return drove;
    }
    const byte = s[S.wide] ? data : s[S.high]! | (data >> 4);
    s[S.half] = 0;
    if (read) {
      if (rs && t >= s[S.busy]!) {
        this.step(false);
        s[S.busy] = t + RUN;
      }
      return drove;
    }
    // "When the busy flag is 1 […] the next instruction will not be accepted" (p. 9). The halves stay in step. Choice.
    if (t < s[S.busy]!) {
      s[S.dropped]!++;
      return drove;
    }
    s[S.taken]!++;
    s[S.busy] = t + (rs || byte > 3 ? RUN : HOME);
    if (rs) this.write(byte);
    else this.instruct(byte);
    return drove;
  }

  /** A character's place in DDRAM as the address counter has it: 00 to 4F in one line, 00 to 27 and 40 to 67 in two. */
  private place(a: number): number {
    return this.s[S.two] ? (a >= 0x40 ? 40 + ((a - 0x40) % 40) : a % 40) : a % 80;
  }
  private ram(): number {
    const { s } = this;
    return s[S.inCg] ? s[CG + (s[S.at]! & 63)]! : s[DD + this.place(s[S.at]!)]!;
  }
  private write(byte: number): void {
    const { s } = this;
    if (s[S.inCg]) s[CG + (s[S.at]! & 63)] = byte & 31;
    else s[DD + this.place(s[S.at]!)] = byte;
    // Only writing to DDRAM moves the display along (p. 26).
    this.step(!s[S.inCg] && s[S.follow] === 1);
  }
  /** The address goes on by one, over the ends of the lines. */
  private step(display: boolean, up = this.s[S.up] === 1): void {
    const { s } = this, d = up ? 1 : -1;
    if (s[S.inCg]) s[S.at] = (s[S.at]! + d) & 63;
    else if (s[S.two]) {
      const k = (this.place(s[S.at]!) + d + 80) % 80;
      s[S.at] = k < 40 ? k : 0x40 + k - 40;
    } else s[S.at] = (this.place(s[S.at]!) + d + 80) % 80;
    if (display) this.slide(up);
  }
  /** The whole display one place to the left or right. */
  private slide(left: boolean): void {
    const { s } = this, n = s[S.two] ? 40 : 80;
    s[S.shift] = (s[S.shift]! + (left ? 1 : -1) + n) % n;
  }
  private instruct(b: number): void {
    const { s } = this;
    if (b & 0x80) (s[S.at] = b & 127), (s[S.inCg] = 0);
    else if (b & 0x40) (s[S.at] = b & 63), (s[S.inCg] = 1);
    else if (b & 0x20) {
      s[S.wide] = (b >> 4) & 1;
      // The start of setting it up (figure 24): what went wrong before no longer counts. Arduino's LiquidCrystal does it
      // twice, the first time before the display is ready.
      if (s[S.wide]) s[S.dropped] = s[S.short] = 0;
      s[S.two] = (b >> 3) & 1;
      s[S.tall] = (b >> 2) & 1;
      s[S.half] = 0;
      s[S.shift]! %= s[S.two] ? 40 : 80;
    } else if (b & 0x10) {
      if (b & 8) this.slide(!(b & 4));
      else this.step(false, (b & 4) !== 0);
    } else if (b & 8) {
      s[S.show] = (b >> 2) & 1;
      s[S.cursor] = (b >> 1) & 1;
      s[S.blink] = b & 1;
    } else if (b & 4) {
      s[S.up] = (b >> 1) & 1;
      s[S.follow] = b & 1;
    } else if (b) {
      if (b === 1) {
        s.fill(0x20, DD, CG);
        s[S.up] = 1;
      }
      s[S.at] = s[S.inCg] = s[S.shift] = 0;
    }
  }

  /** What is on the glass at `t`: 16 characters of one or two lines. */
  glass(t: number): { lines: string[]; dots: string } {
    const { s } = this, lines: string[] = [], bytes = new Uint8Array(16 * 10);
    const cursor = s[S.inCg] ? -1 : this.place(s[S.at]!), black = s[S.blink] === 1 && Math.floor((t - s[S.on]!) / BLINK) % 2 === 1;
    for (let row = 0; row < 2; row++) {
      let line = "";
      for (let col = 0; col < 16 && s[S.show]; col++) {
        // In one line there is no second one: that row of the glass isn't driven.
        if (row && !s[S.two]) break;
        const n = s[S.two] ? 40 : 80, k = row * 40 + ((col + s[S.shift]!) % n), code = s[DD + k]!;
        line += lcdChar(code);
        for (let y = 0; y < 8; y++) {
          let five = code < 16 ? s[CG + (code & 7) * 8 + y]! : lcdShape(code)[y] ?? (code === 0xff ? 31 : 0);
          if (k === cursor) five = black ? 31 : five | (s[S.cursor] && y === 7 ? 31 : 0);
          for (let x = 0; x < 5; x++) if (five & (16 >> x)) bytes[(row * 8 + y) * 10 + ((col * 5 + x) >> 3)]! |= 128 >> ((col * 5 + x) & 7);
        }
      }
      lines.push(line.trimEnd());
    }
    return { lines, dots: dotsHex(bytes) };
  }

  /** Why it shows nothing, or not what was meant; undefined: all is well. `vo`: volts at its contrast pin (undefined: not wired). */
  why(supply: number, vo: number | undefined, /** Its R/W is high, or open, which is the same. */ reads: string | undefined): string | undefined {
    const { s } = this;
    if (supply < SUPPLY_MIN) return supply < 0.1 ? "It has no supply, or its ground isn't connected." : `It has ${supply.toFixed(1)} V and needs 4.5 to 5.5 V (data sheet).`;
    if (reads) return reads;
    if (!s[S.taken]) return "The program hasn't written to it yet.";
    if (!s[S.show]) return "The program hasn't switched it on, or has switched it off.";
    if (vo === undefined) return "Its contrast pin VO isn't connected, so nothing can be seen: a potentiometer between 5 V and ground sets it, its wiper on VO.";
    if (contrastOf(supply, vo) < SEEN) return `Its contrast pin VO is at ${vo.toFixed(1)} V, so its characters can hardly be seen: ${supply - LCD_GLASS > 0 ? `its data sheet has VO about ${(supply - LCD_GLASS).toFixed(1)} V here` : `with ${supply.toFixed(1)} V of supply it can't be low enough`}.`;
    if (s[S.dropped]) return `${s[S.dropped]} ${s[S.dropped] === 1 ? "write" : "writes"} came while it was still busy and did nothing: it needs 37 µs for each, and 1.52 ms after a clear or home (data sheet).`;
    if (s[S.short]) return `Its E pulse was shorter than the 230 ns it needs (data sheet): a real one may miss it.`;
    if (supply < SUPPLY || supply > SUPPLY_MAX) return `It has ${supply.toFixed(1)} V and is made for 4.5 to 5.5 V (data sheet).`;
    const odd = s.subarray(DD, CG).some((c) => lcdChar(c) === "□");
    return odd ? "Some of its characters (its Japanese ones and a few signs) have no drawing here and show as an empty box." : undefined;
  }
}

/**
 * How well the dots are seen: full from the data sheet's typical VDD − VO, less in a straight line under it to nothing at
 * half of it. The sheet gives no curve, so this is for the picture. Choice.
 */
const contrastOf = (supply: number, vo: number) => Math.min(1, Math.max(0, (2 * (supply - vo)) / LCD_GLASS - 1));
const SEEN = 0.25;
/** The WH1602B-NYG-CT has no backlight and the sheet gives none's voltage: lit from 2 V on. Choice. */
const LIT = 2;

export const dotsHex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

/** A display's look, from its chip and the volts at its supply, contrast and backlight pins. */
export function lcdLook(chip: LcdChip, t: number, v: { supply: number; vo?: number | undefined; light?: number | undefined; reads?: string | undefined }): DeviceLook {
  const why = chip.why(v.supply, v.vo, v.reads), glass = chip.started ? chip.glass(t) : { lines: ["", ""], dots: "00".repeat(160) };
  return {
    display: { look: "lcd", ...glass, width: 80, height: 16, cell: [5, 8], contrast: v.vo === undefined || !chip.started ? 0 : contrastOf(v.supply, v.vo), ...(v.light === undefined ? {} : { light: v.light > LIT ? 1 : 0 }) },
    ...(why ? { why } : {}),
  };
}

// ---------- The display on its own sixteen pins ----------

const P = { gnd: 0, supply: 1, vo: 2, rs: 3, rw: 4, e: 5, d0: 6, a: 14, k: 15 } as const;
const ROLES: DeviceModel["roles"] = [
  { role: "gnd", names: /^(GND|VSS)$/ }, { role: "supply", names: /^(VDD|VCC|5V)$/ }, { role: "contrast", names: /^(VO|V0|VEE|VE|VLCD|CONTRAST)$/, optional: true },
  { role: "rs", names: /^RS$/ }, { role: "rw", names: /^(RW|WR)$/, optional: true }, { role: "e", names: /^(E|EN|ENABLE)$/ },
  ...Array.from({ length: 8 }, (_, i) => ({ role: `d${i}`, names: new RegExp(`^DB?${i}$`), ...(i < 4 ? { optional: true as const } : {}) })),
  { role: "lightPlus", names: /^(A|LEDA|BLA|ANODE|LED\(?\+\)?|LEDPLUS)$/, optional: true }, { role: "lightMinus", names: /^(K|LEDK|BLK|CATHODE|KATHODE|LED\(?-\)?|LEDMINUS)$/, optional: true },
];

class PinLcd implements QuickDevice {
  readonly s = new Float64Array(LCD_NUMBERS);
  private readonly chip = new LcdChip(this.s);
  /** An open RS, R/W or data line is high: each has a pull-up inside (p. 54). E has none, so an open one stays low. */
  private readonly open: boolean[];
  private readonly wired: ReadonlySet<string>;
  constructor(wired: ReadonlySet<string>) {
    this.wired = wired;
    this.open = ROLES.map((r) => !wired.has(r.role) && /^(rs|rw|d\d)$/.test(r.role));
  }
  private at(v: Float64Array, i: number, supply: number): boolean {
    return this.open[i]! || LcdChip.high(v[i]!, supply);
  }
  next() { return Infinity; }
  happen() { return false; }
  point(t0: number, a: Float64Array, t1: number, b: Float64Array): boolean {
    const { chip, s } = this, supply = b[P.supply]!, drove = chip.out >= 0;
    if (!chip.power(t0, supply)) return drove;
    const e = LcdChip.high(b[P.e]!, supply), was = !Number.isNaN(s[S.e]!);
    if (e === was) return false;
    if (e) return chip.rise(t1, this.at(b, P.rs, supply), this.at(b, P.rw, supply));
    // What was there until E fell: the program may change the lines in the very same step.
    let data = 0;
    for (let i = 0; i < 8; i++) if (this.at(a, P.d0 + i, supply)) data |= 1 << i;
    return chip.fall(t1, this.at(a, P.rs, supply), this.at(a, P.rw, supply), data);
  }
  drives(): Drive[] {
    const { out } = this.chip;
    if (out < 0) return [];
    // In 4-bit mode only the upper four answer.
    return Array.from({ length: 8 }, (_, i) => i).filter((i) => i > 3 || this.s[S.wide] === 1).map((i) => ({ pin: P.d0 + i, to: (out >> i) & 1 ? P.supply : P.gnd, volts: 0 }));
  }
  look(t: number, v: Float64Array): DeviceLook {
    const has = (r: string) => this.wired.has(r), supply = v[P.supply]!;
    const reads = !has("rw") ? "Its R/W pin isn't connected, and a pull-up inside holds an open one high: it only lets itself be read. Connect R/W to ground." : !this.s[S.taken] && LcdChip.high(v[P.rw]!, supply) ? "Its R/W pin is high, so it lets itself be read, not written: connect it to ground." : undefined;
    return lcdLook(this.chip, t, { supply, vo: has("contrast") ? v[P.vo]! : undefined, light: has("lightPlus") && has("lightMinus") ? v[P.a]! - v[P.k]! : undefined, reads });
  }
}

export const LCD_NOTES = [
  "Its characters are drawn by Qixi, not copied from the chip, so a real one's look a little different. How good its contrast looks at a voltage is for the picture only.",
];
export const LCD_1602: DeviceModel = {
  id: "LCD1602", title: "16x2 character display", kind: "display",
  is: /(^|[^A-Z0-9])([A-Z]{2,3}-?1602[A-Z]?|HD44780U?|LCD-016N002L)(?![0-9])|LCD[ _-]?16 ?x ?2(?!\d)/i,
  roles: ROLES,
  // The pins of the WH1602B, §7, in its own order.
  byNumber: { 16: Array.from({ length: 16 }, (_, i) => String(i + 1)), 14: Array.from({ length: 14 }, (_, i) => String(i + 1)) },
  senses: [],
  notes: LCD_NOTES,
  make: (_signals, wired) => new PinLcd(wired),
};

// ---------- How a display's board lies on its pins, for the breadboard ----------

/** From the middle of its header, which is along x, seen from the front (mm): [left, front, right, back]. */
export interface DisplayBoard {
  outline: [number, number, number, number];
  /** What of the glass is seen, and where the dots are. */
  view: [number, number, number, number];
  active: [number, number, number, number];
  /** Its board above the holes, and the frame above the board. */
  up: number;
  frame: number;
  colour: string;
  /** Its pins point sideways at this height, left of its board along y, the first at the back: it lies beside the breadboard. */
  leads?: { count: number; up: number };
  look: LiveDisplay["look"];
}
/** A board given by its left edge and the header's distance from its back edge. */
const board = (left: number, back: number, size: [number, number], inner: Record<"view" | "active", [x: number, y: number, w: number, h: number]>, rest: Pick<DisplayBoard, "up" | "frame" | "colour" | "look" | "leads">): DisplayBoard => {
  const box = (x: number, y: number, w: number, h: number): [number, number, number, number] => [x - left, back - y - h, x - left + w, back - y];
  return { outline: box(0, 0, ...size), view: box(...inner.view), active: box(...inner.active), ...rest };
};
export const DISPLAY_BOARDS: Readonly<Record<string, DisplayBoard>> = {
  // WH1602B §3 and §8: 80 × 36 mm, the first of 16 holes 8.0 from the left and 2.5 from the back; view 66 × 16 from 10.3, dots 56.2 × 11.5 from 12.55. The height on its pins: choice.
  LCD1602: board(8 + 7.5 * 2.54, 2.5, [80, 36], { view: [7, 10.3, 66, 16], active: [11.9, 12.55, 56.2, 11.5] }, { up: 2.5, frame: 7, colour: "#2f7d4a", look: "lcd" }),
  // The usual 0.96" module: about 27 mm square, its four pins at the back, dots over 21.7 × 10.9 mm. Choice: for the picture.
  SSD1306: board(9.9, 1.8, [27.4, 27.4], { view: [1.8, 5.2, 23.8, 13.5], active: [2.85, 6.5, 21.7, 10.9] }, { up: 2.5, frame: 1.4, colour: "#1d3f8f", look: "oled" }),
  // The character display lying on its I2C board, whose four pins come out at the left end: 6 mm of pin, 12 mm from the back edge, 9 mm of board and parts under it. Choice, all three.
  ...Object.fromEntries(["LCD1602-I2C", "LCD1602-I2C-0x3F"].map((id) => [id, board(-6, 12, [80, 36], { view: [7, 10.3, 66, 16], active: [11.9, 12.55, 56.2, 11.5] }, { up: 9, frame: 7, colour: "#2f7d4a", look: "lcd", leads: { count: 4, up: 4 } })])),
};

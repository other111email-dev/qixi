/**
 * The 16×2 character display with an I2C board on its back (D0542): a PCF8574 whose eight outputs are the display's pins.
 *
 * The expander: Texas Instruments, "PCF8574 Remote 8-Bit I/O Expander for I2C Bus", SCPS068K. Which output goes to which
 * pin is what the Arduino library LiquidCrystal_I2C counts on (its Rs, Rw, En and backlight bits): P0 RS, P1 R/W, P2 E,
 * P3 the backlight, P4 to P7 the data lines D4 to D7. Its three address pins are open, which is high: 0x27. Portable.
 */
import { i2cAddress, I2cTarget } from "./quick-i2c.ts";
import type { DeviceLook } from "./live-run.ts";
import type { DeviceModel, Drive, QuickDevice } from "./quick-devices.ts";
import { LCD_NOTES, LCD_NUMBERS, LcdChip, lcdLook, LCD_GLASS } from "./quick-lcd.ts";

const RS = 1, RW = 2, E = 4, LIGHT = 8;
/** §5.3: the lowest supply (V), and the levels as parts of it. */
const SUPPLY_MIN = 2.5, VIL = 0.3, VIH = 0.7;
const P = { gnd: 0, supply: 1, sda: 2, scl: 3 } as const;
const PORT = LCD_NUMBERS + I2cTarget.NUMBERS, ON = PORT + 1, CALLED = PORT + 2;

class I2cLcd implements QuickDevice {
  readonly s = new Float64Array(LCD_NUMBERS + I2cTarget.NUMBERS + 3);
  private readonly chip = new LcdChip(this.s.subarray(0, LCD_NUMBERS));
  private readonly bus: I2cTarget;
  private readonly address: number;
  constructor(address: number) {
    this.address = address;
    this.bus = new I2cTarget(this.s.subarray(LCD_NUMBERS, PORT), address, {
      called: () => (this.s[CALLED] = 1),
      write: (byte, t) => this.port(byte, t),
      // What is on the pins: an output that is high can be pulled low by the display (§7.1).
      read: () => this.s[PORT]! & (this.chip.out < 0 ? 255 : this.chip.out | 15),
    });
  }
  /** Its outputs change together; the display takes what was there before E fell. */
  private port(byte: number, t: number): void {
    const { s, chip } = this, was = s[PORT]!;
    s[PORT] = byte;
    if (was & E && !(byte & E)) chip.fall(t, (was & RS) !== 0, (was & RW) !== 0, was & 0xf0);
    else if (!(was & E) && byte & E) chip.rise(t, (byte & RS) !== 0, (byte & RW) !== 0);
  }
  next() { return Infinity; }
  happen() { return false; }
  point(t0: number, _a: Float64Array, t1: number, b: Float64Array): boolean {
    const { s, bus, chip } = this, supply = b[P.supply]!, pulled = bus.pulls;
    chip.power(t0, supply);
    if (supply < SUPPLY_MIN) {
      bus.off();
      s[ON] = s[CALLED] = 0;
      return pulled;
    }
    if (!s[ON]) {
      s[ON] = 1;
      // "Power-on reset": every output high (figure 7-2), E too.
      s[PORT] = 255;
      chip.rise(t0, true, true);
    }
    return bus.point(t1, VIL * supply, VIH * supply, b[P.scl]!, b[P.sda]!);
  }
  drives(): Drive[] { return this.bus.pulls ? [{ pin: P.sda, to: P.gnd, volts: 0 }] : []; }
  look(t: number, v: Float64Array): DeviceLook {
    const { s } = this, supply = v[P.supply]!, look = lcdLook(this.chip, t, { supply, vo: supply - LCD_GLASS, light: s[PORT]! & LIGHT ? supply : 0 });
    if (s[ON] && !s[CALLED]) look.why = `Nothing has called it yet. It listens at I2C address ${i2cAddress(this.address)}: the program must use that one.`;
    return look;
  }
}

const model = (address: number, is: RegExp): DeviceModel => ({
  id: address === 0x27 ? "LCD1602-I2C" : `LCD1602-I2C-${i2cAddress(address)}`, title: "16x2 character display with an I2C board", kind: "display", is,
  roles: [{ role: "gnd", names: /^(GND|VSS)$/ }, { role: "supply", names: /^(VCC|VDD|5V)$/ }, { role: "sda", names: /^SDA$/ }, { role: "scl", names: /^SCL$/ }],
  // GND, VCC, SDA, SCL: the usual order on these boards. Choice.
  byNumber: { 4: ["1", "2", "3", "4"] },
  senses: [],
  notes: [
    ...LCD_NOTES,
    `It listens at I2C address ${i2cAddress(address)}${address === 0x27 ? "; many of these boards have 0x3F instead, which its value can say (\"LCD1602 I2C 0x3F\")" : ""}. The contrast screw on its back is taken as set well, and the pull-ups some of these boards have on SDA and SCL aren't in: the Uno's own do.`,
  ],
  make: () => new I2cLcd(address),
});
const NAMED = "(?=.*(I2C|IIC|PCF8574))(?=.*(1602|16 ?x ?2(?!\\d)))";
/** Boards with the A version of the chip, whose addresses begin elsewhere: 0x3F with the three pins open, as their sellers give it. */
export const LCD_1602_I2C_3F: DeviceModel = model(0x3f, new RegExp(`^${NAMED}.*0x3F`, "i"));
export const LCD_1602_I2C: DeviceModel = model(0x27, new RegExp(`^${NAMED}`, "i"));

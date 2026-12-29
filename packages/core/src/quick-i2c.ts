/**
 * What a part on an I2C bus does with its two pins in the quick circuit (D0542): the bits, the address and the
 * acknowledge, as volts on SDA and SCL, so whatever drives them (the chip's own I2C hardware or a program that moves the
 * pins itself) is understood, and a missing wire or pull-up is found as on a real bus. As the data sheets of the
 * parts here have it: Texas Instruments, "PCF8574", SCPS068K, §7.3.1. What is
 * high and low is the part's to say; between the two it keeps what it saw last. Choice.
 *
 * Its state is `NUMBERS` floats of the part's own `s`, from `at`, so a run can go back. A part here never holds SCL low. Portable.
 */
export interface I2cSide {
  /** Its address was called; `read`: it is to answer. */
  called?(read: boolean, t: number): void;
  /** A byte came. Every one is acknowledged. */
  write(byte: number, t: number): void;
  /** The next byte it gives. */
  read(t: number): number;
}

const S = { scl: 0, sda: 1, mode: 2, bits: 3, byte: 4, pull: 5 } as const;
const IDLE = 0, ADDRESS = 1, WRITE = 2, READ = 3;

export class I2cTarget {
  static readonly NUMBERS = 6;
  private readonly s: Float64Array;
  private readonly address: number;
  private readonly side: I2cSide;
  /** `s`: its own numbers, a view into the part's. `address`: seven bits. */
  constructor(s: Float64Array, address: number, side: I2cSide) {
    this.s = s;
    this.address = address;
    this.side = side;
  }
  off(): void { this.s.fill(0); }
  /** It holds SDA low. */
  get pulls(): boolean { return this.s[S.pull] === 1; }

  /** The volts on its pins now, and up to and from which it sees low and high. True when it began or stopped holding SDA low. */
  point(t: number, low: number, high: number, sclVolts: number, sdaVolts: number): boolean {
    const { s } = this, was = s[S.pull]!, scl0 = s[S.scl]!, sda0 = s[S.sda]!;
    const level = (v: number, before: number) => (v >= high ? 1 : v <= low ? 0 : before);
    const scl = (s[S.scl] = level(sclVolts, scl0)), sda = (s[S.sda] = level(sdaVolts, sda0));
    if (scl0 && scl) {
      if (sda0 && !sda) (s[S.mode] = ADDRESS), (s[S.bits] = s[S.byte] = s[S.pull] = 0);
      else if (!sda0 && sda) s[S.mode] = s[S.pull] = 0;
    } else if (s[S.mode] === IDLE) return false;
    else if (!scl0 && scl) this.rise(t, sda);
    else if (scl0 && !scl) this.fall(t);
    return s[S.pull] !== was;
  }
  private rise(t: number, sda: number): void {
    const { s } = this;
    if (s[S.bits]! < 8) {
      if (s[S.mode] !== READ) s[S.byte] = (s[S.byte]! << 1) | sda;
    } else if (s[S.mode] === WRITE) this.side.write(s[S.byte]!, t);
    // Not acknowledged: the other end has had enough.
    else if (s[S.mode] === READ && sda) s[S.mode] = IDLE;
    s[S.bits]!++;
  }
  private fall(t: number): void {
    const { s } = this, bits = s[S.bits]!;
    if (bits === 8) {
      if (s[S.mode] === ADDRESS && s[S.byte]! >> 1 !== this.address) s[S.mode] = IDLE;
      s[S.pull] = s[S.mode] === ADDRESS || s[S.mode] === WRITE ? 1 : 0;
    } else if (bits === 9) {
      if (s[S.mode] === ADDRESS) {
        s[S.mode] = s[S.byte]! & 1 ? READ : WRITE;
        this.side.called?.(s[S.mode] === READ, t);
      }
      s[S.bits] = s[S.pull] = 0;
      s[S.byte] = s[S.mode] === READ ? this.side.read(t) & 255 : 0;
    }
    if (s[S.mode] === READ && s[S.bits]! < 8) s[S.pull] = (s[S.byte]! >> (7 - s[S.bits]!)) & 1 ? 0 : 1;
  }
}

/** An address as programs write it. */
export const i2cAddress = (a: number): string => `0x${a.toString(16).toUpperCase().padStart(2, "0")}`;

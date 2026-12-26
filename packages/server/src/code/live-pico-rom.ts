/**
 * What a Pico's programs call in the chip's boot ROM, done here (D0538). Raspberry Pi's own ROM isn't in Qixi: part of it
 * (mufplib, the floating point) may only be used on an RP2040 itself. This is written from the RP2040 datasheet
 * (RP-008371-DS, 2.8.3 "Bootrom Contents"): the same lookup tables, and each function by its description, taking the
 * clock cycles its table gives. Programs find functions through the tables, so where they stand doesn't matter.
 *
 * Differences: results are the nearest float or double where the ROM's may be off in the last bit, and functions that
 * work the flash or USB stop the program with a message.
 */

/** What a function works on: the registers and memory, 32-bit words. */
export interface RomChip {
  r: Uint32Array;
  read8(a: number): number;
  read16(a: number): number;
  read32(a: number): number;
  write8(a: number, v: number): void;
  write32(a: number, v: number): void;
  /** The program stands still from here on, and the person is told why. */
  halt(why: string): void;
}
/** Does its work and says how many clock cycles it took. */
type Fn = (c: RomChip) => number;

const view = new DataView(new ArrayBuffer(8));
const toF = (r: number) => (view.setUint32(0, r), flush(view.getFloat32(0), 2 ** -126));
const ofF = (x: number) => (view.setFloat32(0, tiny(x, 2 ** -126)), view.getUint32(0));
const toD = (lo: number, hi: number) => (view.setUint32(0, hi), view.setUint32(4, lo), flush(view.getFloat64(0), 2 ** -1022));
/** "Denormals are flushed to zero; NaN is taken as infinity" (2.8.3.2). */
const flush = (x: number, least: number) => (Number.isNaN(x) ? Infinity : tiny(x, least));
const tiny = (x: number, least: number) => (x !== 0 && Math.abs(x) < least ? (x < 0 ? -0 : 0) : Number.isNaN(x) ? Infinity : x);

const f = (cycles: number, op: (a: number, b: number) => number): Fn => ({ r }) => ((r[0] = ofF(op(toF(r[0]!), toF(r[1]!)))), cycles);
const setD = (r: Uint32Array, x: number, at = 0) => {
  view.setFloat64(0, tiny(x, 2 ** -1022));
  r[at] = view.getUint32(4);
  r[at + 1] = view.getUint32(0);
};
const d = (cycles: number, op: (a: number, b: number) => number): Fn => ({ r }) => (setD(r, op(toD(r[0]!, r[1]!), toD(r[2]!, r[3]!))), cycles);

/** Rounds down and holds to the range, as the ROM's conversions do. */
const whole = (x: number, bits: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.floor(x * 2 ** (bits | 0))));
const I32 = [-(2 ** 31), 2 ** 31 - 1] as const, U32 = [0, 2 ** 32 - 1] as const;
function big(x: number, bits: number, signed: boolean): bigint {
  const lo = signed ? -(1n << 63n) : 0n, hi = signed ? (1n << 63n) - 1n : (1n << 64n) - 1n, y = Math.floor(x * 2 ** (bits | 0));
  if (!Number.isFinite(y)) return y > 0 ? hi : lo;
  const b = BigInt(y);
  return b < lo ? lo : b > hi ? hi : b;
}
const setB = (r: Uint32Array, b: bigint) => ((r[0] = Number(b & 0xffffffffn)), (r[1] = Number((b >> 32n) & 0xffffffffn)));
const getB = (r: Uint32Array, signed: boolean) => {
  const u = (BigInt(r[1]!) << 32n) | BigInt(r[0]!);
  return signed ? BigInt.asIntN(64, u) : u;
};
/** The nearest float to a 64-bit integer: through a double only after its low bits are folded into one, so it isn't rounded twice. */
function floatOf(b: bigint): number {
  const neg = b < 0n;
  let a = neg ? -b : b;
  if (a >> 40n) {
    const cut = 14n; // the top 26 bits at least stay, and one that says whether anything was below
    a = ((a >> cut) << cut) | (a & ((1n << cut) - 1n) ? 1n << cut : 0n);
  }
  const x = Math.fround(Number(a));
  return neg ? -x : x;
}

/** Two tables alike: `F` single, `D` double precision; [offset, cycles single, cycles double, work]. */
function table(dbl: boolean): [number, Fn][] {
  const one = dbl ? d : f, get = dbl ? (r: Uint32Array) => toD(r[0]!, r[1]!) : (r: Uint32Array) => toF(r[0]!);
  const put = dbl ? (r: Uint32Array, x: number) => setD(r, x) : (r: Uint32Array, x: number) => void (r[0] = ofF(x));
  /** Where the number of fraction bits is: after the value. */
  const n = (r: Uint32Array) => (dbl ? r[2]! : r[1]!);
  const c = (single: number, double: number) => (dbl ? double : single);
  const to32 = (cy: number, fix: boolean, range: readonly [number, number]): Fn => ({ r }) => ((r[0] = whole(get(r), fix ? n(r) : 0, ...range) >>> 0), cy);
  const from32 = (cy: number, fix: boolean, signed: boolean): Fn => ({ r }) => (put(r, (signed ? r[0]! | 0 : r[0]!) * (fix ? 2 ** -(r[1]! | 0) : 1)), cy);
  const to64 = (cy: number, fix: boolean, signed: boolean): Fn => ({ r }) => (setB(r, big(get(r), fix ? n(r) : 0, signed)), cy);
  const from64 = (cy: number, fix: boolean, signed: boolean): Fn => ({ r }) => {
    const b = getB(r, signed);
    put(r, (dbl ? Number(b) : floatOf(b)) * (fix ? 2 ** -(r[2]! | 0) : 1));
    return cy;
  };
  return [
    [0x00, one(c(71, 91), (a, b) => a + b)], [0x04, one(c(74, 95), (a, b) => a - b)], [0x08, one(c(58, 155), (a, b) => a * b)], [0x0c, one(c(71, 183), (a, b) => a / b)],
    [0x18, one(c(63, 169), (a) => (a < 0 ? -Infinity : Math.sqrt(a)))],
    [0x1c, to32(c(40, 75), false, I32)], [0x20, to32(c(39, 74), true, I32)], [0x24, to32(c(39, 63), false, U32)], [0x28, to32(c(38, 62), true, U32)],
    [0x2c, from32(c(55, 69), false, true)], [0x30, from32(c(53, 68), true, true)], [0x34, from32(c(54, 64), false, false)], [0x38, from32(c(52, 62), true, false)],
    [0x3c, one(c(587, 1617), Math.cos)], [0x40, one(c(577, 1618), Math.sin)], [0x44, one(c(653, 1891), Math.tan)],
    [0x48, ({ r }) => {
      const a = get(r);
      put(r, Math.sin(a));
      if (dbl) setD(r, Math.cos(a), 2);
      else r[1] = ofF(Math.cos(a));
      return c(577, 1718);
    }],
    [0x4c, one(c(524, 804), Math.exp)], [0x50, one(c(789, 428), (a) => (a <= 0 ? -Infinity : Math.log(a)))],
    [0x54, ({ r }) => {
      const a = get(r), b = dbl ? toD(r[2]!, r[3]!) : toF(r[1]!);
      r[0] = a < b ? 0xffffffff : a > b ? 1 : 0;
      return c(25, 39);
    }],
    [0x58, one(c(667, 2168), Math.atan2)],
    [0x5c, from64(c(62, 55), false, true)], [0x60, from64(c(60, 56), true, true)], [0x64, from64(c(58, 50), false, false)], [0x68, from64(c(57, 49), true, false)],
    [0x6c, to64(c(54, 64), false, true)], [0x70, to64(c(53, 63), true, true)], [0x74, to64(c(42, 53), false, false)], [0x78, to64(c(41, 52), true, false)],
    [0x7c, dbl ? ({ r }) => ((r[0] = ofF(toD(r[0]!, r[1]!))), 23) : ({ r }) => (setD(r, toF(r[0]!)), 15)],
  ];
}

/** The datasheet gives no cycles for these: the least a Cortex-M0+ needs, two a word copied and one a word set. */
/** More than all of its RAM can't be meant, and would hold everything up. */
const tooLong = (c: RomChip, n: number) => n > 264 * 1024 && (c.halt(`The program fills or copies ${n} bytes at once, more than the chip has memory: it stands still here`), true);
const set: Fn = (c) => {
  const [to, v, n] = c.r as unknown as [number, number, number];
  if (tooLong(c, n)) return 0;
  for (let i = 0; i < n; i++) c.write8((to + i) >>> 0, v & 255);
  return n >> 2;
};
const copy: Fn = (c) => {
  const [to, from, n] = c.r as unknown as [number, number, number];
  if (tooLong(c, n)) return 0;
  for (let i = 0; i < n; i++) c.write8((to + i) >>> 0, c.read8((from + i) >>> 0));
  return n >> 1;
};
const stops = (what: string): Fn => (c) => (c.halt(what), 0);
const noFlash = "The program changes its own flash memory, which isn't simulated: it stands still here";

const NAMED: [string, Fn][] = [
  ["P3", ({ r }) => {
    let n = 0;
    for (let x = r[0]!; x; x = (x & (x - 1)) >>> 0) n++;
    r[0] = n;
    return 20;
  }],
  ["R3", ({ r }) => {
    let y = 0;
    for (let i = 0; i < 32; i++) y = (y << 1) | ((r[0]! >>> i) & 1);
    r[0] = y >>> 0;
    return 22;
  }],
  ["L3", ({ r }) => ((r[0] = Math.clz32(r[0]!)), 10)],
  ["T3", ({ r }) => ((r[0] = r[0] === 0 ? 32 : 31 - Math.clz32(r[0]! & -r[0]!)), 11)],
  ["MS", set], ["S4", set], ["MC", copy], ["C4", copy],
  // Making the flash readable again: it always is here.
  ["IF", () => 0], ["EX", () => 0], ["FC", () => 0], ["CX", () => 0],
  ["RE", stops(noFlash)], ["RP", stops(noFlash)],
  ["UB", stops("The program restarts the Pico as a USB drive (BOOTSEL): it stands still here")],
  ["WV", stops("The program starts a wait only the chip's second core does, which isn't simulated: it stands still here")],
];

const CODE = 0x100;
/** The function at a ROM address, by (address − CODE) / 4. */
const FNS: Fn[] = [];
export const romFunction = (pc: number): Fn | undefined => (pc >= CODE && (pc - CODE) % 4 === 0 ? FNS[(pc - CODE) >> 2] : undefined);

const put = (fn: Fn): number => {
  FNS.push(fn);
  return CODE + 4 * (FNS.length - 1) + 1; // + 1: Thumb
};
const code = (s: string) => s.charCodeAt(0) | (s.charCodeAt(1) << 8);

/** The ROM's image: its tables, and nothing where the functions stand (they are run here instead). */
export const ROM: Uint32Array = (() => {
  const rom = new Uint8Array(16384), v = new DataView(rom.buffer);
  let at = 0x800;
  // rom_table_lookup(table, code): the entry's value, 0 where there is none. No figure is given: a load, a compare, a
  // step and a branch for each entry, by the Cortex-M0+'s own cycles.
  v.setUint16(0x18, put((c) => {
    let p = c.r[0]!;
    const want = c.r[1]!;
    c.r[0] = 0;
    let cycles = 0;
    for (let k = 0; k < 256; k++, p += 4, cycles += 6) {
      const x = c.read16(p);
      if (x === 0) break;
      if (x === want) {
        c.r[0] = c.read16(p + 2);
        break;
      }
    }
    return cycles;
  }), true);
  const list = (entries: [string, number][]): number => {
    const start = at;
    for (const [k, x] of entries) {
      v.setUint16(at, code(k), true);
      v.setUint16(at + 2, x, true);
      at += 4;
    }
    at += 4;
    return start;
  };
  const text = (s: string) => {
    const start = at;
    for (const ch of s) rom[at++] = ch.charCodeAt(0);
    at = (at + 4) & ~3;
    return start;
  };
  const maths = (dbl: boolean) => {
    const start = at, none = put(stops("The program calls a floating point function the boot ROM doesn't have: it stands still here"));
    for (let i = 0; i < 0x80; i += 4) v.setUint32(start + i, none, true);
    for (const [o, fn] of table(dbl)) v.setUint32(start + o, put(fn), true);
    at += 0x80;
    return start;
  };
  rom.set([0x4d, 0x75, 0x01, 3], 0x10); // 'M', 'u', 1; version 3
  v.setUint16(0x14, list(NAMED.map(([k, fn]) => [k, put(fn)])), true);
  v.setUint16(0x16, list([["CR", text("Qixi's own stand-in for the boot ROM")], ["GR", text("")], ["SF", maths(false)], ["SD", maths(true)]]), true);
  return new Uint32Array(rom.buffer);
})();

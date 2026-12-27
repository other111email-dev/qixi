/**
 * A Pico's program file as the flash it fills (D0538): .uf2, .elf or .bin. The file may come from anywhere, so every length
 * is checked before it is used. From the RP2040 datasheet (RP-008371-DS): flash begins at 0x10000000 (2.6.3), its first
 * 256 bytes are the second boot stage whose last word is a CRC32 of the rest (2.8.1.3.1), and UF2 as in 2.8.4.2.
 */
import { PICO_FLASH_BYTES } from "@zhinu/core";

export const FLASH = 0x10000000;
const RAM = 0x20000000;
const UF2 = { start0: 0x0a324655, start1: 0x9e5d5157, end: 0x0ab16f30, rp2040: 0xe48bff56, rp2350: [0xe48bff57, 0xe48bff59, 0xe48bff5a, 0xe48bff5b] };

const RAM_ONLY = "This program was built to run from memory (RAM), without the flash; only programs in flash run here";

/** The boot stage's checksum: polynomial 0x04c11db7, not reflected, from all ones, nothing at the end. */
export function bootCrc(first252: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of first252) {
    c ^= b << 24;
    for (let i = 0; i < 8; i++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1;
  }
  return c >>> 0;
}

function fromUf2(d: DataView, flash: Uint8Array): void {
  let any = false, ram = false, other = false;
  const n = Math.floor(d.byteLength / 512);
  if (d.byteLength % 512) throw new Error("This .uf2 is cut short: its length isn't a whole number of 512-byte blocks");
  for (let i = 0; i < n; i++) {
    const o = i * 512, u = (k: number) => d.getUint32(o + k, true);
    if (u(0) !== UF2.start0 || u(4) !== UF2.start1 || u(508) !== UF2.end) throw new Error(`This isn't a UF2 file: block ${i + 1} doesn't begin and end as one`);
    const flags = u(8), at = u(12), size = u(16), family = flags & 0x2000 ? u(28) : UF2.rp2040;
    if (flags & 1) continue; // not for the main flash
    if (family !== UF2.rp2040) {
      if (UF2.rp2350.includes(family)) other = true;
      continue;
    }
    if (size > 476) throw new Error(`Block ${i + 1} of this .uf2 says it has more in it than fits`);
    if (at >= RAM && at < RAM + 0x42000) ram = true;
    else if (at < FLASH || at + size > FLASH + PICO_FLASH_BYTES) throw new Error(`This program goes beyond a Pico's 2 MB of flash (block ${i + 1})`);
    else {
      flash.set(new Uint8Array(d.buffer, d.byteOffset + o + 32, size), at - FLASH);
      any = true;
    }
  }
  if (!any) throw new Error(ram ? RAM_ONLY : other ? "This program is for a Pico 2 (RP2350), not a Pico (RP2040)" : "There is nothing for a Pico's flash in this .uf2");
}

function fromElf(d: DataView, flash: Uint8Array): void {
  // ELF32 little-endian for Arm (e_machine 40), its program headers: what goes where in flash.
  if (d.byteLength < 52 || d.getUint8(4) !== 1 || d.getUint8(5) !== 1 || d.getUint16(18, true) !== 40) throw new Error("This .elf isn't for an Arm chip such as the Pico's");
  const off = d.getUint32(28, true), size = d.getUint16(42, true), n = d.getUint16(44, true);
  if (size < 32 || off + n * size > d.byteLength) throw new Error("This .elf is cut short");
  // Each part is a place of its own: 64 are more than any linker makes, and none may lie over another, or a small file could hold a lot of work.
  if (n > 64) throw new Error(`This .elf has ${n} parts, more than a program for a Pico has`);
  let any = false, ram = false;
  const taken: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const p = off + i * size, u = (k: number) => d.getUint32(p + k, true);
    const from = u(4), at = u(12), length = u(16);
    if (u(0) !== 1 || length === 0) continue;
    if (from + length > d.byteLength) throw new Error("This .elf is cut short");
    if (at >= RAM && at < RAM + 0x42000) ram = true;
    else if (at < FLASH || at + length > FLASH + PICO_FLASH_BYTES) throw new Error("This program has a part outside a Pico's 2 MB of flash: is it for another chip?");
    else {
      if (taken.some(([a, b]) => at < b && at + length > a)) throw new Error("Two parts of this .elf lie over each other in the flash");
      taken.push([at, at + length]);
      flash.set(new Uint8Array(d.buffer, d.byteOffset + from, length), at - FLASH);
      any = true;
    }
  }
  if (!any) throw new Error(ram ? RAM_ONLY : "There is nothing to run in this .elf");
}

/** The program as the bytes of a Pico's flash (0xff where it has nothing); throws, in plain words, where a real Pico wouldn't start it. */
export function picoFlash(name: string, bytes: Uint8Array): Uint8Array {
  const flash = new Uint8Array(PICO_FLASH_BYTES).fill(0xff);
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (/\.uf2$/i.test(name)) fromUf2(d, flash);
  else if (/\.elf$/i.test(name) || (bytes.length > 4 && d.getUint32(0, false) === 0x7f454c46)) {
    if (bytes.length < 4 || d.getUint32(0, false) !== 0x7f454c46) throw new Error(`${name} isn't an ELF file`);
    fromElf(d, flash);
  } else if (/\.bin$/i.test(name)) {
    if (bytes.length > flash.length) throw new Error("This program is bigger than a Pico's 2 MB of flash");
    flash.set(bytes);
  } else throw new Error(`${name} isn't a Pico's program: a .uf2, .elf or .bin is`);
  const f = new DataView(flash.buffer);
  if (bootCrc(flash.subarray(0, 252)) !== f.getUint32(252, true)) throw new Error("The first 256 bytes of this program (its boot stage) have a wrong checksum: a real Pico wouldn't start it");
  const start = f.getUint32(0x104, true);
  if (!(start & 1) || start < FLASH || start >= FLASH + PICO_FLASH_BYTES) throw new Error("This program has no usable start address after its boot stage: a real Pico wouldn't run it");
  return flash;
}

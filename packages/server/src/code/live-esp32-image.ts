/**
 * An ESP32's flash as a live run and a real board have it (Q0114), made of the two .elf files a build ends with: Espressif's
 * second boot stage and the program. Espressif's esptool and gen_esp32part.py do the same; here, so that no Python
 * program has to run in the build's fence.
 *
 * Formats: Espressif's "Firmware Image Format" (esptool documentation) and "Partition Tables" (ESP-IDF v5.5 API guides);
 * the places in flash are the Arduino core's (boards.txt of 3.3.8, esp32: boot stage at 0x1000, default.csv).
 */
import { createHash } from "node:crypto";
import { ESP32_FLASH_BYTES } from "@zhinu/core";

import { APP_AT, BOOT_AT, TABLE_AT } from "./live-esp32.ts";
/** tools/partitions/default.csv: name, type, subtype, place, size. */
const PARTITIONS: [string, number, number, number, number][] = [
  ["nvs", 1, 0x02, 0x9000, 0x5000], ["otadata", 1, 0x00, 0xe000, 0x2000], ["app0", 0, 0x10, APP_AT, 0x140000],
  ["app1", 0, 0x11, 0x150000, 0x140000], ["spiffs", 1, 0x82, 0x290000, 0x160000], ["coredump", 1, 0x03, 0x3f0000, 0x10000],
];
/** tools/partitions/huge_app.csv, the ESP32-CAM's in boards.txt: one program of up to 3 MB. */
const HUGE_APP: typeof PARTITIONS = [
  ["nvs", 1, 0x02, 0x9000, 0x5000], ["otadata", 1, 0x00, 0xe000, 0x2000], ["app0", 0, 0x10, APP_AT, 0x300000], ["spiffs", 1, 0x82, 0x310000, 0xe0000], ["coredump", 1, 0x03, 0x3f0000, 0x10000],
];
/** The most a program may take. */
export const ESP32_APP_BYTES = 0x140000, ESP32CAM_APP_BYTES = 0x300000;
/** e_machine of an Xtensa .elf. */
const XTENSA = 94;
/** The chip maps flash into its memory in pages of 64 KB, so what stays in flash has the same place in its page there. */
const PAGE = 0x10000;
const inFlash = (a: number) => (a >= 0x3f400000 && a < 0x3f800000) || (a >= 0x400d0000 && a < 0x40400000);
const u32 = (...v: number[]) => { const b = Buffer.alloc(4 * v.length); v.forEach((x, i) => b.writeUInt32LE(x >>> 0, 4 * i)); return b; };

interface Segment { address: number; bytes: Buffer }
function segments(elf: Buffer): { entry: number; all: Segment[] } {
  if (elf.length < 52 || elf.readUInt32BE(0) !== 0x7f454c46 || elf[4] !== 1 || elf[5] !== 1 || elf.readUInt16LE(18) !== XTENSA) throw new Error("This isn't a program for an ESP32 (an Xtensa .elf)");
  const at = elf.readUInt32LE(28), size = elf.readUInt16LE(42), count = elf.readUInt16LE(44), all: Segment[] = [];
  if (size < 32 || count > 64 || at + size * count > elf.length) throw new Error("This .elf is cut short");
  for (let i = 0; i < count; i++) {
    const h = at + i * size, from = elf.readUInt32LE(h + 4), address = elf.readUInt32LE(h + 8), length = elf.readUInt32LE(h + 16);
    if (elf.readUInt32LE(h) !== 1 || !length) continue;
    if (from + length > elf.length) throw new Error("This .elf is cut short");
    all.push({ address, bytes: Buffer.concat([elf.subarray(from, from + length), Buffer.alloc(-length & 3)]) });
  }
  if (!all.length) throw new Error("There is nothing to run in this .elf");
  return { entry: elf.readUInt32LE(24), all: all.sort((a, b) => a.address - b.address) };
}

/** A program as the chip's boot stages read it: 24 bytes, segments, a checksum, a SHA-256 of all that. */
export function espImage(elf: Buffer): Buffer {
  const { entry, all } = segments(elf), parts: Buffer[] = [];
  let length = 24, sum = 0xef, count = 0;
  const add = (address: number, bytes: Buffer) => {
    // By fours: this runs on the server's main thread, over a megabyte (segments are whole words).
    let four = 0;
    for (let i = 0; i < bytes.length; i += 4) four ^= bytes.readInt32LE(i);
    sum ^= (four ^ (four >>> 8) ^ (four >>> 16) ^ (four >>> 24)) & 255;
    parts.push(u32(address, bytes.length), bytes);
    length += 8 + bytes.length;
    count++;
  };
  // The one with the program's description first: the boot stage looks for it there.
  for (const s of [...all.filter((x) => inFlash(x.address)).slice(0, 1), ...all.filter((x) => !inFlash(x.address)), ...all.filter((x) => inFlash(x.address)).slice(1)]) {
    if (inFlash(s.address)) {
      // A segment for no address fills up to the same place in a page.
      const off = ((s.address % PAGE) - ((length + 8) % PAGE) + PAGE) % PAGE;
      if (off) add(0, Buffer.alloc(off < 8 ? off + PAGE - 8 : off - 8));
    }
    add(s.address, s.bytes);
  }
  // Mode DIO, 4 MB at 40 MHz; no flash pins of its own; any chip revision; a SHA-256 follows.
  const head = Buffer.from([0xe9, count, 2, 0x20, 0, 0, 0, 0, 0xee, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 0, 0, 0, 0, 1]);
  head.writeUInt32LE(entry >>> 0, 4);
  const tail = Buffer.alloc(16 - (length % 16));
  tail[tail.length - 1] = sum;
  const body = Buffer.concat([head, ...parts, tail]);
  return Buffer.concat([body, createHash("sha256").update(body).digest()]);
}

function partitionTable(parts: typeof PARTITIONS): Buffer {
  const rows = Buffer.concat(parts.map(([name, type, sub, at, size]) => Buffer.concat([Buffer.from([0xaa, 0x50, type, sub]), u32(at, size), Buffer.from(name.padEnd(20, "\0"), "latin1")])));
  const all = Buffer.concat([rows, Buffer.from([0xeb, 0xeb]), Buffer.alloc(14, 0xff), createHash("md5").update(rows).digest()]);
  return Buffer.concat([all, Buffer.alloc(0xc00 - all.length, 0xff)]);
}

/** From the flash's first byte to the program's last, as "merged.bin" of the Arduino IDE has it. */
export function esp32Flash(boot: Buffer, app: Buffer, cam = false): Buffer {
  const a = espImage(app), b = espImage(boot);
  if (a.length > (cam ? ESP32CAM_APP_BYTES : ESP32_APP_BYTES)) throw new Error("The program is too big for the ESP32's flash");
  if (BOOT_AT + b.length > TABLE_AT) throw new Error("The ESP32's boot stage in the Arduino core is bigger than its place");
  const out = Buffer.alloc(APP_AT + a.length, 0xff);
  b.copy(out, BOOT_AT);
  partitionTable(cam ? HUGE_APP : PARTITIONS).copy(out, TABLE_AT);
  // Which of the two places for a program was started last: nothing said yet, so the first.
  a.copy(out, APP_AT);
  return out;
}

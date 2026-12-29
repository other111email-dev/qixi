/**
 * What the live run reads from a build's .elf (D0528): which source line each address belongs to (DWARF's line table) and
 * where the global variables and functions are (the symbol table). Only reads: nothing in the file is run or followed.
 * A build may come with a cell from someone else, so it is read in the live run's worker, a read past the end throws, and
 * the counts have limits.
 *
 * Formats: "Tool Interface Standard: ELF" 1.2 (32-bit, little endian) and "DWARF Debugging Information Format", versions
 * 2 to 4, section 6.2 (avr-gcc 7.3 writes version 2). AVR data addresses are 0x800000 up in the file. For ARM (a Pico,
 * D0538) data is in RAM from 0x20000000, and a function's address has its lowest bit set, which only says "Thumb". For
 * Xtensa (an ESP32, Q0114) data is in RAM from 0x3ffae000.
 */
export interface LineRow { address: number; file: string; line: number }
export interface ElfSymbol { name: string; address: number; size: number; kind: "object" | "function" }
export interface ElfInfo {
  /** For a 32-bit chip (ARM, Xtensa), whose int has 4 bytes; else an AVR. */
  wide: boolean;
  /** Statement starts, by address; `end` rows close a run of addresses and have line 0. */
  lines: LineRow[];
  symbols: ElfSymbol[];
}

const DATA = 0x800000;
/** Most sections read. A Pico's program has one for every function of Arduino's core, over a thousand. */
const SECTIONS_MAX = 1000, ARM_SECTIONS_MAX = 5000;
/** e_machine. */
const ARM = 40, XTENSA = 94;
/** Where data can be: a Pico's RAM, and an ESP32's (its memory map: what is above are its instructions). */
const ARM_DATA = [0x20000000, 0x40000000], ESP32_DATA = [0x3ffae000, 0x40000000];
const LINES_MAX = 500_000;
const SYMBOLS_MAX = 50_000;
const broken = (): never => {
  throw new Error("The build's .elf can't be read: build the program again");
};

export function readElf(b: Buffer): ElfInfo {
  try {
    return read(b);
  } catch {
    return broken();
  }
}

function read(b: Buffer): ElfInfo {
  if (b.length < 52 || b.readUInt32BE(0) !== 0x7f454c46 || b[4] !== 1 || b[5] !== 1) throw new Error("Not a 32-bit .elf file");
  const at = b.readUInt32LE(32), size = b.readUInt16LE(46), count = b.readUInt16LE(48), names = b.readUInt16LE(50);
  const text = (from: number) => {
    if (from >= b.length) broken();
    const part = b.subarray(from, from + 400), z = part.indexOf(0);
    return part.toString("utf8", 0, z < 0 ? part.length : z);
  };
  if (size < 40 || count > (b.readUInt16LE(18) === ARM ? ARM_SECTIONS_MAX : SECTIONS_MAX)) broken();
  const head = (i: number) => {
    const h = at + i * size;
    return { name: b.readUInt32LE(h), type: b.readUInt32LE(h + 4), offset: b.readUInt32LE(h + 16), size: b.readUInt32LE(h + 20), link: b.readUInt32LE(h + 24) };
  };
  const sections = Array.from({ length: count }, (_, i) => head(i));
  const strings = sections[names] ?? broken();
  const byName = new Map(sections.map((s) => [text(strings.offset + s.name), s]));

  const symbols: ElfSymbol[] = [], machine = b.readUInt16LE(18), arm = machine === ARM, wide = arm || machine === XTENSA, [data, end] = arm ? ARM_DATA : wide ? ESP32_DATA : [DATA, Infinity];
  const tab = byName.get(".symtab");
  if (tab) {
    const str = (sections[tab.link] ?? broken()).offset;
    if (tab.offset + tab.size > b.length) broken();
    for (let o = tab.offset; o + 16 <= tab.offset + tab.size; o += 16) {
      const type = b[o + 12]! & 15;
      if (type !== 1 && type !== 2) continue;
      const address = b.readUInt32LE(o + 4), bytes = b.readUInt32LE(o + 8);
      if (type === 1 && (address < data! || address >= end!)) continue; // tables in flash
      if (symbols.length >= SYMBOLS_MAX) broken();
      symbols.push({ name: text(str + b.readUInt32LE(o)), address: wide ? (type === 1 || !arm ? address : address & ~1) >>> 0 : type === 1 ? address - DATA : address, size: bytes, kind: type === 1 ? "object" : "function" });
    }
  }
  const dl = byName.get(".debug_line");
  return { wide, symbols, lines: dl ? readLines(b.subarray(dl.offset, dl.offset + dl.size)) : [] };
}

function readLines(b: Buffer): LineRow[] {
  const rows: LineRow[] = [];
  let p = 0;
  const u8 = () => (p >= 0 && p < b.length ? b[p++]! : broken());
  const uleb = () => {
    let v = 0, s = 0, x: number;
    do {
      x = u8();
      if (s > 63) broken();
      v += (x & 127) * 2 ** s;
      s += 7;
    } while (x & 128);
    return v;
  };
  const sleb = () => {
    let v = 0, s = 0, x: number;
    do {
      x = u8();
      if (s > 63) broken();
      v += (x & 127) * 2 ** s;
      s += 7;
    } while (x & 128);
    return x & 64 ? v - 2 ** s : v;
  };
  const cstr = () => {
    const z = b.indexOf(0, p);
    if (z < 0 || z - p > 4096) broken();
    const s = b.toString("utf8", p, z);
    p = z + 1;
    return s;
  };
  while (p + 10 < b.length) {
    const end = p + 4 + b.readUInt32LE(p);
    const version = b.readUInt16LE(p + 4);
    const program = p + 10 + b.readUInt32LE(p + 6);
    if (end > b.length || program > end) broken();
    if (version < 2 || version > 4) {
      p = end;
      continue;
    }
    p += 10;
    const step = u8();
    if (version >= 4) p++;
    const stmt0 = u8() !== 0;
    const base = b.readInt8(p++), range = u8(), first = u8();
    if (range === 0 || first === 0) broken();
    const lengths = [0, ...b.subarray(p, p + first - 1)];
    p += first - 1;
    const dirs = [""];
    while (b[p]) dirs.push(cstr());
    p++;
    const files = [""];
    const entry = () => {
      const n = cstr(), d = uleb();
      uleb();
      uleb();
      files.push(dirs[d] ? `${dirs[d]}/${n}` : n);
    };
    while (b[p]) entry();
    p = program;
    let address = 0, file = 1, line = 1, stmt = stmt0;
    const reset = () => ((address = 0), (file = 1), (line = 1), (stmt = stmt0));
    const row = (closes = false) => {
      if (rows.length >= LINES_MAX) broken();
      if (closes) rows.push({ address, file: "", line: 0 });
      else if (stmt) rows.push({ address, file: files[file] ?? "", line });
    };
    while (p < end) {
      const op = u8();
      if (op >= first) {
        const a = op - first;
        address += Math.floor(a / range) * step;
        line += base + (a % range);
        row();
      } else if (op === 0) {
        const n = uleb(), next = p + n, sub = u8();
        if (sub === 1) {
          row(true);
          reset();
        } else if (sub === 2) address = b.readUInt32LE(p);
        else if (sub === 3) entry();
        p = next;
      } else if (op === 1) row();
      else if (op === 2) address += uleb() * step;
      else if (op === 3) line += sleb();
      else if (op === 4) file = uleb();
      else if (op === 5) uleb();
      else if (op === 6) stmt = !stmt;
      else if (op === 8) address += Math.floor((255 - first) / range) * step;
      else if (op === 9) {
        address += b.readUInt16LE(p);
        p += 2;
      } else for (let i = 0; i < (lengths[op] ?? 0); i++) uleb();
    }
    p = end;
  }
  return rows.sort((a, z) => a.address - z.address || a.line - z.line);
}

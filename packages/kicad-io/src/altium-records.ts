/**
 * Altium schematic records (D0059): a .SchDoc is a compound file whose
 * "FileHeader" stream holds length-prefixed records of "|KEY=VALUE|" text.
 * Read as KiCad 9.0.8 does (common/io/altium/altium_binary_parser.cpp,
 * ALTIUM_BINARY_PARSER::ReadProperties): 4-byte little-endian length, top
 * byte non-zero for binary records (skipped), text in ISO-8859-1 unless the
 * key starts with %UTF8%, keys upper-cased, values trimmed, "ÿ" read as a space.
 * Older .SchDoc files are plain text ("Schematic Capture Ascii File Version
 * 5.0"): one record per line, a line ending in "|>" continues on the next
 * (ALTIUM_ASCII_PARSER::ReadProperties, SCH_IO_ALTIUM::ParseASCIISchematic).
 */
import { readCompoundFile } from "./cfb.ts";

export type AltiumRecord = Record<string, string>;

const latin1 = (b: Uint8Array) => {
  let s = "";
  for (const c of b) s += String.fromCharCode(c);
  return s;
};

/** Bytes held one per character → UTF-8 text (no TextDecoder in the portable packages). */
function utf8(bytes: string): string {
  try {
    return decodeURIComponent(bytes.replace(/[\s\S]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`));
  } catch {
    return bytes;
  }
}

/** Records of a property-list stream (FileHeader, Additional, …). */
export function readRecords(stream: Uint8Array): AltiumRecord[] {
  const v = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  const out: AltiumRecord[] = [];
  let pos = 0;
  while (pos + 4 <= stream.length) {
    const word = v.getUint32(pos, true);
    pos += 4;
    const binary = (word & 0xff000000) !== 0;
    const length = word & 0x00ffffff;
    if (length > stream.length - pos) break;
    const body = stream.subarray(pos, pos + length);
    pos += length;
    if (binary || length === 0) continue;
    const text = body[length - 1] === 0 ? body.subarray(0, length - 1) : body;
    out.push(parseProperties(text));
  }
  return out;
}

/** "|KEY=VALUE|KEY2=VALUE2" → { KEY: "VALUE", … } (first value of a key wins, as std::map::insert). */
export function parseProperties(bytes: Uint8Array): AltiumRecord {
  const s = latin1(bytes);
  const kv: AltiumRecord = {};
  for (const part of s.split("|")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim().toUpperCase();
    const raw = part.slice(eq + 1);
    let value = key.startsWith("%UTF8%") ? utf8(raw) : raw;
    if (key !== "PATTERN" && key !== "SOURCEFOOTPRINTLIBRARY") value = value.replace(/ÿ/g, " ");
    if (!(key in kv)) kv[key] = value.trim();
  }
  return kv;
}

/**
 * The "Additional" stream's records (binary files only): harness connectors,
 * entries, types and signal harnesses (SCH_IO_ALTIUM::ParseAdditional).
 */
export function schDocAdditional(file: Uint8Array): AltiumRecord[] {
  if (latin1(file.subarray(0, ASCII_HEADER.length)).toUpperCase() === ASCII_HEADER.toUpperCase()) return [];
  const s = readCompoundFile(file).read(["Additional"]);
  return s ? readRecords(s).filter((r) => r.RECORD !== undefined) : [];
}

/** Records of an ASCII .SchDoc: one per line, "|>" at the end of a line joins the next. */
export function readAsciiRecords(file: Uint8Array): AltiumRecord[] {
  const out: AltiumRecord[] = [];
  let pending = "";
  for (const line of latin1(file).split(/\r?\n/)) {
    if (line.endsWith("|>")) {
      pending += line.slice(0, -2);
      continue;
    }
    const text = pending + line;
    pending = "";
    if (!text.trim()) continue;
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
    out.push(parseProperties(bytes));
  }
  return out;
}

const ASCII_HEADER = "|HEADER=Protel for Windows - Schematic Capture Ascii File";

/** The records of a .SchDoc file, in file order (record N's OWNERINDEX refers to them by position). */
export function schDocRecords(file: Uint8Array): AltiumRecord[] {
  if (latin1(file.subarray(0, ASCII_HEADER.length)).toUpperCase() === ASCII_HEADER.toUpperCase()) return readAsciiRecords(file);
  const cf = readCompoundFile(file);
  const header = cf.read(["FileHeader"]);
  if (!header) throw new Error("Not an Altium schematic: no FileHeader stream");
  return readRecords(header);
}

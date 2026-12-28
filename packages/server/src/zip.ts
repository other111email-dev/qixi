/**
 * A small .zip writer and reader for the host (D0180): deflate through node:zlib, no dependency.
 * Format: PKWARE APPNOTE.TXT 6.3.x (local file headers, central directory, end record; UTF-8 names,
 * flag bit 11). The web app has its own stored-only writer (apps/zhinu/web/src/zip.ts, D0051).
 */
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";

export interface ZipEntry {
  name: string;
  data: Uint8Array;
  /** A symbolic link (its Unix mode says so): `data` is where it points. Set by readZip only. */
  link?: true;
}

/** DOS date/time for a fixed moment, so the same files give the same zip. */
const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

export function writeZip(entries: ZipEntry[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, "utf8");
    const raw = Buffer.from(e.data);
    const crc = crc32(raw);
    const packed = deflateRawSync(raw, { level: 9 });
    const store = packed.length >= raw.length;
    const body = store ? raw : packed;
    const method = store ? 0 : 8;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, name, body);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(DOS_TIME, 12);
    cd.writeUInt16LE(DOS_DATE, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(body.length, 20);
    cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(name.length, 28);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, name);
    offset += local.length + name.length + body.length;
  }
  const cdSize = central.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cdSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...central, end]);
}

/** Read a zip (stored or deflated entries, via the central directory); checks each CRC. `limits`: for one that came from outside, the most files and unpacked bytes. */
export function readZip(buf: Uint8Array, limits: { entries: number; bytes: number } = { entries: Infinity, bytes: Infinity }): ZipEntry[] {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  let end = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (b.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error("not a zip file (no end of central directory)");
  const count = b.readUInt16LE(end + 10);
  let p = b.readUInt32LE(end + 16);
  if (count > limits.entries) throw new Error(`zip: more than ${limits.entries} files`);
  const out: ZipEntry[] = [];
  let room = limits.bytes;
  for (let k = 0; k < count; k++) {
    if (b.readUInt32LE(p) !== 0x02014b50) throw new Error("zip: bad central directory");
    const method = b.readUInt16LE(p + 10), crc = b.readUInt32LE(p + 16), size = b.readUInt32LE(p + 20);
    const nameLen = b.readUInt16LE(p + 28), extra = b.readUInt16LE(p + 30), comment = b.readUInt16LE(p + 32), mode = b.readUInt32LE(p + 38) >>> 16, at = b.readUInt32LE(p + 42);
    const name = b.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    const start = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28);
    const body = b.subarray(start, start + size);
    const data = method === 0 ? Buffer.from(body) : method === 8 ? inflateRawSync(body, Number.isFinite(room) ? { maxOutputLength: Math.max(1, room) } : {}) : (() => { throw new Error(`zip: ${name} uses method ${method}`); })();
    if (crc32(data) !== crc) throw new Error(`zip: ${name} is damaged (CRC)`);
    if ((room -= data.length) < 0) throw new Error(`zip: more than ${limits.bytes} bytes unpacked`);
    out.push({ name, data, ...((mode & 0o170000) === 0o120000 ? { link: true as const } : {}) });
    p += 46 + nameLen + extra + comment;
  }
  return out;
}

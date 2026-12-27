/**
 * The project file on disk (Qixi Q0063): a zip written and read one entry at a time, so a large project never sits in
 * memory whole. Written for one use: files this module wrote, and files that pretend to be one.
 *
 * Reading treats the file as hostile. Everything is checked from the zip's directory before a byte is unpacked: names
 * (`nameProblem`), kinds (plain files only: no links, folders or devices), sizes and their sum, doubles. Unpacking stops
 * at the size the directory said. Nothing is run, and no entry is written anywhere but where `place` says.
 *
 * Format: PKWARE APPNOTE.TXT 6.3.x, stored or deflated entries, no zip64, no encryption (see also ../zip.ts, the small
 * in-memory one).
 */
import { createHash } from "node:crypto";
import { type FileHandle, open } from "node:fs/promises";
import { promisify } from "node:util";
import { crc32, deflateRaw, inflateRaw } from "node:zlib";
import { PROJECT_COPY_LIMITS } from "@zhinu/core";

const deflate = promisify(deflateRaw), inflate = promisify(inflateRaw);

export class ProjectCopyError extends Error {}
/** Refuse a file: why, and that nothing happened. */
export const refuseFile = (why: string): never => {
  throw new ProjectCopyError(`Not taken in: ${why}. Nothing was changed.`);
};

const MB = 1024 * 1024;
const WINDOWS_NAMES = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(\.|$)/i;

/** Why a path can't be a file in a project file (undefined: it can). Holds for Linux, macOS and Windows, whichever this is. */
export function nameProblem(path: string): string | undefined {
  if (!path) return "an empty name";
  if (path.startsWith("/") || /^[A-Za-z]:/.test(path)) return "a path from the top of a disk";
  if (path.includes("\\")) return "a backslash in a name";
  if (Buffer.byteLength(path) > 1000) return "a path over 1000 characters";
  for (const part of path.split("/")) {
    if (part === "") return "an empty folder name";
    if (part === "." || part === "..") return `"${part}" in a path`;
    if (part.startsWith(".")) return "a hidden file";
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(part)) return "a control character in a name";
    if (/[<>:"|?*]/.test(part) || /[. ]$/.test(part) || WINDOWS_NAMES.test(part)) return "a name Windows can't have";
    if (Buffer.byteLength(part) > 240) return "a name over 240 characters";
  }
  return undefined;
}
/** Two names a disk may take for one: macOS and Windows don't tell case or accents' spelling apart. */
export const sameName = (path: string) => path.normalize("NFC").toLowerCase();

/** Doubles and a file where another needs a folder. */
export function doubled(paths: Iterable<string>): string | undefined {
  const files = new Set<string>(), folders = new Set<string>();
  // How a folder is spelled the first time: `A/x` beside `a/y` is two folders on Linux and one elsewhere.
  const spelled = new Map<string, string>();
  for (const p of paths) {
    const k = sameName(p);
    if (files.has(k)) return p;
    files.add(k);
    const parts = p.split("/");
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join("/"), dk = sameName(dir);
      if ((spelled.get(dk) ?? dir) !== dir) return p;
      spelled.set(dk, dir);
      folders.add(dk);
    }
  }
  for (const f of files) if (folders.has(f)) return f;
  return undefined;
}

export async function sha256(data: Uint8Array): Promise<string> {
  const h = createHash("sha256");
  for (let at = 0; at < data.length; at += 8 * MB) {
    h.update(data.subarray(at, at + 8 * MB));
    if (at + 8 * MB < data.length) await new Promise<void>((ok) => setImmediate(ok));
  }
  return h.digest("hex");
}

/** DOS date/time for a fixed moment, as ../zip.ts: the times of the files are the manifest's business, not the zip's. */
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

/** Writes a zip entry by entry; `close` writes its directory. */
export class ArchiveWriter {
  private readonly file: FileHandle;
  private central: Buffer[] = [];
  private count = 0;
  bytes = 0;

  private constructor(file: FileHandle) {
    this.file = file;
  }

  static async create(path: string): Promise<ArchiveWriter> {
    return new ArchiveWriter(await open(path, "wx", 0o600));
  }

  private async put(b: Uint8Array): Promise<void> {
    await this.file.writeFile(b);
    this.bytes += b.length;
  }

  async add(name: string, data: Uint8Array): Promise<void> {
    const packed = await deflate(data);
    const store = packed.length >= data.length, body = store ? data : packed;
    const n = Buffer.from(name, "utf8"), crc = crc32(data), method = store ? 0 : 8, at = this.bytes;
    if (at + body.length + n.length + 200 > PROJECT_COPY_LIMITS.packedBytes) throw new Error(`The project is over ${PROJECT_COPY_LIMITS.packedBytes / MB} MB as a file, more than one may be. Simulation results and imported 3D models are usually the largest: delete old runs you don't need, then make it again`);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26);
    await this.put(local);
    await this.put(n);
    await this.put(body);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(DOS_DATE, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(body.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(n.length, 28);
    cd.writeUInt32LE(at, 42);
    this.central.push(cd, n);
    this.count++;
  }

  async close(): Promise<void> {
    const dir = Buffer.concat(this.central), at = this.bytes;
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(this.count, 8);
    end.writeUInt16LE(this.count, 10);
    end.writeUInt32LE(dir.length, 12);
    end.writeUInt32LE(at, 16);
    await this.put(dir);
    await this.put(end);
    await this.file.close();
  }

  /** Give up: the caller deletes the file. */
  async abort(): Promise<void> {
    await this.file.close().catch(() => undefined);
  }
}

export interface ArchiveEntry {
  name: string;
  size: number;
  packed: number;
  method: number;
  crc: number;
  at: number;
}

/** Reads what `ArchiveWriter` wrote, and refuses the rest. */
export class ArchiveReader {
  private readonly file: FileHandle;
  private readonly length: number;
  readonly entries: ArchiveEntry[];

  private constructor(file: FileHandle, length: number, entries: ArchiveEntry[]) {
    this.file = file;
    this.length = length;
    this.entries = entries;
  }

  static async open(path: string): Promise<ArchiveReader> {
    const file = await open(path, "r");
    try {
      const length = (await file.stat()).size;
      return new ArchiveReader(file, length, await directory(file, length));
    } catch (e) {
      await file.close();
      throw e;
    }
  }

  close(): Promise<void> {
    return this.file.close();
  }

  /** One entry's bytes, checked: never more than its directory line said. */
  async read(e: ArchiveEntry): Promise<Buffer> {
    const damaged = (): never => refuseFile("the file is damaged (copy it over again)");
    const head = await bytesAt(this.file, e.at, 30, this.length);
    if (head.readUInt32LE(0) !== 0x04034b50) return damaged();
    const nameLen = head.readUInt16LE(26);
    // The two places a name is written must agree: some programs read one, some the other.
    if ((await bytesAt(this.file, e.at + 30, nameLen, this.length)).toString("utf8") !== e.name || head.readUInt16LE(8) !== e.method) return damaged();
    const body = await bytesAt(this.file, e.at + 30 + nameLen + head.readUInt16LE(28), e.packed, this.length);
    let data: Buffer = body;
    if (e.method === 8)
      try {
        data = await inflate(body, { maxOutputLength: Math.max(1, e.size) });
      } catch (err) {
        return (err as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE" ? refuseFile("a file in it is larger than it says") : damaged();
      }
    if (data.length !== e.size || crc32(data) !== e.crc) return damaged();
    return data;
  }
}

async function bytesAt(file: FileHandle, at: number, length: number, total: number): Promise<Buffer> {
  if (at < 0 || length < 0 || at + length > total) return refuseFile("the file is cut short (copy it over again)");
  const b = Buffer.alloc(length);
  for (let have = 0; have < length; ) {
    const { bytesRead } = await file.read(b, have, length - have, at + have);
    if (!bytesRead) return refuseFile("the file is cut short (copy it over again)");
    have += bytesRead;
  }
  return b;
}

async function directory(file: FileHandle, length: number): Promise<ArchiveEntry[]> {
  const L = PROJECT_COPY_LIMITS;
  if (length > L.packedBytes) return refuseFile(`the file is over ${L.packedBytes / MB} MB`);
  if (length < 22) return refuseFile("it isn't a Qixi project file");
  // Written without a comment, so the end record is the last 22 bytes.
  const end = await bytesAt(file, length - 22, 22, length);
  if (end.readUInt32LE(0) !== 0x06054b50) return refuseFile("it isn't a Qixi project file, or it is cut short");
  const count = end.readUInt16LE(10), size = end.readUInt32LE(12), start = end.readUInt32LE(16);
  // Also what a zip64 file has here (0xffff, 0xffffffff).
  if (count > L.files + 1) return refuseFile(`it has more than ${L.files} files`);
  if (start + size !== length - 22 || end.readUInt16LE(8) !== count) return refuseFile("it isn't a Qixi project file, or it is cut short");
  const dir = await bytesAt(file, start, size, length);
  const out: ArchiveEntry[] = [];
  let p = 0, sum = 0, packed = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > dir.length || dir.readUInt32LE(p) !== 0x02014b50) return refuseFile("the file is damaged (copy it over again)");
    const madeBy = dir.readUInt16LE(p + 4) >> 8, flags = dir.readUInt16LE(p + 8), method = dir.readUInt16LE(p + 10);
    const nameLen = dir.readUInt16LE(p + 28), extra = dir.readUInt16LE(p + 30) + dir.readUInt16LE(p + 32), attrs = dir.readUInt32LE(p + 38);
    if (p + 46 + nameLen + extra > dir.length) return refuseFile("the file is damaged (copy it over again)");
    const raw = dir.subarray(p + 46, p + 46 + nameLen), name = raw.toString("utf8");
    const shown = JSON.stringify(name.slice(0, 120));
    if (!Buffer.from(name, "utf8").equals(raw)) return refuseFile("a name in it isn't UTF-8");
    const kind = (attrs >>> 16) & 0o170000;
    if (kind === 0o120000) return refuseFile(`it has a link (${shown}): only plain files may be in it`);
    if ((madeBy === 3 && kind !== 0 && kind !== 0o100000) || name.endsWith("/") || attrs & 0x10) return refuseFile(`it has something that isn't a plain file (${shown})`);
    if (flags & 0x2041) return refuseFile("it is encrypted");
    if (method !== 0 && method !== 8) return refuseFile("it is packed in a way Qixi doesn't use");
    const why = nameProblem(name);
    if (why) return refuseFile(`it has ${why} (${shown})`);
    const e: ArchiveEntry = { name, method, crc: dir.readUInt32LE(p + 16), packed: dir.readUInt32LE(p + 20), size: dir.readUInt32LE(p + 24), at: dir.readUInt32LE(p + 42) };
    if (e.size > L.fileBytes) return refuseFile(`a file in it is over ${L.fileBytes / MB} MB unpacked (${shown})`);
    if (method === 0 && e.size !== e.packed) return refuseFile("the file is damaged (copy it over again)");
    sum += e.size;
    packed += e.packed;
    // Entries over one another: a small file that unpacks the same bytes thousands of times.
    if (packed > length) return refuseFile("the file is damaged (copy it over again)");
    if (sum > L.unpackedBytes) return refuseFile(`it is over ${L.unpackedBytes / MB} MB unpacked`);
    out.push(e);
    p += 46 + nameLen + extra;
  }
  if (p !== dir.length) return refuseFile("the file is damaged (copy it over again)");
  let free = 0;
  for (const e of [...out].sort((a, b) => a.at - b.at)) {
    if (e.at < free) return refuseFile("the file is damaged (copy it over again)");
    free = e.at + 30 + Buffer.byteLength(e.name) + e.packed;
  }
  if (free > start) return refuseFile("the file is damaged (copy it over again)");
  const twice = doubled(out.map((e) => e.name));
  if (twice) return refuseFile(`two files in it would be one on some computers (${JSON.stringify(twice.slice(0, 120))})`);
  return out;
}

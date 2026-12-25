/** A project file is somebody else's (Q0063): what the reader refuses, before anything is unpacked. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import { PROJECT_COPY_LIMITS } from "@zhinu/core";
import { afterAll, describe, expect, it } from "vitest";
import { ArchiveReader, ArchiveWriter, doubled, nameProblem } from "./archive.ts";

const dir = mkdtempSync(join(tmpdir(), "zhinu-arc-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;

export interface Raw { name: string; data?: Buffer; size?: number; mode?: number; attrs?: number; flags?: number; method?: number; localName?: string }
/** What an entry holds when a test gives nothing: packed once, not for each of 20,000 entries. */
const X = Buffer.from("x"), PACKED_X = deflateRawSync(X);
/** A zip as anyone could write one: nothing checked. */
export function rawZip(entries: Raw[], end: { count?: number } = {}): Buffer {
  const parts: Buffer[] = [], central: Buffer[] = [];
  let at = 0;
  for (const e of entries) {
    const data = e.data ?? X, body = e.data ? deflateRawSync(data) : PACKED_X, name = Buffer.from(e.name), local = Buffer.from(e.localName ?? e.name);
    const l = Buffer.alloc(30), c = Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50, 0);
    l.writeUInt16LE(e.method ?? 8, 8);
    l.writeUInt16LE(local.length, 26);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(e.mode === undefined ? 20 : 0x0314, 4);
    c.writeUInt16LE(e.flags ?? 0x0800, 8);
    c.writeUInt16LE(e.method ?? 8, 10);
    c.writeUInt32LE(crc32(data), 16);
    c.writeUInt32LE(body.length, 20);
    c.writeUInt32LE(e.size ?? data.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(e.mode === undefined ? (e.attrs ?? 0) : (e.mode << 16) >>> 0, 38);
    c.writeUInt32LE(at, 42);
    parts.push(l, local, body);
    central.push(c, name);
    at += 30 + local.length + body.length;
  }
  const size = central.reduce((a, b) => a + b.length, 0), z = Buffer.alloc(22);
  z.writeUInt32LE(0x06054b50, 0);
  z.writeUInt16LE(end.count ?? entries.length, 8);
  z.writeUInt16LE(end.count ?? entries.length, 10);
  z.writeUInt32LE(size, 12);
  z.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...central, z]);
}
const openRaw = async (b: Buffer) => {
  const f = join(dir, `${n++}.qixi`);
  writeFileSync(f, b);
  const r = await ArchiveReader.open(f);
  try {
    for (const e of r.entries) await r.read(e);
  } finally {
    await r.close();
  }
};

describe("a project file's zip", () => {
  it("gives back what was written, large and small", async () => {
    const f = join(dir, "ok.qixi"), w = await ArchiveWriter.create(f), big = Buffer.alloc(3_000_000, "abc");
    await w.add("kb/a.txt", Buffer.from("ä"));
    await w.add("kb/ünï/b.bin", big);
    await w.add("kb/empty", Buffer.alloc(0));
    await w.close();
    const r = await ArchiveReader.open(f);
    expect(r.entries.map((e) => e.name)).toEqual(["kb/a.txt", "kb/ünï/b.bin", "kb/empty"]);
    expect((await r.read(r.entries[1]!)).equals(big)).toBe(true);
    expect((await r.read(r.entries[2]!)).length).toBe(0);
    await r.close();
  });

  it.each([
    ["../x", /"\.\."/], ["kb/../../x", /"\.\."/], ["/etc/x", /top of a disk/], ["C:/x", /top of a disk/], ["kb\\x", /backslash/], ["kb//x", /empty folder/], ["kb/.git/hooks/x", /hidden/],
    ["kb/a\u0000b", /control/], ["kb/a\nb", /control/], ["kb/\u202egpj.x", /control/], ["kb/con.txt", /Windows/], ["kb/a.", /Windows/], ["kb/a:b", /Windows/], [`kb/${"a".repeat(250)}`, /240/],
  ])("refuses the name %j", async (name, why) => {
    expect(nameProblem(name)).toMatch(why);
    await expect(openRaw(rawZip([{ name }]))).rejects.toThrow(why);
  });

  it("refuses links, folders and devices", async () => {
    await expect(openRaw(rawZip([{ name: "kb/a", mode: 0o120777, data: Buffer.from("/etc/passwd") }]))).rejects.toThrow(/a link/);
    await expect(openRaw(rawZip([{ name: "kb/a", mode: 0o020644 }]))).rejects.toThrow(/isn't a plain file/);
    await expect(openRaw(rawZip([{ name: "kb/a/", mode: 0o040755 }]))).rejects.toThrow(/isn't a plain file/);
    await expect(openRaw(rawZip([{ name: "kb/a", attrs: 0x10 }]))).rejects.toThrow(/isn't a plain file/);
    await openRaw(rawZip([{ name: "kb/a", mode: 0o100644 }]));
  });

  it("refuses two files that are one on some computers, and a file where a folder is", async () => {
    await expect(openRaw(rawZip([{ name: "kb/a" }, { name: "kb/a" }]))).rejects.toThrow(/would be one/);
    await expect(openRaw(rawZip([{ name: "kb/a" }, { name: "kb/A" }]))).rejects.toThrow(/would be one/);
    await expect(openRaw(rawZip([{ name: "kb/\u00e9" }, { name: "kb/e\u0301" }]))).rejects.toThrow(/would be one/);
    await expect(openRaw(rawZip([{ name: "kb/a" }, { name: "kb/a/b" }]))).rejects.toThrow(/would be one/);
    expect(doubled(["a/x", "A/y"])).toBe("A/y");
    expect(doubled(["a/x", "a/y", "b/x"])).toBeUndefined();
  });

  it("refuses too many files, one too large, and too much in all, from the directory alone", async () => {
    const L = PROJECT_COPY_LIMITS;
    await expect(openRaw(rawZip(Array.from({ length: L.files + 2 }, (_, i) => ({ name: `kb/${i}` }))))).rejects.toThrow(/more than 20000 files/);
    await expect(openRaw(rawZip([{ name: "kb/a", size: L.fileBytes + 1 }]))).rejects.toThrow(/over 256 MB unpacked/);
    await expect(openRaw(rawZip([1, 2, 3, 4, 5].map((i) => ({ name: `kb/${i}`, size: L.fileBytes }))))).rejects.toThrow(/over 1024 MB unpacked/);
  });

  it("stops unpacking a file that is larger than it says", async () => {
    await expect(openRaw(rawZip([{ name: "kb/a", data: Buffer.alloc(50_000_000), size: 10 }]))).rejects.toThrow(/larger than it says/);
  });

  it("refuses encryption, other packings, a name that differs inside, damage, a cut file and other files", async () => {
    await expect(openRaw(rawZip([{ name: "kb/a", flags: 0x0801 }]))).rejects.toThrow(/encrypted/);
    await expect(openRaw(rawZip([{ name: "kb/a", method: 12 }]))).rejects.toThrow(/packed in a way/);
    await expect(openRaw(rawZip([{ name: "kb/a", localName: "kb/b" }]))).rejects.toThrow(/damaged/);
    await expect(openRaw(rawZip([{ name: "kb/a" }], { count: 0xffff }))).rejects.toThrow(/files|cut/);
    const ok = rawZip([{ name: "kb/a", data: Buffer.from("hello hello hello") }]), hurt = Buffer.from(ok);
    hurt[36] = hurt[36]! ^ 0xff;
    await expect(openRaw(hurt)).rejects.toThrow(/Not taken in: .*damaged.*Nothing was changed/);
    await expect(openRaw(ok.subarray(0, ok.length - 5))).rejects.toThrow(/cut short/);
    await expect(openRaw(Buffer.from("hello"))).rejects.toThrow(/isn't a Qixi project file/);
  });
});

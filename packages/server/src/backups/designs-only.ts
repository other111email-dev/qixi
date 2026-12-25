/**
 * A backup without its settings folder (Qixi Q0065): the tar passes through and only what is in `kb/` goes on, so AI
 * keys, people and sign-in data stay out. An allow list: whatever isn't in `kb/` by its full name is left out.
 *
 * GNU tar's own format, which scripts/server-setup.sh writes, and pax: a member with a long name has one or more
 * members before it that carry the name (GNU 'L' and 'K', pax 'x'). Those are held back until the name is known.
 */
import { Transform, type TransformCallback } from "node:stream";

const BLOCK = 512;
/** Names and links are far shorter; more is not a backup of ours. */
const NAMES_MAX = 1 << 20;

const text = (b: Buffer, from: number, length: number) => {
  const s = b.subarray(from, from + length), end = s.indexOf(0);
  return s.subarray(0, end < 0 ? length : end).toString("utf8");
};
function number(b: Buffer, from: number, length: number): number {
  // Base 256, for what doesn't fit in octal digits (a file over 8 GB).
  if (b[from]! & 0x80) return b.subarray(from + 1, from + length).reduce((n, x) => n * 256 + x, 0);
  const s = text(b, from, length).trim();
  if (!/^[0-7]*$/.test(s)) throw new Error("not a tar file");
  return s ? parseInt(s, 8) : 0;
}
function paxPath(b: Buffer): string | undefined {
  let path: string | undefined;
  for (let i = 0; i < b.length; ) {
    const space = b.indexOf(32, i), length = Number(b.toString("latin1", i, space));
    if (space < 0 || !Number.isInteger(length) || length <= 0) throw new Error("not a tar file");
    const line = b.toString("utf8", space + 1, i + length - 1);
    if (line.startsWith("path=")) path = line.slice(5);
    i += length;
  }
  return path;
}
export const isDesign = (name: string) => /^(\.\/)*kb(\/|$)/.test(name) && !name.split("/").includes("..");

export class DesignsOnly extends Transform {
  private header = Buffer.alloc(0);
  /** Members that say the next one's name, and that name. */
  private held: Buffer[] = [];
  private name: string | undefined;
  private names: { type: string; size: number; parts: Buffer[] } = { type: "", size: 0, parts: [] };
  private body: "keep" | "drop" | "names" = "drop";
  private left = 0;
  private ended = false;

  override _transform(chunk: Buffer, _e: BufferEncoding, done: TransformCallback): void {
    try {
      this.feed(chunk);
      done();
    } catch (e) {
      done(e as Error);
    }
  }
  override _flush(done: TransformCallback): void {
    done(this.ended ? null : new Error("the backup ends too early"));
  }

  private feed(chunk: Buffer): void {
    for (let i = 0; i < chunk.length && !this.ended; ) {
      if (this.left > 0) {
        const part = chunk.subarray(i, i + this.left);
        i += part.length;
        this.left -= part.length;
        if (this.body === "keep") this.push(part);
        else if (this.body === "names") {
          this.held.push(part);
          this.names.parts.push(part);
          if (this.left === 0) this.readName();
        }
        continue;
      }
      const part = chunk.subarray(i, i + BLOCK - this.header.length);
      i += part.length;
      this.header = Buffer.concat([this.header, part]);
      if (this.header.length < BLOCK) return;
      const h = this.header;
      this.header = Buffer.alloc(0);
      this.member(h);
    }
  }

  private member(h: Buffer): void {
    if (h.every((x) => x === 0)) {
      if (this.held.length) throw new Error("not a tar file");
      this.ended = true;
      this.push(Buffer.alloc(2 * BLOCK));
      return;
    }
    const sum = h.reduce((n, x, i) => n + (i >= 148 && i < 156 ? 32 : x), 0);
    if (sum !== number(h, 148, 8)) throw new Error("not a tar file");
    const size = number(h, 124, 12), type = String.fromCharCode(h[156]!);
    this.left = Math.ceil(size / BLOCK) * BLOCK;
    if ("LKx".includes(type)) {
      if (size > NAMES_MAX) throw new Error("not a tar file");
      this.body = "names";
      this.held.push(h);
      this.names = { type, size, parts: [] };
      return;
    }
    // Members for the whole archive (pax 'g', a volume's label) aren't in kb/ either.
    const prefix = text(h, 257, 6) === "ustar" ? text(h, 345, 155) : "";
    const name = this.name ?? (prefix ? `${prefix}/` : "") + text(h, 0, 100);
    this.body = type !== "g" && isDesign(name) ? "keep" : "drop";
    if (this.body === "keep") for (const b of [...this.held, h]) this.push(b);
    this.held = [];
    this.name = undefined;
  }

  /** The member that says a name has ended. */
  private readName(): void {
    const { type, size, parts } = this.names, body = Buffer.concat(parts).subarray(0, size);
    if (type === "L") this.name = text(body, 0, body.length);
    else if (type === "x") this.name = paxPath(body) ?? this.name;
  }
}

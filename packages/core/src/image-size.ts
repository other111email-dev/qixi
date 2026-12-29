/**
 * The pixel size and type of a picture from its first bytes (D0161): PNG, JPEG, GIF and WebP, the
 * kinds people paste and photograph. Used where there is no browser to decode it (the server placing
 * an agent's picture on a whiteboard keeps its shape). Portable (D0019): bytes in, no Node.
 */

export type PictureType = "image/png" | "image/jpeg" | "image/gif" | "image/webp";

/** Width, height and type, or undefined when the bytes aren't one of these kinds (or are cut short). */
export function pictureSize(b: Uint8Array): { w: number; h: number; type: PictureType } | undefined {
  const u16be = (i: number) => (b[i]! << 8) | b[i + 1]!;
  const u16le = (i: number) => b[i]! | (b[i + 1]! << 8);
  const u32be = (i: number) => ((b[i]! << 24) >>> 0) + (b[i + 1]! << 16) + (b[i + 2]! << 8) + b[i + 3]!;
  const has = (n: number) => b.length >= n;
  const ascii = (i: number, s: string) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
  // PNG: signature, then the IHDR chunk's width and height.
  if (has(24) && b[0] === 0x89 && ascii(1, "PNG") && ascii(12, "IHDR")) return ok(u32be(16), u32be(20), "image/png");
  if (has(10) && ascii(0, "GIF8")) return gifSize(b);
  // JPEG: walk the markers to the first start-of-frame (SOF0–SOF15, not DHT C4, JPG C8 or DAC CC).
  if (has(4) && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return undefined;
      const m = b[i + 1]!;
      if (m === 0xff) {
        i++;
        continue;
      }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
        i += 2;
        continue;
      }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return ok(u16be(i + 7), u16be(i + 5), "image/jpeg");
      i += 2 + u16be(i + 2);
    }
    return undefined;
  }
  // WebP: RIFF....WEBP, then a VP8 (lossy), VP8L (lossless) or VP8X (extended) chunk.
  if (has(30) && ascii(0, "RIFF") && ascii(8, "WEBP")) {
    if (ascii(12, "VP8 ")) return ok(u16le(26) & 0x3fff, u16le(28) & 0x3fff, "image/webp");
    if (ascii(12, "VP8L")) {
      const v = b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24);
      return ok((v & 0x3fff) + 1, ((v >>> 14) & 0x3fff) + 1, "image/webp");
    }
    if (ascii(12, "VP8X")) return ok(1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)), 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)), "image/webp");
  }
  return undefined;
}

/**
 * GIF: the logical screen, or more when a frame reaches past it: browsers make the picture as large as its frame, so the
 * stated size alone can be far too small. Cut short, what is there counts.
 */
function gifSize(b: Uint8Array) {
  const u16 = (i: number) => b[i]! | (b[i + 1]! << 8);
  const table = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  /** Past the data blocks that start at `i`: each says its length, and an empty one ends them. */
  const past = (i: number) => {
    while (i < b.length && b[i] !== 0) i += b[i]! + 1;
    return i + 1;
  };
  let w = u16(6), h = u16(8);
  if (b.length < 13) return ok(w, h, "image/gif");
  let i = 13 + table(b[10]!);
  while (i + 9 < b.length) {
    if (b[i] === 0x21) i = past(i + 2);
    else if (b[i] === 0x2c) {
      w = Math.max(w, u16(i + 1) + u16(i + 5));
      h = Math.max(h, u16(i + 3) + u16(i + 7));
      i = past(i + 11 + table(b[i + 9]!));
    } else break;
  }
  return ok(w, h, "image/gif");
}

function ok(w: number, h: number, type: PictureType) {
  return w > 0 && h > 0 ? { w, h, type } : undefined;
}

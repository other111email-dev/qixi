import { describe, expect, it } from "vitest";
import { pictureSize } from "./image-size.ts";

const bytes = (...parts: (number[] | string)[]) => new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)));
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

describe("pictureSize (D0161)", () => {
  it("PNG: from IHDR", () => {
    const png = bytes([0x89], "PNG\r\n\x1a\n", be32(13), "IHDR", be32(400), be32(300), [8, 2, 0, 0, 0]);
    expect(pictureSize(png)).toEqual({ w: 400, h: 300, type: "image/png" });
  });
  it("JPEG: skips APP0 to the SOF0 frame", () => {
    const jpg = bytes([0xff, 0xd8], [0xff, 0xe0, 0, 16], "JFIF\0", new Array(9).fill(0), [0xff, 0xc0, 0, 17, 8, 0x02, 0x58, 0x03, 0x20, 3], new Array(9).fill(0));
    expect(pictureSize(jpg)).toEqual({ w: 800, h: 600, type: "image/jpeg" });
  });
  it("GIF and WebP (VP8X)", () => {
    expect(pictureSize(bytes("GIF89a", [10, 0, 5, 0]))).toEqual({ w: 10, h: 5, type: "image/gif" });
    const webp = bytes("RIFF", [0, 0, 0, 0], "WEBP", "VP8X", [10, 0, 0, 0], [0, 0, 0, 0], [99, 0, 0], [49, 0, 0]);
    expect(pictureSize(webp)).toEqual({ w: 100, h: 50, type: "image/webp" });
  });
  it("anything else, or cut short: undefined", () => {
    expect(pictureSize(bytes("hello world, not a picture"))).toBeUndefined();
    expect(pictureSize(bytes([0x89], "PNG"))).toBeUndefined();
    expect(pictureSize(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 16]))).toBeUndefined();
  });
  it("a GIF is as large as its largest frame, whatever its screen says", () => {
    const u = (n: number) => [n & 255, n >> 8];
    const head = [...bytes("GIF89a"), ...u(1), ...u(1), 0, 0, 0];
    const frame = (x: number, w: number, h: number) => [0x2c, ...u(x), ...u(0), ...u(w), ...u(h), 0, 2, 1, 0, 0];
    expect(pictureSize(new Uint8Array([...head, 0x21, 0xf9, 4, 0, 0, 0, 0, 0, ...frame(0, 12000, 5), ...frame(10, 3, 12000), 0x3b]))).toEqual({ w: 12000, h: 12000, type: "image/gif" });
  });
});

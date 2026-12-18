/**
 * Limits on what porting reads (batch 32 review of g11, D0509): a picture's size read from its header before it is
 * decoded, renders bounded in size and time, and folder listings bounded and kept to ordinary folders.
 */
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { LIST_LIMITS, listOriginals, MAX_RENDER_PIXELS, openOriginal, originalPath, pictureSize, withTimeout } from "./porting.ts";

/** A PNG's signature and IHDR claiming w × h, and nothing else: decoding it would fail, reading its size mustn't. */
function pngHeader(w: number, h: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  b.set([8, 6, 0, 0, 0], 24);
  return b;
}

/** A JPEG's start, an APP0 segment and a baseline frame header (SOF0) claiming w × h. */
function jpegHeader(w: number, h: number, sof = 0xc0): Uint8Array {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, sof, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
}

describe("a picture's size from its header (Y finding 3)", () => {
  it("reads PNG and JPEG headers, including a fill byte and a progressive frame", () => {
    expect(pictureSize(pngHeader(30000, 30000))).toEqual({ w: 30000, h: 30000 });
    expect(pictureSize(jpegHeader(20000, 12000))).toEqual({ w: 20000, h: 12000 });
    expect(pictureSize(jpegHeader(640, 480, 0xc2))).toEqual({ w: 640, h: 480 });
    const filled = jpegHeader(800, 600);
    expect(pictureSize(new Uint8Array([...filled.slice(0, 20), 0xff, ...filled.slice(20)]))).toEqual({ w: 800, h: 600 });
    expect(pictureSize(new Uint8Array([0x25, 0x50, 0x44, 0x46]))).toBeUndefined();
    expect(pictureSize(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]))).toBeUndefined();
  });

  it("refuses a 30000×30000 PNG and a 20000×20000 JPEG before decoding them", async () => {
    await expect(openOriginal(pngHeader(30000, 30000), "huge.png")).rejects.toThrow(/30000×30000 pixels, too big to open/);
    await expect(openOriginal(jpegHeader(20000, 20000), "huge.jpg")).rejects.toThrow(/20000×20000 pixels, too big/);
    await expect(openOriginal(new Uint8Array([1, 2, 3, 4]), "junk.png")).rejects.toThrow(/not a PDF, PNG or JPEG/);
  });

  it("still opens an ordinary picture, and refuses a render too big to make", async () => {
    const c = createCanvas(400, 300);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, 400, 300);
    const o = await openOriginal(new Uint8Array(c.toBuffer("image/png")), "ok.png", { straighten: false });
    expect(await o.size(1)).toEqual({ w: 400, h: 300 });
    expect((await o.render(1, { x: 0, y: 0, w: 400, h: 300 }, 1)).w).toBe(400);
    const px = Math.sqrt(MAX_RENDER_PIXELS / (400 * 300)) * 1.1;
    await expect(o.render(1, { x: 0, y: 0, w: 400, h: 300 }, px)).rejects.toThrow(/render is too big/);
  });

  it("stops a slow step after its time and cancels it", async () => {
    let cancelled = false;
    await expect(withTimeout(new Promise(() => {}), 20, "Rendering page 1 of x.pdf", () => (cancelled = true))).rejects.toThrow(/took longer than 0 s, so it was stopped/);
    expect(cancelled).toBe(true);
    expect(await withTimeout(Promise.resolve(7), 1000, "x")).toBe(7);
  });
});

describe("folders named for porting (Y finding 4)", () => {
  it("refuses the root, the home folder itself and hidden folders; takes ordinary ones", () => {
    expect(() => originalPath("/")).toThrow(/too wide to list/);
    expect(() => originalPath("~")).toThrow(/too wide to list/);
    expect(() => originalPath(homedir())).toThrow(/too wide to list/);
    const d = mkdtempSync(join(tmpdir(), "zhinu-port-"));
    mkdirSync(join(d, ".secret"));
    expect(() => originalPath(join(d, ".secret"))).toThrow(/hidden folder/);
    expect(() => originalPath(join(d, ".secret", ".."))).not.toThrow(); // resolved first: it's d
    expect(originalPath(d)).toBe(d);
    expect(() => originalPath("relative/path")).toThrow(/full path/);
  });

  it("skips hidden names, doesn't follow symlinked folders, and stops a big walk", () => {
    const d = mkdtempSync(join(tmpdir(), "zhinu-port-"));
    const outside = mkdtempSync(join(tmpdir(), "zhinu-outside-"));
    writeFileSync(join(outside, "far.pdf"), "%PDF");
    writeFileSync(join(d, "a.pdf"), "%PDF");
    mkdirSync(join(d, ".hidden"));
    writeFileSync(join(d, ".hidden", "h.pdf"), "%PDF");
    symlinkSync(outside, join(d, "link"));
    symlinkSync(join(outside, "far.pdf"), join(d, "file-link.pdf"));
    const got = listOriginals(d);
    expect(got.map((f) => f.path.slice(d.length + 1))).toEqual(["a.pdf", "file-link.pdf"]);
    expect(got.truncated).toBeUndefined();
    // More folders than the walk opens: it stops and says so.
    const wide = mkdtempSync(join(tmpdir(), "zhinu-wide-"));
    for (let i = 0; i < LIST_LIMITS.dirs + 5; i++) mkdirSync(join(wide, `d${i}`));
    writeFileSync(join(wide, "z.png"), "x");
    const w = listOriginals(wide);
    expect(w.truncated).toBe(true);
  });
});

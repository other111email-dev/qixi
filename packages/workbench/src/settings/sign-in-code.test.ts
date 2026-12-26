/** A sign-in link's QR code, read back by ZXing. */
import { BinaryBitmap, DecodeHintType, HybridBinarizer, QRCodeReader, RGBLuminanceSource } from "@zxing/library";
import { describe, expect, it } from "vitest";
import { MODULE_PX, onlyHere, signInSvg } from "./sign-in-code.ts";

const CODE = "aB3-_".repeat(9).slice(0, 43);

/**
 * What the SVG says, read from its pixels at the size it is shown. As a clean picture (PURE_BARCODE): ZXing's search
 * for a code in a photo misses some correct ones when they are drawn this exactly.
 */
function read(svg: string): string {
  const size = Number(/ width="(\d+)"/.exec(svg)![1]), px = size / Number(/viewBox="0 0 (\d+)/.exec(svg)![1]);
  const light = new Uint8ClampedArray(size * size).fill(255);
  for (const [, x, y] of svg.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) for (let dy = 0; dy < px; dy++) light.fill(0, (Number(y) * px + dy) * size + Number(x) * px, (Number(y) * px + dy) * size + (Number(x) + 1) * px);
  return new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(light, size, size))), new Map([[DecodeHintType.PURE_BARCODE, true]])).getText();
}

describe("a sign-in link's QR code", () => {
  it.each([`https://qixi.example.ts.net/sign-in#${CODE}`, `https://203.0.113.20:5443/sign-in#${CODE}`, `https://${"a-long-name.".repeat(8)}example.org/sign-in#${CODE}`])("holds exactly the link: %s", (url) => {
    const svg = signInSvg(url)!;
    expect(read(svg)).toBe(url);
    // Black on white with the standard's border of four modules, whatever the theme.
    expect(svg).toContain('fill="#fff"');
    expect(Math.min(...[...svg.matchAll(/M(\d+) /g)].map((m) => Number(m[1])))).toBe(4);
    expect(Number(/ width="(\d+)"/.exec(svg)![1])).toBe(Number(/viewBox="0 0 (\d+)/.exec(svg)![1]) * MODULE_PX);
  });

  it("every size of code we make reads back, from a serial number's to the largest", () => {
    // One text for each of the ten versions, as long as that version takes (level M, byte mode).
    for (const n of [14, 26, 42, 62, 84, 106, 122, 152, 180, 213]) {
      const text = CODE.repeat(5).slice(0, n);
      expect(read(signInSvg(text)!), `${n} bytes`).toBe(text);
    }
  });

  it("doesn't say the secret link in words", () => {
    expect(signInSvg(`https://qixi.test/sign-in#${CODE}`)).not.toContain(CODE);
  });

  it("no code for an address too long for one", () => {
    expect(signInSvg(`https://${"x".repeat(250)}/sign-in#${CODE}`)).toBeUndefined();
  });

  it("knows an address that only this computer reaches", () => {
    for (const u of ["http://localhost:5173/x", "http://127.0.0.1:5173/x", "http://[::1]:5173/x"]) expect(onlyHere(u)).toBe(true);
    for (const u of ["https://qixi.test/x", "https://203.0.113.20:5443/x", "https://localhost.example.org/x"]) expect(onlyHere(u)).toBe(false);
  });
});

/** A sign-in link's QR code, read back as a camera would: by ZXing, from its pixels. */
import { describe, expect, it } from "vitest";
import { zxingDecode } from "../chat/zxing.ts";
import { MODULE_PX, onlyHere, signInSvg } from "./sign-in-code.ts";

const CODE = "aB3-_".repeat(9).slice(0, 43);

/** The SVG drawn with `px` pixels a module. */
function pixels(svg: string, px: number): ImageData {
  const size = Number(/viewBox="0 0 (\d+)/.exec(svg)![1]) * px;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (const [, x, y] of svg.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) {
    for (let dy = 0; dy < px; dy++) for (let dx = 0; dx < px; dx++) data.fill(0, ((Number(y) * px + dy) * size + Number(x) * px + dx) * 4, ((Number(y) * px + dy) * size + Number(x) * px + dx) * 4 + 3);
  }
  return { data, width: size, height: size, colorSpace: "srgb" } as ImageData;
}

describe("a sign-in link's QR code", () => {
  it.each([`https://qixi.example.ts.net/sign-in#${CODE}`, `https://203.0.113.20:5443/sign-in#${CODE}`, `https://${"a-long-name.".repeat(8)}example.org/sign-in#${CODE}`])("holds exactly the link: %s", (url) => {
    const svg = signInSvg(url)!;
    // ZXing doesn't find every code at every size in a picture this clean (a 156-byte link's at 5 pixels, whatever
    // it says), so it may look at three; what it reads must be the link, to the letter.
    const read = [MODULE_PX, 3, 8].map((px) => zxingDecode(pixels(svg, px))?.text).filter((t) => t !== undefined);
    expect(read.length).toBeGreaterThan(0);
    expect(new Set(read)).toEqual(new Set([url]));
    // Black on white with the standard's border of four modules, whatever the theme.
    expect(svg).toContain('fill="#fff"');
    expect(Math.min(...[...svg.matchAll(/M(\d+) /g)].map((m) => Number(m[1])))).toBe(4);
    expect(Number(/ width="(\d+)"/.exec(svg)![1])).toBe(Number(/viewBox="0 0 (\d+)/.exec(svg)![1]) * MODULE_PX);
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

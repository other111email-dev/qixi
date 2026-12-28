import { describe, expect, it } from "vitest";
import { attach, barePng, bytesOf } from "./files.ts";

const chunk = (type: string, data: string) => {
  const b = Buffer.alloc(12 + data.length);
  b.writeUInt32BE(data.length, 0);
  b.write(type + data, 4, "latin1");
  return b;
};
const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]);
const png = Buffer.concat([SIG, chunk("IHDR", "0123456789abc"), chunk("eXIf", "a secret place"), chunk("tEXt", "more of it"), chunk("IDAT", "pixels"), chunk("prVt", "a program's own"), chunk("IEND", ""), Buffer.from("after the end")]);

describe("files for a message in a room", () => {
  it("a PNG goes without its words and camera data, and with its picture as it was", () => {
    expect(Buffer.from(barePng(png))).toEqual(Buffer.concat([SIG, chunk("IHDR", "0123456789abc"), chunk("IDAT", "pixels"), chunk("IEND", "")]));
  });
  it("each file that keeps its camera data says so itself, also when another follows", async () => {
    const f = (name: string, b: Buffer) => new File([new Uint8Array(b)], name);
    const r = await attach([f("clip.mov", Buffer.from("x")), f("IMG_1.heic", Buffer.from("not readable here")), f("photo.png", Buffer.from([0xff, 0xd8, 0xff])), f("phone.png", Buffer.from("\0\0\0\x18ftypheic")), f("shot.png", png)], () => 0);
    expect(r.list.map((x) => [x.name, !!x.note])).toEqual([["clip.mov", true], ["IMG_1.heic", true], ["photo.png", true], ["phone.png", true], ["shot.png", false]]);
    expect(Buffer.from(bytesOf(r.list[4]!.data)).includes("secret")).toBe(false);
    expect((await attach([f("diagram.png", Buffer.concat([SIG, chunk("tEXt", "x".repeat(5000)), chunk("IEND", "")]))], () => 0)).list[0]!.note).toContain("without the data");
  });
});

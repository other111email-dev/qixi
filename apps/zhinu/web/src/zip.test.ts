import { describe, expect, it } from "vitest";
import { crc32, zip } from "./zip.ts";

describe("zip (D0051)", () => {
  it("CRC-32 matches the standard check value", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });
  it("writes local headers, a central directory and the end record", async () => {
    const bytes = new Uint8Array(await zip({ "a.kicad_sch": "(kicad_sch)", "b.txt": "ü" }).arrayBuffer());
    const v = new DataView(bytes.buffer);
    expect(v.getUint32(0, true)).toBe(0x04034b50);
    const end = bytes.length - 22;
    expect(v.getUint32(end, true)).toBe(0x06054b50);
    expect(v.getUint16(end + 10, true)).toBe(2);
    expect(v.getUint32(v.getUint32(end + 16, true), true)).toBe(0x02014b50);
  });
});

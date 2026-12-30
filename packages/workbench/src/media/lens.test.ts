/** What the camera is asked for (Qixi Q0390), without a camera. */
import { qrEncode } from "@zhinu/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { zxingDecode } from "../chat/zxing.ts";
import { clock, cut, nextCamera, openCamera, pick, READ_SIZES, zoomOf } from "./lens.ts";

const devices = (o: object) => vi.stubGlobal("navigator", { mediaDevices: o });
const stream = (settings: object, caps: object = {}) => ({ getVideoTracks: () => [{ getSettings: () => settings, getCapabilities: () => caps }] }) as unknown as MediaStream;
afterEach(() => vi.unstubAllGlobals());

describe("the camera (Q0390)", () => {
  it("demands the back one, and takes any where there is none", async () => {
    const asked: unknown[] = [];
    const without = (name: string) => devices({ getUserMedia: async (w: { video: { facingMode: unknown } }) => { asked.push(w.video.facingMode); if (asked.length === 1) throw Object.assign(new Error(name), { name }); return "stream"; } });
    without("OverconstrainedError");
    expect(await openCamera({ side: "environment" })).toBe("stream");
    expect(asked).toEqual([{ exact: "environment" }, "environment"]);
    // A no is a no: it isn't asked again.
    asked.length = 0;
    without("NotAllowedError");
    await expect(openCamera({ side: "environment" })).rejects.toThrow("NotAllowedError");
    expect(asked).toHaveLength(1);
  });

  it("the other camera: a phone's other side, a computer's next one, or none", async () => {
    const have = (...ids: string[]) => devices({ enumerateDevices: async () => [{ kind: "audioinput", deviceId: "m" }, ...ids.map((deviceId) => ({ kind: "videoinput", deviceId }))] });
    have("a", "b", "c");
    expect(await nextCamera(stream({ facingMode: "environment" }))).toEqual({ side: "user" });
    expect(await nextCamera(stream({ deviceId: "c" }))).toEqual({ device: "a" });
    have("a");
    expect(await nextCamera(stream({ deviceId: "a" }))).toBeUndefined();
  });

  it("zooms with the lens where there is one, else by cutting the middle out", () => {
    expect(zoomOf(stream({}, { zoom: { min: 1, max: 8 } }).getVideoTracks()[0])).toEqual({ min: 1, max: 8, lens: true });
    expect(zoomOf(stream({}).getVideoTracks()[0])).toEqual({ min: 1, max: 4, lens: false });
    expect(cut(1000, 600, 2)).toEqual({ x: 250, y: 150, w: 500, h: 300 });
  });

  it("a video's pictures: evenly, with the first and the last", () => {
    expect(pick([...Array(17).keys()], 9)).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16]);
    expect(pick([1, 2], 9)).toEqual([1, 2]);
    expect([clock(0), clock(61.9)]).toEqual(["0:00", "1:01"]);
  });

  it("our own reader gets a code at one of its sizes that it misses at another", () => {
    // As a camera gave it: thin light lines between the squares, 13 points each, half a point off.
    const m = qrEncode("SN-00417").modules, n = m.length, from = (648 - n * 13) / 2;
    const at = (v: number) => {
      const k = Math.floor((v - from) / 13), into = v - from - k * 13;
      return { k, edge: into < 1 };
    };
    const full = (x: number, y: number) => {
      const c = at(x), r = at(y);
      if (r.k < -4 || c.k < -4 || r.k >= n + 4 || c.k >= n + 4) return 190;
      return m[r.k]?.[c.k] ? (c.edge || r.edge ? 64 : 0) : 255;
    };
    const read = (size: number) => {
      const w = Math.round(648 * size), data = new Uint8ClampedArray(w * w * 4).fill(255);
      for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) data.fill(full(x / size, y / size), (y * w + x) * 4, (y * w + x) * 4 + 3);
      return zxingDecode({ width: w, height: w, data } as unknown as ImageData)?.text;
    };
    const got = READ_SIZES.map(read);
    expect(got).toContain("SN-00417");
    expect(got.filter((t) => t !== undefined && t !== "SN-00417")).toEqual([]);
  });
});

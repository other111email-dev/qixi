/**
 * An ESP32-CAM in the live run (Q0160): its test picture and flash layout, and, where Espressif's Arduino core is
 * installed, fixtures/firmware/esp32cam-picture.ino built with the board's own settings and played.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { boardsOf, quickNetlist } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";
import { describe, expect, it, vi } from "vitest";
import { buildProgram, type Built, type Toolchain } from "./build.ts";
import { esp32Kit, findEsp32Toolchain } from "./build-esp32.ts";
import { type CameraSource, testJpeg, testRgba } from "./camera-picture.ts";
import { esp32Files } from "./esp32-files.ts";
import { checkEsp32Flash, LiveEsp32 } from "./live-esp32.ts";
import { LiveRun } from "./live-run.ts";
import { sourceHashOf } from "./programs.ts";

vi.setConfig({ testTimeout: 400_000 });
const REPO = join(import.meta.dirname, "../../../..");
const project = await importKicadSchematic("esp32_board.kicad_sch", async (f) => readFileSync(join(REPO, "fixtures/kicad/esp32_board", f), "utf8"));
const net = { ...quickNetlist(project, boardsOf(project)[0]!.symbol), camera: true as const };
const tools = await findEsp32Toolchain(), can = typeof tools !== "string";
const S = 240e6;
const sum = (b: Uint8Array) => b.reduce((a, v) => (a + v) >>> 0, 0);

describe("the test picture", () => {
  it("is a baseline JPEG of the size asked for, whatever it is", () => {
    for (const [w, h] of [[96, 96], [160, 120], [320, 240], [800, 600], [1600, 1200]] as const) {
      const d = Buffer.from(testJpeg(w, h)), at = d.indexOf(Buffer.from([0xff, 0xc0]));
      expect([d.readUInt16BE(0), d.readUInt16BE(d.length - 2), d.readUInt16BE(at + 5), d.readUInt16BE(at + 7)]).toEqual([0xffd8, 0xffd9, h, w]);
      // What the camera driver keeps free for a JPEG at most (esp32-camera, cam_hal.c: a fifth of the pixels).
      expect(d.length, `${w}`).toBeLessThan((w * h) / 5);
    }
    // Pillow 9.0.1 opened these and found the bars' colours (2026-12-28): any change has to be looked at again.
    expect(createHash("sha256").update(testJpeg(320, 240)).digest("hex")).toBe("4c67610575fa0c4d3702e98006c2358f2565deb5dfc3bc8c510764a73ba7b308");
  });
  it("raw, it has the same bars", () => {
    const d = testRgba(160, 120);
    expect([d.length, [...d.subarray(0, 4)], [...d.subarray(-4)]]).toEqual([160 * 120 * 4, [235, 235, 235, 255], [16, 16, 16, 255]]);
  });
});

it("the board's own settings: one big place for the program, and PSRAM", () => {
  const t: Toolchain = { core: "/c", coreVersion: "3.3.8", bin: "/b", gcc: "/g", sdk: "/s", label: "Arduino core for the ESP32 3.3.8" };
  expect(esp32Kit(t, true).common).toEqual(expect.arrayContaining(["-DARDUINO_PARTITION_huge_app", "-DBOARD_HAS_PSRAM"]));
  expect(esp32Kit(t).common.join(" ")).not.toMatch(/PSRAM|psram|huge_app/);
});

describe.skipIf(!can)("an ESP32-CAM's program", () => {
  let made: Promise<Built> | undefined;
  const build = () => {
    const s = { "esp32cam-picture.ino": readFileSync(join(REPO, "fixtures/firmware/esp32cam-picture.ino"), "utf8") };
    return (made ??= buildProgram(tools as Toolchain, "esp32cam-picture", "esp32cam-picture.ino", s, sourceHashOf(s), { target: "esp32cam" }));
  };
  const chip = async (camera = true) => {
    const b = await build(), { camera: _, ...plain } = net;
    expect(b.build.problems).toEqual([]);
    return new LiveEsp32(checkEsp32Flash("p.bin", b.image!), camera ? net : plain, esp32Files());
  };
  const until = (c: LiveEsp32, word: RegExp, s: number) => { while (c.cycles < s * S && !c.serialSince(200).some((l) => word.test(l.text))) c.runTo(c.cycles + 2.4e6); };
  const said = (c: LiveEsp32) => c.serialSince(200).map((l) => l.text).filter((l) => /^(psram|small|big|raw|camera|done)/.test(l));

  it("finds its 4 MB of PSRAM and takes the test picture in three sizes and kinds, while four PWM pins run", async () => {
    const c = await chip();
    until(c, /^done/, 10);
    const small = testJpeg(320, 240), big = testJpeg(800, 600);
    expect(said(c)).toEqual([
      "psram 4194304", `small: 320x240, ${small.length} bytes, sum ${sum(small)}`, `big: 800x600, ${big.length} bytes, sum ${sum(big)}`,
      expect.stringMatching(/^raw: 160x120, 38400 bytes, sum [1-9]\d+$/), "done",
    ]);
    // Without the switch it is the other board, which has neither.
    const d = await chip(false);
    until(d, /^done/, 10);
    expect(said(d)[0]).toBe("psram 0");
    expect(said(d).join()).not.toMatch(/bytes/);
  });
  it("a program that writes nearly all of its PSRAM again and again stays within the run's budget", async () => {
    const s = { "fill.ino": "uint8_t *p;\nvoid setup() { p = (uint8_t *)ps_malloc(3500000); }\nvoid loop() { static uint8_t k; memset(p, ++k, 3500000); delay(20); }\n" };
    const b = await buildProgram(tools as Toolchain, "fill", "fill.ino", s, sourceHashOf(s), { target: "esp32cam" });
    expect(b.build.problems).toEqual([]);
    const run = new LiveRun({ id: "x", program: "fill", hex: "", image: { name: "fill.bin", bytes: b.image! }, esp32: esp32Files(), net, lines: [], vars: [], notes: [] });
    run.room(30e6);
    run.run(6 * run.hz, false, false);
    const from = Number(/can go back to ([\d.]+) s and no further/.exec(run.state("paused", 0).notes.join("\n"))?.[1]);
    expect(from).toBeGreaterThan(1);
    run.goTo(0);
    expect(run.t).toBeCloseTo(from, 1);
    run.goTo(6 * run.hz);
    expect(run.t).toBeCloseTo(6, 3);
  });
  it("another picture can be handed in, and going back gives the same again", async () => {
    const c = await chip(), asked: string[] = [], mine = testJpeg(320, 240);
    mine[13] = 9; // Another JPEG: its header's word on pixel shape.
    const source: CameraSource = (_t, w, h, jpeg) => (asked.push(`${w}x${h} ${jpeg}`), w === 320 ? { id: 7, bytes: () => mine } : undefined);
    c.picture = source;
    const start = c.save();
    until(c, /^small/, 5);
    expect(said(c)[1]).toBe(`small: 320x240, ${mine.length} bytes, sum ${sum(mine)}`);
    expect(new Set(asked)).toEqual(new Set(["320x240 true"]));
    const at = c.cycles, one = createHash("sha256").update(c.memory).digest("hex");
    c.load(start);
    while (c.cycles < at) c.runTo(c.cycles + 1.1e6);
    c.load(start);
    until(c, /^small/, 5);
    expect([c.cycles, createHash("sha256").update(c.memory).digest("hex")]).toEqual([at, one]);
  });
});

/** The toy car's program (Q0160, fixtures/firmware/esp32cam-car.ino) on its circuit, with resistors in place of the motor driver. */
import { mkdtempSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boardsOf, connectSession, quickNetlist, type SessionClient } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { serve } from "../index.ts";
import { buildProgram, type Toolchain } from "./build.ts";
import { findEsp32Toolchain } from "./build-esp32.ts";
import { esp32Files } from "./esp32-files.ts";
import { checkEsp32Flash, LiveEsp32 } from "./live-esp32.ts";
import { pinRows, pinsInSource } from "./pins.ts";
import { sourceHashOf } from "./programs.ts";
import { wifiWaits } from "./wifi-wait.ts";

vi.setConfig({ testTimeout: 600_000 });
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-cam-kb-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cam-cfg-"));
const REPO = join(import.meta.dirname, "../../../.."), DIR = join(REPO, "fixtures/kicad/esp32cam_drive");
const project = await importKicadSchematic("esp32cam_drive.kicad_sch", async (f) => readFileSync(join(DIR, f), "utf8"));
const net = quickNetlist(project, boardsOf(project)[0]!.symbol);
const sources = { "esp32cam-car.ino": readFileSync(join(REPO, "fixtures/firmware/esp32cam-car.ino"), "utf8") };
const tools = await findEsp32Toolchain(), can = typeof tools !== "string", S = 240e6;

it("has no network's name or password in it, waits for no Wi-Fi, and its page is a page", () => {
  const code = sources["esp32cam-car.ino"];
  expect(code).toMatch(/NETWORK = "YOUR-NETWORK";\nconst char\* PASSWORD = "YOUR-PASSWORD";/);
  expect(wifiWaits(sources)).toEqual([]);
  const script = /<script>([^]*?)<\/script>/.exec(code)![1]!;
  expect(() => new Function(script)).not.toThrow();
  expect(pinRows(pinsInSource(sources, "esp32"), net, () => []).filter((r) => r.verdict === "check")).toEqual([]);
});

describe.skipIf(!can)("in a run", () => {
  it("drives by Serial with no network, each pin with its duty, and stops half a second after the last command", async () => {
    const b = await buildProgram(tools as Toolchain, "esp32cam-car", "esp32cam-car.ino", sources, sourceHashOf(sources), { target: "esp32cam" });
    expect(b.build.problems).toEqual([]);
    const c = new LiveEsp32(checkEsp32Flash("p.bin", b.image!), net, esp32Files());
    const said = () => c.serialSince(200).map((l) => l.text), now = () => c.cycles / S;
    const until = (word: string, s: number) => { while (now() < s && !said().includes(word)) c.runTo(c.cycles + 1.2e6); return now(); };
    until("ready", 15);
    expect(said()).toEqual(expect.arrayContaining([expect.stringMatching(/^camera: [1-9]\d+ bytes$/), "ready"]));
    /** The mean voltage of AIN1, AIN2, BIN1, BIN2 over 0.1 s, as a part of 3.3 V. */
    const mean = () => {
      const { quick } = c, nodes = ["AIN1", "AIN2", "BIN1", "BIN2"].map((n) => quick.pinNode[net.pins.findIndex((p) => p.net === n)]!), was = nodes.map((n) => quick.int[n]!), t = quick.t;
      c.runTo(c.cycles + 0.1 * S);
      return nodes.map((n, i) => Math.round(((quick.int[n]! - was[i]!) / (quick.t - t) / 3.3) * 100) / 100);
    };
    // The pins give a little less than 3.3 V into 10 kΩ, and 200 of 255 is 0.78, 150 is 0.59.
    for (const [k, want] of [["f", [0.78, 0, 0.78, 0]], ["b", [0, 0.78, 0, 0.78]], ["l", [0, 0.59, 0.59, 0]], ["r", [0.59, 0, 0, 0.59]]] as const) {
      c.serialIn(k);
      until(`drive ${k}`, now() + 1);
      mean().forEach((v, i) => expect(v, `${k} ${i}`).toBeCloseTo(want[i]!, 1));
    }
    expect(said()).not.toContain("stopped by itself");
    // The last command was "r": it goes on for half a second and no longer. A line's end and a letter it doesn't know are no commands.
    const from = now();
    c.serialIn("\nx");
    const at = until("stopped by itself", from + 2);
    expect(at - from).toBeGreaterThan(0.3);
    expect(at - from).toBeLessThan(0.5);
    expect(mean()).toEqual([0, 0, 0, 0]);
    expect(said().filter((l) => l.startsWith("drive"))).toEqual(["drive f", "drive b", "drive l", "drive r"]);
    c.serialIn("f");
    until("drive f", now() + 1);
    c.serialIn("s");
    until("drive s", now() + 1);
    expect(mean()).toEqual([0, 0, 0, 0]);
    expect(said().join("\n")).not.toMatch(/open http|Guru|abort|rst:.*rst:/);
  });
});

describe("through the session", () => {
  let c: SessionClient, close: () => void;
  beforeAll(async () => {
    const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
    close = () => http.close();
    c = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never);
    await c.call("cell.open", { id: "fixture/esp32cam_drive" });
  });
  afterAll(() => { c?.close(); close?.(); });
  const state = async () => (await c.call("live.state", {})).state!;

  it("a program that waits for Wi-Fi without end says so on its page before any run", async () => {
    const p = await c.call("code.write", { program: "waits", files: { "waits.ino": "#include <WiFi.h>\nvoid setup() {\n  WiFi.begin(\"a\", \"b\");\n  while (WiFi.status() != WL_CONNECTED) delay(500);\n}\nvoid loop() {}\n" }, title: "Waits" });
    expect(p).toMatchObject({ ref: "A1", code: { target: "esp32cam" }, before: [expect.stringMatching(/without end at waits\.ino, line 4/)] });
  });
  it.skipIf(!can)("the car is driven by text sent to its Serial, and going back plays the same commands again", async () => {
    expect((await c.call("code.write", { program: "esp32cam-car", files: sources, title: "Car" })).before).toEqual(["Wi-Fi isn't simulated: this program will find no network.", expect.stringMatching(/test picture, colour bars with the word TEST/)]);
    expect(await c.call("code.build", { program: "esp32cam-car" })).toMatchObject({ buildState: "current", code: { target: "esp32cam", schemaVersion: 4 } });
    expect((await c.call("live.start", { program: "esp32cam-car" })).notes.join("\n")).toMatch(/test picture[\s\S]*Wi-Fi isn't simulated/);
    const lines = async (word: string) => (await state()).serial.filter((l) => l.text === word);
    await expect.poll(async () => (await lines("ready")).length, { timeout: 120_000 }).toBe(1);
    expect((await state()).takesSerial).toBe(true);
    for (const value of ["", "x".repeat(257), 5 as never]) await expect(c.call("live.input", { ref: "A1", input: { kind: "serial", value } })).rejects.toThrow(/text of 1 to 256/);
    await expect(c.call("live.input", { ref: "R1", input: { kind: "serial", value: "f" } })).rejects.toThrow(/R1 isn't a board that can be sent text/);
    await c.call("live.input", { ref: "A1", input: { kind: "serial", value: "f\n" } });
    await expect.poll(async () => (await lines("stopped by itself")).length, { timeout: 60_000 }).toBe(1);
    await c.call("live.do", { do: "pause" });
    const [drove] = await lines("drive f"), [stopped] = await lines("stopped by itself");
    expect(stopped!.t - drove!.t).toBeCloseTo(0.5, 2);
    await c.call("live.do", { do: "seek", t: drove!.t - 0.05 });
    expect(await lines("drive f")).toEqual([]);
    await c.call("live.do", { do: "seek", t: stopped!.t + 0.01 });
    expect([await lines("drive f"), await lines("stopped by itself")]).toEqual([[drove], [stopped]]);
    await c.call("live.do", { do: "stop" });
  });
});

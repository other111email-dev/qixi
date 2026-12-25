/**
 * A servo and a buzzer in a live run (D0532, D0533): real programs in the emulator, the pulse and the pitch from the pins.
 * servo-tone.hex is the Arduino core alone; knob-servo.ino uses Arduino's Servo library, where this computer has it.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FIRMWARE_CLOCK_HZ as HZ, type LiveServo, type LiveSound, type Project, type QuickNetlist, boardsOf, quickNetlist } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";
import { beforeAll, describe, expect, it } from "vitest";
import { buildProgram, findServo, findToolchain, libraryPlaces } from "./build.ts";
import { LiveWorker } from "./live-host.ts";
import { LiveRun } from "./live-run.ts";
import { pinsInSource } from "./pins.ts";

const REPO = join(import.meta.dirname, "../../../..");
const firmware = (f: string) => readFileSync(join(REPO, "fixtures/firmware", f), "utf8");
const tools = await findToolchain();
const servoHere = typeof tools !== "string" && !!findServo(libraryPlaces(tools));
let project: Project, net: QuickNetlist;
beforeAll(async () => {
  const dir = join(REPO, "fixtures/kicad/knob_servo");
  project = await importKicadSchematic("knob_servo.kicad_sch", async (f) => readFileSync(join(dir, f), "utf8"));
  net = quickNetlist(project, boardsOf(project)[0]!.symbol);
});
const start = (hex: string) => new LiveRun({ id: "t", program: "t", hex, net, lines: [], vars: [], notes: [] });
const at = (r: LiveRun, t: number) => {
  r.run(t * HZ, false, false);
  return look(r);
};
const look = (r: LiveRun) => {
  const p = r.state("paused", 1).parts;
  return { servo: p["M1"]!.servo as LiveServo, sound: p["BZ1"]!.sound as LiveSound };
};
/** The data sheet's own line (page 5): t_pulse = 10 × angle + 620 (µs). */
const sheet = (pulse: number) => (pulse * 1e6 - 620) / 10;

describe("servo-tone, with the core alone", () => {
  it("the schematic's figures and what isn't simulated are said", () => {
    expect(net.parts.map((p) => p.kind).sort()).toEqual(["buzzer", "pot", "servo"]);
    expect(net.notes.join("\n")).toMatch(/M1's figures are from: Parallax/);
    expect(net.notes.join("\n")).toMatch(/BZ1's pitch follows the program\. How loud/);
    expect(net.notes.join("\n")).not.toMatch(/left out/);
  });

  it("the arm goes where the pin's pulse says, at the data sheet's speed; the pitch is the pin's", () => {
    const r = start(firmware("servo-tone.hex"));
    const a = at(r, 0.4);
    // The knob half way: about 1.5 ms, and what the interrupts of tone() and millis() add while the program waits.
    expect(a.servo.pulse! * 1e6).toBeGreaterThan(1495);
    expect(a.servo.pulse! * 1e6).toBeLessThan(1535);
    expect(a.servo.command).toBeCloseTo(sheet(a.servo.pulse!), 2);
    expect(a.servo).toMatchObject({ held: true, amps: 0.02 });
    expect(a.sound.hz).toBeGreaterThan(435);
    expect(a.sound.hz).toBeLessThan(445);
    r.input("RV1", { kind: "position", value: 0.9 });
    const b = at(r, 0.5);
    const target = sheet(b.servo.pulse!);
    expect(target).toBeGreaterThan(160);
    // Between the sheet's 0.23 s at 4.8 V and 0.19 s at 6 V for 60°: about 268°/s at 5 V, so it is still on its way.
    expect(b.servo.angle! - a.servo.angle!).toBeGreaterThan(15);
    expect(b.servo.angle!).toBeLessThan(a.servo.angle! + 268);
    expect(b.servo.amps).toBe(0.1);
    expect(b.sound.hz / 880).toBeCloseTo(1, 1);
    const c = at(r, 1.2);
    // Interrupts vary the pulse by some µs, and 10 µs are 1°.
    expect(Math.abs(c.servo.angle! - target)).toBeLessThan(1.5);
    const [angle, command, amps] = r.traces(0.4, 1.2, ["angle(M1)", "command(M1)", "I(M1)"], 2000);
    expect([angle!.unit, command!.unit, amps!.unit]).toEqual(["deg", "deg", "A"]);
    const speed = (angle!.y.at(-1)! - angle!.y[0]!) / (angle!.t.find((_, i) => angle!.y[i]! > target - 2)! - 0.42);
    expect(speed).toBeGreaterThan(220);
    expect(speed).toBeLessThan(300);
    expect(Math.max(...amps!.y)).toBe(0.1);
  }, 60_000);

  it("going back and running again gives the same arm and pitch, also with what another simulation set", () => {
    const r = start(firmware("servo-tone.hex"));
    at(r, 0.3);
    r.input("RV1", { kind: "position", value: 1 });
    at(r, 0.35);
    expect(r.input("M1", { kind: "draw", value: 0.4 })).toBe(true);
    expect(r.input("M1", { kind: "arm", value: 77 })).toBe(true);
    const mid = at(r, 0.45);
    expect(mid.servo).toMatchObject({ angle: 77, amps: 0.4, set: ["arm", "draw"] });
    r.input("M1", { kind: "arm", value: null });
    r.input("M1", { kind: "draw", value: null });
    const end = at(r, 0.6), t = r.t;
    expect(end.servo.set).toBeUndefined();
    r.goTo(Math.round(0.45 * HZ) - 200);
    expect(look(r).servo).toMatchObject({ angle: 77, amps: 0.4 });
    r.goTo(Math.round(t * HZ));
    expect(look(r)).toEqual(end);
    // For a stretch in full SPICE: a current set on the board's own 5 V moves nothing, on another supply it does.
    expect(r.startAt(0.5).changed.map((x) => x.toFixed(3))).toEqual(["0.300"]);
    const own = new LiveRun({ id: "t", program: "t", hex: firmware("servo-tone.hex"), net: { ...net, parts: net.parts.map((p) => (p.kind === "servo" ? { ...p, p: "VS" } : p)) }, lines: [], vars: [], notes: [] });
    at(own, 0.02);
    own.input("M1", { kind: "arm", value: 5 });
    own.input("M1", { kind: "draw", value: 0.3 });
    expect(own.startAt(0.01)).toMatchObject({ changed: [own.t], what: ["M1's current was set"] });
    expect(r.input("RV1", { kind: "arm", value: 1 })).toBe(false);
    expect(r.input("M1", { kind: "position", value: 1 })).toBe(false);
  }, 60_000);
});

describe("handing a servo back", () => {
  it("only at the run's newest moment, so that a look into the past loses nothing", async () => {
    const w = new LiveWorker({ id: "x", program: "t", hex: firmware("servo-tone.hex"), net, lines: [], vars: [], notes: [] });
    try {
      const before = await w.ask({ ask: "state" });
      expect(before.parts["M1"]!.servo!.angle).toBeUndefined();
      expect(before.notes.join()).toMatch(/M1's arm stands before its first pulse isn't known/);
      await w.ask({ ask: "input", ref: "M1", input: { kind: "arm", value: 33 } });
      await w.ask({ ask: "play" });
      await expect.poll(async () => (await w.ask({ ask: "state" })).t, { timeout: 30_000 }).toBeGreaterThan(0.2);
      const { reached } = await w.ask({ ask: "pause" });
      await w.ask({ ask: "seek", t: 0.1 });
      const back = { ask: "input", ref: "M1", input: { kind: "arm", value: null }, newest: true } as const;
      expect(await w.ask(back)).toMatchObject({ reached, parts: { M1: { servo: { angle: 33, set: ["arm"] } } } });
      await w.ask({ ask: "seek", t: reached });
      expect((await w.ask(back)).parts["M1"]!.servo!.set).toBeUndefined();
    } finally {
      await w.stop();
    }
  }, 60_000);
});

describe.skipIf(typeof tools === "string")("Arduino's Servo library", () => {
  const build = (files: Record<string, string>, o = {}) => buildProgram(tools as Exclude<typeof tools, string>, "t", "t.ino", files, "h", o);

  it.skipIf(!servoHere)("builds from where Arduino keeps it, and its pulse turns the arm", async () => {
    const b = await build({ "t.ino": firmware("knob-servo.ino") });
    expect(b.build.problems).toEqual([]);
    expect(b.build.tool).toMatch(/Servo library \d/);
    const r = start(b.hex!);
    const a = at(r, 0.05);
    // chirp(): the pin turned by hand, 500 µs and a little for each digitalWrite.
    expect(a.sound.hz).toBeGreaterThan(950);
    expect(a.sound.hz).toBeLessThan(1005);
    for (const [knob, t] of [[0.25, 1.2], [0.8, 2.4]] as const) {
      r.input("RV1", { kind: "position", value: knob });
      const s = at(r, t).servo;
      // The library's own 544 to 2400 µs for write(0) to write(180), measured at the pin; the timer counts in 4 µs or less.
      const wrote = Math.trunc((Math.floor(knob * 1024) * 180) / 1023);
      expect(Math.abs(s.pulse! * 1e6 - (544 + (wrote * 1856) / 180))).toBeLessThan(15);
      expect(s.angle).toBeCloseTo(sheet(s.pulse!), 1);
    }
  }, 60_000);

  it("says how to get it where it isn't, and that the others aren't built", async () => {
    const none = mkdtempSync(join(tmpdir(), "zhinu-nolib-"));
    const e = await build({ "t.ino": "#include <Servo.h>\nServo s;\nvoid setup() { s.attach(9); }\nvoid loop() {}\n" }, { libraries: [none] });
    expect(e.build.problems.map((p) => p.text).join()).toMatch(/Servo library, which isn't on this computer.*Manage Libraries/);
    const w = await build({ "t.ino": "#include <Wire.h>\nvoid setup() {}\nvoid loop() {}\n" });
    expect(w.build.problems[0]!.text).toMatch(/only Servo/);
    // A folder that only calls itself so isn't taken.
    mkdirSync(join(none, "Servo/src/avr"), { recursive: true });
    writeFileSync(join(none, "Servo/library.properties"), "name=Other\n");
    for (const f of ["Servo.h", "avr/Servo.cpp"]) writeFileSync(join(none, "Servo/src", f), "");
    expect(findServo([none])).toBeUndefined();
    rmSync(none, { recursive: true, force: true });
  }, 60_000);

  it("reads only the library's own source folder, nothing beside it", async () => {
    const places = mkdtempSync(join(tmpdir(), "zhinu-lib-"));
    try {
      mkdirSync(join(places, "Servo/src/avr"), { recursive: true });
      writeFileSync(join(places, "Servo/library.properties"), "name=Servo\nversion=9.9\n");
      writeFileSync(join(places, "Servo/src/Servo.h"), "class Servo {};\n");
      writeFileSync(join(places, "Servo/src/avr/Servo.cpp"), "");
      writeFileSync(join(places, "Servo/secret.h"), "SECRETWORD\n");
      const go = (inc: string) => build({ "t.ino": `#include <Servo.h>\n${inc}\nvoid setup() {}\nvoid loop() {}\n` }, { libraries: [places] });
      expect((await go("")).build.ok).toBe(true);
      for (const inc of ['#include "../secret.h"', `#include "${places}/Servo/secret.h"`]) {
        const r = await go(inc);
        expect(r.build.ok).toBe(false);
        expect(JSON.stringify(r.build)).not.toContain("SECRETWORD");
      }
      // The program's own Servo.h goes first, and the library then stays out.
      expect((await build({ "t.ino": '#include "Servo.h"\nvoid setup() { mine(); }\nvoid loop() {}\n', "Servo.h": "inline void mine() {}\n" })).build.tool).not.toMatch(/Servo library/);
    } finally {
      rmSync(places, { recursive: true, force: true });
    }
  }, 60_000);

  it("the pin list knows attach()", () => {
    expect(pinsInSource({ "t.ino": firmware("knob-servo.ino") }).get("D9")).toMatchObject({ use: "output", at: { file: "t.ino" } });
  });
});

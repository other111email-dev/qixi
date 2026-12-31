/**
 * What a cell's servo turns (Q0066), as Qixi serves it: the example Knob arm added from the shipped files, said and
 * changed through `arms.*`, run through `live.start`, and heard in an agent's words. The program is servo-tone (the
 * Arduino core alone), so nothing needs a compiler; it takes 500 to 2500 us from the knob.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type CodeJson, type LiveState, type ServoArms, WITHOUT_ARM } from "@zhinu/core";
import { ARM_TOOLS } from "../../agent/src/arm-tools.ts";
import { liveText } from "../../agent/src/code-tools.ts";
import { sourceHashOf } from "../../server/src/code/programs.ts";
import { findToolchain } from "../../server/src/code/build.ts";
import { librariesIn, libraryPlaces, libraryWith } from "../../server/src/code/libraries.ts";
import { strengthKb } from "./strength-harness.ts";

const FIRMWARE = join(import.meta.dirname, "../../../fixtures/firmware");
const tools = await findToolchain(), servoHere = typeof tools !== "string" && !!libraryWith(librariesIn(libraryPlaces(tools)), "Servo.h").library;
/**
 * What each test gets: its own `call`, which refuses once the test is over, so that one whose time ran out can't go on in
 * the next one's; and the arms' file as it was. One knowledge base for all: one each took three times as long.
 */
interface Own {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  call(m: string, p?: unknown): Promise<any>;
  /** Its last call has answered, and it makes no more. */
  end(): Promise<unknown>;
  /** The cell's `views/code/`. */
  code: string;
  /** The joint its servo turns. */
  joint: string;
}
let k: Awaited<ReturnType<typeof strengthKb>>, code: string, joint: string, kept: string, home: string;
const toolOf = (call: Own["call"]) => (a: object) => ARM_TOOLS[0]!.run(a as never, { call } as never) as Promise<string>;
const why = (p: Promise<unknown>) => p.then(() => "", (e: Error) => e.message);
const mean = (x: { t: number[]; y: number[] }) => { let a = 0; for (let i = 1; i < x.t.length; i++) a += ((x.y[i]! + x.y[i - 1]!) / 2) * (x.t[i]! - x.t[i - 1]!); return a / (x.t.at(-1)! - x.t[0]!); };
const angle = (call: Own["call"], deg: number) => call("live.input", { ref: "RV1", input: { kind: "position", value: (400 + 10 * deg) / 2000 } });
/** Plays until the run has reached `t`, then pauses there. */
async function until(call: Own["call"], t: number): Promise<LiveState> {
  await call("live.do", { do: "play" });
  let s: LiveState;
  do { await new Promise((ok) => setTimeout(ok, 50)); s = (await call("live.state")).state; } while (s.status === "playing" && s.reached < t);
  if (s.status === "error") throw new Error(s.error);
  await call("live.do", { do: "pause" });
  return call("live.do", { do: "seek", t }).then(async (x) => x?.parts ? x : (await call("live.state")).state);
}
beforeAll(async () => {
  k = await strengthKb("all");
  const call: Own["call"] = (m, p = {}) => k.b.call(m as never, p as never);
  const { designId } = await call("examples.add", { id: "knob-arm" });
  // Zhinü lists what opens in Niulang too, marked by its kind (batch 47 item 10).
  expect((await call("examples.list", { app: "zhinu" })).examples.filter((x: { kind?: string }) => x.kind === "assembly").length).toBeGreaterThan(0);
  expect((await call("examples.list", {})).examples.filter((x: { kind?: string }) => x.kind)).toEqual([]);
  await call("cell.open", { id: home = designId });
  code = join(k.dir, "projects/knob-arm/knob-arm/views/code");
  // The Servo library can't be shipped: the example's program is replaced by the one that needs none, built.
  const dir = join(code, "knob-arm"), ino = readFileSync(join(FIRMWARE, "servo-tone.ino"), "utf8"), j = JSON.parse(readFileSync(join(dir, "code.json"), "utf8")) as CodeJson;
  mkdirSync(join(dir, "build"));
  writeFileSync(join(dir, "knob-arm.ino"), ino);
  for (const x of ["hex", "elf"]) copyFileSync(join(FIRMWARE, `servo-tone.${x}`), join(dir, "build", `knob-arm.${x}`));
  writeFileSync(join(dir, "code.json"), JSON.stringify({ ...j, build: { ok: true, at: "2026-12-25T00:00:00Z", sourceHash: sourceHashOf({ "knob-arm.ino": ino }), tool: "test", hex: "build/knob-arm.hex", elf: "build/knob-arm.elf", problems: [], pinsSeen: [] } }));
  joint = (await call("arms.get")).servos[0].arm.joint;
  kept = readFileSync(join(code, "servo-arms.json"), "utf8");
}, 120_000);
afterAll(async () => { await k?.close(); }, 60_000);
beforeEach<Own>((own) => {
  let over = false;
  const open = new Set<Promise<unknown>>();
  const call: Own["call"] = async (m, p = {}) => {
    if (over) throw new Error("this test is over");
    const x = k.b.call(m as never, p as never) as Promise<unknown>;
    open.add(x);
    try { return await x; } finally { open.delete(x); }
  };
  Object.assign(own, { call, code, joint, end: async () => { over = true; await Promise.allSettled(open); } });
});
afterEach<Own>(async ({ end }) => {
  await end();
  await k.b.call("live.do", { do: "stop" }).catch(() => undefined);
  writeFileSync(join(code, "servo-arms.json"), kept);
}, 60_000);

describe("a servo that turns an assembly's joint", () => {
  it<Own>("the example says which servo turns what, with nothing missing", async ({ call }) => {
    const [s, ...more] = (await call("arms.get")).servos;
    expect(more).toEqual([]);
    expect(s).toMatchObject({ ref: "M1", missing: [], title: "Knob arm", arm: { assembly: "knob-arm", zero: 0, way: 1 } });
    expect(s.arm.joint).toEqual(expect.any(String));
    expect(s.text).toMatch(/^M1 turns Knob arm \(.*\): at the servo's 0° it stands as designed/);
    expect(s.data.source).toContain("FS90");
    expect((await call("arms.of", { assembly: "knob-arm" })).cells).toMatchObject([{ arms: [{ ref: "M1" }] }]);
  });

  it<Own>("runs program, circuit and arm together: it lifts, a heavier weight stalls it, and an agent hears by how much", async ({ call }) => {
    let s = await call("live.start", { program: "knob-arm", paused: true }) as LiveState;
    expect(s.assemblies).toMatchObject([{ assembly: "knob-arm" }]);
    await angle(call, 40);
    s = await until(call, 1.2);
    const lifted = s.parts["M1"]!.servo!;
    expect(lifted.arm!.doing).toBe("following");
    expect(lifted.angle!).toBeGreaterThan(37);
    // By hand: 50 g at 60 mm and the arm's own 23.06 g at 23.50 mm. This program's pulses vary by more than the dead band
    // now and then (its tone() interrupts them), which moves the arm: so the mean over half a second.
    const { traces } = await call("live.traces", { from: 0.7, to: 1.2, names: ["torque(M1)", "angle(M1)"], points: 5000 }), [load, at] = traces.map(mean) as [number, number];
    const hand = 9.80665 * (0.05 * 60 + 0.02306 * 23.5) * Math.cos((at * Math.PI) / 180);
    expect(Math.abs(load - hand)).toBeLessThan(2.5);
    expect(liveText(s)).toMatch(/M1 turns Knob arm/);
    // Back and again is the same run.
    await call("live.do", { do: "seek", t: 0.6 });
    const again = (await until(call, 1.2)).parts["M1"]!.servo!;
    expect(again).toEqual(lifted);
    await call("live.do", { do: "stop" });

    const weight = (await call("niulang.motion.get", { item: "knob-arm" })).setup.masses[0];
    expect(weight).toMatchObject({ grams: 50, from: "chosen for this example" });
    await call("niulang.motion.set", { item: "knob-arm", mass: { part: weight.part, grams: 250 } });
    await call("live.start", { program: "knob-arm", paused: true });
    await angle(call, 30);
    s = await until(call, 1.5);
    const m = s.parts["M1"]!.servo!;
    expect(m.arm!.doing).toBe("stalled");
    // This program's pulse is 16 us longer than it means (its digitalWrite), and up to 23 when tone() interrupts it: 31.6 to 32.3 deg for 30.
    expect(m.arm!.words).toMatch(/stalled at -\d+°, asked for 32°/);
    expect(m.amps!).toBeGreaterThan(0.7);
    // By hand it stands where 250 g at 60 mm and the arm ask for just what the servo has.
    expect(Math.abs(m.angle! + (Math.acos(m.arm!.most! / (9.80665 * (0.25 * 60 + 0.02306 * 23.5))) * 180) / Math.PI)).toBeLessThan(1.5);
    expect(liveText(s)).toMatch(/What happened to them:[\s\S]*M1 stalled/);
    await call("live.do", { do: "stop" });
    await call("niulang.motion.set", { item: "knob-arm", mass: { part: weight.part, grams: 50, from: "chosen for this example" } });
  }, 120_000);

  it<Own>("can be played without the assembly, and then nothing moves it", async ({ call }) => {
    const s = await call("live.start", { program: "knob-arm", paused: true, arms: false }) as LiveState;
    expect(s.assemblies ?? []).toEqual([]);
    await call("live.do", { do: "stop" });
  });

  it<Own>("says no word of a missing top speed, which the servo has", async ({ call }) => {
    const s = await call("live.start", { program: "knob-arm", paused: true }) as LiveState;
    expect(s.notes.join(" ")).toMatch(/Friction and damping/);
    expect(s.notes.join(" ")).not.toMatch(/turns at most isn't given/);
    await call("live.do", { do: "stop" });
  });

  it<Own>("an assembly that is gone is said, and the program still plays without the arm", async ({ call, code }) => {
    const f = join(code, "servo-arms.json"), good = readFileSync(f, "utf8"), [text, said] = [good.replace('"assembly": "knob-arm"', '"assembly": "gone"'), /M1 turns the assembly "gone", which isn't in this knowledge base any more/] as const;
    writeFileSync(f, text);
    const no = await why(call("live.start", { program: "knob-arm", paused: true }));
    expect(no).toMatch(said);
    expect(no.endsWith(WITHOUT_ARM)).toBe(true);
    expect(((await call("live.start", { program: "knob-arm", paused: true, arms: false })) as LiveState).status).toBe("paused");
    await call("live.do", { do: "stop" });
  });

  it<Own>("a file that isn't JSON is said, and the program still plays without the arm", async ({ call, code }) => {
    const f = join(code, "servo-arms.json"), [text, said] = ["{", /servo-arms.json can't be read: it isn't valid JSON/] as const;
    writeFileSync(f, text);
    const no = await why(call("live.start", { program: "knob-arm", paused: true }));
    expect(no).toMatch(said);
    expect(no.endsWith(WITHOUT_ARM)).toBe(true);
    expect(((await call("live.start", { program: "knob-arm", paused: true, arms: false })) as LiveState).status).toBe("paused");
    await call("live.do", { do: "stop" });
  });

  it<Own>("a file of a later version is said, and the program still plays without the arm", async ({ call, code }) => {
    const f = join(code, "servo-arms.json"), good = readFileSync(f, "utf8"), [text, said] = [good.replace('"schemaVersion": 1', '"schemaVersion": 9'), /version this Qixi doesn't know \(9\)/] as const;
    writeFileSync(f, text);
    const no = await why(call("live.start", { program: "knob-arm", paused: true }));
    expect(no).toMatch(said);
    expect(no.endsWith(WITHOUT_ARM)).toBe(true);
    expect(((await call("live.start", { program: "knob-arm", paused: true, arms: false })) as LiveState).status).toBe("paused");
    await call("live.do", { do: "stop" });
  });

  it<Own>("a row whose assembly is gone can be taken away", async ({ call, code }) => {
    const f = join(code, "servo-arms.json"), good = readFileSync(f, "utf8");
    writeFileSync(f, good.replace('"assembly": "knob-arm"', '"assembly": "gone"'));
    expect((await call("arms.get")).servos[0]).toMatchObject({ broken: true, text: expect.stringMatching(/isn't in this knowledge base any more/) });
    // The row can be taken away though the assembly is gone.
    expect((await call("arms.set", { ref: "M1", arm: null })).servos[0].arm).toBeUndefined();
    writeFileSync(f, good);
    expect((await call("arms.get")).servos[0].broken).toBeUndefined();
  });

  it<Own>("refuses in words, keeps who said it, and asks for the figures a part lacks", async ({ call, code, joint }) => {
    const tool = toolOf(call);
    expect(await why(call("arms.set", { ref: "R1", arm: null }))).toMatch(/isn't a servo.*M1/);
    expect(await why(call("arms.set", { ref: "M1", arm: { assembly: "nowhere", joint, zero: 0, way: 1 } }))).toMatch(/no assembly "nowhere"/);
    expect(await why(call("arms.set", { ref: "M1", arm: { assembly: "knob-arm", joint: "elbow", zero: 0, way: 1 } }))).toMatch(/has no joint "elbow".*It has:/);
    expect(await why(call("arms.set", { ref: "M1", arm: { assembly: "knob-arm", joint, zero: 0, way: 2 } }))).toMatch(/way/);
    expect(await why(call("arms.set", { ref: "M1", figures: { torque: "5:1" } }))).toMatch(/where these figures are from/);
    expect(await tool({ ref: "M1", zero: 10 })).toMatch(/at the servo's 10°.*zero 10, way 1; set by Ben/);
    const file = JSON.parse(readFileSync(join(code, "servo-arms.json"), "utf8")) as ServoArms;
    expect(file).toMatchObject({ schemaVersion: 1, arms: [{ zero: 10, way: 1, by: { kind: "human", id: "Ben" } }] });

    // A servo whose part says no stall torque.
    const m1 = (await call("arms.get")).servos[0], sheet = Object.entries((await call("state.get")).project.sheets as Record<string, { symbols: { uuid: string; fields: Record<string, string> }[] }>).flatMap(([, d]) => d.symbols).find((x) => x.uuid === m1.servo)!;
    const params = Object.entries(sheet.fields).find(([, v]) => v.includes("torque="))!, field = (value: string) => call("dispatch", { commands: { type: "symbol.setField", args: { uuid: m1.servo, name: params[0], value } } });
    await field(params[1].replace(/torque=\S+ ?/, ""));
    expect((await call("arms.get")).servos[0].text).toMatch(/can't run yet.*torque/);
    expect(await why(call("live.start", { program: "knob-arm" }))).toMatch(/M1 turns an assembly, and its figures lack .*torque=.*data sheet/);
    expect(await tool({ ref: "M1", figures: { torque: "4.8:0.1275,6:0.1471" }, source: "FS90 specification V1.0, page 2" })).not.toMatch(/can't run yet/);

    expect(await tool({ ref: "M1", remove: true })).toMatch(/^M1 turns no assembly/);
    expect(existsSync(join(code, "servo-arms.json"))).toBe(false);
    expect(await why(tool({ ref: "M1", zero: 3 }))).toMatch(/Give the assembly and its joint/);
    expect(await tool({ ref: "M1", assembly: "knob-arm", joint, way: -1 })).toMatch(/zero 0, way -1/);
  });

  it<Own>("a file with servos alone is version 1 however it came, and one with a DC motor is version 2", async ({ call, code, joint }) => {
    const f = join(code, "servo-arms.json"), read = (x = f) => JSON.parse(readFileSync(x, "utf8")) as ServoArms;
    expect(read().schemaVersion).toBe(1);
    for (const v of [1, 2]) {
      writeFileSync(f, JSON.stringify({ ...read(), schemaVersion: v }));
      expect((await call("arms.get")).servos[0].arm).toMatchObject({ joint });
      await call("arms.set", { ref: "M1", arm: { assembly: "knob-arm", joint, zero: 5, way: 1 } });
      expect(read()).toMatchObject({ schemaVersion: 1, arms: [{ zero: 5 }] });
    }
    const { designId } = await call("examples.add", { id: "knob-motor" });
    await call("cell.open", { id: designId });
    try {
      const tool = toolOf(call), g = join(k.dir, "projects/knob-motor/knob-motor/views/code/servo-arms.json");
      expect(await tool({ ref: "M1", assembly: "knob-arm", joint, way: -1 })).toMatch(/M1 turns .*forward is against the joint's plus way.*way -1/);
      expect(await tool({})).not.toMatch(/zero|at the servo's/);
      expect(read(g)).toMatchObject({ schemaVersion: 2, arms: [{ ref: "M1", motor: true, joint, zero: 0, way: -1 }] });
      expect(await why(call("arms.set", { ref: "M1", figures: { torque: "5:1" }, source: "x" }))).toMatch(/is a DC motor: its numbers are fields/);
      expect(await tool({ ref: "M1", remove: true })).toMatch(/^M1 turns no assembly/);
      expect(existsSync(g)).toBe(false);
    } finally { await call("cell.open", { id: home }); }
  });

  // GitHub's machine for this package doesn't have them: linux-tests.yml lists what never runs there.
  it.skipIf(!servoHere)<Own>(`the example's own program, built with the Servo library on this computer, does the same${servoHere ? "" : " (SKIPPED: Arduino's compiler for the Uno or its Servo library isn't on this computer)"}`, async ({ call, code, joint }) => {
    copyFileSync(join(FIRMWARE, "knob-arm.ino"), join(code, "knob-arm/knob-arm.ino"));
    await call("arms.set", { ref: "M1", arm: { assembly: "knob-arm", joint, zero: 0, way: 1 } });
    const built = await call("code.build", { program: "knob-arm" });
    expect(built.code.build.problems).toEqual([]);
    await call("live.start", { program: "knob-arm", paused: true });
    // Its map(): 0 to 1023 on the knob is 0 to 120 deg.
    await call("live.input", { ref: "RV1", input: { kind: "position", value: 0.5 } });
    const t0 = performance.now(), s = await until(call, 1.5), m = s.parts["M1"]!.servo!;
    if (process.env["SHOW"]) console.log(`the example's own program: 1.5 s took ${((performance.now() - t0) / 1000).toFixed(2)} s`, JSON.stringify(m), JSON.stringify(s.events), s.serial);
    expect(m.arm!.doing).toBe("following");
    expect(Math.abs(m.angle! - 60)).toBeLessThan(1.5);
    expect(Math.abs(m.load! - 34.74 * Math.cos((m.angle! * Math.PI) / 180))).toBeLessThan(1);
    expect(s.events!.map((e) => e.text).join("; ")).toMatch(/reached 60°/);
    await call("live.do", { do: "stop" });
  }, 120_000);
});

/**
 * A DC motor turns a wheel in the assembly (Q0150), without a page: the example's schematic and program in a live run, MuJoCo
 * turning a round piece on a pin. The wheel's angle is held against the motor's own in the circuit.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type ArmsPlan, ServoArmsSim, translateMotion } from "@niulang/core";
import { boardsOf, FIRMWARE_CLOCK_HZ as HZ, type LiveMotor, type QuickNetlist, quickNetlist } from "@zhinu/core";
import { importKicadSchematic } from "../../kicad-io/src/index.ts";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { LiveRun } from "../../server/src/code/live-run.ts";
import { loadMujoco } from "./motion-load.ts";
import { axis, boxMass, input, mate, part, place, plane, view } from "./test-motion.ts";

const REPO = join(import.meta.dirname, "../../.."), Y: [number, number, number] = [0, 1, 0];
const hex = readFileSync(join(REPO, "fixtures/firmware/knob-motor.hex"), "utf8");
let net: QuickNetlist, mj: Awaited<ReturnType<typeof loadMujoco>>;
const open: { close(): void }[] = [];
afterEach(() => { for (const x of open.splice(0)) x.close(); });
beforeAll(async () => {
  const dir = join(REPO, "fixtures/kicad/knob_motor");
  const project = await importKicadSchematic("knob_motor.kicad_sch", async (f) => readFileSync(join(dir, f), "utf8"));
  net = quickNetlist(project, boardsOf(project)[0]!.symbol);
  mj = await loadMujoco();
});

function plan(way: 1 | -1): ArmsPlan {
  const v = view([
    ["base", part("base", { pin: axis([0, 0, 0], Y), side: plane([0, 5, 0], Y), end: plane([0, 0, 0], [0, 0, 1]) }), place()],
    ["wheel", part("wheel", { hole: axis([0, 0, 0], Y), face: plane([0, 5, 0], [0, -1, 0]) }), place()],
  ]);
  const t = translateMotion(input(v, [mate("ground", "ground", "base:end"), mate("pin", "concentric", "wheel:hole", "base:pin"), mate("side", "coincident", "wheel:face", "base:side")],
    { wheel: boxMass([0, 0, 0], [30, 8, 30], 1.2) }, { motors: [{ id: "motor-M1", joint: "pin", drive: "speed", value: 0 }] }));
  if (!t.model) throw new Error(t.blocked.join("; "));
  return { arms: [], wheels: [{ ref: "M1", joint: "pin", way, in: 0 }], assemblies: [{ id: "car", title: "Wheel on a pin", model: t.model, pieces: [] }], notes: [] };
}
function start(way: 1 | -1 = 1, swap = false) {
  const arms = new ServoArmsSim(mj, plan(way));
  open.push(arms);
  const n = swap ? { ...net, parts: net.parts.map((p) => (p.kind === "motor" ? { ...p, a: p.b, b: p.a } : p)) } : net;
  const run = new LiveRun({ id: "t", program: "t", hex, net: n, lines: [], vars: [], notes: [] }, undefined, arms);
  const to = (t: number) => { run.run(t * HZ, false, false); return run.state("paused", 1).parts["M1"]!.motor as LiveMotor; };
  /** The wheel's own angle, whole turns counted (deg). */
  const wheel = () => (arms as unknown as { sims: { read(j: string): { position: number } }[] }).sims[0]!.read("pin").position;
  return { run, to, wheel };
}

describe("a motor and its wheel", () => {
  it("the wheel turns many times, at the motor's speed", () => {
    const { run, to, wheel } = start();
    run.input("RV1", { kind: "position", value: 1 });
    to(1);
    const a = wheel(), m = to(3), b = wheel();
    expect(b).toBeGreaterThan(10 * 360);
    // 270 rpm are 1620 degrees a second.
    expect((b - a) / 2 / 6 / m.rpm!).toBeCloseTo(1, 2);
    // Within one step (1 ms) of the motor.
    expect(Math.abs(b - m.turn!)).toBeLessThan(2 * m.rpm! * 6 * 1e-3);
  }, 60_000);

  it("turns the other way with the motor's wires swapped, and with the joint's sense turned", () => {
    for (const [way, swap, sign] of [[1, true, -1], [-1, false, -1], [-1, true, 1]] as const) {
      const { run, to, wheel } = start(way, swap);
      run.input("RV1", { kind: "position", value: 1 });
      const m = to(1);
      expect(Math.sign(m.rpm!)).toBe(swap ? -1 : 1);
      expect(Math.sign(wheel())).toBe(sign);
      expect(Math.abs(wheel())).toBeGreaterThan(360);
    }
  }, 60_000);

  it("stands when the knob is at its end, and going back brings the same wheel", () => {
    const { run, to, wheel } = start();
    to(1);
    const at1 = wheel();
    run.input("RV1", { kind: "position", value: 0 });
    to(2);
    const stood = wheel();
    expect(to(2.5).rpm).toBe(0);
    expect(wheel()).toBeCloseTo(stood, 3);
    run.goTo(1 * HZ);
    expect(wheel()).toBeCloseTo(at1, 6);
  }, 60_000);
});

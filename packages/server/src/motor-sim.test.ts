/**
 * A DC motor and a DRV8833 in both simulators from the same numbers (Q0150): the quick circuit of a live run against
 * ngspice, within the record's band: 1 % where it runs steadily; 3 % of the no-load speed and of the stall current while it
 * starts, brakes, turns back, and with PWM (`BAND`). Skips without ngspice.
 */
import { DRV8833, driverPorts, type DriverPart, driverSubckt, motorConstants, motorData, motorSubckt, QuickCircuit, type QuickNetlist, type QuickPart } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { findNgspice, runNgspice } from "./sim/ngspice.ts";

const ngspice = await findNgspice(true);
const STEADY = 0.01, BAND = 0.03;
/** Pololu's specification page for item 1098, as in fixtures/kicad/knob_motor. */
const FIELDS = { "Rated voltage": "6 V", "No-load speed": "270 rpm", "No-load current": "0.04 A", "Stall current": "0.36 A", "Stall torque": "0.44 kg·cm", "Gear ratio": "51.45:1" };
const FREE = (270 * Math.PI) / 30, STALL = 0.36;
type Row = { t: number; w: number; i: number };

const DRIVER: DriverPart = { model: "DRV8833", pins: { vm: "BAT", gnd: "GND", sleep: "HI", Ain1: "I1", Ain2: "I2", Aout1: "O1", Aout2: "O2", Asense: "S" }, has: { sleep: true, sense: true }, limits: {} };
/** What both get: a battery, the driver, the motor, and the inputs' levels from each moment on. */
interface Case { ohms: number; fields?: Record<string, string>; limit?: { ohms: number }; steps: [t: number, in1: 0 | 1, in2: 0 | 1][]; end: number; /** The longest step ngspice may take (s): between its points this test draws a straight line. */ most?: number }

function quick(c: Case, at: number[]): Row[] {
  const part: DriverPart = { ...DRIVER, limits: c.limit ? { A: DRV8833.trip / c.limit.ohms } : {} };
  const parts: QuickPart[] = [
    { kind: "V", ref: "BT1", a: "BAT", b: "GND", volts: 6, ohms: c.ohms }, { kind: "driver", ref: "U1", ...part }, { kind: "R", ref: "R1", a: "S", b: "GND", ohms: c.limit?.ohms ?? 1e-3 },
    { kind: "motor", ref: "M1", a: "O1", b: "O2", data: motorData({ ...FIELDS, ...c.fields }).data },
  ];
  const net: QuickNetlist = { ref: "A1", symbol: "x", fixed: { GND: 0, HI: 5 }, parts, pins: ["I1", "I2"].map((n, i) => ({ name: `D${i}`, port: "d", bit: i, net: n })), nets: [], notes: [] };
  const q = new QuickCircuit(net), m = q.motors[0]!.run!, out: Row[] = [];
  const all = [...c.steps.map(([t, a, b]) => ({ t, set: [a, b] as const })), ...at.map((t) => ({ t, set: undefined }))].sort((a, b) => a.t - b.t || (a.set ? 1 : -1));
  for (const x of all) {
    if (x.t > q.t) q.advance(x.t - q.t);
    if (x.set) x.set.forEach((v, i) => q.setPin(i, v === 1, v === 0, false));
    else out.push({ t: x.t, w: m.speed, i: m.current });
  }
  return out;
}

async function spice(c: Case, at: number[]): Promise<Row[]> {
  const made = motorConstants(motorData({ ...FIELDS, ...c.fields }).data);
  if ("why" in made) throw new Error(made.why);
  const part: DriverPart = { ...DRIVER, limits: c.limit ? { A: DRV8833.trip / c.limit.ohms } : {} };
  // 100 ns edges: against a motor's milliseconds nothing.
  const pwl = (k: 1 | 2) => `PWL(${c.steps.flatMap(([t, ...v], i) => [...(i ? [`${t} ${5 * c.steps[i - 1]![k]}`] : []), `${i ? t + 1e-7 : 0} ${5 * v[k - 1]!}`]).join(" ")})`;
  const node = (p: string) => ({ vm: "bat", gnd: "0", sleep: "hi", Ain1: "i1", Ain2: "i2", Aout1: "o1", Aout2: "o2", Asense: "s" })[p] ?? `nc_${p}`;
  const deck = [
    "motor", driverSubckt("DRV", part), motorSubckt("MOT", made.is), "Vb emf 0 6", `Rb emf bat ${c.ohms}`, "Vhi hi 0 5", `V1 i1 0 ${pwl(1)}`, `V2 i2 0 ${pwl(2)}`, `Rs s 0 ${c.limit?.ohms ?? 1e-3}`,
    `XU1 ${driverPorts(DRV8833).map(node).join(" ")} DRV`, ...DRV8833.bridges.slice(1).flatMap((b) => ["in1", "in2", "out1", "out2", "sense"].map((p) => `Rnc_${b}${p} nc_${b}${p} 0 1e6`)),
    "XM1 o1 o2 rpm MOT", ".ic v(xm1.x)=0", ".end",
  ].join("\n");
  const r = await runNgspice(deck, [[`tran 20u ${c.end} 0 ${c.most ?? 5e-5}`]], { timeoutMs: 100_000 });
  const plot = r.plots[0], v = (n: string) => plot?.vectors.find((x) => x.name.toLowerCase() === n)?.real;
  const t = v("time"), w = v("v(xm1.x)") ?? v("xm1.x"), i = v("i(v.xm1.vamps)") ?? v("v.xm1.vamps#branch");
  if (!t || !w || !i) throw new Error(`ngspice gave ${plot?.vectors.map((x) => x.name).join(", ") ?? "nothing"}: ${r.log}`);
  return at.map((x) => { const k = Math.max(1, t.findIndex((y) => y >= x)), f = (x - t[k - 1]!) / (t[k]! - t[k - 1]! || 1), y = (a: number[]) => a[k - 1]! + f * (a[k]! - a[k - 1]!); return { t: x, w: y(w as number[]), i: y(i as number[]) }; });
}
/** The largest difference of each, as a part of the no-load speed and of the stall current. */
async function both(c: Case, at: number[]) {
  const q = quick(c, at), s = await spice(c, at), off = (f: (r: Row) => number) => Math.max(...q.map((x, i) => Math.abs(f(x) - f(s[i]!))));
  const r = { q, s, speed: off((x) => x.w) / FREE, amps: off((x) => x.i) / STALL };
  if (process.env["MOTOR_SHOW"]) console.log(`speed ${(100 * r.speed).toFixed(3)} %, current ${(100 * r.amps).toFixed(3)} %`, q.at(-1), s.at(-1));
  return r;
}
const every = (from: number, to: number, n: number) => Array.from({ length: n }, (_, i) => from + ((to - from) * (i + 0.5)) / n);

describe.skipIf(!ngspice.available)("a DC motor in the live run and in ngspice", () => {
  it("starts from a battery that dips, and runs", async () => {
    const r = await both({ ohms: 2, steps: [[0, 1, 0]], end: 0.6 }, [...every(1e-3, 0.3, 40), 0.59]);
    expect(r.speed).toBeLessThan(BAND);
    expect(r.amps).toBeLessThan(BAND);
    const [q, s] = [r.q.at(-1)!, r.s.at(-1)!];
    expect(Math.abs(q.w / s.w - 1)).toBeLessThan(STEADY);
    expect(Math.abs(q.i / s.i - 1)).toBeLessThan(STEADY);
  }, 120_000);

  it("coasts, turns back and brakes, with a load", async () => {
    const r = await both({ ohms: 1, fields: { "Load torque": "5 N·mm" }, steps: [[0, 1, 0], [0.2, 0, 0], [0.22, 0, 1], [0.45, 1, 1]], end: 0.6 }, [...every(1e-3, 0.199, 20), ...every(0.2005, 0.2195, 6), ...every(0.221, 0.449, 25), ...every(0.451, 0.6, 15)]);
    expect(r.speed).toBeLessThan(BAND);
    expect(r.amps).toBeLessThan(BAND);
    expect(r.q.some((x) => x.w < -15)).toBe(true);
    expect(r.q.at(-1)!.w).toBe(0);
  }, 120_000);

  it("under PWM that brakes in between, at an Uno's 490 Hz", async () => {
    const T = 1 / 490, n = 180, steps = Array.from({ length: n }, (_, i) => [[i * T, 1, 0], [(i + 0.4) * T, 1, 1]] as Case["steps"]).flat();
    const r = await both({ ohms: 1, steps, end: n * T }, every(1e-3, n * T - 1e-3, 97));
    expect(r.speed).toBeLessThan(BAND);
    // Points on an edge itself aside, where the two are apart by the edge's length.
    expect(r.amps).toBeLessThan(BAND);
  }, 120_000);

  it("with an inductance, under PWM that lets go in between: through the diodes", async () => {
    const T = 1 / 490, n = 60, steps = Array.from({ length: n }, (_, i) => [[i * T, 1, 0], [(i + 0.5) * T, 0, 0]] as Case["steps"]).flat();
    const r = await both({ ohms: 1, fields: { Inductance: "5 mH" }, steps, end: n * T, most: 5e-6 }, every(1e-3, n * T - 1e-3, 61));
    expect(r.speed).toBeLessThan(BAND);
    expect(r.amps).toBeLessThan(BAND);
  }, 120_000);

  it("held at the driver's current limit", async () => {
    const r = await both({ ohms: 0.5, limit: { ohms: 1 }, steps: [[0, 1, 0]], end: 0.6 }, every(1e-3, 0.59, 40));
    expect(r.q[0]!.i).toBeCloseTo(0.2, 3);
    expect(r.speed).toBeLessThan(BAND);
    expect(r.amps).toBeLessThan(BAND);
  }, 120_000);

  it("a plain transient begins with it turning; .ic on its speed shows the start", async () => {
    const c = motorConstants(motorData(FIELDS).data);
    if (!("is" in c)) throw new Error(c.why);
    const first = async (ic: string) => {
      const r = await runNgspice(["motor", motorSubckt("MOT", c.is), "V1 a 0 6", "XM1 a 0 rpm MOT", ic, ".end"].join("\n"), [["tran 100u 0.5"]], { timeoutMs: 60_000 });
      const y = r.plots[0]!.vectors.find((x) => /^(v\()?rpm\)?$/i.test(x.name))!.real;
      return [y[0]!, y.at(-1)!];
    };
    const plain = await first(""), still = await first(".ic v(XM1.x)=0");
    expect(plain[0]! / 270).toBeCloseTo(1, 2);
    expect(Math.abs(still[0]!)).toBeLessThan(1);
    expect(still[1]! / 270).toBeCloseTo(1, 2);
  }, 120_000);
});

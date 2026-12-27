/** scripts/lab-scope-check.ts against the simulated instruments: what it says and keeps, and that it changes nothing. */
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { check } from "../../../scripts/lab-scope-check.ts";
import { type ConnectionInfo, type FakeInstrument, InstrumentCard, setupScope, startFake } from "./index.ts";
import { startFakeSupply } from "./fake-supply.ts";

const open: FakeInstrument[] = [];
afterEach(async () => {
  for (const f of open.splice(0)) await f.close();
});
const run = async (c: ConnectionInfo, o: { save?: string; transferSetup?: boolean } = {}) => {
  const lines: string[] = [];
  const code = await check(c, { ...o, say: (l) => lines.push(l) });
  return { code, text: lines.join("\n") };
};
const isQuestion = (l: string) => /\?/.test(l);

it("the DSO2C10 over USB: name, settings, three traces; raw answers kept, serial number blanked", async () => {
  const f = await startFake("DSO2C10", { usbTimeoutMs: 20, serial: "CN2SECRET77", signals: { 1: { shape: "square", freq: 1000, amplitude: 1, offset: 1 } } });
  open.push(f);
  await setupScope(InstrumentCard.parse({ id: "d", name: "d", kind: "scope", connection: { transport: "usbtmc", path: f.usbPath } }), { timebase: 1e-3 });
  f.log.length = 0;
  const save = join(mkdtempSync(join(tmpdir(), "zhinu-check-")), "dso");
  const r = await run({ transport: "usbtmc", path: f.usbPath! }, { save });
  expect(r.code, r.text).toBe(0);
  expect(r.text).toContain("Driver: hantek-dso2000");
  expect(r.text).toContain("Maker shown in Qixi: Hantek");
  expect(r.text).toMatch(/:CHANnel1:PROBe\? 1/);
  expect(r.text.match(/^Trace \d: CH1: low 0V, high 2V, (1k|999\.\d)Hz/gm)).toHaveLength(3);
  expect(f.log.every(isQuestion), f.log.join(" ")).toBe(true);
  expect(r.text).not.toContain("SECRET");
  for (const file of readdirSync(save)) expect(readFileSync(join(save, file), "latin1"), file).not.toContain("SECRET");
  const kept = JSON.parse(readFileSync(join(save, "answers.json"), "utf8")) as { questions: { question: string; file?: string; pieces: number[]; times?: number }[] };
  const trace = kept.questions.find((q) => q.pieces.includes(4096))!;
  expect(trace.question).toBe("PRIVate:WAVeform:DATA:ALL?");
  expect(readFileSync(join(save, trace.file!)).subarray(0, 2).toString()).toBe("#9");
  expect(kept.questions.some((q) => q.times === 2)).toBe(true); // "nothing yet", twice
  expect((await run({ transport: "usbtmc", path: f.usbPath! }, { save })).code).toBe(2); // never writes over
}, 20_000);

it("a Tektronix over LAN is told nothing unless allowed", async () => {
  const f = await startFake("DPO2014B");
  open.push(f);
  const c = { transport: "tcp" as const, host: f.host, port: f.port };
  const shy = await run(c);
  expect(shy.text).toMatch(/Not sent, because it isn't a question: HEADer OFF.*--transfer-setup/);
  expect(f.log.every(isQuestion), f.log.join(" ")).toBe(true);
  const r = await run(c, { transferSetup: true });
  expect(r.code, r.text).toBe(0);
  expect(r.text).toMatch(/Trace 3: CH1: low/);
  expect(f.log.filter((l) => !isQuestion(l)).every((l) => /^(HEADer|DATa:)/.test(l))).toBe(true);
}, 20_000);

it("a meter isn't read (its question sets the range), a supply's outputs and channel stay as they are", async () => {
  const m = await startFake("34465A");
  open.push(m);
  expect((await run({ transport: "tcp", host: m.host, port: m.port })).text).toMatch(/nothing is read here/);
  expect(m.log).toEqual(["*IDN?", ":SYSTem:ERRor?"]);
  const s = await startFakeSupply();
  try {
    const r = await run({ transport: "tcp", host: s.host!, port: s.port! });
    expect(r.text).toMatch(/Not sent, because it isn't a question: INSTrument:NSELect 1/);
  } finally {
    await s.close();
  }
}, 20_000);

it("nothing there: says so", async () => {
  const r = await run({ transport: "tcp", host: "127.0.0.1", port: 1 });
  expect(r.code).toBe(1);
  expect(r.text).toMatch(/Can't connect/);
  expect(existsSync("answers.json")).toBe(false);
});

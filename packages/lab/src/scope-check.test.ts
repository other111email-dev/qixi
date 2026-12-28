/** scripts/lab-scope-check.ts against the simulated instruments: what it says and keeps, and that it changes nothing. */
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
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
const run = async (c: ConnectionInfo, o: { save?: string; transferSetup?: boolean; errorList?: boolean } = {}) => {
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
  expect(r.text).toMatch(/transfer settings .* were changed and stay so/);
  expect(f.log.filter((l) => !isQuestion(l)).every((l) => /^(HEADer|DATa:)/.test(l))).toBe(true);
}, 20_000);

it("a meter isn't read (its question sets the range), a supply's outputs and channel stay as they are", async () => {
  const m = await startFake("34465A");
  open.push(m);
  expect((await run({ transport: "tcp", host: m.host, port: m.port })).text).toMatch(/nothing is read here/);
  expect(m.log).toEqual(["*IDN?"]);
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

it("the error list is asked only on request, and only where the driver knows the question", async () => {
  const f = await startFake("DSO2C10", { usbTimeoutMs: 20, mute: /COUPling\?/i });
  open.push(f);
  const c = { transport: "usbtmc" as const, path: f.usbPath! };
  await run(c);
  expect(f.log.some((l) => /ERRor/.test(l))).toBe(false);
  expect((await run(c, { errorList: true })).text).toMatch(/Its error list says \(this entry is now off it\)/);
  const tek = await startFake("DPO2014B", { mute: /TRIGger/i });
  open.push(tek);
  const r = await run({ transport: "tcp", host: tek.host, port: tek.port }, { errorList: true });
  expect(r.text).toMatch(/doesn't know how to ask/);
  expect(tek.log.some((l) => /ERRor/.test(l))).toBe(false);
}, 20_000);

/** A LAN instrument with these answers, some of them slow. */
const lan = async (answers: (q: string) => string, slow: Record<string, number> = {}) => {
  const srv = createServer((s) => {
    let chain = Promise.resolve();
    s.on("error", () => undefined);
    s.on("data", (d) => {
      for (const q of d.toString().trim().split("\n")) {
        if (!q.endsWith("?")) continue;
        chain = chain.then(() => new Promise((r) => setTimeout(() => (s.writable && s.write(`${answers(q)}\n`), r()), slow[q] ?? 0)));
      }
    });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  return { srv, c: { transport: "tcp" as const, host: "127.0.0.1", port: (srv.address() as { port: number }).port } };
};

it("over LAN a slow answer isn't written under the next question", async () => {
  const say = (q: string) => (q === "*IDN?" ? "TEKTRONIX,DPO2014B,SER12345,1" : /SCAle/.test(q) ? "0.5" : /OFFSet/.test(q) ? "7" : /COUP/.test(q) ? "DC" : "1");
  const { srv, c } = await lan(say, { "CH1:SCAle?": 5400 });
  const save = join(mkdtempSync(join(tmpdir(), "zhinu-check-")), "tek");
  try {
    await run(c, { save, transferSetup: true });
  } finally {
    srv.close();
  }
  const kept = JSON.parse(readFileSync(join(save, "answers.json"), "utf8")) as { questions: { question: string; answer?: string; error?: string }[] };
  expect(kept.questions.find((q) => q.question === "CH1:SCAle?")!.error).toMatch(/no answer/);
  expect(kept.questions.filter((q) => q.answer !== undefined).length).toBeGreaterThan(8);
  for (const q of kept.questions) if (q.answer !== undefined && q.question !== "*IDN?") expect(q.answer, q.question).toBe(say(q.question));
}, 30_000);

it("a serial number is blanked wherever the name puts it", async () => {
  for (const [name, shown] of [["KORAD KA3005P V5.8 SN:123", "KORAD KA3005P V5.8 SN:XXX"], ["ACME PSU S/N AB-77", "ACME PSU S/N XXXXX"], ["ACME PSU 0012345678", "ACME PSU XXXXXXXXXX"], ["A,B,42,1.0", "A,B,XX,1.0"]] as const) {
    const { srv, c } = await lan(() => name);
    const save = join(mkdtempSync(join(tmpdir(), "zhinu-check-")), "x");
    try {
      expect((await run(c, { save })).text).toContain(`Name: ${shown}`);
    } finally {
      srv.close();
    }
    expect(readFileSync(join(save, "001.bin"), "latin1").trim()).toBe(shown);
    expect(readFileSync(join(save, "answers.json"), "utf8")).toContain(shown);
  }
});

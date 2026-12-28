/**
 * The DSO2C10's driver and the USB-TMC link, against what a real one did (docs/lab-hantek/README.md): two answers
 * recorded from the scope (../test-data), and the simulated one, which has the same manners. Also other USB-TMC instruments'
 * manners: a newline at the end, long blocks, answers as long as a whole number of reads.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parsePlot } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { initKb } from "@zhinu/kb-host";
import { afterEach, describe, expect, it } from "vitest";
import { captureScope, connect, describeWaves, driverFor, type FakeInstrument, hantekDso2000, hantekPacketSize, identify, InstrumentCard, measureWave, parseHantekTrace, parseIdn, setupScope, simulatedUsbtmc, startFake, type Transport, USBTMC_READ, wavesToPlot, withInstrument, writeCapture } from "./index.ts";
import { encodeBlock } from "./scpi.ts";

const recorded = (name: string) => new Uint8Array(readFileSync(join(import.meta.dirname, "../test-data", name)));
const latin = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

const open: FakeInstrument[] = [];
afterEach(async () => {
  for (const f of open.splice(0)) await f.close();
  for (const k of simulatedUsbtmc.keys()) if (k.startsWith("test:")) simulatedUsbtmc.delete(k);
});
const scope = async (o: Parameters<typeof startFake>[1] = {}) => {
  const f = await startFake("DSO2C10", { usbTimeoutMs: 20, ...o });
  open.push(f);
  return { f, card: InstrumentCard.parse({ id: "dso", name: "Hantek", kind: "scope", connection: { transport: "usbtmc", path: f.usbPath } }) };
};
const square5V = { 1: { shape: "square" as const, freq: 1000, amplitude: 2.5, offset: 2.5 } };

/** A transport that answers the trace question with these packets, and settings from a table. */
const replay = (packets: Uint8Array[], settings: Record<string, string> = {}): Transport => {
  let i = 0;
  return {
    label: "replay",
    write: async () => undefined,
    query: async (q) => settings[q] ?? "?",
    queryBlock: async () => new Uint8Array(0),
    queryMessage: async (_q, size) => {
      const p = packets[Math.min(i++, packets.length - 1)]!;
      expect(size(p)).toBe(p.length);
      return p;
    },
    close: async () => undefined,
  };
};

describe("answers recorded from the real scope", () => {
  it("5 V 1 kHz: low 0.08 V, high 5.00 V, 1 kHz, 50 kSa/s", async () => {
    const nothing = latin("#9000000000");
    const [w] = await hantekDso2000.scope!.capture(replay([nothing, nothing, recorded("ch1-5v-1khz-1x-1vdiv.bin")]), [1]);
    expect(w!.y).toHaveLength(4000);
    expect(w!.dt).toBeCloseTo(20e-6, 12);
    const m = measureWave(w!)!;
    expect(m.low).toBeCloseTo(0.08, 6);
    expect(m.high).toBeCloseTo(5, 6);
    expect(m.frequency).toBeCloseTo(1000, 0);
    expect(m.duty).toBeCloseTo(0.5, 1);
    expect(w!.clipped).toBeUndefined();
    expect(describeWaves([w!])).toMatch(/CH1: low 80mV, high 5V, 1kHz, high 50 % of the time\. Time 0 is taken to be the middle of the trace; that isn't checked yet\.$/);
  });

  it("a trace cut off at the top says so: in the trace, the plot, the CSV and the words, and gives no height", async () => {
    const [w] = await hantekDso2000.scope!.capture(replay([recorded("ch1-clipped-5vdiv.bin")]), [1]);
    expect(w!.clipped).toEqual({ low: 0, high: 2000 });
    expect(w!.y.filter(Number.isNaN)).toHaveLength(2000);
    expect(w!.y.every((v, i) => Number.isNaN(v) === (w!.cut!.sides[i] === 1))).toBe(true);
    expect(w!.cut!.high).toBeGreaterThan(Math.max(...w!.y.filter(Number.isFinite)));
    expect(Math.max(...w!.y.filter(Number.isFinite))).toBeLessThan(25);
    expect(measureWave(w!)).toBeUndefined();
    expect(describeWaves([w!])).toMatch(/CH1: cut off at the top .*2000 of 4000 points.*more V\/div/);
    expect(wavesToPlot([w!], [], "x").traces[0]!.warning).toMatch(/cut off at the top/);
    const root = mkdtempSync(join(tmpdir(), "zhinu-lab-"));
    initKb(root, newKbFiles("lab test"));
    const card = InstrumentCard.parse({ id: "dso", name: "dso", kind: "scope", connection: { transport: "usbtmc" } });
    const rec = await writeCapture(root, { card, idn: parseIdn("undefined, DSO2C10, X, 2"), driver: "hantek-dso2000", waves: [w!], labels: [{ channel: 1, net: "CLK" }] }, { kind: "human", id: "Ben" });
    expect(parsePlot(readFileSync(join(root, rec.path), "utf8")).traces[0]).toMatchObject({ name: "CH1 CLK", warning: expect.stringMatching(/cut off/) as string });
    // Opened again it is drawn as on the scope: which points were cut off, and the range's ends.
    expect(parsePlot(readFileSync(join(root, rec.path), "utf8")).traces[0]!.cut).toEqual({ low: expect.any(Number) as number, high: Number(w!.cut!.high.toPrecision(5)), sides: Array.from(w!.cut!.sides, (v) => (v ? "^" : ".")).join("") });
    expect(readFileSync(join(root, `${rec.path}.json`), "utf8")).toContain('"clipped"');
  });

  it("numbers that don't fit are refused, not drawn", () => {
    const good = recorded("ch1-5v-1khz-1x-1vdiv.bin");
    const bad = (at: number, text: string) => {
      const b = good.slice();
      b.set(latin(text), at);
      return () => parseHantekTrace(new Map([[0, b]]));
    };
    expect(bad(75, "xxxx")).toThrow(/which channels are on/);
    expect(bad(47, "0.0e+00")).toThrow(/volts per division/);
    expect(bad(79, "?????????")).toThrow(/sample rate/);
    expect(bad(11, "000008000")).toThrow(/4000 of 8000 points/);
    expect(bad(75, "1110")).toThrow(/none is shown/);
  });

  it("only CH2 on is compared with its settings", async () => {
    const b = recorded("ch1-5v-1khz-1x-1vdiv.bin").slice();
    b.set(latin("0100"), 75);
    const ok = { ":CHANnel2:SCALe?": "1.0e+01", ":CHANnel2:OFFSet?": "0" };
    expect((await hantekDso2000.scope!.capture(replay([b], ok), [2]))[0]!.notes!.join()).toMatch(/CH2/);
    await expect(hantekDso2000.scope!.capture(replay([b], { ...ok, ":CHANnel2:SCALe?": "1" }), [2])).rejects.toThrow(/doesn't fit CH2's settings.*none is shown/);
    await expect(hantekDso2000.scope!.capture(replay([b], ok), [1])).rejects.toThrow(/CH1 is off on the scope/);
  });

  it("packet sizes: the length in front counts itself; 0 ends after the eleven bytes", () => {
    expect(hantekPacketSize(latin("#9000000000"))).toBe(11);
    expect(hantekPacketSize(latin("#900000"))).toBeUndefined();
    expect(hantekPacketSize(recorded("ch1-clipped-5vdiv.bin"))).toBe(4128);
  });
});

describe("the simulated DSO2C10 over USB", () => {
  it("is known by its model, with the maker's name put right", async () => {
    const { card } = await scope();
    const idn = await withInstrument(card, identify);
    expect(idn).toMatchObject({ manufacturer: "Hantek", model: "DSO2C10", firmware: "2.0.0(simulated by Zhinu)" });
    expect(driverFor(idn).id).toBe("hantek-dso2000");
    expect(driverFor(parseIdn("undefined, SOMETHING, 1, 2")).id).toBe("scpi");
    expect(driverFor(parseIdn("Rigol,DSO2C10,1,2")).id).toBe("scpi");
  });

  it("captures: empty answers first, no newline, 4128 bytes in reads of 4096", async () => {
    // A read too many would wait a minute here: the end of a message must be enough.
    const { f, card } = await scope({ signals: square5V, usbTimeoutMs: 60_000 });
    await setupScope(card, { timebase: 1e-3, channels: { 2: { enabled: false }, 1: { offset: -2.5 } } });
    const cap = await captureScope(card, [1]);
    expect(measureWave(cap.waves[0]!)).toMatchObject({ low: 0, high: 5, frequency: expect.closeTo(1000, 0) as number });
    expect(f.log.filter((l) => l === "PRIVate:WAVeform:DATA:ALL?")).toHaveLength(3);
  });

  it("puts a longer trace together from its packets", async () => {
    const { card } = await scope({ signals: square5V, points: 10_000 });
    await setupScope(card, { channels: { 1: { offset: -2.5 }, 2: { offset: 0.2 } } });
    const cap = await captureScope(card, [1, 2], { settings: false });
    expect(cap.waves.map((w) => w.y.length)).toEqual([10_000, 10_000]);
    expect(measureWave(cap.waves[0]!)!.high).toBeCloseTo(5, 1);
    expect(cap.waves[0]!.notes!.join()).toMatch(/two channels.*more than 4000 points/);
  });

  it("setup: scale before the trigger level, and what the scope made of it is said", async () => {
    const { f, card } = await scope({ signals: square5V });
    const r = await setupScope(card, { trigger: { level: 2.28 }, channels: { 1: { offset: -2.5, scale: 1 } } });
    expect(r.report).toEqual(["CH1 offset is -2.48 (asked -2.5)"]);
    const sent = f.log.filter((l) => !l.endsWith("?"));
    expect(sent).toEqual([":CHANnel1:SCALe 1", ":CHANnel1:OFFSet -2.5", ":TRIGger:EDGE:LEVel 2.28"]);
    const wider = await setupScope(card, { channels: { 1: { scale: 2 } } });
    expect(wider.report).toContain("trigger level went from 2.28 to 4.56 with it");
    const probe = await setupScope(card, { channels: { 1: { probe: 10 } } });
    expect(probe.settings!.channels!["1"]!.probe).toBe(10);
    expect(probe.report.join()).toMatch(/CH1 V\/div went from 2 to 20/);
  });

  it("while it waits for a trigger, a setting asked for meanwhile goes in", async () => {
    const noTrigger = { yes: true };
    const { f, card } = await scope({ signals: square5V, noTrigger: () => noTrigger.yes });
    const cap = captureScope(card, [1], { settings: false });
    await new Promise((r) => setTimeout(r, 150));
    const from = Date.now();
    await setupScope(card, { trigger: { level: 2 } });
    expect(Date.now() - from).toBeLessThan(2000);
    expect(f.log).toContain(":TRIGger:EDGE:LEVel 2");
    noTrigger.yes = false;
    expect((await cap).waves[0]!.y).toHaveLength(4000);
  });

  it("an unknown command times out, and the next question still gets its own answer", async () => {
    const { card } = await scope();
    await withInstrument(card, async (t) => {
      await expect(t.query(":WAVeform:MODE?")).rejects.toThrow(/no answer/);
      expect(await t.query(":CHANnel1:SCALe?")).toBe("+1.000E+00");
      await expect(t.query(":NOTHING?")).rejects.toThrow(/no answer/);
    });
    // Also on the next connection: each bench action opens its own.
    expect((await withInstrument(card, identify)).model).toBe("DSO2C10");
  });
});

/** A USB-TMC instrument that gives these answers, each one message; a read with nothing left times out. */
const other = (answers: Record<string, Uint8Array | string>, o: { pieces?: number } = {}) => {
  const path = `test:${Math.random()}`;
  const reads: number[] = [];
  simulatedUsbtmc.set(path, () => {
    let out = new Uint8Array(0);
    return {
      write: async (b) => {
        const a = { "*OPC?": "1\n", ...answers }[Buffer.from(b).toString("latin1").trim()] ?? "";
        out = new Uint8Array(typeof a === "string" ? latin(a) : a);
      },
      read: async (into) => {
        if (!out.length) throw Object.assign(new Error("read"), { code: "ETIMEDOUT" });
        const n = Math.min(into.length, out.length, o.pieces ?? Infinity);
        into.set(out.subarray(0, n));
        out = out.slice(n);
        reads.push(n);
        return n;
      },
      close: async () => undefined,
    };
  });
  return { reads, connect: () => connect({ transport: "usbtmc", path }) };
};
const idnLine = "TEKTRONIX,DPO2014B,X,1\n";

it("one code of noise on a flat line is no signal; a small one at a fine V/div is", () => {
  const wave = (step: number, y: (i: number) => number) => ({ channel: 1, t0: 0, dt: 2e-5, unit: "V" as const, step, y: Array.from({ length: 4000 }, (_, i) => y(i)) });
  const flat = wave(0.04, (i) => 3.32 + 0.04 * ([0, 1, 0, -1, 0, 0, 1][(i * i) % 7]! ));
  expect(measureWave(flat)!.frequency).toBeUndefined();
  expect(describeWaves([flat])).toBe("CH1: flat at 3.33V.");
  const small = wave(0.0004, (i) => (i % 50 < 25 ? 0 : 0.02));
  expect(describeWaves([small])).toMatch(/low 0V, high 20mV, (1k|999\.\d)Hz/);
});

describe("other USB-TMC instruments", () => {
  it("a newline at the end; blocks of every length around the read size, each followed by the right answer", async () => {
    const answers: Record<string, Uint8Array | string> = { "*IDN?": idnLine, "NEXT?": "+1.5\n" };
    const sizes = [1, 100, USBTMC_READ - 7, USBTMC_READ - 6, USBTMC_READ - 5, 2 * USBTMC_READ - 6, 125_000];
    for (const n of sizes) answers[`CURVe${n}?`] = new Uint8Array([...encodeBlock(new Uint8Array(n).fill(10)), 10]);
    const t = await other(answers).connect();
    await t.query("*IDN?");
    for (const n of sizes) {
      expect((await t.queryBlock(`CURVe${n}?`)).length, String(n)).toBe(n);
      expect(await t.query("NEXT?"), String(n)).toBe("+1.5");
    }
  });

  it("text exactly as long as one or two reads doesn't hang, with a newline and without", async () => {
    const line = (n: number) => "1".repeat(n);
    for (const end of ["\n", ""]) {
      const d = other({ "*IDN?": `Maker,Model,C,D${end}`, "ONE?": line(USBTMC_READ - end.length) + end, "TWO?": line(2 * USBTMC_READ - end.length) + end, "NEXT?": `7${end}` });
      const t = await d.connect();
      await t.query("*IDN?");
      expect((await t.query("ONE?")).length).toBe(USBTMC_READ - end.length);
      expect((await t.query("TWO?")).length).toBe(2 * USBTMC_READ - end.length);
      expect(await t.query("NEXT?")).toBe("7");
    }
  });

  it("an answer sent in short pieces is waited for by its newline or its length", async () => {
    const t = await other({ "*IDN?": idnLine, "LONG?": `${"12,".repeat(500)}3\n`, "CURVe?": encodeBlock(new Uint8Array(3000)) }, { pieces: 512 }).connect();
    await t.query("*IDN?");
    expect(await t.query("LONG?")).toHaveLength(1501);
    expect(await t.queryBlock("CURVe?")).toHaveLength(3000);
  });

  it("says so when a block question gets something else", async () => {
    const t = await other({ "CURVe?": "ERROR\n" }).connect();
    await expect(t.queryBlock("CURVe?")).rejects.toThrow(/wasn't answered with a block/);
  });
});

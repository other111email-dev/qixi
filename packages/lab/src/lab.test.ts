/**
 * The lab bench against the simulated instruments (D0116): the real drivers
 * talk SCPI over TCP to fakes of Ben's DPO2014B, DSO2C10 and 34465A.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parsePlot } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { initKb, openKb } from "@zhinu/kb-host";
import { createUnit, loadUnits } from "@zhinu/kb-zhinu";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { captureScope, describeCard, type FakeInstrument, identify, InstrumentCard, keepScript, loadInstruments, measureWave, readDmm, saveInstrument, scopeSettings, serialMismatch, setInstrumentStatus, setupScope, startFake, withInstrument, writeCapture, writeReading } from "./index.ts";
import { scpiMatch, scpiNumber, scpiFormat } from "./scpi.ts";

const ben = { kind: "human" as const, id: "Ben" };
const fakes: FakeInstrument[] = [];
let tek: FakeInstrument, hantek: FakeInstrument, dmm: FakeInstrument;
beforeAll(async () => {
  tek = await startFake("DPO2014B", { signals: { 1: { shape: "square", freq: 1000, amplitude: 1.65, offset: 1.65, noise: 0.005 }, 2: { shape: "sine", freq: 2000, amplitude: 1, noise: 0.002 } } });
  hantek = await startFake("DSO2C10");
  dmm = await startFake("34465A", { signals: { 1: { shape: "dc", offset: 3.3, noise: 0.0005 } } });
  fakes.push(tek, hantek, dmm);
});
afterAll(async () => {
  for (const f of fakes) await f.close();
});

const card = (id: string, f: FakeInstrument, kind: InstrumentCard["kind"], extra: Partial<InstrumentCard> = {}): InstrumentCard =>
  InstrumentCard.parse({ id, name: id, kind, connection: { transport: "tcp", host: f.host, port: f.port }, ...extra });

describe("simulated instruments", () => {
  // Batch 26 review: the DPO2014B's *IDN? said "Zhinü", written to the socket as latin1, and the terminal showed "Zhin\uFFFD".
  it("answer *IDN? in plain ASCII, the bytes on the wire as the text (no mangled letters)", async () => {
    const { createConnection } = await import("node:net");
    for (const f of [tek, hantek, dmm]) {
      const bytes = await new Promise<Buffer>((resolve, reject) => {
        const sock = createConnection({ host: f.host, port: f.port }, () => sock.write("*IDN?\n"));
        const got: Buffer[] = [];
        sock.on("data", (d: Buffer) => {
          got.push(d);
          if (d.includes(0x0a)) (sock.end(), resolve(Buffer.concat(got)));
        });
        sock.on("error", reject);
      });
      expect([...bytes].every((b) => b < 0x80), `${f.model}: ${bytes.toString("latin1")}`).toBe(true);
      expect(bytes.toString("utf8")).not.toContain("\uFFFD");
      expect(bytes.toString("utf8")).toContain(f.model);
    }
  });
});

describe("SCPI", () => {
  it("matches long and short forms, with numbered nodes", () => {
    expect(scpiMatch("HORizontal:SCAle?", "HOR:SCA?")).toEqual([]);
    expect(scpiMatch("HORizontal:SCAle?", ":horizontal:scale?")).toEqual([]);
    expect(scpiMatch("HORizontal:SCAle?", "HORI:SCA?")).toBeUndefined();
    expect(scpiMatch("CH<n>:SCAle", "CH3:SCA")).toEqual([3]);
    expect(scpiNumber("100mV")).toBeCloseTo(0.1);
    expect(scpiFormat(3.3)).toBe("+3.30000000E+00");
  });
});

describe("drivers against simulated instruments", () => {
  it("the 34465A reads DC volts; a wrong saved serial is noticed", async () => {
    const c = card("dmm1", dmm, "dmm", { serial: "MY00000000" });
    const r = await readDmm(c, "vdc");
    expect(r.driver).toBe("keysight-344xx");
    expect(r.value).toBeCloseTo(3.3, 2);
    expect(r.unit).toBe("V");
    const idn = await withInstrument(c, identify);
    expect(idn.model).toBe("34465A");
    expect(serialMismatch(c, idn)).toMatch(/different instrument/);
  });

  it("the DPO2014B is set up, then captures a triggered square wave", async () => {
    const c = card("tek1", tek, "scope");
    await setupScope(c, { timebase: 500e-6, channels: { 1: { scale: 1, enabled: true }, 2: { scale: 0.5, enabled: true } }, trigger: { source: 1, level: 1.65, slope: "rise" } });
    const s = await scopeSettings(c);
    expect(s.timebase).toBeCloseTo(500e-6);
    expect(s.channels!["2"]!.scale).toBeCloseTo(0.5);
    const cap = await captureScope(c, [1, 2], { single: true });
    expect(cap.driver).toBe("tek-dpo2000");
    const w = cap.waves[0]!;
    expect(w.y.length).toBe(10_000);
    expect(w.t0).toBeCloseTo(-2.5e-3);
    // Rising edge at the trigger (t = 0, the middle of the record).
    const mid = Math.round(-w.t0 / w.dt);
    expect(w.y[mid - 20]!).toBeLessThan(0.5);
    expect(w.y[mid + 20]!).toBeGreaterThan(2.8);
    expect(Math.max(...cap.waves[1]!.y)).toBeCloseTo(1, 1);
    expect(tek.log.some((l) => /CURVe\?/i.test(l))).toBe(true);
  });

  it("the DSO2C10 captures 2 channels (their layout is FITTED: this shows only that driver and simulation agree)", async () => {
    const c = card("hantek1", hantek, "scope");
    const cap = await captureScope(c, [1, 2], { single: true });
    expect(cap.driver).toBe("hantek-dso2000");
    expect(cap.idn.manufacturer).toBe("Hantek");
    expect(cap.waves).toHaveLength(2);
    expect(measureWave(cap.waves[0]!)!.high).toBeCloseTo(3.3, 1);
    expect(measureWave(cap.waves[1]!)!.high).toBeCloseTo(0.5, 1);
    await expect(captureScope(c, [3])).rejects.toThrow(/channels 1–2/);
  });

  it("a non-instrument address fails with a plain message", async () => {
    const c = InstrumentCard.parse({ id: "x", name: "x", kind: "dmm", connection: { transport: "tcp", host: "127.0.0.1", port: 1 } });
    await expect(readDmm(c, "vdc")).rejects.toThrow(/Can't connect|Can't reach/);
  });
});

describe("registry, captures and readings in a knowledge base", () => {
  it("cards with status history; captures and readings carry the instrument and the unit", async () => {
    const root = mkdtempSync(join(tmpdir(), "zhinu-lab-"));
    initKb(root, newKbFiles("lab test"));
    const tc = card("tek-a0412", tek, "scope", { name: "Scope A-0412", manufacturer: "Tektronix", model: "DPO2014B", serial: "C0SIM01", asset: "A-0412", calibrationDue: "2027-03-01" });
    expect((await saveInstrument(root, tc, ben)).written).toBe(true);
    await setInstrumentStatus(root, "tek-a0412", "suspect", "dropped off the bench", ben);
    const cards = loadInstruments(root);
    expect(cards[0]!.kind).toBe("scope");
    expect(cards[0]!.statusLog.map((s) => s.status)).toEqual(["suspect"]);
    expect(describeCard(root, cards[0]!)).toContain("asset A-0412");
    keepScript(root, "tek-a0412", "grab.py", "print('hi')\n", { kind: "agent", id: "m", model: "m", onBehalfOf: "Ben" });
    expect(describeCard(root, loadInstruments(root)[0]!)).toContain("grab.py");

    await createUnit(root, { serial: "MB-7", type: "board", item: "products/main/hardware" }, ben);
    const cap = await captureScope(cards[0]!, [1]);
    const rec = await writeCapture(root, { card: cards[0]!, idn: cap.idn, driver: cap.driver, waves: cap.waves, labels: [{ channel: 1, net: "CLK" }], settings: cap.settings, serial: "MB-7", designKey: "products/main" }, ben);
    expect(rec.path).toMatch(/^production\/units\/MB-7\/captures\/.*-tek-a0412\.csv$/);
    const plot = parsePlot(readFileSync(join(root, rec.path), "utf8"));
    expect(plot.traces[0]!.name).toBe("CH1 CLK");
    expect(plot.x.unit).toBe("s");
    const side = JSON.parse(readFileSync(join(root, `${rec.path}.json`), "utf8")) as { instrument: { asset: string; serial: string }; about: unknown[] };
    expect(side.instrument).toMatchObject({ asset: "A-0412", serial: "C0SIM01" });

    const dc = card("dmm-b7", dmm, "dmm", { asset: "B-7" });
    const r = await readDmm(dc, "vdc");
    await writeReading(root, { serial: "MB-7", target: "VIN", value: r.value, unit: r.unit, quantity: "DC voltage", instrument: { id: "dmm-b7", asset: "B-7", serial: r.idn.serial, via: "driver" } }, ben);
    await writeReading(root, { target: "bench supply", value: 12.01, unit: "V" }, ben);
    const units = loadUnits(root);
    expect(units.logs.get("MB-7")!.map((e) => e.kind)).toEqual(["link", "reading"]);

    // The knowledge base sees it all: what the instrument measured, what was measured on the unit.
    const kb = await openKb(root);
    const aboutScope = kb.index.edges.filter((e) => e.via === "about" && e.subject === "instrument:tek-a0412").map((e) => kb.index.nodes[e.from]!.kind);
    expect(aboutScope).toContain("capture");
    const aboutUnit = kb.index.edges.filter((e) => e.via === "about" && e.subject === "unit:MB-7").map((e) => kb.index.nodes[e.from]!.kind);
    expect(aboutUnit).toEqual(expect.arrayContaining(["capture", "link", "reading"]));
  });
});

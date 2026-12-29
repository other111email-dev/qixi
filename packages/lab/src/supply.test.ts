/**
 * Serial ports, the DUT console and power supplies (D0118) against the
 * simulated supply and DUT: the real drivers over TCP, over a virtual serial
 * pair (pty) in SCPI and in the Korad-style line protocol, the limit checks,
 * and the console's expect helper and its log on a unit.
 */
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newKbFiles } from "@zhinu/kb";
import { initKb } from "@zhinu/kb-host";
import { createUnit, loadUnits } from "@zhinu/kb-zhinu";
import { afterAll, describe, expect, it } from "vitest";
import {
  applySupply, checkSupplyRequest, DutConsole, lockInstrument, fillTemplate, InstrumentCard, listSerialPorts, openPtyPair, planSupply, railLimitsFromFacts,
  saveUnitConsoleSettings, SerialTransport, startFakeDut, startFakeSupply, supplyAllOff, supplyRead, sttyArgs, unitConsoleSettings, writeConsoleLog, writeReading,
} from "./index.ts";

const ben = { kind: "human" as const, id: "Ben" };
const closers: (() => Promise<void>)[] = [];
afterAll(async () => {
  for (const c of closers.reverse()) await c().catch(() => undefined);
});
const linux = process.platform === "linux";

describe("serial", () => {
  it("builds the stty line", () => {
    const a = sttyArgs("/dev/ttyUSB0", { baud: 9600, parity: "even", dataBits: 7, stopBits: 2, flow: "rtscts" });
    expect(a.slice(0, 3)).toEqual(["-F", "/dev/ttyUSB0", "9600"]);
    expect(a).toEqual(expect.arrayContaining(["raw", "-echo", "cs7", "parenb", "-parodd", "cstopb", "crtscts", "-ixon", "-hupcl", "clocal"]));
    expect(() => sttyArgs("/dev/ttyUSB0", { baud: 12345 })).toThrow(/isn't a rate/);
  });

  it("lists ports from sysfs, with USB ids and the by-id name", () => {
    const root = mkdtempSync(join(tmpdir(), "zhinu-sys-"));
    const sys = join(root, "sys"), dev = join(root, "dev");
    // A USB FTDI adapter: /sys/class/tty/ttyUSB0/device → …/usb1/1-2/1-2:1.0/ttyUSB0
    const usb = join(sys, "devices/pci0000:00/usb1/1-2");
    const iface = join(usb, "1-2:1.0/ttyUSB0");
    mkdirSync(iface, { recursive: true });
    for (const [k, v] of Object.entries({ idVendor: "0403", idProduct: "6001", serial: "A10K3XYZ", manufacturer: "FTDI", product: "FT232R USB UART" })) writeFileSync(join(usb, k), `${v}\n`);
    mkdirSync(join(sys, "bus/usb-serial/drivers/ftdi_sio"), { recursive: true });
    symlinkSync(join(sys, "bus/usb-serial/drivers/ftdi_sio"), join(iface, "driver"));
    mkdirSync(join(sys, "class/tty/ttyUSB0"), { recursive: true });
    symlinkSync(iface, join(sys, "class/tty/ttyUSB0/device"));
    // A legacy UART with nothing behind it (type 0) and a virtual console (no device): both skipped.
    mkdirSync(join(sys, "devices/platform/serial8250/tty/ttyS0"), { recursive: true });
    mkdirSync(join(sys, "class/tty/ttyS0"), { recursive: true });
    symlinkSync(join(sys, "devices/platform/serial8250/tty/ttyS0"), join(sys, "class/tty/ttyS0/device"));
    writeFileSync(join(sys, "class/tty/ttyS0/type"), "0\n");
    mkdirSync(join(sys, "class/tty/tty1"), { recursive: true });
    mkdirSync(join(dev, "serial/by-id"), { recursive: true });
    symlinkSync("../../ttyUSB0", join(dev, "serial/by-id/usb-FTDI_FT232R_USB_UART_A10K3XYZ-if00-port0"));
    const ports = listSerialPorts({ sys, dev });
    expect(ports).toEqual([{ path: join(dev, "serial/by-id/usb-FTDI_FT232R_USB_UART_A10K3XYZ-if00-port0"), byId: join(dev, "serial/by-id/usb-FTDI_FT232R_USB_UART_A10K3XYZ-if00-port0"), device: join(dev, "ttyUSB0"), kind: "usb", vid: "0403", pid: "6001", usbSerial: "A10K3XYZ", manufacturer: "FTDI", product: "FT232R USB UART", driver: "ftdi_sio" }]);
  });

  it.runIf(linux)("talks over a pty pair: SCPI line framing, CR answers and idle answers", async () => {
    const pty = await openPtyPair();
    closers.push(() => pty.close());
    let got = "";
    pty.onData((d) => {
      got += Buffer.from(d).toString();
      if (got.endsWith("\n")) {
        const q = got.trim();
        got = "";
        pty.write(q === "*IDN?" ? "Zhinu,TEST,1,0\r\n" : q === "CR?" ? "42\r" : q === "IDLE?" ? "no end" : "");
      }
    });
    const t = await SerialTransport.open(pty.path, { baud: 115200 });
    expect(await t.query("*IDN?")).toBe("Zhinu,TEST,1,0");
    t.replyEnd = "cr";
    expect(await t.query("CR?")).toBe("42");
    t.replyEnd = "idle";
    t.idleMs = 60;
    expect(await t.query("IDLE?")).toBe("no end");
    await t.close();
  });
});

describe("supplies", () => {
  it("checks writes against the supply's range, the card and the rail", () => {
    const ctx = { rating: { maxVolts: 30, maxCurrent: 3 }, card: { maxVolts: 6, maxCurrent: 0.5, rail: "+5V" }, rail: { rail: "+5V", maxVolts: 5.5, maxCurrent: 0.2, source: "knowledge: max 5.5 V" }, channels: 3 };
    expect(checkSupplyRequest({ channel: 1, volts: 5, currentLimit: 0.1, output: true }, ctx).ok).toBe(true);
    const over = checkSupplyRequest({ channel: 1, volts: 12, currentLimit: 0.1 }, ctx);
    expect(over.ok).toBe(false);
    expect(over.problems[0]).toMatch(/12 V is over the limit 5\.5 V .*rail \+5V/);
    expect(checkSupplyRequest({ channel: 1, currentLimit: 0.3 }, ctx).problems[0]).toMatch(/300 mA is over 200 mA/);
    // Switching on at an old setpoint above the limit is refused too.
    expect(checkSupplyRequest({ channel: 1, output: true }, { ...ctx, now: { volts: 12, currentLimit: 0.1 } }).problems[0]).toMatch(/at the present setting: 12 V/);
    expect(checkSupplyRequest({ channel: 1, output: true }, { channels: 1, now: { volts: Number.NaN } }).problems[0]).toMatch(/needs a voltage and a current limit/);
    expect(checkSupplyRequest({ channel: 4, volts: 1 }, ctx).problems[0]).toMatch(/channel 4 doesn't exist/);
    expect(checkSupplyRequest({ channel: 1, currentLimit: 0 }, ctx).ok).toBe(false);
  });

  it("refuses OVP/OCP above the limits", () => {
    const ctx = { rating: { maxVolts: 30, maxCurrent: 3 }, card: { maxVolts: 6, maxCurrent: 0.5 }, channels: 1 };
    expect(checkSupplyRequest({ channel: 1, ovp: 7 }, ctx).problems[0]).toMatch(/OVP 7 V is over the limit 6 V/);
    expect(checkSupplyRequest({ channel: 1, ocp: 0.8 }, ctx).problems[0]).toMatch(/OCP 800 mA is over 500 mA/);
    expect(checkSupplyRequest({ channel: 1, ovp: 5.5, ocp: 0.4 }, ctx).ok).toBe(true);
  });

  it("one action per instrument at a time; all off goes ahead of the queue", async () => {
    const order: string[] = [];
    const run = async (name: string, urgent = false) => {
      const release = await lockInstrument("psu-lock", urgent);
      order.push(name);
      await new Promise((r) => setTimeout(r, 10));
      release();
    };
    await Promise.all([run("status"), run("set A"), run("set B"), run("all off", true)]);
    expect(order).toEqual(["status", "all off", "set A", "set B"]);
  });

  it("reads rail limits from the design's expected facts", () => {
    const facts = [
      { kind: "expected", target: { type: "net", name: "/+5V" }, expected: { quantity: "DC voltage", unit: "V", nominal: 5 } },
      { kind: "expected", target: { type: "net", name: "+5V" }, expected: { quantity: "current", unit: "mA", max: 150 } },
      { kind: "role", target: { type: "net", name: "+5V" } },
    ];
    const r = railLimitsFromFacts(facts, "+5V")!;
    expect(r.maxVolts).toBeCloseTo(5.5);
    expect(r.maxCurrent).toBeCloseTo(0.15);
    expect(r.source).toMatch(/nominal 5 V \+ 10 %.*max 150 mA/);
    expect(railLimitsFromFacts(facts, "3V3")).toBeUndefined();
    expect(fillTemplate("VSET{ch}:{v:2}", { ch: 1, v: 5 })).toBe("VSET1:5.00");
  });

  it("SCPI supply over TCP: CV, then CC when the load wants more than the limit; all off", async () => {
    const f = await startFakeSupply({ loads: { 1: { ohms: 50 }, 2: { ohms: 10 } } });
    closers.push(() => f.close());
    const card = InstrumentCard.parse({ id: "psu", name: "PSU", kind: "supply", connection: { transport: "tcp", host: f.host, port: f.port }, supply: { limits: { "1": { maxVolts: 6, maxCurrent: 0.5, rail: "+5V" } } } });
    const r = await applySupply(card, { channel: 1, volts: 5, currentLimit: 0.2, output: true });
    expect(r.driver).toBe("scpi-supply");
    expect(r.after).toMatchObject({ channel: 1, output: true, mode: "CV" });
    expect(r.after.measuredCurrent).toBeCloseTo(0.1, 2);
    expect(r.summary).toMatch(/PSU CH1 \(\+5V\): 5 V, limit 200 mA, output ON \(now off/);
    // 5 V into 10 Ω wants 500 mA: the 100 mA limit holds it in CC at 1 V.
    const cc = await applySupply(card, { channel: 2, volts: 5, currentLimit: 0.1, output: true });
    expect(cc.after.mode).toBe("CC");
    expect(cc.after.measuredVolts).toBeCloseTo(1, 1);
    await expect(applySupply(card, { channel: 1, volts: 9 })).rejects.toThrow(/Refused, nothing sent: 9 V is over the limit 6 V/);
    expect(f.channels[0]!.volts).toBe(5);
    expect((await planSupply(card, { channel: 1, volts: 3.3 })).check.ok).toBe(true);
    await supplyAllOff(card);
    expect(f.channels.map((c) => c.output)).toEqual([false, false, false]);
    const st = await supplyRead(card);
    expect(st.channels.map((c) => c.mode)).toEqual(["off", "off", "off"]);
  });

  it("a global output switch is checked against every channel", async () => {
    const f = await startFakeSupply();
    closers.push(() => f.close());
    const base = { id: "glob", name: "PSU", kind: "supply", connection: { transport: "tcp", host: f.host, port: f.port } };
    await applySupply(InstrumentCard.parse(base), { channel: 2, volts: 12, currentLimit: 0.1 });
    const card = InstrumentCard.parse({ ...base, supply: { globalOutput: true, limits: { "2": { maxVolts: 5, rail: "+5V" } } } });
    const p = await planSupply(card, { channel: 1, volts: 3.3, currentLimit: 0.1, output: true });
    expect(p.check.ok).toBe(false);
    expect(p.check.problems.join()).toMatch(/global, so CH2 goes on too: switching on at the present setting: 12 V is over the limit 5 V/);
    await expect(applySupply(card, { channel: 1, volts: 3.3, currentLimit: 0.1, output: true })).rejects.toThrow(/Refused, nothing sent/);
    expect(f.channels.every((c) => !c.output)).toBe(true);
  });

  it("all off is read back: a supply that ignores it is reported", async () => {
    const f = await startFakeSupply({ drop: /^:?OUTP(ut)? OFF/i });
    closers.push(() => f.close());
    const card = InstrumentCard.parse({ id: "stuck", name: "Stuck PSU", kind: "supply", connection: { transport: "tcp", host: f.host, port: f.port } });
    await applySupply(card, { channel: 1, volts: 1, currentLimit: 0.1, output: true });
    await expect(supplyAllOff(card)).rejects.toThrow(/CH1 still on after "all off": switch it off by hand/);
  });

  it.runIf(linux)("SCPI supply over a serial line", async () => {
    const f = await startFakeSupply({ transport: "serial" });
    closers.push(() => f.close());
    const card = InstrumentCard.parse({ id: "psu-s", name: "PSU serial", kind: "supply", connection: { transport: "serial", path: f.path, baud: 9600 } });
    const r = await applySupply(card, { channel: 3, volts: 3.3, currentLimit: 0.5, output: true });
    expect(r.after).toMatchObject({ output: true, mode: "CV" });
    expect(r.after.measuredVolts).toBeCloseTo(3.3, 2);
  });

  it.runIf(linux)("line-protocol supply (Korad-style preset, answers without a terminator) over a serial line", async () => {
    const f = await startFakeSupply({ transport: "serial", protocol: "line", loads: { 1: { ohms: 20 } } });
    closers.push(() => f.close());
    const card = InstrumentCard.parse({ id: "ka", name: "Old PSU", kind: "supply", driver: "line-supply", connection: { transport: "serial", path: f.path, baud: 9600, serial: { eol: "", replyEnd: "idle", idleMs: 80 } }, supply: { channels: 1, line: { preset: "korad" }, limits: { "1": { maxVolts: 15, maxCurrent: 1 } } } });
    const r = await applySupply(card, { channel: 1, volts: 12, currentLimit: 0.3, output: true });
    expect(f.log).toEqual(expect.arrayContaining(["ISET1:0.300", "VSET1:12.00", "OUT1"]));
    // 12 V into 20 Ω wants 600 mA: CC at 300 mA, 6 V, as the status byte says.
    expect(r.after).toMatchObject({ output: true, mode: "CC", modeSource: "reported", volts: 12, currentLimit: 0.3 });
    expect(r.after.measuredVolts).toBeCloseTo(6, 1);
    expect((await supplyAllOff(card)).confirmed).toBe(true);
    expect(f.channels[0]!.output).toBe(false);
    }, 30_000);

  it.runIf(linux)("a dropped command is caught before the output goes on (setpoints read back)", async () => {
    const f = await startFakeSupply({ transport: "serial", protocol: "line", drop: /^ISET1:/ });
    closers.push(() => f.close());
    const card = InstrumentCard.parse({ id: "ka2", name: "Old PSU", kind: "supply", driver: "line-supply", connection: { transport: "serial", path: f.path, baud: 9600, serial: { eol: "", replyEnd: "idle", idleMs: 80 } }, supply: { channels: 1, line: { preset: "korad" } } });
    await expect(applySupply(card, { channel: 1, volts: 5, currentLimit: 0.5, output: true })).rejects.toThrow(/didn't take the setting: current limit read back 0\.1 \(asked 0\.5\)/);
    expect(f.log).not.toContain("OUT1");
    expect(f.channels[0]!.output).toBe(false);
    }, 30_000);

  it("a reading taken with a supply on says how it was set", async () => {
    const root = mkdtempSync(join(tmpdir(), "zhinu-kb-"));
    initKb(root, newKbFiles("T"));
    await createUnit(root, { serial: "PB-1", type: "board" }, ben);
    await writeReading(root, { serial: "PB-1", target: "+3V3", value: 3.29, unit: "V", instrument: { id: "dmm", model: "34465A", supplies: [{ id: "psu", name: "PSU", channel: 1, rail: "+5V", volts: 5, currentLimit: 0.1, output: true }] } }, ben);
    const { describeUnit } = await import("@zhinu/core");
    expect(describeUnit(loadUnits(root), "PB-1")).toMatch(/\+3V3: 3\.29 .*\(34465A\), \+5V at 5\.00 V, limit 100 mA/);
  });
});

describe.runIf(linux)("DUT console", () => {
  it("scrollback, send, expect, and the log kept with the unit", async () => {
    const root = mkdtempSync(join(tmpdir(), "zhinu-kb-"));
    initKb(root, newKbFiles("T"));
    await createUnit(root, { serial: "DUT-1", type: "board" }, ben);
    const dut = await startFakeDut({ powered: false, bootDelayMs: 5 });
    closers.push(() => dut.close());
    const settings = { path: dut.path, baud: 115200 };
    await saveUnitConsoleSettings(root, "DUT-1", settings, ben);
    expect(unitConsoleSettings(root, "DUT-1")).toEqual(settings);
    const c = await DutConsole.open("c1", unitConsoleSettings(root, "DUT-1")!, "DUT-1");
    const from = c.mark;
    dut.power(true);
    const boot = await c.expect(/v(\d+\.\d+\.\d+) ready/, 3000, from);
    expect(boot.groups[0]).toBe("1.4.2");
    await c.expect(/> $/, 2000, boot.mark);
    const m = await c.send("version", "Ben");
    expect((await c.expect(/build (\S+)/, 2000, m)).groups[0]).toBe("2026-11-19)");
    await expect(c.expect(/never/, 100)).rejects.toThrow(/no \/never\/ within 0\.1 s/);
    await new Promise((r) => setTimeout(r, 200)); // the prompt shows as a partial line
    const lines = c.read();
    expect(lines.some((l) => l.dir === "tx" && l.text === "version" && l.by === "Ben")).toBe(true);
    expect(lines.some((l) => l.dir === "rx" && l.text === "Checking supply... VIN OK")).toBe(true);
    expect(lines.some((l) => l.dir === "rx" && l.text === "> ")).toBe(true);
    await c.close();
    const path = await writeConsoleLog(root, { serial: "DUT-1", settings: c.settings, text: c.logText(), openedAt: c.openedAt, lines: c.lines.length }, ben);
    expect(path).toMatch(/^production\/units\/DUT-1\/console\/.*\.log$/);
    expect(readFileSync(join(root, path), "utf8")).toMatch(/Z > version {3}\[Ben\]/);
    const ev = loadUnits(root).logs.get("DUT-1")!.at(-1)!;
    expect(ev).toMatchObject({ kind: "link", rel: "console", to: path });
  });
});

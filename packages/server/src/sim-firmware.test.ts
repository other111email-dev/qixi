/**
 * Firmware in a simulation (D0526, batch 44 F) through the session's API: compiled Arduino sketches (fixtures/firmware)
 * run on the Uno of fixtures/kicad/sim_uno with its circuit. Skips when ngspice (with XSPICE) isn't there.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, truncateSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, buildSpice, connectSession, FIRMWARE_DIR, FIRMWARE_FIELD, HEX_MAX_BYTES, type Methods, pinLocation, type RawPlot, type RunDeck, type SessionClient, SIMS_DIR, type SpiceNetlist } from "@zhinu/core";
import { TOOLS, type ToolContext } from "@zhinu/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { FIRMWARE_MAX_VALUES, pinWarnings, readHex, refuseTooMany, startFirmware } from "./sim/firmware.ts";
import { findXspice } from "./sim/ngspice.ts";
import { simViewDir } from "./sim/view.ts";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "test-agent", model: "test-model", provider: "test" } as Actor;
const xspice = await findXspice(true);
const hex = (name: string) => readFileSync(join(REPO, "fixtures/firmware", `${name}.hex`), "utf8");

let url = "";
let close: () => void;
let c: SessionClient;
let a1 = "";
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
  c = await connectSession(url, ben, WebSocket as never);
  await c.call("cell.open", { id: "fixture/sim_uno" });
  a1 = await symOf("A1");
});
afterAll(() => {
  c?.close();
  close();
});

const symOf = async (ref: string) => Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]!.reference === ref)!.uuid;
const use = (name: string) => c.call("sim.firmware.set", { symbol: a1, file: `${name}.hex`, text: hex(name) });
type Run = Methods["sim.run"]["result"];
const text = (r: Run, analysis = 0) => r.firmware!.parts.find((p) => p.analysis === analysis)!.lines.map((l) => l.text);
const trace = (r: Run, name: string) => {
  const p = r.run.plots[0]!;
  return { x: p.x.values, y: p.traces.find((t) => t.name === name)!.y };
};
/** Where a run's files are. */
const folder = async (r: Run) => join(simViewDir((await c.call("sim.files", {})).dir!), r.run.dir!.replace(new RegExp(`^${SIMS_DIR}/`), ""));

describe.skipIf(!xspice.available)("firmware with the circuit", () => {
  it("PWM through an RC filter, back into analogRead", async () => {
    await use("pwm-adc");
    const r = await c.call("sim.run", { text: ".tran 10u 13m" });
    expect(r.run.error).toBeUndefined();
    const said = text(r);
    expect(said).toHaveLength(2);
    // Phase-correct 8-bit PWM (510 clocks): on for 64/255 of the time, so the mean is 5 V · 64/255 and the ADC's number 1024 · 64/255.
    const mean = 1024 * (64 / 255);
    // Peak to peak ripple of the filter: V·D·(1−D)·T/(R·C), T = 510/16 MHz; half of it each way, plus the ADC's step.
    const D = 64 / 255;
    const ripple = (1024 * D * (1 - D) * (510 / 16e6)) / (10e3 * 100e-9);
    for (const l of said) {
      const n = Number(/^A0=(\d+)$/.exec(l)?.[1]);
      expect(Math.abs(n - mean), l).toBeLessThanOrEqual(ripple / 2 + 1);
    }
    expect(trace(r, "V(/FILT)").y.at(-1)).toBeCloseTo((5 * 64) / 255, 1);
  }, 120_000);

  it("a button on the chip's pull-up, through a contact resistance", async () => {
    await use("button");
    // R2 is the closed contact: 100 Ω, then the 20 kΩ of a bad one, then open (100 MΩ), and closing at 2 ms over a source.
    const r = await c.call("sim.run", { text: ".tran 10u 2m\n.step R2 list 100 20k 100Meg" });
    expect(r.run.error).toBeUndefined();
    expect(r.firmware!.parts.map((p) => p.analysis)).toEqual([0, 1, 2]);
    expect(text(r, 0)).toEqual(["pressed"]);
    // 5 V · 20k / (20k + 36k) = 1.79 V is between 0.3 and 0.6 of the supply, where a datasheet says nothing: the input keeps
    // what it read before the pull-up was on (0 V), so it reads low.
    expect(text(r, 1)).toEqual(["pressed"]);
    expect(text(r, 2)).toEqual(["open"]);
    const last = r.run.plots.map((p) => p.traces.filter((t) => t.name.startsWith("V(/BTN)")).map((t) => t.y.at(-1)!));
    // The pull-up (typically 36 kΩ, and it can't be stronger than 20 kΩ) against the contact.
    const flat = last.flat();
    expect(flat[0]).toBeCloseTo((5 * 100) / (100 + 36_000), 3);
    expect(flat[1]).toBeCloseTo((5 * 20) / (20 + 36), 1);
    expect(flat[2]).toBeGreaterThan(4.99);
  }, 120_000);

  it("a button pressed and let go in the middle of a run", async () => {
    await use("button");
    const r = await c.call("sim.run", { text: ".tran 10u 6m\nVpress press 0 PULSE(0 1 2m 1u 1u 2m 10m)\nSpress /BTN 0 press 0 contact\n.model contact SW(vt=0.5 ron=1 roff=1G)\n.step R2 list 1G" });
    expect(r.run.error).toBeUndefined();
    const p = r.firmware!.parts[0]!;
    expect(p.lines.map((l) => l.text)).toEqual(["open", "pressed", "open"]);
    // Seen within the loop's 100 µs and one line of text (9 characters at 117647 baud is 0.8 ms at most waiting in front).
    expect(p.lines[1]!.t).toBeGreaterThan(0.002);
    expect(p.lines[1]!.t).toBeLessThan(0.0023);
    expect(p.lines[2]!.t).toBeGreaterThan(0.004);
    expect(p.lines[2]!.t).toBeLessThan(0.0043);
  }, 120_000);

  it("an LED without a resistor pulls the pin down, and the run says it is over the limit", async () => {
    await use("led");
    const r = await c.call("sim.run", { text: ".tran 10u 4m" });
    expect(r.run.error).toBeUndefined();
    const { x, y } = trace(r, "V(/LED)");
    const at = (t: number) => y[x.findIndex((v) => v >= t)]!;
    expect(at(0.0005)).toBeLessThan(0.1);
    // Well under the 5 V it would be with nothing on it, and under the 4.2 V the datasheet guarantees at 20 mA.
    expect(at(0.002)).toBeGreaterThan(1.8);
    expect(at(0.002)).toBeLessThan(3);
    expect(at(0.0036)).toBeLessThan(0.1);
    const w = r.firmware!.warnings.find((v) => v.includes("D8"));
    expect(w).toMatch(/absolute maximum of 40 mA/);
    // The same current through the pin's 26 Ω.
    const mA = Number(/up to ([\d.]+) mA/.exec(w!)![1]);
    expect((5 - at(0.002)) / 26).toBeCloseTo(mA / 1000, 2);
    expect(r.run.warnings.join(" ")).toContain("absolute maximum");
  }, 120_000);

  it("a pin interrupt counts every edge the circuit makes", async () => {
    await use("interrupt");
    const r = await c.call("sim.run", { text: ".tran 10u 4m\nVb b 0 PULSE(0 5 500u 1u 1u 200u 400u)\nRb b /BTN 1" });
    expect(r.run.error).toBeUndefined();
    // Falling at 701 µs and every 400 µs after: 6 before 3 ms, and one more if the sketch's own start-up takes it past 3.1 ms.
    const t = r.firmware!.parts[0]!.lines[0]!.t;
    expect(text(r)).toEqual([`edges=${Math.floor((t - 0.000701) / 0.0004) + 1}`]);
  }, 120_000);

  it("keeps the code and the text with a run, and reads them back", async () => {
    await use("led");
    await c.call("dispatch", { commands: { type: "sim.file.write", args: { name: "led", text: "led\n.include ../circuit.cir\n.tran 10u 4m\n.end\n" } } });
    const r = await c.call("sim.run", { sim: "led" });
    expect(r.run.error).toBeUndefined();
    const dir = await folder(r);
    const files = readdirSync(dir);
    expect(files).toContain("firmware.json");
    expect(files).toContain("firmware-a1.hex");
    expect(files.filter((f) => /^(qixi-firmware|firmware-a1\.(json|out))/.test(f))).toEqual([]);
    const s = await c.call("sim.firmware.serial", { dir: r.run.dir! });
    expect(s.text).toMatch(/^\s*\d+\.\d{3} ms {2}done$/m);
    expect(s.speed).toMatch(/s for .* ms simulated/);
    await expect(c.call("sim.firmware.serial", { dir: "runs/../../../.." })).rejects.toThrow();
    await expect(c.call("sim.firmware.serial", { dir: "/etc" })).rejects.toThrow();
  }, 120_000);
});

describe.skipIf(!xspice.available)("a bare ATmega328P", () => {
  it("runs from the supply of its circuit, and isn't simulated without one", async () => {
    // The Uno's symbol with the chip's own pin names, so the same circuit serves (no KiCad library needed).
    const project = structuredClone((await c.call("state.get", {}))!.project);
    for (const d of Object.values(project.sheets)) {
      for (const lib of Object.values(d.libSymbols)) {
        if (!lib.pins.some((p) => p.name === "IOREF")) continue;
        for (const p of lib.pins) {
          const dig = /^D(\d+)/.exec(p.name), an = /(?:^|\/)A([0-5])$/.exec(p.name);
          p.name = dig ? (Number(dig[1]) < 8 ? `PD${dig[1]}` : `PB${Number(dig[1]) - 8}`) : an ? `PC${an[1]}` : p.name === "+5V" ? "VCC" : p.name === "GND" ? "GND" : `NC_${p.number}`;
        }
      }
      const uno = d.symbols.find((s) => s.uuid === a1);
      if (uno) {
        const lib = d.libSymbols[uno.libId]!;
        delete d.libSymbols[uno.libId];
        uno.libId = "MCU_Microchip_ATmega:ATmega328P-P";
        d.libSymbols[uno.libId] = { ...lib, ...("libId" in lib ? { libId: uno.libId } : {}), fields: { ...lib.fields, Value: "ATmega328P-P" } } as typeof lib;
      }
      for (const s of d.symbols) if (s.uuid === a1) Object.assign(s.fields, { Value: "ATmega328P-PU", [FIRMWARE_FIELD]: "" });
    }
    const { designId } = await c.call("cell.importProject", { name: "bare_atmega", project, ref: "test" });
    await c.call("cell.open", { id: designId });
    const u = await symOf("A1");
    expect((await c.call("sim.firmware.set", { symbol: u, file: "led.hex", text: hex("led") })).firmware).toMatchObject({ chip: "atmega328p", file: "led.hex" });
    // No supply wired: left out, and it says why.
    expect((await c.call("sim.netlist", {})).missing.find((m) => m.ref === "A1")?.why).toMatch(/VCC/);
    const p = (await c.call("state.get", {}))!.project;
    await c.call("dispatch", { commands: { type: "label.add", args: { sheet: p.rootFile, kind: "local", text: "VCC", at: pinLocation(p, "A1", "5")!.at } } });
    expect((await c.call("sim.netlist", {})).missing.filter((m) => m.ref === "A1")).toEqual([]);
    const r = await c.call("sim.run", { text: ".tran 10u 4m\nV5 /VCC 0 3.3" });
    expect(r.run.error).toBeUndefined();
    expect(text(r)).toEqual(["done"]);
    const { x, y } = trace(r, "V(/LED)");
    expect(r.firmware!.warnings.join(" ")).toMatch(/A1's supply goes down to 3\.30 V/);
    // From 3.3 V the LED gets less than from the Uno's 5 V.
    const v = y[x.findIndex((t) => t >= 0.002)]!;
    expect(v).toBeGreaterThan(1.6);
    expect(v).toBeLessThan(2.4);
    await c.call("cell.open", { id: "fixture/sim_uno" });
  }, 60_000);
});

describe("the firmware field", () => {
  it("is set and cleared by a command anyone can undo, and shows on the part", async () => {
    await use("led");
    const p = await c.call("sim.part", { symbol: a1 });
    expect(p.firmware).toMatchObject({ chip: "uno", file: "led.hex", maxMs: 200 });
    expect(p.firmware!.bytes).toBeGreaterThan(1000);
    expect(p.firmware!.limits.length).toBeGreaterThan(3);
    expect((await c.call("sim.firmware.set", { symbol: a1, remove: true })).firmware!.file).toBeUndefined();
    await c.call("undo", {});
    expect((await c.call("sim.part", { symbol: a1 })).firmware!.file).toBe("led.hex");
    // Without a file the Uno is a part with no model, as before.
    await c.call("sim.firmware.set", { symbol: a1, remove: true });
    expect((await c.call("sim.netlist", {})).missing.map((m) => m.ref)).toContain("A1");
    expect((await c.call("sim.part", { symbol: await symOf("R1") })).firmware).toBeUndefined();
  });

  it("refuses what isn't firmware for this chip, and names that leave the folder", async () => {
    await expect(c.call("sim.firmware.set", { symbol: a1, file: "x.hex", text: "void setup() {}" })).rejects.toThrow(/Not a \.hex file/);
    await expect(c.call("sim.firmware.set", { symbol: a1, file: "../x.hex", text: hex("led") })).rejects.toThrow(/file's name/);
    await expect(c.call("sim.firmware.set", { symbol: a1, path: "../../etc/passwd.hex" })).rejects.toThrow(/inside the knowledge base/);
    await expect(c.call("sim.firmware.set", { symbol: a1, path: "/etc/passwd" })).rejects.toThrow(/inside the knowledge base/);
    await expect(c.call("sim.firmware.set", { symbol: a1, file: "gone.hex" })).rejects.toThrow(/isn't in the cell/);
    await expect(c.call("sim.firmware.set", { symbol: await symOf("R1"), text: hex("led") })).rejects.toThrow(/R1 can't run firmware/);
  });

  it("refuses an agent's deck that names d_process, and a run longer than the limit", async () => {
    await use("led");
    const a = await connectSession(url, agent, WebSocket as never);
    await a.call("cell.open", { id: "fixture/sim_uno" });
    await expect(a.call("sim.run", { text: ".tran 10u 1m\na1 [x] clk null [y] p\n.model p d_process(process_file=\"/bin/sh\")" })).rejects.toThrow(/d_process/);
    a.close();
    if (xspice.available) await expect(c.call("sim.run", { text: ".tran 10u 300m" })).rejects.toThrow(/200/); // without ngspice it says that first
  });
});

/** Machine code as a .hex: one record per 8 words. */
function hexOf(words: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < words.length; i += 8) {
    const w = words.slice(i, i + 8);
    const b = [w.length * 2, (i * 2) >> 8, (i * 2) & 255, 0, ...w.flatMap((x) => [x & 255, x >> 8])];
    out.push(`:${[...b, -b.reduce((a, x) => a + x, 0) & 255].map((x) => x.toString(16).padStart(2, "0")).join("")}`);
  }
  return `${[...out, ":00000001ff"].join("\n")}\n`;
}

describe.skipIf(!xspice.available)("code that means harm", () => {
  it("an endless loop, erased flash and a flood of text all end with the run", async () => {
    const loop = [0xcfff]; // rjmp .-2
    // UCSR0B = TXEN; UBRR0 = 0 (1 Mbaud); then write UDR0 for ever, waiting for nothing.
    const flood = [0xe008, 0x9300, 0x00c1, 0xe50a, 0x9300, 0x00c6, 0xcffd];
    // The stack pointer and an indirect store run through all of the data space, registers included.
    const wild = [0xe5af, 0xefbf, 0x930d, 0x930f, 0xcffd];
    for (const [name, words] of Object.entries({ loop, erased: [0xffff], flood, wild })) {
      await c.call("sim.firmware.set", { symbol: a1, file: `${name}.hex`, text: hexOf(words) });
      const r = await c.call("sim.run", { text: ".tran 10u 1m" });
      const p = r.firmware!.parts[0]!;
      expect(p.simulated, name).toBeGreaterThan(0.0009);
      if (name === "flood") expect(p.lines.reduce((a, l) => a + l.text.length, 0)).toBeGreaterThan(50);
      expect(existsSync(join(await folder(r), "qixi-firmware.mjs"))).toBe(false);
    }
  }, 120_000);

  it("a pin toggled as fast as it goes is stopped before its results could fill the server's memory", async () => {
    // DDRB = 3 (D8, D9), then SBI PINB,1 for ever: an edge every 4 clocks.
    await c.call("sim.firmware.set", { symbol: a1, file: "fast.hex", text: hexOf([0xe003, 0xb904, 0x9a19, 0xcffe]) });
    const r = await c.call("sim.run", { text: ".tran 10u 200m", saveAll: true });
    expect(r.run.error).toMatch(/too often for so long a simulation: it was stopped after 0\.\d+ ms, at \d+ exchanges/);
    const raw = join(await folder(r), "out.raw");
    // About 22 characters a value; and the run ends there, not after the rest of its 200 ms.
    if (existsSync(raw)) expect(statSync(raw).size).toBeLessThan(FIRMWARE_MAX_VALUES * 22 * 1.1);
    expect(r.run.plots).toEqual([]);
    expect(r.firmware!.seconds).toBeLessThan(60);
  }, 120_000);
});

describe("what a real chip wouldn't take", () => {
  it("a supply over its limits, or too low for 16 MHz, and for how long a pin is over its current", () => {
    const n = { firmware: [{ ref: "U1", vcc: "vcc", gnd: "0", meters: [{ name: "PB0", vector: "v.xu1.vmpb0", node: "out", net: "OUT" }] }] } as unknown as SpiceNetlist;
    const said = (vcc: number, amps: number[]) => {
      const v = (name: string, real: number[]) => ({ name, type: "", real });
      return pinWarnings(n, [{ plotname: "Transient Analysis", vectors: [v("time", [0, 1e-6, 2e-6, 1e-3, 5e-3]), v("v(vcc)", amps.map(() => vcc)), v("v(out)", amps.map(() => 0)), v("i(v.xu1.vmpb0)", amps)] } as unknown as RawPlot]).join(" ");
    };
    const calm = [0, 0, 0, 0, 0];
    expect(said(5, calm)).toBe("");
    expect(said(7, calm)).toMatch(/U1's supply goes up to 7\.00 V: over the ATmega328P's absolute maximum of 6 V/);
    expect(said(5.8, calm)).toMatch(/works to 5\.5 V/);
    expect(said(3.3, calm)).toMatch(/down to 3\.30 V: at 16 MHz .* 3\.78 V/);
    // A capacitor charged at once, and a short circuit.
    expect(said(5, [0.1, 0, 0, 0, 0])).toMatch(/100 mA, 1 µs above 40 mA/);
    expect(said(5, [0, 0, -0.1, -0.1, -0.1])).toMatch(/takes up to 100 mA, 5 ms above 40 mA/);
  });
});

describe("which code a run used", () => {
  it("two parts whose references give one file name keep their own code", async () => {
    await use("led");
    const project = structuredClone((await c.call("state.get", {}))!.project);
    for (const d of Object.values(project.sheets)) {
      const uno = d.symbols.find((s) => s.uuid === a1);
      if (!uno) continue;
      const twin = structuredClone(uno);
      twin.uuid = "00000000-0000-4000-8000-000000000001";
      uno.annotations[0]!.reference = "U-1";
      twin.annotations[0]!.reference = "U_1";
      twin.fields[FIRMWARE_FIELD] = "button.hex";
      d.symbols.push(twin);
    }
    const n = buildSpice(project, { readFirmware: (name) => hex(name.replace(/\.hex$/, "")) });
    expect(n.firmware.map((f) => f.file).sort()).toEqual(["button.hex", "led.hex"]);
    expect(new Set(n.firmware.map((f) => f.key)).size).toBe(2);
    expect(new Set(n.elements.map((e) => e.name.toLowerCase())).size).toBe(n.elements.length);
    const dir = mkdtempSync(join(tmpdir(), "zhinu-fw-"));
    startFirmware(n, { deck: "t\n.end\n", commands: [] }, dir, (name) => hex(name.replace(/\.hex$/, "")));
    for (const f of n.firmware) expect(readFileSync(join(dir, `firmware-${f.key}.hex`), "utf8")).toBe(hex(f.file.replace(/\.hex$/, "")));
    // The file changed after the circuit was written: another code never runs under the first one's name.
    expect(() => startFirmware(n, { deck: "t\n.end\n", commands: [] }, dir, () => hex("interrupt"))).toThrow(/changed after this run began/);
    // Each part has its own emulator in each transient, and all stay open to the end.
    const rd = (k: number) => ({ commands: Array.from({ length: k }, () => ["tran 1u 1m"]) }) as unknown as RunDeck;
    expect(() => refuseTooMany(n, rd(4))).not.toThrow();
    expect(() => refuseTooMany(n, rd(5))).toThrow(/at most 4 transients/);
  });
  it("a file of any size under a .hex name is refused without reading it all", () => {
    const view = mkdtempSync(join(tmpdir(), "zhinu-fw-"));
    mkdirSync(join(view, FIRMWARE_DIR));
    const f = join(view, FIRMWARE_DIR, "big.hex");
    writeFileSync(f, "");
    truncateSync(f, 3 * 1024 ** 3); // a hole: 3 GB that take no disk, more than Node reads at once
    expect(readHex(view, "big.hex")).toHaveLength(HEX_MAX_BYTES + 1);
  });
});

describe.skipIf(!xspice.available)("an agent alone", () => {
  it("sets the file, runs it and reads the text through its tools", async () => {
    const a = await connectSession(url, agent, WebSocket as never);
    await a.call("cell.open", { id: "fixture/sim_uno" });
    const ctx: ToolContext = { call: ((m: never, x: never) => a.call(m, x)) as ToolContext["call"], project: async () => (await a.call("state.get", {}))?.project };
    const t = { run: (name: string, args: Record<string, unknown>) => { const tool = TOOLS.find((x) => x.name === name)!; return tool.run(tool.input.parse(args) as never, ctx); } };
    expect(await t.run("set_firmware", { ref: "A1" })).toMatch(/Arduino Uno/);
    expect(await t.run("set_firmware", { ref: "A1", file: "agent.hex", text: hex("pwm-adc"), why: "check the filter" })).toMatch(/runs agent\.hex/);
    const said = await t.run("simulate", { analysis: { kind: "tran", stop: "13m" }, show_plot: false });
    expect(said).toMatch(/ms {2}A0=2\d\d/);
    expect(said).toMatch(/times slower than the real board/);
    expect(await t.run("serial_output", {})).toMatch(/ms {2}A0=2\d\d/);
    // Its edit carries its own name (D0016).
    const log = (await c.call("state.get", {}))!.project;
    expect(Object.values(log.sheets).flatMap((d) => d.symbols).find((s) => s.uuid === a1)!.fields[FIRMWARE_FIELD]).toBe("agent.hex");
    a.close();
  }, 120_000);
});

/**
 * Supplies and the DUT console in a session (D0118): an agent's supply write
 * waits for Ben and shows what it will do; writes over the limits are refused
 * before anyone is asked; "all off" never waits; an agent's console line
 * waits unless Ben allowed agents on that console; the console log is kept
 * with the unit; a reading taken with a supply on says how it was set.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type Actor, connectSession, type LabPending } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "lab,units"; // the add-on(s) under test (D0127)
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "bringup-agent", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

const nextPending = (s: Awaited<ReturnType<typeof connectSession>>) => new Promise<LabPending[]>((resolve) => {
  const off = s.on("labPending", (l) => l.length && (off(), resolve(l)));
});

it.runIf(process.platform === "linux")("supply writes, approval, limits, all off; the console on a unit", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  await s.call("units.create", { type: "board", serial: "BU-1" });
  const psu = await s.call("lab.simulate", { model: "SUPPLY", id: "psu", loads: { 1: { ohms: 50 } } });
  // The card's limit for CH1 (the simulated supply's default): ≤ 6 V, ≤ 500 mA. Name the rail.
  const card = (await s.call("lab.instruments", {})).instruments.find((i) => i.id === psu.id)!;
  await s.call("lab.instrument.save", { card: { ...card, supply: { limits: { "1": { maxVolts: 6, maxCurrent: 0.5, rail: "+5V" } } } } });

  // Over the card's limit: refused straight away, nobody is asked, nothing sent.
  await expect(bot.call("lab.supply.set", { id: psu.id, channel: 1, volts: 12, currentLimit: 0.1 })).rejects.toThrow(/Refused, nothing sent: 12 V is over the limit 6 V/);
  expect(await s.call("lab.pending", {})).toEqual([]);

  // Within limits: waits for Ben, who sees channel, volts, limit and output.
  const seen = nextPending(s);
  const set = bot.call("lab.supply.set", { id: psu.id, channel: 1, volts: 5, currentLimit: 0.2, output: true, serial: "BU-1" });
  const [p] = await seen;
  expect(p).toMatchObject({ action: "supply", instrument: "psu", supply: { channel: 1, volts: 5, currentLimit: 0.2, output: true, now: { output: false }, limits: { maxVolts: 6, maxCurrent: 0.5 } } });
  expect(p!.summary).toMatch(/CH1 \(\+5V\): 5 V, limit 200 mA, output ON \(now off/);
  await s.call("lab.decide", { id: p!.id, approve: true });
  const r = await set;
  expect(r.channel).toMatchObject({ output: true, mode: "CV" });
  expect(r.channel.measuredCurrent).toBeCloseTo(0.1, 2);

  // A person's own write needs no approval but is still checked.
  await expect(s.call("lab.supply.set", { id: psu.id, channel: 1, currentLimit: 0.8 })).rejects.toThrow(/800 mA is over 500 mA/);
  const st = await bot.call("lab.supply.status", { id: psu.id });
  expect(st.channels[0]).toMatchObject({ channel: 1, output: true, limit: { rail: "+5V" } });

  // A reading taken now records the supply's settings.
  const dmm = await s.call("lab.simulate", { model: "34465A", id: "dmm" });
  const read = await s.call("lab.read", { id: dmm.id, function: "vdc", target: "+3V3", serial: "BU-1" });
  expect(read.text).toMatch(/\+5V at 5\.00 V, limit 200 mA/);
  expect((await s.call("units.get", { serial: "BU-1" })).text).toMatch(/\+5V at 5\.00 V, limit 200 mA/);

  // The DUT console, powered from the supply's CH2: it boots when CH2 goes on.
  const dut = await s.call("lab.simulate.dut", { poweredBy: { id: psu.id, channel: 2 } });
  expect((await s.call("lab.serial.ports", {})).some((x) => x.path === dut.path && x.simulated)).toBe(true);
  const con = await s.call("lab.console.open", { path: dut.path, baud: 115200, serial: "BU-1" });
  // Ben sets CH2 (no approval for a person); the agent switches it on (approval); the board boots.
  await s.call("lab.supply.set", { id: psu.id, channel: 2, volts: 5, currentLimit: 0.2 });
  const booted = bot.call("lab.console.expect", { id: con.id, pattern: "v(\\d+\\.\\d+\\.\\d+) ready", timeoutMs: 8000 });
  await new Promise((res) => setTimeout(res, 100));
  const pOn = nextPending(s);
  const on = bot.call("lab.supply.output", { id: psu.id, channel: 2, on: true });
  const [po] = await pOn;
  expect(po!.summary).toMatch(/CH2: 5 V \(as set\), limit 200 mA \(as set\), output ON \(now off, 5 V, limit 200 mA\)/);
  await s.call("lab.decide", { id: po!.id, approve: true });
  await on;
  expect((await booted).groups[0]).toBe("1.4.2");

  // An agent's line waits for Ben…
  const pSend = nextPending(s);
  const send = bot.call("lab.console.send", { id: con.id, text: "version" });
  const [ps] = await pSend;
  expect(ps).toMatchObject({ action: "console", console: { text: "version", path: dut.path } });
  await s.call("lab.decide", { id: ps!.id, approve: true });
  const sent = await send;
  expect((await bot.call("lab.console.expect", { id: con.id, pattern: "build (\\S+)\\)", mark: sent.mark, timeoutMs: 3000 })).groups[0]).toBe("2026-11-19");
  // …until Ben allows agents on this console.
  await expect(bot.call("lab.console.allow", { id: con.id, allow: true })).rejects.toThrow(/Only a person/);
  await s.call("lab.console.allow", { id: con.id, allow: true });
  const led = await bot.call("lab.console.send", { id: con.id, text: "led on" });
  await bot.call("lab.console.expect", { id: con.id, pattern: "LED on", timeoutMs: 3000, mark: led.mark });
  const lines = (await bot.call("lab.console.read", { id: con.id })).lines;
  expect(lines.filter((l) => l.dir === "tx").map((l) => `${l.text} [${l.by}]`)).toEqual(["version [test-model for Ben]", "led on [test-model for Ben]"]);
  // Marked AI, so the Lab's terminal badges them (D0016; batch 26 G review).
  expect(lines.filter((l) => l.dir === "tx").every((l) => l.ai === true)).toBe(true);

  // All off: from the agent, no approval, every supply.
  const off = await bot.call("lab.supply.allOff", {});
  expect(off.message).toMatch(/All outputs off \(read back\): Simulated supply/);
  expect((await s.call("lab.supply.status", { id: psu.id })).channels.every((c) => !c.output)).toBe(true);

  // A real instrument's card can't be turned into a simulator.
  await s.call("lab.instrument.save", { card: { id: "real-psu", name: "Real PSU", kind: "supply", connection: { transport: "serial", path: "/dev/ttyUSB9", baud: 9600 } } });
  await expect(bot.call("lab.simulate", { model: "SUPPLY", id: "real-psu" })).rejects.toThrow(/real instrument's card/);
  // An agent raising a supply card's limits waits for a person; refused = unchanged.
  const pCard = nextPending(s);
  const cur = (await s.call("lab.instruments", {})).instruments.find((i) => i.id === psu.id)!;
  const raise = bot.call("lab.instrument.save", { card: { ...cur, supply: { limits: { "1": { maxVolts: 24, maxCurrent: 3, rail: "+5V" } } } } });
  const [pc] = await pCard;
  expect(pc).toMatchObject({ action: "card", instrument: "psu" });
  expect(pc!.summary).toMatch(/change .*supply: .*"maxVolts":6.*→.*"maxVolts":24/);
  await s.call("lab.decide", { id: pc!.id, approve: false });
  await expect(raise).rejects.toThrow(/nobody approved/);
  expect((await s.call("lab.instruments", {})).instruments.find((i) => i.id === psu.id)!.supply?.limits?.["1"]?.maxVolts).toBe(6);

  // Closing keeps the log with the unit, linked from its log; the port settings are remembered.
  const closed = await s.call("lab.console.close", { id: con.id });
  expect(closed.path).toMatch(/^production\/units\/BU-1\/console\/.*\.log$/);
  const unit = await s.call("units.get", { serial: "BU-1" });
  expect(unit.timeline.at(-1)).toMatchObject({ kind: "link", rel: "console", to: closed.path });
  const again = await s.call("lab.console.open", { serial: "BU-1" });
  expect(again).toMatchObject({ path: dut.path, baud: 115200 });
  await s.call("lab.console.close", { id: again.id });
  s.close();
  bot.close();
}, 30_000);

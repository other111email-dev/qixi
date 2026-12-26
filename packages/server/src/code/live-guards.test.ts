/**
 * What a stretch in full SPICE belongs to (D0530), and what a program's write asks for, through the session's API on the
 * example that ships built (Q0062: no compiler needed). The simulations themselves skip without ngspice.
 */
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, boardsOf, connectSession, type LiveDetail, type LiveState, parseRaw, type Project, QuickCircuit, quickNetlist, type SessionClient } from "@zhinu/core";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { serve } from "../index.ts";
import { jobs } from "../jobs.ts";
import { findXspice } from "../sim/ngspice.ts";
import { stretchCircuit } from "../sim/stretch.ts";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 }); // a worker's start alone can take over 5 s on a busy computer

const kb = (process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-")));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_LIVE_RUNS = "3";
const REPO = join(import.meta.dirname, "../../../..");
const xspice = await findXspice(true);
const ben: Actor = { kind: "human", id: "Ben" };
const bot: Actor = { kind: "agent", id: "bot", model: "test-model", provider: "none", onBehalfOf: "Ben" };
const CELL = "knob-dimmer";

let c: SessionClient, url: string, close: () => void;
const states: (LiveState | null)[] = [];
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  close = () => http.close();
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  c = await connectSession(url, ben, WebSocket as never);
  c.on("live", (s) => void states.push(s));
  expect((await c.call("examples.add", { id: "knob-dimmer" })).designId).toBe(CELL);
  expect((await c.call("cell.open", { id: "my/knob-dimmer" })).designId).toBe(CELL); // its old name (Q0084)
});
afterAll(() => (c?.close(), close()));
afterEach(async () => {
  await c.call("live.do", { do: "stop" }).catch(() => undefined);
});

const wait = async <T>(what: () => Promise<T | undefined | false> | T | undefined | false, ms = 60_000): Promise<T> => {
  for (const end = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 30))) {
    const v = await what();
    if (v) return v;
    if (Date.now() > end) throw new Error("waited too long");
  }
};
const project = async (): Promise<Project> => (await c.call("state.get", {}))!.project;
const symbol = (p: Project, ref: string) => Object.values(p.sheets).flatMap((d) => d.symbols).find((s) => s.annotations.some((a) => a.reference === ref))!;
const setField = async (ref: string, name: string, value: string) => c.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: symbol(await project(), ref).uuid, name, value } } as never });
/** The run, paused, at least this far. */
const ranTo = async (t: number) => {
  await c.call("live.start", { program: "knob-dimmer" });
  await wait(async () => (await c.call("live.state", {})).state!.reached >= t);
  return c.call("live.do", { do: "pause" });
};
const detail = async () => (await c.call("live.state", {})).state!.detail;
const ended = (d: LiveDetail) => wait(async () => ((x) => x && x.state !== "running" && x)((await detail()).find((x) => x.id === d.id)));
const simulating = () => jobs.running().filter((j) => /stretch of the live run/.test(j.label));

describe("full SPICE is of the circuit that was played", () => {
  it("not of one that was changed since, nor of another cell", async () => {
    await ranTo(0.1);
    await setField("R1", "Value", "2k2");
    await expect(c.call("live.detail", { from: 0.05, to: 0.06 })).rejects.toThrow(/schematic was changed/);
    await setField("R1", "Value", "1k");
    await c.call("cell.open", { id: "fixture/sim_rc" });
    // Runs belong to a cell (D0532): the other one has none.
    await expect(c.call("live.detail", { from: 0.05, to: 0.06 })).rejects.toThrow(/No program is running/);
    await c.call("cell.open", { id: CELL });
  });

  it.skipIf(!xspice.available)("a change while it gets ready stops it too", async () => {
    await ranTo(0.1);
    const uuid = symbol(await project(), "R1").uuid;
    // The second message is handled before the first one's simulation can begin.
    const asked = c.call("live.detail", { from: 0.05, to: 0.06 });
    const changed = c.call("dispatch", { commands: { type: "symbol.setField", args: { uuid, name: "Value", value: "2k2" } } as never });
    const d = await ended(await asked);
    await changed;
    expect(d).toMatchObject({ state: "failed", error: expect.stringMatching(/schematic was changed/) });
    await setField("R1", "Value", "1k");
  });

  it.skipIf(!xspice.available)("parts with no SPICE model get the quick run's stand-ins, for this run alone, and are named", async () => {
    // As a person draws it: a knob and an LED straight from KiCad's library.
    const kept: [string, string, string][] = [];
    for (const [ref, names] of [["RV1", ["Zhinu.Sim.StandIn", "Zhinu.Sim.Params"]], ["D1", ["Sim.Device", "Sim.Type", "Sim.Pins", "Sim.Params"]]] as const) for (const n of names) {
      kept.push([ref, n, symbol(await project(), ref).fields[n]!]);
      await setField(ref, n, "");
    }
    await ranTo(0.05);
    await c.call("live.input", { ref: "RV1", input: { kind: "position", value: 0.9 } });
    await c.call("live.do", { do: "play" });
    await wait(async () => (await c.call("live.state", {})).state!.reached > 0.15);
    await c.call("live.do", { do: "pause" });
    const before = JSON.stringify(await project());
    const d = await ended(await c.call("live.detail", { from: 0.12, to: 0.125 }));
    expect(d.error).toBeUndefined();
    expect(d.notes!.join("\n")).toMatch(/RV1 has no SPICE model/);
    expect(d.notes!.join("\n")).toMatch(/D1 has no SPICE model: the same generic LED/);
    // The knob where it was turned to, and the LED takes current: the pin's pulses are pulled down a little.
    const raw = await wait(() => findRaw(d.dir!));
    const plot = parseRaw(readFileSync(raw, "utf8"))[0]!;
    const y = (name: string) => plot.vectors.find((v) => v.name.toLowerCase() === name)!.real;
    expect(Math.min(...y("v(/knob)"))).toBeCloseTo(4.5, 1);
    expect(Math.max(...y("v(/pwm)"))).toBeLessThan(4.9);
    // Nothing on the schematic changed for it.
    expect(JSON.stringify(await project())).toBe(before);
    for (const [ref, n, v] of kept) await setField(ref, n, v);
  }, 120_000);

  const quick = (parts: Parameters<typeof net>[0]) => ({ nets: {}, quick: net(parts) });
  const el = (ref: string, line: string, standIn?: string) => ({ ref, name: line.split(" ")[0]!, lines: [line], pins: [], ...(standIn ? { standIn: { id: standIn, assignment: "" } } : {}) });
  const pot = { kind: "pot", ref: "RV1", a: "GND", w: "K", b: "+5V", ohms: 10e3, position: 0.5 } as const;
  it("fails, and says why, when it can't be the same circuit", () => {
    const turned = { RV1: { kind: "position" as const, value: 0.9 } };
    // A knob with a model of its own: SPICE would run it at that model's position.
    expect(() => stretchCircuit({ elements: [el("RV1", "XRV1 a w b mypot")] as never }, { ...quick([pot]), inputs: turned })).toThrow(/RV1 has a SPICE model of its own/);
    expect(() => stretchCircuit({ elements: [], missing: [{ ref: "RV1", why: "no model" }] as never }, { ...quick([pot]), inputs: {} })).toThrow(/RV1 is in the live run, but not in the SPICE circuit: no model/);
    expect(() => stretchCircuit({ elements: [], firmware: [] }, { ...quick([]), inputs: {}, starts: { A1: {} as never } })).toThrow(/A1 runs no program/);
  });
  it("a buzzer and a servo may be missing where they change no voltage", () => {
    const servo = { kind: "servo", ref: "M1", s: "D9", p: "+5V", n: "GND", data: { rest: 0.01, moving: 0.2 } } as const;
    const go = (parts: Parameters<typeof net>[0], works: unknown[] = []) => () => stretchCircuit({ elements: [], firmware: [{ ref: "A1", layout: { adc: { channels: [] } } }] as never }, { ...quick(parts), inputs: {}, starts: { A1: { works } as never } });
    expect(go([{ kind: "buzzer", ref: "BZ1", a: "D9", b: "GND" }, servo])).not.toThrow();
    // On a supply of its own its current would pull that down.
    expect(go([{ ...servo, p: "VS" }])).toThrow(/M1 is in the live run, but not in the SPICE circuit/);
    expect(go([{ ...servo, p: "VS", data: {} }])).not.toThrow();
    expect(go([{ ...servo, p: "VS", data: {} }], [[1, "M1", "draw", 0.5]])).toThrow(/M1 is in the live run/);
    // Handed back since: as if it had never been set.
    expect(go([{ ...servo, p: "VS", data: {} }], [[1, "M1", "draw", 0.5], [2, "M1", "draw", NaN]])).not.toThrow();
    expect(go([{ ...servo, p: "VS", data: {} }], [[1, "M1", "draw", NaN], [2, "M1", "draw", 0.1], [3, "M1", "arm", NaN]])).toThrow(/M1 is in the live run/);
  });
  it("a push-to-open button conducts until it is pressed", () => {
    const sw = { kind: "button", ref: "SW1", a: "D9", b: "GND", pressed: false } as const;
    const at = (pressed: boolean, closed: boolean) => stretchCircuit({ elements: [el("SW1", "RSW1_sw a b 10m", "switch")] as never }, { ...quick([closed ? { ...sw, closed } : sw]), inputs: { SW1: { kind: "pressed", value: pressed } } }).alters[0]![1];
    expect([at(false, false), at(true, false), at(false, true), at(true, true)]).toEqual(["1G", "10m", "10m", "1G"]);
  });
});

const net = (parts: ReturnType<typeof quickNetlist>["parts"]): ReturnType<typeof quickNetlist> => ({ ref: "A1", symbol: "x", fixed: { GND: 0, "+5V": 5 }, parts, pins: [{ name: "D9", port: "b", bit: 1, net: "D9" }], nets: [], notes: [] });
const findRaw = async (dir: string) => ((p) => (p ? p : undefined))((await import("node:fs")).globSync(`${kb}/projects/**/${dir}/out.raw`)[0] ?? (await import("node:fs")).globSync(`${kb}/projects/**/${dir.split("/").at(-1)}/out.raw`)[0]);

describe.skipIf(!xspice.available)("a stretch goes with the run", () => {
  it("turned back in time: the stretches of the dropped future go, a running one is stopped", async () => {
    await ranTo(0.35);
    const early = await ended(await c.call("live.detail", { from: 0.05, to: 0.055 }));
    const late = await ended(await c.call("live.detail", { from: 0.3, to: 0.305 }));
    expect([early.state, late.state]).toEqual(["done", "done"]);
    await c.call("live.detail", { from: 0.15, to: 0.34 });
    await wait(() => simulating().length > 0);
    await c.call("live.do", { do: "seek", t: 0.1 });
    expect(await detail()).toHaveLength(3);
    states.length = 0;
    const s = await c.call("live.input", { ref: "RV1", input: { kind: "position", value: 0.8 } });
    expect(s.reached).toBeCloseTo(0.1, 3);
    expect(s.detail.map((d) => d.id)).toEqual([early.id]);
    // The other windows hear of it, and nothing comes back later.
    await wait(() => states.at(-1)?.detail.length === 1);
    await wait(() => simulating().length === 0, 5000);
    await new Promise((r) => setTimeout(r, 300));
    expect((await detail()).map((d) => d.id)).toEqual([early.id]);
  }, 120_000);

  it("two people's runs each have their own stretches, and one's Stop leaves the other's alone", async () => {
    const mei = await connectSession(url, { kind: "human", id: "Mei" }, WebSocket as never);
    await mei.call("cell.open", { id: CELL });
    const own = async () => (await mei.call("live.state", {})).state!;
    await mei.call("live.start", { program: "knob-dimmer" });
    await ranTo(0.25);
    await wait(async () => (await own()).reached > 0.25);
    await mei.call("live.do", { do: "pause" });
    const theirs = await mei.call("live.detail", { from: 0.05, to: 0.055 });
    await wait(async () => (await own()).detail[0]?.state === "done");
    expect(await detail()).toEqual([]);
    states.length = 0;
    const mine = await c.call("live.detail", { from: 0.05, to: 0.24 });
    await wait(() => simulating().length > 0);
    expect((await detail()).map((d) => d.id)).toEqual([mine.id]);
    expect((await own()).detail.map((d) => d.id)).toEqual([theirs.id]);
    // Mei goes back and turns the knob, then stops: only Mei's stretch goes.
    await mei.call("live.do", { do: "seek", t: 0.01 });
    expect((await mei.call("live.input", { ref: "RV1", input: { kind: "position", value: 0.8 } })).detail).toEqual([]);
    await mei.call("live.do", { do: "stop" });
    expect((await detail()).map((d) => d.id)).toEqual([mine.id]);
    expect((await ended(mine)).state).toBe("done");
    expect(states.every((s) => !s?.detail.some((d) => d.id === theirs.id))).toBe(true);
    mei.close();
  }, 120_000);

  it("two asked for at once on one run: one is taken, the other told to wait", async () => {
    await ranTo(0.1);
    const two = await Promise.allSettled([0.05, 0.07].map((from) => c.call("live.detail", { from, to: from + 0.005 })));
    expect(two.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(String((two.find((x) => x.status === "rejected") as PromiseRejectedResult).reason)).toMatch(/being run in full SPICE already/);
    expect(await detail()).toHaveLength(1);
    await ended((await detail())[0]!);
  }, 120_000);

  it("Stop ends its ngspice", async () => {
    await ranTo(0.25);
    await c.call("live.detail", { from: 0.05, to: 0.24 });
    await wait(() => simulating().length > 0);
    await c.call("live.do", { do: "stop" });
    await wait(() => simulating().length === 0, 5000);
    expect((await c.call("live.state", {})).state).toBeNull();
  }, 120_000);
});

describe("writing a program", () => {
  it("never over what the writer hasn't read, and says who wrote and built it, and why", async () => {
    const mine = { "t.ino": "void setup() {}\nvoid loop() {}\n" };
    const first = await c.call("code.write", { program: "t", files: mine, why: "to try it" });
    expect(first.written).toMatchObject({ by: { id: "Ben" }, what: "write", why: "to try it", files: ["t.ino"], sourceHash: first.sourceHash });
    const agent = await connectSession(url, bot, WebSocket as never);
    await agent.call("cell.open", { id: CELL });
    const other = { "t.ino": "void setup() { }\nvoid loop() { }\n" };
    await expect(agent.call("code.write", { program: "t", files: other })).rejects.toThrow(/t\.ino is in t already: read it first/);
    expect((await c.call("code.read", { program: "t", file: "t.ino" })).text).toBe(mine["t.ino"]);
    // Nothing would be lost: the same text again, a new file beside it, a title.
    await agent.call("code.write", { program: "t", files: mine });
    const added = await agent.call("code.write", { program: "t", title: "T", files: { "more.h": "int x;\n" } });
    const done = await agent.call("code.write", { program: "t", files: other, baseHash: added.sourceHash, why: "tidier" });
    expect(done.written).toMatchObject({ by: { model: "test-model" }, why: "tidier", sourceHash: done.sourceHash });
    await expect(c.call("code.write", { program: "t", files: mine, baseHash: first.sourceHash })).rejects.toThrow(/changed since/);
    agent.close();
    const log = (await import("node:fs")).globSync(`${kb}/projects/**/code/t/log.jsonl`)[0]!;
    expect(existsSync(log)).toBe(true);
    const lines = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { schemaVersion: number; why?: string });
    expect(lines.map((l) => l.why)).toEqual(["to try it", undefined, undefined, "tidier"]);
    expect(lines.every((l) => l.schemaVersion === 1)).toBe(true);
    // The log isn't one of its sources.
    expect(done.files).toEqual(["more.h", "t.ino"]);
  });
});

describe("the quick circuit of a schematic", () => {
  /** The knob dimmer with R1 (PWM to FILT) made into another part. */
  const withR1 = async (libId: string, lib: Record<string, string>, fields: Record<string, string>) => {
    const p = structuredClone(await project()), r = symbol(p, "R1");
    const sheet = Object.values(p.sheets).find((d) => d.symbols.includes(r))!, old = sheet.libSymbols[r.libId]!;
    sheet.libSymbols[libId] = { ...old, libId, fields: { ...old.fields, ...lib } };
    Object.assign(r, { libId, fields: { ...r.fields, ...fields } });
    return quickNetlist(p, boardsOf(p)[0]!.symbol);
  };

  it("KiCad's push-to-open button is closed until pressed; the usual one open", async () => {
    // Names, descriptions and keywords of KiCad 9's Switch library.
    const volts = (n: ReturnType<typeof quickNetlist>, pressed: number) => {
      const q = new QuickCircuit(n);
      q.setPin(n.pins.findIndex((x) => x.name === "D9"), true, false, false);
      q.work("R1", "pressed", pressed);
      q.advance(0.05);
      return q.volts("FILT")!;
    };
    const open = await withR1("Switch:SW_Push_Open", { Description: "Push button switch, push-to-open, generic, two pins", ki_keywords: "switch normally-closed pushbutton push-button" }, { Value: "SW_Push_Open" });
    expect(open.notes.join("\n")).toMatch(/R1 is a push-to-open button: it is closed until it is pressed/);
    expect(volts(open, 0)).toBeGreaterThan(4);
    expect(volts(open, 1)).toBeLessThan(0.1);
    const usual = await withR1("Switch:SW_Push", { Description: "Push button switch, generic, two pins", ki_keywords: "switch normally-open pushbutton push-button" }, { Value: "SW_Push" });
    expect(volts(usual, 0)).toBeLessThan(0.1);
    expect(volts(usual, 1)).toBeGreaterThan(4);
  });

  it("a supply against the board's own rail is said", async () => {
    // A 9 V source across the knob's ends, which are the board's 5 V and ground.
    const across = async (volts: string) => {
      const p = structuredClone(await project()), rv = symbol(p, "RV1");
      const sheet = Object.values(p.sheets).find((d) => d.symbols.includes(rv))!, old = sheet.libSymbols[rv.libId]!;
      sheet.libSymbols["Device:Battery"] = { ...old, libId: "Device:Battery", pins: old.pins.filter((x) => x.number !== "2") };
      Object.assign(rv, { libId: "Device:Battery", fields: { Reference: "BT1", Value: volts, "Sim.Device": "V", "Sim.Type": "DC", "Sim.Pins": "3=+ 1=-", "Sim.Params": `dc=${volts}` } });
      for (const a of rv.annotations) a.reference = "BT1";
      return quickNetlist(p, boardsOf(p)[0]!.symbol).notes.filter((n) => n.startsWith("BT1"));
    };
    const [note] = await across("9");
    expect(note).toMatch(/^BT1 \(-?9 V\) does nothing here: .*\+5V.*GND|GND.*\+5V/);
    expect(note).toMatch(/could damage it/);
    expect(await across("5")).toEqual([]);
  });
});

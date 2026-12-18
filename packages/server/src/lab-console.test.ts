/**
 * The Lab console (D0463) in a session: the device bar's states (a simulated
 * device starts connected; connect asks *IDN?; an unreachable one is grey
 * with why), the terminal (a person's line and its answer; a bench action as
 * one line with its traffic under ▸ details), read-only devices taking queries
 * only, an agent's non-query waiting for a person, the card's version 2
 * fields and a version 1 card read as version 2, and delete to the trash.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type Actor, connectSession, type LabPending, type LabTermLine } from "@zhinu/core";
import { KB_TRASH_DIR } from "@zhinu/kb";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
const WS = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "lab"; // the add-on under test (D0127)
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "lab-agent", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

it("device bar, terminal with ▸ details, read only, an agent's write waits, delete to the trash", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  const heard: LabTermLine[] = [];
  s.on("labTerminal", (e) => heard.push(...e.lines));

  // A simulated device is on the bar, green.
  const dmm = await s.call("lab.simulate", { model: "34465A", id: "dmm-1", signals: { 1: { shape: "dc", offset: 3.3, noise: 0 } } });
  let row = (await s.call("lab.instruments", {})).instruments.find((i) => i.id === dmm.id)!;
  expect(row.link?.state).toBe("connected");
  expect(row.schemaVersion).toBe(2);

  // A person's query and its answer, in order, by Ben.
  const sent = await s.call("lab.terminal.send", { id: dmm.id, text: "*IDN?" });
  expect(sent.lines.map((l) => `${l.dir} ${l.by}`)).toEqual(["tx Ben", "rx Ben"]);
  expect(sent.lines[1]!.text).toMatch(/34465A/);

  // A bench action is one line, its traffic under details, and the answer.
  await bot.call("lab.read", { id: dmm.id, function: "vdc" });
  const all = (await s.call("lab.terminal.read", {})).lines;
  const action = all.find((l) => l.text.startsWith("read vdc"))!;
  expect(action.by).toBe("test-model");
  expect(action.ai).toBe(true);
  expect(action.details!.some((d) => d.dir === "tx" && /\*IDN\?/.test(d.text))).toBe(true);
  expect(all[all.indexOf(action) + 1]!.text).toMatch(/3\.3/);
  // Filtered by device; and the events reached the window.
  expect((await s.call("lab.terminal.read", { device: "nope" })).lines).toEqual([]);
  expect(heard.length).toBe(all.length);

  // Read only: queries go, anything else is refused with why.
  const card = row;
  await s.call("lab.instrument.save", { card: { ...card, access: "read-only", calibrationDate: "2026-06-01" } });
  row = (await s.call("lab.instruments", {})).instruments.find((i) => i.id === dmm.id)!;
  expect(row.access).toBe("read-only");
  expect(row.calibrationDate).toBe("2026-06-01");
  await expect(s.call("lab.terminal.send", { id: dmm.id, text: "CONF:VOLT:DC" })).rejects.toThrow(/read only/);
  expect((await s.call("lab.terminal.send", { id: dmm.id, text: "READ?" })).lines).toHaveLength(2);

  // Not connected: refused with why; connect again goes green.
  await s.call("lab.disconnect", { id: dmm.id });
  await expect(s.call("lab.terminal.send", { id: dmm.id, text: "READ?" })).rejects.toThrow(/not connected/);
  expect((await s.call("lab.connect", { id: dmm.id })).state).toBe("connected");

  // An unreachable device is grey, with why.
  await s.call("lab.instrument.save", { card: { id: "gone", name: "Gone scope", kind: "scope", connection: { transport: "tcp", host: "127.0.0.1", port: 1 } } });
  const gone = await s.call("lab.connect", { id: "gone" });
  expect(gone.state).toBe("off");
  expect(gone.note).toBeTruthy();

  // An agent's non-query waits for a person (read/write again first).
  await s.call("lab.instrument.save", { card: { ...row, access: "read-write" } });
  const asks: LabPending[][] = [];
  s.on("labPending", (p) => asks.push(p));
  const write = bot.call("lab.terminal.send", { id: dmm.id, text: "CONF:VOLT:DC" });
  await expect.poll(() => asks.at(-1)?.length ?? 0).toBe(1);
  const ask = asks.at(-1)![0]!;
  expect(ask.action).toBe("terminal");
  await s.call("lab.decide", { id: ask.id, approve: true });
  expect((await write).lines[0]!.text).toBe("CONF:VOLT:DC");

  // Delete: to the trash, off the bar.
  await s.call("lab.instrument.delete", { id: "gone" });
  expect((await s.call("lab.instruments", {})).instruments.some((i) => i.id === "gone")).toBe(false);
  expect(existsSync(join(WS, "lab/instruments/gone.json"))).toBe(false);
  const entries = readdirSync(join(WS, KB_TRASH_DIR)).filter((d) => existsSync(join(WS, KB_TRASH_DIR, d, "entry.json")));
  expect(entries.map((d) => readFileSync(join(WS, KB_TRASH_DIR, d, "entry.json"), "utf8")).join("")).toMatch(/gone\.json/);
  s.close();
  bot.close();
});

it("a version 1 card (no schemaVersion) reads as version 2, read/write", async () => {
  mkdirSync(join(WS, "lab/instruments"), { recursive: true });
  writeFileSync(join(WS, "lab/instruments/old.json"), JSON.stringify({ id: "instrument-old", card_id: "old", kind: "instrument", type: "dmm", title: "Old DMM", name: "Old DMM", connection: { transport: "manual" }, driver: "auto", statusLog: [] }));
  const s = await connectSession(url, ben, WebSocket as never);
  const old = (await s.call("lab.instruments", {})).instruments.find((i) => i.id === "old")!;
  expect(old.schemaVersion).toBe(2);
  expect(old.access).toBeUndefined();
  expect((await s.call("lab.connect", { id: "old" })).note).toMatch(/manual/);
  s.close();
});

it("review fixes: chained writes aren't queries, access needs a person, OVP is a setting, long replies are shortened, records don't mix", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  const asks: LabPending[][] = [];
  s.on("labPending", (p) => asks.push(p));
  const dmm = await s.call("lab.simulate", { model: "34465A", id: "dmm-r", signals: { 1: { shape: "dc", offset: 1, noise: 0 } } });
  let card = (await s.call("lab.instruments", {})).instruments.find((i) => i.id === dmm.id)!;

  // 1: "CONF:VOLT:DC;*OPC?" changes the device: an agent's needs a person; read only refuses it.
  const chained = bot.call("lab.terminal.send", { id: dmm.id, text: "CONF:VOLT:DC;*OPC?" });
  await expect.poll(() => asks.at(-1)?.length ?? 0).toBe(1);
  expect(asks.at(-1)![0]!.action).toBe("terminal");
  await s.call("lab.decide", { id: asks.at(-1)![0]!.id, approve: false });
  await expect(chained).rejects.toThrow(/nobody approved/);
  expect((await bot.call("lab.terminal.send", { id: dmm.id, text: "*IDN?;*IDN?" })).lines[0]!.text).toBe("*IDN?;*IDN?"); // all queries: no OK needed
  await s.call("lab.instrument.save", { card: { ...card, access: "read-only" } });
  card = (await s.call("lab.instruments", {})).instruments.find((i) => i.id === dmm.id)!;
  await expect(s.call("lab.terminal.send", { id: dmm.id, text: "CONF:VOLT:DC;*OPC?" })).rejects.toThrow(/read only/);

  // 3: an agent turning read only into read/write waits for a person.
  const flip = bot.call("lab.instrument.save", { card: { ...card, access: "read-write" } });
  await expect.poll(() => asks.at(-1)?.[0]?.summary ?? "").toMatch(/access/);
  await s.call("lab.decide", { id: asks.at(-1)![0]!.id, approve: false });
  await expect(flip).rejects.toThrow(/nobody approved/);
  expect((await s.call("lab.instruments", {})).instruments.find((i) => i.id === dmm.id)!.access).toBe("read-only");

  // 8: OVP on a read-only supply is a setting: refused, even with the output going off.
  const psu = await s.call("lab.simulate", { model: "SUPPLY", id: "psu-r" });
  const pc = (await s.call("lab.instruments", {})).instruments.find((i) => i.id === psu.id)!;
  await s.call("lab.instrument.save", { card: { ...pc, access: "read-only" } });
  await expect(s.call("lab.supply.set", { id: psu.id, channel: 1, output: false, ovp: 5 })).rejects.toThrow(/read only/);
  expect((await s.call("lab.supply.output", { id: psu.id, channel: 1, on: false })).text).toBeTruthy(); // off alone still goes

  // 5: an agent's action waiting for a person doesn't block a person's line, and each keeps its own record.
  await s.call("lab.instrument.save", { card: { ...card, access: "read-write" } });
  const setup = bot.call("lab.terminal.send", { id: dmm.id, text: "CONF:VOLT:DC" });
  await expect.poll(() => asks.at(-1)?.length ?? 0).toBe(1);
  const mine = await s.call("lab.terminal.send", { id: dmm.id, text: "*IDN?" });
  expect(mine.lines.map((l) => l.dir)).toEqual(["tx", "rx"]);
  await s.call("lab.decide", { id: asks.at(-1)![0]!.id, approve: true });
  expect((await setup).lines[0]!.by).toBe("test-model");
  await bot.call("lab.read", { id: dmm.id, function: "vdc" });
  const read = (await s.call("lab.terminal.read", { device: dmm.id })).lines.filter((l) => l.text.startsWith("read vdc")).at(-1)!;
  expect(read.details!.length).toBeGreaterThan(0);
  s.close();
  bot.close();
});

it("the terminal shortens long replies and keeps itself under its byte cap (review finding 4)", async () => {
  const { LabHostState } = await import("./lab.ts");
  const h = new LabHostState({ workspace: () => undefined, open: () => undefined, pendingChanged: () => undefined, changed: () => undefined });
  const [l] = h.say([{ device: "scope", dir: "rx", text: "1,".repeat(2_000_000), by: "Ben" }]);
  expect(l!.text.length).toBeLessThan(2100);
  expect(l!.text).toMatch(/<4000000 chars>$/);
  for (let i = 0; i < 3000; i++) h.say([{ device: "scope", dir: "rx", text: "x".repeat(1900), by: "Ben" }]);
  const kept = (await h.handlers()["lab.terminal.read"]({ limit: 5000 }, { actor: { kind: "human", id: "Ben" } })).lines;
  expect(kept.length).toBeLessThan(1200); // ~2 MB of text, not 3000 lines
  expect(kept.at(-1)!.n).toBe(3001);
  h.close();
});

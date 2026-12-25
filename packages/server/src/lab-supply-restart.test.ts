/**
 * After the server restarts it holds no device connections: a saved supply that was left on is said to be
 * "not connected: its outputs may be on", to people and agents alike, and nothing connects to it by itself.
 */
import { mkdtempSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTool, type ToolContext } from "@zhinu/agent";
import { type Actor, connectSession, supplyMayBeOn } from "@zhinu/core";
import { expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "lab"; // the add-on under test (D0127)
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const ben: Actor = { kind: "human", id: "Ben" };
const start = async () => {
  const http = await serve(0, { fixtures: join(import.meta.dirname, "../../../fixtures/kicad") });
  const s = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, ben, WebSocket as never);
  return { s, stop: () => (s.close(), http.close()) };
};

it("a saved supply after a restart: not connected, its outputs may be on; nothing is sent to it", async () => {
  // Answers *IDN? as a supply would, and keeps what it was sent.
  const got: string[] = [];
  let calls = 0;
  const device = createServer((c) => {
    calls++;
    c.on("error", () => undefined);
    c.on("data", (d) => (got.push(String(d)), /\*IDN\?/.test(String(d)) && c.write("Maker,PSU,1,1\n")));
  });
  await new Promise<void>((r) => device.listen(0, "127.0.0.1", r));
  const { port } = device.address() as AddressInfo;

  const a = await start();
  await a.s.call("lab.instrument.save", { card: { id: "psu", name: "Bench PSU", kind: "supply", connection: { transport: "tcp", host: "127.0.0.1", port } } });
  expect((await a.s.call("lab.connect", { id: "psu" })).state).toBe("connected");
  const find = async (s: typeof a.s) => (await s.call("lab.instruments", {})).instruments.find((i) => i.id === "psu")!;
  expect(supplyMayBeOn(await find(a.s))).toBe(false);
  a.stop();

  const before = calls;
  const b = await start();
  const card = await find(b.s);
  expect(card.link).toBeUndefined();
  expect(supplyMayBeOn(card)).toBe(true);
  const ctx: ToolContext = { call: b.s.call.bind(b.s) as ToolContext["call"], project: async () => undefined };
  expect((await runTool("lab_instruments", {}, ctx)).text).toMatch(/^psu: Bench PSU .*not connected: its outputs may be on/m);
  expect(calls, "nothing connected by itself").toBe(before);
  expect(got.every((x) => x.trim() === "*IDN?")).toBe(true);

  // Asked for its status while it can't be reached: the same words with why, and no channel state made up.
  await new Promise<void>((r) => device.close(() => r()));
  const st = await runTool("lab_supply_status", { id: "psu" }, ctx);
  expect(st.isError).toBe(true);
  expect(st.text).toMatch(/Bench PSU not connected: its outputs may be on \(.+\)/);
  await expect(b.s.call("lab.supply.measure", { id: "psu", channel: 1 })).rejects.toThrow(/not connected: its outputs may be on/);
  b.stop();
}, 30_000);

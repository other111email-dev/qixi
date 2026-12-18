/**
 * The lab bench in a session (D0116): simulated instruments, readings and
 * captures recorded on a unit, and an agent's hardware action waiting for a
 * person's approval.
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
const agent: Actor = { kind: "agent", id: "lab-agent", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

it("simulated instruments: a reading and a capture on a unit; an agent's setup waits for Ben", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  await s.call("units.create", { type: "board", serial: "MB-7" });
  const dmm = await s.call("lab.simulate", { model: "34465A", id: "dmm-b7", signals: { 1: { shape: "dc", offset: 5, noise: 0.001 } } });
  const tek = await s.call("lab.simulate", { model: "DPO2014B", id: "tek-a0412", name: "Scope A-0412" });
  expect(tek.message).toMatch(/running at 127\.0\.0\.1:\d+/);
  const list = await s.call("lab.instruments", {});
  expect(list.instruments.map((i) => `${i.id}:${i.kind}:${i.running}`).sort()).toEqual(["dmm-b7:dmm:true", "tek-a0412:scope:true"]);
  expect((await s.call("lab.identify", { id: dmm.id })).model).toBe("34465A");

  const r = await bot.call("lab.read", { id: dmm.id, function: "vdc", target: "VIN", serial: "MB-7" });
  expect(r.value).toBeCloseTo(5, 1);
  const cap = await bot.call("lab.capture", { id: tek.id, channels: [{ channel: 1, net: "CLK" }], serial: "MB-7" });
  expect(cap.path).toMatch(/^production\/units\/MB-7\/captures\//);
  expect(cap.plot.traces[0]!.name).toBe("CH1 CLK");
  const unit = await s.call("units.get", { serial: "MB-7" });
  expect(unit.timeline.map((e) => e.kind)).toEqual(["reading", "link"]);
  expect(unit.text).toMatch(/34465A, SN MY5SIM0001/);

  // An agent changing the scope waits for a person.
  const pendingSeen = new Promise<LabPending[]>((resolve) => s.on("labPending", (l) => l.length && resolve(l)));
  const setup = bot.call("lab.setup", { id: tek.id, settings: { timebase: 1e-3 } });
  const pending = await pendingSeen;
  expect(pending[0]).toMatchObject({ action: "setup", instrument: "tek-a0412" });
  await expect(bot.call("lab.decide", { id: pending[0]!.id, approve: true })).rejects.toThrow(/Only a person/);
  await s.call("lab.decide", { id: pending[0]!.id, approve: true });
  expect((await setup).message).toMatch(/set up/);
  expect((await s.call("lab.settings", { id: tek.id })).timebase).toBeCloseTo(1e-3);

  // Refused: the agent is told so.
  const denied = new Promise<LabPending[]>((resolve) => s.on("labPending", (l) => l.length && resolve(l)));
  const single = bot.call("lab.capture", { id: tek.id, channels: [{ channel: 1 }], single: true });
  await s.call("lab.decide", { id: (await denied)[0]!.id, approve: false });
  await expect(single).rejects.toThrow(/nobody approved/);

  await s.call("lab.instrument.status", { id: tek.id, status: "suspect", note: "dropped" });
  expect((await s.call("lab.card", { id: tek.id })).text).toMatch(/suspect \(Ben\): dropped/);
  s.close();
  bot.close();
});

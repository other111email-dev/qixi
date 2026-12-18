/**
 * Agent changes (D0380): by default an agent's edit is kept when made (Auto), still its own and
 * unverified; its person's "Manual" brings back D0041's proposals; hardware asks in either mode.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type Actor, connectSession, type LabPending } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
delete process.env.ZHINU_AGENT_EDITS; // the real default
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "lab,units";
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "auto-agent", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

it("Auto by default: kept, the agent's, unverified; Manual brings back proposals", { timeout: 60_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  expect((await s.call("prefs.get", {})).agentEdits).toBe("direct");
  // What prefs.set answers (and sends to the person's windows) has the default filled in too.
  expect((await s.call("prefs.set", { prefs: { toolbar: false } })).agentEdits).toBe("direct");
  await bot.call("cell.open", { id: "fixture/rc_filter" });
  const r1 = (await bot.call("query.resolve", { target: "R1" })).anchors[0] as { id: string };
  await bot.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: r1.id, name: "Value", value: "4k7" } }, why: "match the divider" });
  let st = (await bot.call("state.get", {}))!;
  const sym = () => Object.values(st.project.sheets).flatMap((sh) => sh.symbols).find((x) => x.uuid === r1.id)!;
  expect(sym().fields.Value).toBe("4k7");
  expect(Object.values(st.project.proposals ?? {}).flatMap((p) => p.changes)).toEqual([]);
  // Kept ≠ verified (D0016): the change is the agent's, AI-made and unverified.
  expect(st.project.provenance[r1.id]).toMatchObject({ modifiedBy: { kind: "agent", model: "test-model", onBehalfOf: "Ben" } });
  expect(st.project.provenance[r1.id]!.verification.level).not.toBe("verified");

  // Manual: the next edit waits as a proposal.
  await s.call("prefs.set", { prefs: { agentEdits: "propose" } });
  await bot.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: r1.id, name: "Value", value: "10k" } } });
  st = (await bot.call("state.get", {}))!;
  expect(Object.values(st.project.proposals).flatMap((p) => p.changes).map((c) => c.decision.status)).toEqual(["pending"]);
  await s.call("prefs.set", { prefs: { agentEdits: "direct" } });
  s.close();
  bot.close();
});

const nextPending = (s: Awaited<ReturnType<typeof connectSession>>) => new Promise<LabPending[]>((resolve) => {
  const off = s.on("labPending", (l) => l.length && (off(), resolve(l)));
});

it.runIf(process.platform === "linux")("hardware still asks in Auto: a supply set waits for Ben", { timeout: 60_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  expect((await s.call("prefs.get", {})).agentEdits).toBe("direct");
  const psu = await s.call("lab.simulate", { model: "SUPPLY", id: "psu", loads: { 1: { ohms: 50 } } });
  const seen = nextPending(s);
  const set = bot.call("lab.supply.set", { id: psu.id, channel: 1, volts: 3.3, currentLimit: 0.1 });
  const [p] = await seen;
  expect(p).toMatchObject({ action: "supply", supply: { channel: 1, volts: 3.3 } });
  await s.call("lab.decide", { id: p!.id, approve: false });
  await expect(set).rejects.toThrow();
  s.close();
  bot.close();
});

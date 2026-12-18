/** Local chat-command counts (D0148): counted for people only, kept in the config dir, never anything but names. */
import { mkdtempSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { CommandUsageStore } from "./command-usage.ts";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
const cfg = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CONFIG_DIR = cfg;

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "a1", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, {});
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

it("counts a person's commands in command-usage.json, not an agent's", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  expect((await s.call("chat.commandUsage", {})).counts).toEqual({});
  await s.call("chat.commandUsage", { used: "/unit" });
  await s.call("chat.commandUsage", { used: "/unit" });
  await s.call("chat.commandUsage", { used: "//" });
  await bot.call("chat.commandUsage", { used: "/units" });
  const u = await s.call("chat.commandUsage", { used: "/units rework R12 secret words" }); // not a name: ignored
  expect(u.counts).toEqual({ "/unit": 2, "//": 1 });
  expect(u.path).toBe(join(cfg, "command-usage.json"));
  expect(u.since).toBeTruthy();
  const file = JSON.parse(readFileSync(u.path, "utf8"));
  expect(file).toMatchObject({ schemaVersion: 1, counts: { "/unit": 2, "//": 1 } });
  s.close();
  bot.close();
});

it("reads an existing file and drops anything that isn't a command count", () => {
  const dir = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
  const a = new CommandUsageStore(dir, () => "2026-11-20T00:00:00Z");
  a.use("/bringup");
  const b = new CommandUsageStore(dir);
  b.use("/BRINGUP");
  expect(b.get()).toMatchObject({ counts: { "/bringup": 2 }, since: "2026-11-20T00:00:00Z" });
});

/**
 * The bridge reconnects by itself (overnight batch item 12, 2026-11-20): the
 * real bridge program over stdio reaches the session through a TCP proxy, the
 * test cuts every connection mid-chat, and the next tool call works.
 */
import { mkdtempSync } from "node:fs";
import { createServer, type Socket, connect as tcpConnect } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, expect, it } from "vitest";
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
delete process.env.ZHINU_FEATURES;

const REPO = join(import.meta.dirname, "../../..");
let stop: () => void;
let mcp: Client;
const sockets = new Set<Socket>();
/** Cut every connection through the proxy, as a dropped network or a server-side close would. */
const cut = () => {
  for (const s of sockets) s.destroy();
  sockets.clear();
};

beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  const target = (http.address() as AddressInfo).port;
  const proxy = createServer((down) => {
    const up = tcpConnect(target, "127.0.0.1");
    sockets.add(down).add(up);
    down.pipe(up).pipe(down);
    const end = () => {
      down.destroy();
      up.destroy();
    };
    down.on("error", end).on("close", end);
    up.on("error", end).on("close", end);
  });
  await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", r));
  const url = `ws://127.0.0.1:${(proxy.address() as AddressInfo).port}/rpc`;
  stop = () => {
    cut();
    proxy.close();
    http.close();
  };
  mcp = new Client({ name: "zhinu-reconnect-test", version: "1.0.0" });
  await mcp.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["--no-warnings", join(import.meta.dirname, "main.ts"), "--url", url, "--model", "test-model", "--provider", "vitest (not an AI)", "--on-behalf-of", "Ben"],
    }),
  );
}, 60_000);
afterAll(async () => {
  await mcp.close();
  stop();
});

const call = async (name: string, args: Record<string, unknown> = {}) => {
  const r = (await mcp.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
  return { text: r.content.map((c) => c.text).join("\n"), isError: !!r.isError };
};

it("the WebSocket is cut mid-chat; the next tool call reconnects and works", async () => {
  const opened = await call("open_cell", { id: "fixture/sim_tube" });
  expect(opened.isError, opened.text).toBe(false);
  expect((await call("cell_summary")).text).toMatch(/R1/);
  expect(sockets.size).toBeGreaterThan(0);

  cut();
  // Straight away (the bridge may not have seen the close yet), and once more after it has.
  const right = await call("cell_summary");
  expect(right.isError, right.text).toBe(false);
  expect(right.text).toMatch(/R1/);
  cut();
  await new Promise((r) => setTimeout(r, 200));
  const after = await call("get_part", { ref: "R1" });
  expect(after.isError, after.text).toBe(false);
  // The bridge process is still the same one (a crash would have closed stdio).
  expect((await mcp.listTools()).tools.length).toBeGreaterThan(10);
}, 60_000);

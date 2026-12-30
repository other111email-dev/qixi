// chat.status never holds a reply (batch 41 s2, F13, Q0054): Claude Code's check is kept and refreshed in the background.
import { mkdtempSync, writeFileSync } from "node:fs";
import type { IncomingMessage, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession } from "@zhinu/core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { ChatHost, ClaudeCodeCheck } from "./chat.ts";
import { DEFLATE_THRESHOLD, deflateOptions, serve, wsCompress } from "./index.ts";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-")); // never save into the real workspace from tests
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
const ben: Actor = { kind: "human", id: "Ben" };

const later = <T>(ms: number, v: T) => new Promise<T>((r) => setTimeout(() => r(v), ms));

describe("Claude Code's status, kept", () => {
  it("answers at once before the first check ends (checking), then with its answer, without starting a check per call", async () => {
    let runs = 0;
    const c = new ClaudeCodeCheck(() => (runs++, later(200, { installed: true, loggedIn: true, version: "9.9.9" })));
    const t0 = performance.now();
    expect(c.peek()).toEqual({ installed: false, loggedIn: false, checking: true });
    expect(c.peek()).toEqual({ installed: false, loggedIn: false, checking: true });
    expect(performance.now() - t0).toBeLessThan(50);
    expect(runs).toBe(1);
    await later(250, 0);
    expect(c.peek()).toEqual({ installed: true, loggedIn: true, version: "9.9.9" });
    // Within the gap after a check, no new one.
    expect(runs).toBe(1);
  });

  it("refresh() waits for a new answer (Settings' Save), and shares a check that is already running", async () => {
    let n = 0;
    const c = new ClaudeCodeCheck(() => later(50, { installed: true, loggedIn: ++n > 1 }));
    c.peek();
    const [a, b] = await Promise.all([c.refresh(), c.refresh()]);
    expect(a).toEqual(b);
    expect(n).toBe(1);
    expect((await c.refresh()).loggedIn).toBe(true);
    expect(n).toBe(2);
  });

  it("a failing check reads as not installed, never as an error", async () => {
    const c = new ClaudeCodeCheck(() => Promise.reject(new Error("spawn claude ENOENT")));
    expect(await c.refresh()).toEqual({ installed: false, loggedIn: false });
    expect(c.peek().installed).toBe(false);
  });
});

describe("WebSocket compression per connection (F28)", () => {
  const req = (addr: string) => ({ headers: {}, socket: { remoteAddress: addr } }) as unknown as IncomingMessage;
  it("off from this computer, on from another machine, by default", () => {
    for (const a of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) expect(wsCompress(req(a), undefined)).toBe(false);
    for (const a of ["203.0.113.20", "10.0.0.3", "fe80::1"]) expect(wsCompress(req(a), undefined)).toBe(true);
    expect(wsCompress(req("203.0.113.20"), "auto")).toBe(true);
  });
  it("QIXI_WS_DEFLATE=on / off overrides it", () => {
    expect(wsCompress(req("127.0.0.1"), "on")).toBe(true);
    expect(wsCompress(req("203.0.113.20"), "off")).toBe(false);
  });
  it("leaves small messages as they are", () => {
    expect(deflateOptions()).toEqual({ threshold: DEFLATE_THRESHOLD });
    expect(DEFLATE_THRESHOLD).toBe(1024);
  });
});

describe("WebSocket compression, negotiated on a real connection", () => {
  let http: Server;
  let port = 0;
  beforeAll(async () => {
    http = await serve(0, {});
    port = (http.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((ok) => http.close(() => ok())));
  afterEach(() => {
    delete process.env.QIXI_WS_DEFLATE;
  });
  const extensions = () => new Promise<string>((ok, fail) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/rpc`, { perMessageDeflate: true });
    ws.once("open", () => {
      ok(ws.extensions);
      ws.close();
    });
    ws.once("error", fail);
  });

  it("none from this computer by default, though the client offers it", async () => {
    expect(await extensions()).toBe("");
  });

  it("permessage-deflate when on (as for another machine); a big answer still arrives whole", async () => {
    process.env.QIXI_WS_DEFLATE = "on";
    expect(await extensions()).toMatch(/permessage-deflate/);
    const c = await connectSession(`ws://127.0.0.1:${port}/rpc`, ben, WebSocket as never);
    const features = await c.call("features.list", {});
    expect(JSON.stringify(features).length).toBeGreaterThan(DEFLATE_THRESHOLD);
    expect(await c.call("prefs.get", {})).toBeTruthy();
    c.close();
  });
});

it("a full disk when a Claude Code chat ends: said in the log, and nothing throws (Q0079)", () => {
  const file = join(mkdtempSync(join(tmpdir(), "zhinu-full-")), "a-file");
  writeFileSync(file, "");
  const host = new ChatHost(undefined as never, () => undefined, join(file, "config")); // no folder can be made there
  const conv = { resumeKey: "k", route: {}, model: { conversationId: () => "c1" }, actor: { kind: "agent", model: "m" } };
  expect(() => (host as unknown as { remember(c: unknown): void }).remember(conv)).not.toThrow();
});

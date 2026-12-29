/**
 * Nothing kept per connection after it closes (batch 41 s3, the memory audit): a window that chose a chat mode,
 * asked for its chat and closed leaves no entry behind in the session's per-connection maps. Before s3 a Claude Code
 * mode chosen in a window stayed in `pendingModes` for the server's life (its key, the connection id, is never reused).
 */
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { attachSession } from "./index.ts";

const saved = { ...process.env };
const ben: Actor = { kind: "human", id: "Ben" };

describe("per-connection state", () => {
  const http = createServer();
  let session: ReturnType<typeof attachSession>;
  let url: string;
  beforeAll(async () => {
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-perconn-cfg-"));
    session = attachSession(http, {}, { workspace: join(mkdtempSync(join(tmpdir(), "zhinu-perconn-")), "kb") });
    await new Promise<void>((ok) => http.listen(0, "127.0.0.1", () => ok()));
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  });
  afterAll(async () => {
    http.closeAllConnections();
    await new Promise<void>((ok) => http.close(() => ok()));
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  });

  const sizes = () => {
    const s = session as unknown as Record<string, Map<unknown, unknown> & { pendingModes?: Map<unknown, unknown>; conversations?: Map<unknown, unknown> }>;
    const chat = s["chat"] as unknown as { pendingModes: Map<unknown, unknown>; conversations: Map<unknown, unknown> };
    return {
      clients: s["clients"]!.size,
      presence: s["presence"]!.size,
      chatCurrent: s["chatCurrent"]!.size,
      chatConv: s["chatConv"]!.size,
      chatFocusSent: s["chatFocusSent"]!.size,
      conversations: chat.conversations.size,
      pendingModes: chat.pendingModes.size,
    };
  };
  const until = async (ok: () => boolean, ms = 5000) => {
    for (const end = Date.now() + ms; !ok(); await new Promise((r) => setTimeout(r, 20))) if (Date.now() > end) throw new Error(`still kept: ${JSON.stringify(sizes())}`);
  };

  it("a mode set for a chat from the session map is told to that chat's window, and only there (Qixi Q0087)", async () => {
    const [chat, map] = await Promise.all([connectSession(url, ben, WebSocket as never), connectSession(url, ben, WebSocket as never)]);
    const heard: string[] = [];
    chat.on("chat", (e) => e.type === "mode" && heard.push(`chat ${e.mode}`));
    map.on("chat", (e) => e.type === "mode" && heard.push(`map ${e.mode}`));
    const { window } = await chat.call("chat.agent", {});
    await chat.call("chat.agent", { mode: "plan" }); // its own choice: the answer says it, no message
    await map.call("chat.agent", { mode: "manual", window });
    await chat.call("chat.agent", {}); // events come in order: whatever was sent is here now
    await map.call("chat.agent", {});
    expect(heard).toEqual(["chat manual"]);
    chat.close();
    map.close();
    await until(() => sizes().clients === 0);
  });

  it("windows that chose a chat mode and closed leave nothing behind", async () => {
    for (let i = 0; i < 3; i++) {
      const c = await connectSession(url, ben, WebSocket as never);
      const call = c.call as (m: string, p: unknown) => Promise<unknown>;
      await call("chat.agent", { mode: "plan" });
      expect(sizes().pendingModes).toBe(1);
      c.close();
      await until(() => sizes().clients === 0);
    }
    await until(() => Object.values(sizes()).every((n) => n === 0));
  }, 60_000);
});

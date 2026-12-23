/**
 * Old names still work (D0472): a zhinu/v3 client calling `designs.list` and `design.open`, an old
 * method from a v4 client, `hello { design }`, and an old agent tool name and argument through `runTool`
 * (answered with a note naming the new one).
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type Actor, connectSession, PROTOCOL, type SessionClient } from "@zhinu/core";
import { runTool, type ToolContext } from "@zhinu/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-")); // never the real knowledge base (a leaked ZHINU_KB would win over ZHINU_WORKSPACE)
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "test-agent", model: "test-model", provider: "test", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
let c: SessionClient;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  c = await connectSession(url, ben, WebSocket as never);
  close = () => (c.close(), http.close());
});
afterAll(() => close());

/** A bare zhinu/v3 client: hello, then the calls, by their old names. */
async function v3(calls: { method: string; params: unknown }[]): Promise<unknown[]> {
  const ws = new WebSocket(url);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  const all = [{ method: "hello", params: { protocol: "zhinu/v3", actor: ben } }, ...calls];
  const answers = new Map<number, unknown>();
  const done = new Promise<void>((resolve) => ws.addEventListener("message", (e) => {
    const m = JSON.parse(String(e.data)) as { id?: number; result?: unknown; error?: unknown };
    if (m.id !== undefined) answers.set(m.id, m.error ? { error: m.error } : m.result);
    if (answers.size === all.length) resolve();
  }));
  all.forEach((x, i) => ws.send(JSON.stringify({ id: i + 1, ...x })));
  await done;
  ws.close();
  return all.map((_x, i) => answers.get(i + 1));
}

describe("old names (D0472)", () => {
  it("speaks zhinu/v6 (v4's names) and still takes a zhinu/v3 client using design.* names", async () => {
    expect(PROTOCOL).toBe("zhinu/v6"); // v5 (Qixi Q0047) changed only the card's sections, v6 (D0524) whose selection it is; the names are v4's
    const [hello, list, opened] = await v3([{ method: "designs.list", params: {} }, { method: "design.open", params: { id: "fixture/rc_filter" } }]);
    expect(hello).toMatchObject({ connection: expect.any(String) });
    expect((list as { id: string }[]).some((d) => d.id === "fixture/rc_filter")).toBe(true);
    expect(opened).toEqual({ designId: "fixture/rc_filter" });
  });

  it("a zhinu/v3 client still sees \"workspace\" where v4 says \"kb\" (masks' choice, the parts policy's source)", async () => {
    const masks = (await c.call("masks.list", {})).masks;
    expect(masks.length).toBeGreaterThan(0);
    const id = masks[0]!.id;
    const [, set, policy] = await v3([
      { method: "masks.set", params: { id, on: true, scope: "workspace" } },
      { method: "partsPolicy.set", params: { density: "least", note: "D0472 test" } },
    ]);
    if ((policy as { error?: unknown }).error) throw new Error(JSON.stringify(policy));
    expect((set as { masks: { id: string; choice: string }[] }).masks.find((m) => m.id === id)?.choice).toBe("workspace");
    expect((policy as { source: string }).source).toBe("workspace");
    // The same from a v4 client: "kb".
    expect((await c.call("masks.list", {})).masks.find((m) => m.id === id)?.choice).toBe("kb");
    expect((await c.call("partsPolicy.get", {})).source).toBe("kb");
    await c.call("masks.set", { id, on: false, scope: "kb" });
  });

  it("an old method from a v4 client runs as the new one", async () => {
    const a = await c.call("design.open" as never, { id: "fixture/rc_filter" } as never);
    expect(a).toEqual({ designId: "fixture/rc_filter" });
    const b = await c.call("cell.items", {});
    expect(b.design.id).toBe("fixture/rc_filter");
  });

  it("hello takes cell, and design as its old name", async () => {
    for (const join of [{ cell: "fixture/rc_filter" }, { design: "fixture/rc_filter" }]) {
      const s = await connectSession(url, agent, WebSocket as never, 5000, undefined, join);
      expect((await s.call("cell.items", {})).design.id).toBe("fixture/rc_filter");
      s.close();
    }
  });

  it("an old tool name runs the new tool and says so; an old argument name too", async () => {
    const s = await connectSession(url, agent, WebSocket as never, 5000, undefined, { cell: "fixture/rc_filter" });
    const ctx: ToolContext = { call: (m, p) => s.call(m, p), project: async () => undefined };
    const now = await runTool("list_cells", {}, ctx);
    const old = await runTool("list_designs", {}, ctx);
    expect(now.isError).toBe(false);
    expect(old.text).toBe(`(Note: list_designs is now called list_cells; the old name still works for now but will go. Use list_cells.)\n${now.text}`);
    // recent_chats: `design` is now `cell` (its saved chat); an unknown cell is the same error either way.
    const a = await runTool("recent_chats", { cell: "fixture/rc_filter" }, ctx);
    const b = await runTool("recent_chats", { design: "fixture/rc_filter" }, ctx);
    // Since Q0019 (g4) an empty chat's summary is stamped with the time it was read: compare without it.
    const noTime = (t: string) => t.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "<time>");
    expect(noTime(b.text)).toBe(noTime(`(Note: the argument design is now called cell.)\n${a.text}`));
    s.close();
  });
});

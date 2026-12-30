import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { PassThrough } from "node:stream";
import { afterEach, expect, it } from "vitest";
import { events, passOn } from "./mcp.ts";

type Msg = { id?: number; method?: string; result?: unknown; error?: { message: string } };
const closing: (() => void)[] = [];
afterEach(() => closing.splice(0).forEach((f) => f()));

/** A Qixi whose sessions can be forgotten, and what is said to it. */
async function qixi() {
  const heard: { method: string; session: string | undefined; key: string | undefined; body?: Msg }[] = [], streams: ServerResponse[] = [];
  let n = 0;
  const open = new Set<string>();
  const server = createServer(async (req: IncomingMessage, res) => {
    let text = "";
    for await (const d of req) text += d;
    const session = req.headers["mcp-session-id"] as string | undefined, m = text ? (JSON.parse(text) as Msg) : undefined;
    heard.push({ method: req.method!, session, key: req.headers.authorization, ...(m && { body: m }) });
    if (m?.method === "initialize") {
      const id = `s${++n}`;
      open.add(id);
      return void res.writeHead(200, { "content-type": "text/event-stream", "mcp-session-id": id }).end(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18" } })}\n\n`);
    }
    if (!session || !open.has(session)) return void res.writeHead(404).end();
    if (req.method === "GET") return void (streams.push(res), res.writeHead(200, { "content-type": "text/event-stream" }).flushHeaders());
    if (m?.id === undefined) return void res.writeHead(202).end();
    if (m.method === "slow") await new Promise((r) => setTimeout(r, 300));
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: session }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  closing.push(() => (server.closeAllConnections(), server.close()));
  return { heard, streams, forget: () => open.clear(), url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}
function codex(link: () => { mcp: string; key: string } | undefined) {
  const input = new PassThrough(), output = new PassThrough(), got: Msg[] = [];
  output.on("data", (d) => got.push(...String(d).trim().split("\n").map((l) => JSON.parse(l) as Msg)));
  const over = passOn(link as never, input, output, 50);
  const until = async (is: () => boolean) => {
    for (let i = 0; i < 200 && !is(); i++) await new Promise((r) => setTimeout(r, 20));
    expect(is()).toBe(true);
  };
  return { say: (m: object | string) => void input.write(`${typeof m === "string" ? m : JSON.stringify({ jsonrpc: "2.0", ...m })}\n`), got, until, end: () => (input.end(), over) };
}

it("passes on both ways, holds up nobody for a slow call, and ends its session", async () => {
  const q = await qixi(), c = codex(() => ({ mcp: `${q.url}/mcp`, key: "k" }));
  c.say({ id: 0, method: "initialize" });
  c.say({ method: "notifications/initialized" });
  c.say("not json");
  c.say({ id: 1, method: "slow" });
  c.say({ id: 2, method: "quick" });
  await c.until(() => c.got.length === 3 && q.streams.length === 1);
  expect(c.got.map((m) => m.id)).toEqual([0, 2, 1]);
  q.streams[0]!.write(`data: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/tools/list_changed" })}\n\n`);
  await c.until(() => c.got.length === 4);
  await c.end();
  expect(q.heard.at(-1)).toMatchObject({ method: "DELETE", session: "s1" });
  expect(new Set(q.heard.map((h) => h.key))).toEqual(new Set(["Bearer k"]));
});

it("a Qixi that was started again gets a new session, once for all, and Codex doesn't notice", async () => {
  const q = await qixi(), c = codex(() => ({ mcp: `${q.url}/mcp`, key: "k" }));
  c.say({ id: 0, method: "initialize" });
  await c.until(() => c.got.length === 1);
  q.forget();
  c.say({ id: 1, method: "a" });
  c.say({ id: 2, method: "b" });
  await c.until(() => c.got.length === 3);
  expect(c.got.slice(1).map((m) => m.result)).toEqual(["s2", "s2"]);
  expect(q.heard.filter((h) => h.body?.method === "initialize")).toHaveLength(2);
  await c.end();
});

it("says in words when there is no connection, or no Qixi", async () => {
  let link: { mcp: string; key: string } | undefined;
  const c = codex(() => link);
  c.say({ id: 1, method: "tools/list" });
  await c.until(() => c.got.length === 1);
  expect(c.got[0]!.error!.message).toContain("isn't connected");
  link = { mcp: "http://127.0.0.1:1/mcp", key: "k" };
  c.say({ id: 2, method: "tools/list" });
  await c.until(() => c.got.length === 2);
  expect(c.got[1]!.error!.message).toContain("can't be reached");
  await c.end();
});

it("reads events however they are cut", async () => {
  const bytes = Buffer.from(": hello\r\nevent: message\r\ndata: {\"a\":\r\ndata: \"牛\"}\r\n\r\ndata: 2\n\n");
  const cut = async function* () { for (const b of bytes) yield new Uint8Array([b]); };
  const got: string[] = [];
  for await (const e of events(cut())) got.push(e);
  expect(got).toEqual(['{"a":\n"牛"}', "2"]);
});

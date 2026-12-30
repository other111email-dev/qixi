/**
 * Qixi's tools for the Codex that the person opens themself (Qixi Q0330): Codex starts `qixi-connect mcp` and speaks MCP with it over standard
 * input and output; this passes it on to the connected Qixi over HTTPS. So Codex's settings hold a command and no key, and what
 * ends the connection ends this too. Nothing but the stream of MCP goes to standard output.
 *
 * modelcontextprotocol.io/specification/2025-06-18/basic/transports: one JSON-RPC message a line here; there a POST for each,
 * answered by JSON or by server-sent events, `mcp-session-id`, and a GET for what the server says by itself.
 */
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import type { Link } from "./store.ts";

/** One message may hold a picture. Chosen, not measured. */
const MOST = 32 * 1024 * 1024;
type Msg = { id?: string | number | null; method?: string; [k: string]: unknown };

/** The data of each event in a stream. */
export async function* events(body: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  const text = new TextDecoder();
  let rest = "", data: string[] = [];
  for await (const part of body) {
    rest += text.decode(part, { stream: true });
    if (rest.length > MOST) throw new Error("An answer that is too long");
    const lines = rest.split("\n");
    rest = lines.pop()!;
    for (const raw of lines) {
      const l = raw.replace(/\r$/, "");
      if (l.startsWith("data:")) data.push(l.slice(5).replace(/^ /, ""));
      else if (!l && data.length) yield data.join("\n"), (data = []);
    }
  }
}

export async function passOn(link: () => Link | undefined, input: Readable, output: Writable, pace = 5000): Promise<void> {
  let session: string | undefined, version: string | undefined, first: Msg | undefined, listening = false;
  const all = new AbortController();
  const out = (m: unknown) => void output.write(`${JSON.stringify(m)}\n`);
  const sorry = (m: Msg, message: string): void => {
    if (m.id !== undefined && m.method !== undefined) out({ jsonrpc: "2.0", id: m.id, error: { code: -32000, message } });
  };

  const send = (l: Link, method: string, body?: Msg, fresh = false) =>
    fetch(l.mcp, {
      method, redirect: "error", signal: all.signal, ...(body && { body: JSON.stringify(body) }),
      headers: { authorization: `Bearer ${l.key}`, accept: method === "GET" ? "text/event-stream" : "application/json, text/event-stream", ...(body && { "content-type": "application/json" }), ...(session && !fresh && { "mcp-session-id": session }), ...(version && !fresh && { "mcp-protocol-version": version }) },
    });
  /** What came back goes on, whole messages only: a line is one message. */
  async function take(r: Response, of?: Msg, quiet = false) {
    const one = (text: string) => {
      const m = JSON.parse(text) as Msg & { result?: { protocolVersion?: unknown } };
      if (of?.method === "initialize" && m.id === of.id && typeof m.result?.protocolVersion === "string") version = m.result.protocolVersion;
      if (!quiet) out(m);
    };
    if (!r.body) return;
    if (r.headers.get("content-type")?.includes("text/event-stream")) for await (const e of events(r.body)) one(e);
    else {
      const parts: Uint8Array[] = [];
      let size = 0;
      for await (const p of r.body) {
        if ((size += p.length) > MOST) throw new Error("An answer that is too long");
        parts.push(p);
      }
      if (size) one(Buffer.concat(parts).toString("utf8"));
    }
  }
  async function begin(l: Link, m: Msg, quiet = false): Promise<Response> {
    const r = await send(l, "POST", m, true);
    if (r.ok) {
      session = r.headers.get("mcp-session-id") ?? undefined;
      await take(r, m, quiet);
    }
    return r;
  }
  /** A Qixi that was started again knows no session: a new one, once for all who wait for it. */
  let again: Promise<unknown> | undefined;
  const anew = (l: Link, old: string | undefined) => again ?? (session !== old ? Promise.resolve() : (again = begin(l, first!, true).then(() => send(l, "POST", { jsonrpc: "2.0", method: "notifications/initialized" })).then((r) => r.body?.cancel()).finally(() => (again = undefined))));
  async function pass(m: Msg): Promise<void> {
    const l = link();
    if (!l) return sorry(m, "This computer isn't connected to a Qixi any more. Copy a new line in Qixi's chat, or run: qixi-connect remove");
    try {
      let r: Response;
      if (m.method === "initialize") (first = m), (r = await begin(l, m));
      else {
        if (again) await again;
        const mine = session;
        r = await send(l, "POST", m);
        if (r.status === 404 && first) {
          await r.body?.cancel();
          await anew(l, mine);
          r = await send(l, "POST", m);
        }
        if (r.ok) await take(r, m);
      }
      if (r.ok) {
        if (m.method === "notifications/initialized") void listen(l);
        return;
      }
      await r.body?.cancel();
      sorry(m, r.status === 401 || r.status === 403 ? "Qixi doesn't let this computer in any more. Copy a new line in Qixi's chat" : `Qixi said no (${r.status})`);
    } catch {
      if (!all.signal.aborted) sorry(m, "Qixi can't be reached just now");
    }
  }
  /** What Qixi says by itself, such as that its tools are others now. */
  async function listen(l: Link) {
    if (listening) return;
    listening = true;
    while (!all.signal.aborted) {
      try {
        const r = await send(l, "GET");
        if (r.ok) await take(r);
        else {
          await r.body?.cancel();
          if (![404, 429].includes(r.status) && r.status < 500) break;
        }
      } catch {
        /* the line broke: again */
      }
      await new Promise<void>((r) => {
        const t = setTimeout(r, pace);
        all.signal.addEventListener("abort", () => (clearTimeout(t), r()), { once: true });
      });
    }
    listening = false;
  }

  const working = new Set<Promise<void>>();
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    let m: Msg;
    try {
      m = JSON.parse(line) as Msg;
    } catch {
      continue;
    }
    if (!m || typeof m !== "object" || Array.isArray(m)) continue;
    const p = pass(m).finally(() => working.delete(p));
    working.add(p);
    // In their order: the start, and what asks for no answer. A call may take minutes and holds up no other.
    if (m.method === "initialize" || m.id === undefined) await p;
  }
  // Codex has gone: what still runs there is answered to nobody.
  await Promise.race([Promise.allSettled(working), new Promise((r) => setTimeout(r, 2000).unref())]);
  const l = link();
  if (l && session) await fetch(l.mcp, { method: "DELETE", redirect: "error", signal: AbortSignal.timeout(3000), headers: { authorization: `Bearer ${l.key}`, "mcp-session-id": session } }).then((r) => r.body?.cancel(), () => {});
  all.abort();
}

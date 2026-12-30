/**
 * The same tools as the bridge, for a program somewhere else (Q0081): MCP over streamable HTTP, answered by
 * the Qixi server itself at `/mcp`. The gate has said whose key it is; the session holds every call to that person's
 * level. The tools run in the server's process here, so none may start a program or read a file itself (`programs`).
 *
 * One MCP session per client that says initialize; bounded per key, and ended when nobody asked for IDLE_MS.
 */
import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { type Actor, aliasToolCalls, type JoinOptions, type SessionClient } from "@zhinu/core";
import { bridgeActor, ModelState, modelNotReportedNote } from "./actor.ts";
import { FEW_INSTRUCTIONS, fewTools } from "./few-tools.ts";
import { FIRST_ANSWER, MCP_INSTRUCTIONS } from "./instructions.ts";
import { registerSayModel } from "./say-model.ts";
import { afterFeatures, type Bridge, registerTools } from "./tools.ts";

/** Choices, not measurements: a few windows of one Claude Code; a session left over goes within hours. */
const MAX_PER_KEY = 8;
const IDLE_MS = 4 * 3600_000;
const SWEEP_MS = 10 * 60_000;
/** Building the tools for a new session takes tens of ms of everyone's time: how many a key may start in a minute. */
const STARTS_PER_MINUTE = 10;
/** An initialize is under 1 KB; the SDK itself stops at 4 MB. */
const START_BYTES = 64 * 1024;
const CALL_BYTES = 4 * 1024 * 1024;

export interface McpCaller {
  /** The key's id: a session belongs to the key that started it. */
  key: string;
  person: string;
  userAgent: string;
  /** The AI on a person's own computer (Q0270): it is shown a few tools and finds the rest (Q0360). */
  few?: boolean;
}

export interface McpHttpOptions<C extends McpCaller> {
  connect(caller: C, actor: Actor, join?: JoinOptions): Promise<SessionClient>;
}

interface Open {
  key: string;
  transport: StreamableHTTPServerTransport;
  bridge: Bridge;
  at: number;
}

/** The body of a call without a session; undefined: longer than an initialize may be. */
async function readStart(req: IncomingMessage): Promise<string | undefined> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const b of req as AsyncIterable<Buffer>) {
    if ((size += b.length) > START_BYTES) return undefined;
    parts.push(b);
  }
  return Buffer.concat(parts).toString("utf8");
}

export function mcpHttp<C extends McpCaller>(o: McpHttpOptions<C>): { handle(req: IncomingMessage, res: ServerResponse, caller: C): Promise<void>; end(gone: (key: string) => boolean): void; close(): void } {
  const open = new Map<string, Open>();
  const end = (id: string) => {
    const s = open.get(id);
    if (!s) return;
    open.delete(id);
    s.bridge.link.close();
    void s.transport.close().catch(() => undefined);
  };
  const starts = new Map<string, number[]>();
  const refuse = (res: ServerResponse, status: number, code: number, message: string, more: Record<string, string> = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...(status === 413 ? { connection: "close" } : {}), ...more });
    res.end(JSON.stringify({ jsonrpc: "2.0", error: { code, message }, id: null }));
  };
  const sweep = setInterval(() => {
    for (const [key, at] of starts) if (at.every((t) => Date.now() - t > 60_000)) starts.delete(key);
    for (const [id, s] of open) if (Date.now() - s.at > IDLE_MS) end(id);
  }, SWEEP_MS);
  sweep.unref();

  const start = async (caller: C): Promise<StreamableHTTPServerTransport> => {
    const server = new McpServer({ name: "zhinu", version: "0.0.0" }, { instructions: caller.few ? FEW_INSTRUCTIONS : MCP_INSTRUCTIONS });
    const state = new ModelState(undefined), session = randomUUID().slice(0, 8);
    const note = modelNotReportedNote(() => state.current()?.model, () => server.server.getClientVersion(), true);
    let first = true;
    const actor = () => {
      const m = state.current();
      return bridgeActor({ model: m?.model, modelFrom: m?.from, client: server.server.getClientVersion(), onBehalfOf: caller.person, session });
    };
    const bridge = registerTools(server, {
      url: "this Qixi", actor, programs: false, connect: (a, join) => o.connect(caller, a, join), firstCallNote: () => {
        const n = note.take(), lines = [...(first ? [caller.few ? FEW_INSTRUCTIONS : FIRST_ANSWER] : []), ...(n ? [n] : [])];
        first = false;
        return lines;
      },
      // Once the agent has said its model, the next call is recorded with it.
      beforeCall: async () => undefined,
    });
    registerSayModel(server, state, () => caller.person);
    const transport: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (id) => {
        const mine = [...open].filter(([, s]) => s.key === caller.key).sort((a, b) => a[1].at - b[1].at);
        for (const [old] of mine.slice(0, Math.max(0, mine.length - MAX_PER_KEY + 1))) end(old);
        open.set(id, { key: caller.key, transport, bridge, at: Date.now() });
      },
    });
    transport.onclose = () => transport.sessionId && end(transport.sessionId);
    await server.connect(transport as never);
    // The first list, and a call that comes before it, already have the add-ons' tools (as in the stdio bridge, D0155).
    afterFeatures(transport as never, bridge, () => bridge.refresh());
    aliasToolCalls(transport as never);
    if (caller.few) fewTools(transport as never);
    return transport;
  };

  return {
    async handle(req, res, caller) {
      const id = req.headers["mcp-session-id"];
      const s = typeof id === "string" ? open.get(id) : undefined;
      if (typeof id === "string" && (!s || s.key !== caller.key)) {
        // Unknown here (the server restarted): 404 tells the client to start again.
        return refuse(res, 404, -32001, "Session not found");
      }
      if (Number(req.headers["content-length"] ?? 0) > (s ? CALL_BYTES : START_BYTES)) return refuse(res, 413, -32000, "That is too much at once");
      if (s) {
        s.at = Date.now();
        return void (await s.transport.handleRequest(req, res));
      }
      // Without a session there is one thing to say, and nothing is built for anything else.
      if (req.method !== "POST") return refuse(res, 405, -32000, "Say initialize first", { allow: "POST" });
      const body = await readStart(req);
      if (body === undefined) return refuse(res, 413, -32000, "That is too much at once");
      let said: unknown;
      try {
        said = JSON.parse(body);
      } catch {
        return refuse(res, 400, -32700, "That isn't JSON");
      }
      if (Array.isArray(said) || (said as { method?: unknown } | null)?.method !== "initialize") return refuse(res, 400, -32000, "Say initialize first");
      const now = Date.now(), lately = (starts.get(caller.key) ?? []).filter((t) => now - t < 60_000);
      if (lately.length >= STARTS_PER_MINUTE) return refuse(res, 429, -32000, "Too many new sessions with this key: wait a minute", { "retry-after": "60" });
      starts.set(caller.key, [...lately, now]);
      await (await start(caller)).handleRequest(req, res, said);
    },
    end: (gone) => {
      for (const [id, s] of open) if (gone(s.key)) end(id);
    },
    close: () => {
      clearInterval(sweep);
      for (const id of [...open.keys()]) end(id);
    },
  };
}

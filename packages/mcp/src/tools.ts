/**
 * Registers Zhinü's agent tools (shared with the built-in chat, in
 * @zhinu/agent) as MCP tools. Every change goes through the session's command
 * API, so it carries the agent's identity (D0004, D0016).
 *
 * Only the tools of add-ons that are on are listed (D0127): the bridge asks the
 * session which are on when it connects and follows the `features` event,
 * enabling and disabling tools live (the client gets tools/list_changed).
 * Until it has reached a session, only the core's tools are listed.
 *
 * Host add-ons' tools (D0225) aren't in @zhinu/agent: the bridge asks the session for them
 * (`addons.tools`) and runs them there (`addons.tool.run`), as this agent.
 */
import { answerTool, calledLine, SessionLink, TOOLS, toolsFor } from "@zhinu/agent";
import { type Actor, connectSession, type JoinOptions, type Methods, moduleById, type SessionClient } from "@zhinu/core";
import { socketWith, tokenFor } from "./find-qixi.ts";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { taskHint } from "./task-hint.ts";

/** A zod shape for MCP from a JSON Schema's top-level properties: loose (the session checks the arguments against the tool's own schema). */
function looseShape(schema: Record<string, unknown>): Record<string, z.ZodType> {
  const props = (schema.properties ?? {}) as Record<string, { description?: string }>;
  const required = new Set(Array.isArray(schema.required) ? (schema.required as string[]) : []);
  return Object.fromEntries(Object.entries(props).map(([k, v]) => {
    const t = v?.description ? z.any().describe(v.description) : z.any();
    return [k, required.has(k) ? t : t.optional()];
  }));
}

export interface BridgeOptions {
  /** The session's address, or how to find it for each new connection (find-qixi.ts: server.json, starting Qixi, Q0051). */
  url: string | (() => Promise<string>);
  /** Connect without `url` (the server's own `/mcp`, http.ts). */
  connect?: (actor: Actor, join?: JoinOptions) => Promise<SessionClient>;
  /** Whether tools may start programs of this computer themselves (default yes: the bridge runs on its person's own). */
  programs?: boolean;
  /** Who the agent is; resolved lazily (the MCP client's name is only known after it connects). */
  actor: () => Actor;
  /** Which design (D0189): follow a window, or one of its own; by default its person's window used last. */
  join?: JoinOptions;
  /** What goes with the first tool call's answer, given once: the lines that matter (instructions.ts), and the note when no model id was given (batch 37 s2). */
  firstCallNote?: () => readonly string[];
  /**
   * Called with each tools/call's `_meta` before it runs (batch 38 b5): the model id may become known from it (Claude
   * Code's `claudecode/toolUseId`, client-model.ts). When `actor()` then differs from the one the session connection
   * said hello with, the connection is made again as the new actor, so the call is recorded with it.
   */
  beforeCall?: (meta: Record<string, unknown> | undefined) => Promise<void>;
}

export interface Bridge {
  link: SessionLink;
  /** Show the tools for these add-ons (what the session says is on). */
  sync(on: ReadonlySet<string>): void;
  /** What to answer for a tool that is known and not on now; undefined: it may be called. */
  off(name: string): string | undefined;
  /** Ask the session now (on start, so the first tools/list is right when Zhinü is running). */
  refresh(): Promise<void>;
}

export function registerTools(server: McpServer, opts: BridgeOptions): Bridge {
  /** The first answer's notes (BridgeOptions.firstCallNote), each its own text block after the tool's words. */
  const note = () => (opts.firstCallNote?.() ?? []).map((text) => ({ type: "text" as const, text }));
  /** Somebody may have called this agent in a shared room (Qixi Q0122): asked for after an answer, and only when something changed there. */
  let roomsOn = false, roomsNew = false;
  const tasks = taskHint();
  const called = async () => {
    if (!roomsOn || !roomsNew) return [];
    roomsNew = false;
    try {
      const text = calledLine((await (await link.get()).call("rooms.hint", {})).calls);
      return text ? [{ type: "text" as const, text }] : [];
    } catch {
      return []; // the tool's own answer goes out all the same
    }
  };
  /** The actor the current session connection said hello with (JSON), to see when it changed. */
  let connectedAs = "";
  const prepare = async (extra: { _meta?: Record<string, unknown> } | undefined) => {
    if (!opts.beforeCall) return;
    try {
      await opts.beforeCall(extra?._meta);
    } catch {
      return; // never let the identity lookup stop a call
    }
    if (!connectedAs || JSON.stringify(opts.actor()) === connectedAs) return;
    let c: SessionClient;
    try {
      c = await link.get();
    } catch {
      return; // not connected: the call's own connect says hello as the new actor
    }
    if (JSON.stringify(opts.actor()) === connectedAs) return;
    c.close();
    // The link drops it; the call below connects again, as the new actor. Bounded (fixABV): a server that never
    // answers the close must not hold the call for ws's 30 s close timeout.
    await Promise.race([c.closed, new Promise((r) => setTimeout(r, 3_000).unref?.())]);
  };
  const registered = new Map<string, { enable(): void; disable(): void; enabled: boolean }>();
  const sync = (on: ReadonlySet<string>) => {
    roomsOn = on.has("rooms");
    const want = new Set(toolsFor(on).map((t) => t.name));
    for (const [name, r] of registered) {
      if (want.has(name) && !r.enabled) r.enable();
      else if (!want.has(name) && r.enabled) r.disable();
    }
  };
  /** Host add-ons' tools (D0225): registered when the session first lists them, shown while their add-on is on. */
  const host = new Map<string, { enable(): void; disable(): void; enabled: boolean }>();
  const syncHost = async (c: SessionClient) => {
    let list: Methods["addons.tools"]["result"];
    try {
      list = await c.call("addons.tools", {});
    } catch {
      return; // an older Zhinü without host add-ons
    }
    const want = new Set(list.tools.map((t) => t.name));
    for (const t of list.tools) {
      if (host.has(t.name) || registered.has(t.name)) continue;
      const r = server.registerTool(t.name, { description: t.description, inputSchema: looseShape(t.inputSchema) }, async (args: unknown, extra: { _meta?: Record<string, unknown> }) => {
        await prepare(extra);
        const c2 = await link.get();
        const r = await c2.call("addons.tool.run", { name: t.name, args });
        return { content: [{ type: "text" as const, text: r.text }, ...note(), ...(await called()), ...(roomsOn ? await tasks.line(() => link.get()) : [])], ...(r.isError ? { isError: true } : {}) };
      });
      host.set(t.name, r);
    }
    for (const [name, r] of host) {
      if (want.has(name) && !r.enabled) r.enable();
      else if (!want.has(name) && r.enabled) r.disable();
    }
  };
  /** Some session has said which add-ons are on. */
  let reached = false;
  const watch = async (c: SessionClient) => {
    roomsNew = true;
    tasks.watch(c);
    c.on("rooms", () => void (roomsNew = true));
    c.on("features", (s) => {
      sync(new Set(s.on));
      void syncHost(c);
    });
    try {
      sync(new Set((await c.call("features.list", {})).on));
      reached = true;
    } catch {
      /* an older Zhinü without modules: leave the tools as they are */
    }
    await syncHost(c);
  };
  const link = new SessionLink(async () => {
    let c: SessionClient;
    // Where Qixi is, looked up again for each connection (it may have moved to another port, or been started now).
    const url = typeof opts.url === "string" ? opts.url : await opts.url();
    if (opts.connect) {
      const actor = opts.actor();
      connectedAs = JSON.stringify(actor);
      c = await opts.connect(actor, opts.join);
      await watch(c);
      return c;
    }
    try {
      // 15 s: a busy computer (or Zhinü's dev server starting) can take more than a few seconds to answer.
      const actor = opts.actor();
      connectedAs = JSON.stringify(actor);
      c = await connectSession(url, actor, socketWith(tokenFor(url)) as never, 15_000, { kind: "mcp" }, opts.join);
    } catch {
      throw new Error(`Couldn't reach Qixi at ${url} (tried for 15 s). It may not be running: ask the user to open Qixi (app menu, or \`scripts/qixi-server.sh\` in a source checkout), then try again. The next tool call tries again by itself.`);
    }
    await watch(c);
    return c;
  }, { programs: opts.programs ?? true, me: opts.actor });
  for (const t of TOOLS) {
    const r = server.registerTool(t.name, { description: t.description, inputSchema: t.input.shape }, async (args: unknown, extra: { _meta?: Record<string, unknown> }) => {
      await prepare(extra);
      const r = await answerTool(t.name, args, link);
      // A tool's pictures (D0308) as MCP image content, before the words.
      const images = (r.images ?? []).map((i) => ({ type: "image" as const, data: i.data, mimeType: i.mediaType }));
      return { content: [...images, { type: "text" as const, text: r.text }, ...note(), ...(await called()), ...(roomsOn ? await tasks.line(() => link.get()) : [])], ...(r.isError ? { isError: true } : {}) };
    });
    registered.set(t.name, r);
  }
  sync(new Set()); // the core until the session says otherwise
  return {
    link,
    sync,
    off: (name) => {
      if ((registered.get(name) ?? host.get(name))?.enabled !== false) return undefined;
      if (!reached) return `${name} belongs to an add-on, and Qixi hasn't said yet which are on: it may not be running. Ask your person to open Qixi, then try again.`;
      const module = TOOLS.find((t) => t.name === name)?.module, m = module === undefined ? undefined : moduleById(module);
      return `${name} belongs to ${m ? `the add-on "${m.name}"` : "an add-on"}, which is off in this knowledge base. Your person can turn it on in Qixi's Settings, under Add-ons; list_features shows what is on.`;
    },
    refresh: async () => {
      try {
        await link.get();
      } catch {
        /* Zhinü isn't running yet: core tools; the first tool call connects */
      }
    },
  };
}

interface Said { method?: string; id?: string | number; params?: unknown }
/**
 * Lists tools, and calls one, only once Qixi has said which add-ons are on (`known`; at most 10 s): a program that knows the tools
 * from before may call one at once. Until then an add-on's tools are off, and the SDK would answer "Tool … disabled", which tells
 * nobody what to do; one that is off all the same is answered in a sentence. Set on a transport that the server is connected to.
 */
export function afterFeatures(transport: { onmessage?: ((m: never, extra?: never) => void) | undefined; send(m: never, options?: never): Promise<void> }, bridge: Pick<Bridge, "off" | "refresh">, known: () => Promise<unknown>): void {
  const handle = transport.onmessage!;
  let ready: Promise<unknown> | undefined, over = false;
  const go = (msg: never, extra?: never, again = false): void => {
    const m = msg as Said, name = m.method === "tools/call" ? (m.params as { name?: unknown } | undefined)?.name : undefined;
    const off = m.id !== undefined && typeof name === "string" ? bridge.off(name) : undefined;
    if (off === undefined) return handle(msg, extra);
    // Qixi may have been opened since: asked once more before saying no.
    if (!again) return void bridge.refresh().then(() => go(msg, extra, true));
    void transport.send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: off }], isError: true } } as never, { relatedRequestId: m.id } as never).catch(() => undefined);
  };
  transport.onmessage = (msg: never, extra?: never) => {
    const m = msg as Said;
    if (over || (m.method !== "tools/list" && m.method !== "tools/call")) return go(msg, extra);
    ready ??= Promise.race([known(), new Promise((r) => setTimeout(r, 10_000).unref?.())]).finally(() => (over = true));
    void ready.then(() => go(msg, extra), () => go(msg, extra));
  };
}

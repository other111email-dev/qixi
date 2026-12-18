/**
 * Niulang as an add-on of Zhinü's session (Zhinü D0224 §1–2, D0225; Niulang D0017). Niulang's Vite config
 * (or any host) passes `niulangAddon()` to `attachSession(http, roots, { addons })`; Zhinü's packages never
 * import this (Niulang D0002: Niulang is the client).
 *
 *  - Methods: each D0008 command as `niulang.<name>` over the session's workspace (a knowledge base), with
 *    the same handlers as Niulang's HTTP server, CLI and MCP server (`makeHandlers`). `by` comes from the
 *    caller's actor (`hello`), never from the params (Zhinü D0016).
 *  - Tools: `NIULANG_TOOLS` (shared with `mcp.ts`), each calling its `niulang.*` method through the session,
 *    so the session's gating and the caller's provenance apply.
 *  - A prompt section for the chat agent while the add-on is on.
 */
import type { Server } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createReadStream, statSync } from "node:fs";
import { featuresOn, legacyCellFields, type Method, MODULES as NIULANG_MODULES, NIULANG_SESSION_API_VERSION, NIULANG_SESSION_METHODS, type NiulangView } from "@niulang/core";
import type { ToolDef } from "@zhinu/agent";
import { type Actor, DEFAULT_ROLE, type ModuleManifest, refusalMessage, roleAllows } from "@zhinu/core";
import type { AddonHost, HostAddon, HostAddonHandler, HostOptions } from "@zhinu/server";
import { z } from "zod";
import { type Handlers, makeHandlers } from "./handlers.ts";
import { kbFile } from "./server.ts";
import { NIULANG_INSTRUCTIONS, NIULANG_TOOLS } from "./tools.ts";

export const NIULANG_ADDON_ID = "niulang";

/**
 * Niulang's own add-ons inside Zhinü's session (Niulang D0048, Zhinü D0297): each one with something built
 * (Niulang D0006 §3; today `zhinu-link`) is an add-on of the session too, id `niulang-<id>` (so it can't collide
 * with Zhinü's), depending on `niulang`, owning its `niulang.*` methods and tools. So the workspace's one
 * `_kb/features.json` turns both tools' add-ons on and off, `all` (and `zhinu features on all`) covers later
 * ones of both, and a source checkout has every one on (Zhinü D0138). The planned ones with nothing built
 * stay out of the registry (Settings lists them as planned).
 */
export const niulangAddonId = (id: string) => `${NIULANG_ADDON_ID}-${id}`;
const BUILT_ADDONS = NIULANG_MODULES.filter((m) => !m.core && m.methods.length > 0);
/** Planned Niulang add-ons with nothing built yet (listed, nothing to turn on). */
export const NIULANG_PLANNED_ADDONS = NIULANG_MODULES.filter((m) => !m.core && m.methods.length === 0).map((m) => ({ id: m.id, name: m.title }));
const subMethods = new Set(BUILT_ADDONS.flatMap((m) => m.methods.map((x) => `niulang.${x}`)));

export const NIULANG_SUB_MANIFESTS: ModuleManifest[] = BUILT_ADDONS.map((m) => ({
  id: niulangAddonId(m.id),
  name: m.title,
  description: `Niulang: ${m.why}. Its commands: ${m.methods.join(", ")}.`,
  depends: [NIULANG_ADDON_ID],
  decisions: ["Niulang D0006", "Niulang D0048"],
  why: `A Niulang add-on (${m.id}); its data stays when it is off.`,
  methods: m.methods.map((x) => `niulang.${x}`),
  events: [],
  cli: [],
  panels: [],
  knowledge: { kinds: [], paths: [] },
  app: "niulang",
}));

/** The session add-on a Niulang command belongs to: its own add-on's, else `niulang`. */
export const sessionAddonOf = (method: string): string => NIULANG_SUB_MANIFESTS.find((m) => m.methods.includes(method))?.id ?? NIULANG_ADDON_ID;

export const NIULANG_ADDON_MANIFEST: ModuleManifest = {
  id: NIULANG_ADDON_ID,
  name: "Niulang (mechanical)",
  description: `牛郎 Niulang's cells in the knowledge base: boards, enclosures and assemblies from STEP, parts padded from sketches, named references, interfaces, the fit check and "what's on the other side" (session API v${NIULANG_SESSION_API_VERSION}).`,
  depends: [],
  decisions: ["0224", "0225", "Niulang D0008", "Niulang D0017", "Niulang D0023", "Niulang D0029", "Niulang D0039"],
  why: "Mechanical CAD is a separate tool (Niulang); only a host that passes it in (Niulang's app) has it.",
  methods: NIULANG_SESSION_METHODS.filter((x) => !subMethods.has(x)),
  events: [],
  cli: [],
  panels: [],
  knowledge: { kinds: ["cell", "item", "body", "named-ref", "interface", "assembly", "mate"], paths: ["projects/*/*/views/3d/", "projects/*/*/views/assembly/", "projects/*/*/views/layout/derived/", "libraries/*/*/views/3d/"] },
  app: "niulang",
};

/** What the chat agent is told while the add-on is on. */
export const NIULANG_PROMPT = `You are also helping with mechanical cells (牛郎 Niulang): enclosures, the boards in them, and whether they fit. ${NIULANG_INSTRUCTIONS} niulang_cells lists the cells (parts, boards, assemblies); niulang_show on a board cell counts its holes by kind and size (mounting, plated pad, non-plated, via) and gives its outline and tallest parts, read from its KiCad board. There may be no schematic open, and the person may not use Zhinü at all: that's normal here. For a question about a Niulang item (its holes, size, parts, fit), use the niulang_* tools, never Zhinü's schematic tools (get_layout, list_cells, open_cell), and don't ask for a cell to be opened in Zhinü.`;

/** The writer a session caller is (Zhinü D0016): a person by their handle, an agent by its model, for its person. */
const byOf = (a: Actor) => (a.kind === "human" ? a.id : a.model);

/** What each person has open in Niulang's app (Niulang D0027): the context line their chat agent gets, by handle. */
export type NiulangViews = Map<string, string>;

/**
 * The same per window (connection, Zhinü D0290): the context line for that window's own chat, and a few words for
 * the person's other chats ("assembly … open"). A person may have Niulang in one window and Zhinü in another.
 */
export type NiulangWindows = Map<string, { person: string; context: string; what: string; item?: { id: string; title: string; dir: string } }>;

const kindWord = (k: string) => (k === "board" ? "board" : k === "mechanical" ? "mechanical part" : k);

/** A few words for what a view shows, for the person's other chat windows (Zhinü D0290). */
export async function viewWhat(h: Pick<Handlers, "items.list">, view: NiulangView): Promise<string | undefined> {
  if (!view.item) return undefined;
  const row = (await h["items.list"]({})).find((r) => r.id === view.item);
  if (!row) return undefined;
  const sel = view.selection?.filter((x) => x.trim()) ?? [];
  return `${kindWord(row.cellKind)} ${row.title} (\`${row.id}\`)${sel.length ? `, ${sel.join(", ")} selected` : ""}`;
}

/**
 * With no board open (a mechanical part, an assembly without one), "the board" / "the pcb" is a board item in the
 * knowledge base (Niulang D0084, batch 15 item 16: on Cube pyramid the agent asked for a Zhinü design and went
 * looking for .kicad_pcb files): name them, so the agent answers about one and asks whether another was meant.
 */
function otherBoards(rows: { id: string; title: string; cellKind: string }[]): string {
  const b = rows.filter((r) => r.cellKind === "board");
  if (!b.length) return "There is no board cell in the knowledge base, so \"the board\" or \"the pcb\" has nothing to answer from: say so.";
  const list = b.map((r) => `${r.title} (\`${r.id}\`)`).join(", ");
  return `No board is open. If they ask about "the board" or "the pcb", they mean a board cell in the knowledge base: ${list}. Answer from niulang_show on ${b.length === 1 ? "it" : "the one that fits the question"} (its holes counted by kind and size, its outline, tallest parts), name the board in the answer and ask whether they meant another board; don't look for .kicad_pcb files yourself.`;
}

/**
 * The chat's context line for what is open in Niulang (Niulang D0027): the item or assembly with its parts, the
 * selection, and that no Zhinü design is needed (batch 11 item 7: the agent asked Ben to open one in Zhinü).
 */
export async function viewContext(h: Pick<Handlers, "items.list" | "assembly.get">, view: NiulangView): Promise<string | undefined> {
  if (!view.item) return undefined;
  const rows = await h["items.list"]({});
  const row = rows.find((r) => r.id === view.item);
  if (!row) throw new Error(`no cell "${view.item}" (cells: ${rows.map((r) => r.id).join(", ") || "none"})`);
  let what = `${row.title} (\`${row.id}\`, ${kindWord(row.cellKind)})`;
  let boards = row.cellKind === "board" ? [row.id] : [];
  if (row.cellKind === "assembly") {
    const a = await h["assembly.get"]({ item: row.id });
    const parts = a.instances.map((i) => `${kindWord(i.view.item.cellKind)} \`${i.view.item.id}\` (${i.view.item.title})`);
    what = `${row.title} (\`${row.id}\`, an assembly of ${parts.join(" and ")})`;
    boards = a.instances.filter((i) => i.view.item.cellKind === "board").map((i) => i.view.item.id);
  }
  const sel = view.selection?.filter((x) => x.trim()).length ? ` Selected: ${view.selection.filter((x) => x.trim()).join(", ")}.` : "";
  const tail = "not Zhinü's schematic tools (get_layout, list_cells, open_cell), and don't ask them to open anything in Zhinü.";
  if (!boards.length) return `Open in Niulang, the person's 3D view: ${what}.${sel} This is what "the part", "the enclosure" or "this" means in their questions. ${otherBoards(rows)} No Zhinü cell is open and none is needed: answer with the niulang_* tools, ${tail}`;
  const show = ` (niulang_show ${boards.map((b) => `\`${b}\``).join(", ")} gives the board's holes counted by kind and size, its outline and tallest parts)`;
  return `Open in Niulang, the person's 3D view: ${what}.${sel} This is what "the board", "the pcb", "the enclosure" or "this" means in their questions. No Zhinü cell is open and none is needed: answer with the niulang_* tools${show}, ${tail}`;
}

/** Niulang's add-ons as the session has them on now (Niulang D0048): `zhinu-link` is on when `niulang-zhinu-link` is. */
export const liveFeatures = (host: { on(): ReadonlySet<string> }): Pick<ReadonlySet<string>, "has"> => ({ has: (id: string) => host.on().has(niulangAddonId(id)) });

export function niulangHandlers(workspace: string, features: Pick<ReadonlySet<string>, "has"> = featuresOn(process.env.NIULANG_FEATURES), views: NiulangViews = new Map(), windows: NiulangWindows = new Map(), editCell?: AddonHost["editCell"]): Record<string, HostAddonHandler> {
  // One handler set per kind of writer (makeHandlers takes it at construction; building one is cheap).
  const sets = new Map<string, Handlers>();
  // An agent's set also carries its person's "Agent changes" mode (Zhinü D0380), read from the session on each call.
  const forActor = (a: Actor, agentEdits: "propose" | "direct" = "direct"): Handlers => {
    const key = a.kind === "human" ? "human" : `agent:${a.onBehalfOf ?? ""}:${agentEdits}:${a.provider}`;
    let h = sets.get(key);
    if (!h) {
      h = makeHandlers(workspace, { features, writerKind: a.kind === "human" ? "human" : "agent", agentEdits, ...(a.kind === "agent" && a.onBehalfOf ? { onBehalfOf: a.onBehalfOf } : {}), ...(a.kind === "agent" ? { provider: a.provider } : {}), ...(editCell ? { editCell } : {}) });
      sets.set(key, h);
    }
    return h;
  };
  const out: Record<string, HostAddonHandler> = {};
  // The app says what is open (D0027); kept per person, for their chat agent's context.
  out["niulang.view.set"] = (async (params: NiulangView | undefined, ctx) => {
    if (ctx.actor.kind !== "human") throw new Error("niulang.view.set is for Niulang's app: it says what the person has open");
    const context = await viewContext(forActor(ctx.actor), params ?? {});
    if (context) views.set(ctx.actor.id, context);
    else views.delete(ctx.actor.id);
    const what = context ? await viewWhat(forActor(ctx.actor), params ?? {}) : undefined;
    // The item's folder too: the window's chat is kept with it (Zhinü D0316, Niulang D0058).
    const row = context && params?.item ? (await forActor(ctx.actor)["items.list"]({})).find((r) => r.id === params.item) : undefined;
    if (context && what) windows.set(ctx.connection, { person: ctx.actor.id, context, what, ...(row ? { item: { id: row.id, title: row.title, dir: row.dir } } : {}) });
    else windows.delete(ctx.connection);
    return context ? { context } : {};
  }) as HostAddonHandler;
  for (const name of NIULANG_SESSION_METHODS) {
    if (name === "niulang.view.set") continue;
    const m = name.slice("niulang.".length) as Method;
    out[name] = (async (params: Record<string, unknown> | undefined, ctx) => {
      // Who wrote it is the caller (from hello), whatever `by` a client sends.
      const { by: _ignored, ...rest } = params ?? {};
      // route.get reads only, except its `sweep`: that runs the engine and writes the STEP, so it needs what writing a
      // route does (edit_design, Zhinü D0069; batch 33 review fix 2). The session checks methods; this checks the flag.
      if (m === "route.get" && rest.sweep) {
        const role = ctx.actor.role ?? DEFAULT_ROLE;
        if (!roleAllows(role, "edit_design")) throw new Error(refusalMessage(role, "niulang.route.get with sweep", "edit_design"));
      }
      // The old cell field names beside the new ones for one version (session API 34, D0467).
      return legacyCellFields(m, await (forActor(ctx.actor, ctx.agentEdits)[m] as (p: unknown) => Promise<unknown>)({ ...rest, by: byOf(ctx.actor) }));
    }) as HostAddonHandler;
  }
  return out;
}

/** Niulang's tools as Zhinü agent tools: each runs its `niulang.*` method through the session as the caller. */
export const NIULANG_AGENT_TOOLS: ToolDef[] = NIULANG_TOOLS.flatMap((t) =>
  t.method
    ? [{
        name: t.name,
        description: t.description,
        // With its add-on (niulang-zhinu-link for the fit tools, Niulang D0048), else Niulang's.
        module: sessionAddonOf(`niulang.${t.method}`),
        input: z.object(t.input) as unknown as ToolDef["input"],
        run: ((args: Record<string, unknown>, ctx) => t.run(args, (m, p) => ctx.call(`niulang.${m}` as never, p as never) as never)) as ToolDef["run"],
      }]
    : [],
);

/**
 * Start the engine when the session starts (Niulang D0113), not on the first build: loading OCCT's WebAssembly
 * takes a second or two, which the first pad after a server start used to wait for. Its ready line says how long
 * ("loaded in N ms", the session map). Not in tests (each test starts the engine it needs and closes it), nor
 * with NIULANG_ENGINE_WARM=0; a failure here is the first build's to report.
 */
function warmEngine(host?: { on(): ReadonlySet<string> }) {
  if (process.env.VITEST || process.env.NIULANG_ENGINE_WARM === "0") return;
  // After the session is built: its add-on list isn't there while it builds the handlers.
  setTimeout(() => {
    try {
      if (host && !host.on().has(NIULANG_ADDON_ID)) return;
    } catch {
      return;
    }
    void import("@niulang/engine").then((m) => m.serverEngine().call("info", {}, { label: "engine: warm start" })).catch(() => undefined);
  }, 0).unref?.();
}

export function niulangAddon(): HostAddon {
  const views: NiulangViews = new Map();
  const windows: NiulangWindows = new Map();
  return {
    manifest: NIULANG_ADDON_MANIFEST,
    addons: NIULANG_SUB_MANIFESTS,
    // Inside the session, Niulang's add-ons are the workspace's (Niulang D0048); a host without that passes none.
    handlers: (workspace, host) => {
      warmEngine(host);
      return niulangHandlers(workspace, host ? liveFeatures(host) : undefined, views, windows, host?.editCell ? (d, c, a, w) => host.editCell!(d, c, a, w) : undefined);
    },
    tools: NIULANG_AGENT_TOOLS,
    prompt: NIULANG_PROMPT,
    // The view goes to the chat of the window that shows it (Zhinü D0290); the person's other windows (a Zhinü one)
    // see it as a line in their list instead of being told "no Zhinü design is open". With no window known: by person.
    context: (person, window) => {
      if (!window) return views.get(person);
      const own = windows.get(window);
      if (own) return own.context;
      return [...windows.values()].some((w) => w.person === person) ? undefined : views.get(person);
    },
    window: (connection) => windows.get(connection)?.what,
    // A Niulang window's chat goes with its open item (Zhinü D0316, Niulang D0058: "it'd be weird for demo cube to be
    // in test led's chat"); nothing open: the knowledge base's chat. The folder named is the cell's old chat folder
    // (`<cell>/mechanical/chat`), never written: the server takes the cell from it (two folders up) and keeps its
    // chats in the knowledge base's chat/ (D0468). Kept as it is while the server reads it that way.
    chatHome: (connection) => {
      const it = windows.get(connection)?.item;
      return it ? { dir: `${it.dir.replace(/\/+$/, "")}/mechanical/chat`, id: it.id, label: it.title } : undefined;
    },
    closed: (connection) => void windows.delete(connection),
    // Naming refs and keeping interfaces change the knowledge base's mechanical records (Zhinü D0069).
    capabilities: { "niulang.ref.name": "edit_design", "niulang.ref.rename": "edit_design", "niulang.interface.add": "edit_design", "niulang.pad": "edit_design", "niulang.mate.add": "edit_design", "niulang.mate.edit": "edit_design", "niulang.mate.decide": "edit_design", "niulang.mate.remove": "edit_design", ...Object.fromEntries(["feature.add", "feature.edit", "feature.rename", "feature.suppress", "feature.delete", "feature.move", "body.rollback", "feature.decide", "body.recompute", "body.import", "step.import", "direct", "assembly.create", "assembly.add", "assembly.remove", "assembly.supplied", "intent.add", "library.place", "library.add", "colour.set", "route.set", "route.remove", "route.decide", "route.length", "route.lengthDecide"].map((m) => [`niulang.${m}`, "edit_design"])) },
  };
}

// ── For Niulang's Vite config (round 2 wires it, docs/batch-9.md item 6) ────────────────────────────────

/** What this needs of a Vite dev server (structural, so this package doesn't depend on Vite). */
interface DevServerLike {
  httpServer: Server | null;
  middlewares: { use(fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void): void };
}

/**
 * A Vite plugin that serves Zhinü's session at /rpc (WebSocket) with the Niulang add-on, over `workspace`
 * (default $ZHINU_KB, else $NIULANG_KB), and the knowledge base's files at /kb-file/<path> (STEP for
 * the viewer), and Zhinü's /api/* (who is at this computer, for the app's `hello`). One process: the app and
 * the session (docs/batch-9.md item 3).
 */
export function niulangSessionPlugin(opts: { workspace?: string; host?: Omit<HostOptions, "addons" | "workspace"> } = {}) {
  return {
    name: "niulang-session",
    async configureServer(server: DevServerLike) {
      const workspace = opts.workspace ?? (process.env.ZHINU_KB || process.env.ZHINU_WORKSPACE) ?? process.env.NIULANG_KB;
      if (!workspace) throw new Error("Set ZHINU_KB (or NIULANG_KB) to the knowledge base Niulang opens");
      // Loaded here, not at the top, so importing this module for its types or handlers doesn't start Zhinü's server code.
      const { attachSession, handleApi } = await import("@zhinu/server");
      // In middleware mode (no HTTP server of its own) a host owns the session: the Qixi server (Zhinü D0251),
      // which serves Zhinü and Niulang over one /rpc. Then this only serves /kb-file and /api.
      if (server.httpServer) attachSession(server.httpServer, {}, { ...opts.host, workspace, addons: [niulangAddon()] });
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url ?? "/", "http://localhost");
        // Zhinü's small HTTP API (this computer only): /api/whoami is who the app connects as (Niulang D0018).
        if (url.pathname.startsWith("/api/") && handleApi({}, req, res)) return;
        if (!url.pathname.startsWith("/kb-file/")) return next();
        const abs = kbFile(workspace, url.pathname.slice("/kb-file/".length));
        if (!abs) {
          res.writeHead(404, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: { message: "no such file in the knowledge base" } }));
        }
        res.writeHead(200, { "content-type": "application/octet-stream", "content-length": statSync(abs).size, "cache-control": "no-cache" });
        createReadStream(abs).pipe(res);
      });
    },
  };
}

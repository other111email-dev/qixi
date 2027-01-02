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
import { asDoer } from "./undo.ts";
import type { Server } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { type Engine, featuresOn, legacyCellFields, type Method, type Methods, MODULES as NIULANG_MODULES, NIULANG_SESSION_API_VERSION, NIULANG_SESSION_METHODS, type NiulangView } from "@niulang/core";
import type { ToolDef } from "@zhinu/agent";
import { type AccessLevel, type Actor, DEFAULT_ROLE, type ModuleManifest, refusalMessage, roleAllows } from "@zhinu/core";
import type { AddonHost, ArmsAddon, HostAddon, HostAddonHandler, HostOptions } from "@zhinu/server";
import { z } from "zod";
import { type Handlers, makeHandlers, servoArmsOf } from "./handlers.ts";
import { heatAt, heatPlaces, heatSetups } from "./heat-at.ts";
import { NIULANG_READS, NIULANG_WRITERS, writes } from "./kept.ts";
import { MAIN_STATE_READS, MAIN_THREAD_READS, NiulangReadWorker, offThread, readWorkerOn } from "./read-off-thread.ts";
import type { ReadOpts } from "./read-worker.ts";
import { InUse } from "./in-use.ts";
import { kbFile, sendKbFile } from "./server.ts";
import { calculating } from "./strength.ts";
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
export const NIULANG_PROMPT = `You are also helping with mechanical cells (牛郎 Niulang): enclosures, the boards in them, and whether they fit. ${NIULANG_INSTRUCTIONS} niulang_cells lists the cells (parts, boards, assemblies); niulang_show on a board cell counts its holes by kind and size (mounting, plated pad, non-plated, via) and gives its outline and tallest parts, read from its KiCad board. There may be no schematic open, and the person may not use Zhinü at all: that's normal here. For a question about a Niulang item (its holes, size, parts, fit), use the niulang_* tools, never Zhinü's schematic tools (get_layout, list_cells, open_cell), and don't ask for a cell to be opened in Zhinü. A new part you make opens in the person's 3D window by itself, and the tool's answer says so; to show one that is there already, use open_tab with tab "3d" and its cell id.`;

/** The writer a session caller is (Zhinü D0016): a person by their handle, an agent by its model, for its person. */
const byOf = (a: Actor) => (a.kind === "human" ? a.id : a.model);

/** Who holds the wheel (Niulang 0270): a person, in whichever window, or one of their agents; two people's agents of one model are two. */
const DRIVES = new Set(["motion.drive", "motion.steer"]);
const driverOf = ({ actor: a, whose, connection }: Pick<Parameters<HostAddonHandler>[1], "actor" | "whose" | "connection">) => ({ id: whose ?? connection, name: a.kind === "human" ? a.id : a.onBehalfOf ? `${a.model} for ${a.onBehalfOf}` : a.model });
/** What each person has open in Niulang's app (Niulang D0027): the context line their chat agent gets, by handle. */
export type NiulangViews = Map<string, string>;

/**
 * The same per window (connection, Zhinü D0290): the context line for that window's own chat, and a few words for
 * the person's other chats ("assembly … open"). A person may have Niulang in one window and Zhinü in another.
 */
export type NiulangWindows = Map<string, { person: string; context: string; what: string; item?: { id: string; title: string; dir: string }; /** The cell a 3D window among Zhinü's windows shows: its chat isn't moved to it (Qixi Q0089). */ shows?: string }>;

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

/** The line for a 3D window among Zhinü's windows (Qixi Q0089): the page's own cell is open too, and said by Zhinü's own context. */
function besideContext(what: string, sel: string, boards: readonly string[]): string {
  const show = boards.length ? ` niulang_show ${boards.map((b) => `\`${b}\``).join(", ")} gives the board's holes counted by kind and size, its outline and tallest parts.` : "";
  return `The person also has a 3D window open beside their other windows; it shows: ${what}.${sel} "This part", "this face", "the enclosure" or "the 3D" in their questions means what that window shows; its shape, features, sketches, mates and fit are read and changed with the niulang_* tools.${show} Zhinü's open cell and its tools are there too: for its circuit and layout use those.`;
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
  if (!boards.length && !view.beside) return `Open in Niulang, the person's 3D view: ${what}.${sel} This is what "the part", "the enclosure" or "this" means in their questions. ${otherBoards(rows)} No Zhinü cell is open and none is needed: answer with the niulang_* tools, ${tail}`;
  if (view.beside) return besideContext(what, sel, boards);
  const show = ` (niulang_show ${boards.map((b) => `\`${b}\``).join(", ")} gives the board's holes counted by kind and size, its outline and tallest parts)`;
  return `Open in Niulang, the person's 3D view: ${what}.${sel} This is what "the board", "the pcb", "the enclosure" or "this" means in their questions. No Zhinü cell is open and none is needed: answer with the niulang_* tools${show}, ${tail}`;
}

/** Niulang's add-ons as the session has them on now (Niulang D0048): `zhinu-link` is on when `niulang-zhinu-link` is. */
export const liveFeatures = (host: { on(): ReadonlySet<string> }): Pick<ReadonlySet<string>, "has"> => ({ has: (id: string) => host.on().has(niulangAddonId(id)) });

export function niulangHandlers(workspace: string, features: Pick<ReadonlySet<string>, "has"> = featuresOn(process.env.NIULANG_FEATURES), views: NiulangViews = new Map(), windows: NiulangWindows = new Map(), editCell?: AddonHost["editCell"], reads?: NiulangReadWorker, play?: AddonHost["play"]): Record<string, HostAddonHandler> {
  // One handler set per kind of writer (makeHandlers takes it at construction; building one is cheap).
  const sets = new Map<string, Handlers>();
  // An agent's set also carries its person's "Agent changes" mode (Zhinü D0380), read from the session on each call.
  // Its records keep a writer's provider as text: who asked for it in a shared room stands there (Q0572).
  const from = (a: Actor & { kind: "agent" }) => (a.askedBy ? `${a.provider}, asked by ${a.askedBy.name}` : a.provider);
  const keyOf = (a: Actor, agentEdits: "propose" | "direct") => (a.kind === "human" ? "human" : `agent:${a.onBehalfOf ?? ""}:${agentEdits}:${from(a)}`);
  const optsOf = (a: Actor, agentEdits: "propose" | "direct"): ReadOpts => ({ writerKind: a.kind === "human" ? "human" : "agent", agentEdits, ...(a.kind === "agent" && a.onBehalfOf ? { onBehalfOf: a.onBehalfOf } : {}), ...(a.kind === "agent" ? { provider: from(a) } : {}) });
  const forActor = (a: Actor, agentEdits: "propose" | "direct" = "direct"): Handlers => {
    const key = keyOf(a, agentEdits);
    let h = sets.get(key);
    if (!h) {
      h = makeHandlers(workspace, { features, ...optsOf(a, agentEdits), ...(editCell ? { editCell } : {}) });
      sets.set(key, h);
    }
    return h;
  };
  /**
   * One call: a read in the worker thread (Qixi Q0054) when there is one, else here. A writer here tells the worker to
   * drop its kept knowledge base before and after (its own copy; the tree signature would see most writes anyway).
   */
  // What this thread holds that a read may answer from (the undo journal, building marks, clash answers): while a
  // writer runs here, every read runs here too (it may ask how the build is going); once a writer or a clash check ran
  // here, the reads of MAIN_STATE_READS stay here.
  let writing = 0;
  let mainState = false;
  /** The item last warmed in the engine for a page (one value: nothing to grow). */
  let lastWarmed: string | undefined;
  const run = async (a: Actor, agentEdits: "propose" | "direct" | undefined, m: string, params: unknown, doer?: Parameters<typeof asDoer>[0]): Promise<unknown> => {
    const edits = agentEdits ?? "direct";
    if (reads?.usable && offThread(m, params) && writing === 0 && !(mainState && MAIN_STATE_READS.has(m))) {
      const on = NIULANG_MODULES.filter((x) => features.has(x.id)).map((x) => x.id);
      try {
        return await reads.call(workspace, keyOf(a, edits), optsOf(a, edits), on, m, params);
      } catch (e) {
        if (reads.usable) throw e;
        // The worker stopped: this read runs here (and every one after it).
      }
    }
    const w = !!reads && writes(m, params);
    if (w) {
      reads!.forget();
      writing++;
      mainState = true;
    }
    if (MAIN_THREAD_READS.has(m) && !m.startsWith("strength.") && !m.startsWith("motion.") && !m.startsWith("vibration.") && !m.startsWith("heat.") && !m.startsWith("slicer.") && m !== "engine.get") mainState = true;
    try {
      // Whose undo it is on: this person's, or this agent's of theirs, whatever its model.
      return await asDoer(doer, () => (forActor(a, edits)[m as Method] as (p: unknown) => Promise<unknown>)(params));
    } finally {
      if (w) {
        writing--;
        reads!.forget();
      }
    }
  };
  /** The two reads the view context needs, through `run` (so in the worker too). */
  const reader = (a: Actor) => ({ "items.list": (p: object) => run(a, undefined, "items.list", p), "assembly.get": (p: object) => run(a, undefined, "assembly.get", p) }) as unknown as Pick<Handlers, "items.list" | "assembly.get">;
  const out: Record<string, HostAddonHandler> = {};
  // Reading a cell takes its time, so an earlier answer can be ready after a later one (a quick switch from an assembly
  // to a part, or a window closed right after it opened): only what was said last is kept, per person and per window.
  let said = 0;
  const lastSaid = new Map<unknown, number>();
  // The app says what is open (D0027); kept per person, for their chat agent's context.
  out["niulang.view.set"] = (async (params: NiulangView | undefined, ctx) => {
    if (ctx.actor.kind !== "human") throw new Error("niulang.view.set is for Niulang's app: it says what the person has open");
    // The engine builds the item the page shows, in the background (batch 41 n3): its first edit isn't a cold build.
    // Not again for the item warmed last (a second page on it, the view changing within it); a warm-up of an item
    // already built costs the engine's cache lookups only. Not in tests, nor with NIULANG_ENGINE_WARM=0.
    // Keyed by the engine's idle stops too (Q0055): after a stop the engine starts empty, so the item is warmed again.
    if (params?.item && lastWarmed !== `${engineStops} ${params.item}` && !process.env.VITEST && process.env.NIULANG_ENGINE_WARM !== "0") {
      lastWarmed = `${engineStops} ${params.item}`;
      const h = forActor(ctx.actor, ctx.agentEdits ?? "direct") as unknown as { warmItem?: (item: string) => Promise<number> };
      const item = params.item;
      setTimeout(() => void h.warmItem?.(item).catch(() => undefined), 0).unref?.();
    }
    const n = ++said, who = `person:${ctx.actor.id}`;
    lastSaid.set(who, n).set(ctx.connection, n);
    const context = await viewContext(reader(ctx.actor), params ?? {});
    if (lastSaid.get(who) !== n) { /* said again since */ }
    else if (context) views.set(ctx.actor.id, context);
    else views.delete(ctx.actor.id);
    const what = context ? await viewWhat(reader(ctx.actor), params ?? {}) : undefined;
    // The item's folder too: the window's chat is kept with it (Zhinü D0316, Niulang D0058).
    const row = context && params?.item ? (await reader(ctx.actor)["items.list"]({})).find((r) => r.id === params.item) : undefined;
    if (lastSaid.get(ctx.connection) !== n) return context ? { context } : {};
    if (context && what) windows.set(ctx.connection, { person: ctx.actor.id, context, what, ...(row && !params?.beside ? { item: { id: row.id, title: row.title, dir: row.dir } } : {}), ...(row && params?.beside ? { shows: row.id } : {}) });
    else windows.delete(ctx.connection);
    return context ? { context } : {};
  }) as HostAddonHandler;
  // A walkthrough plays in one window that shows the assembly (Niulang 0260), as Zhinü's view.play (D0193).
  if (play) out["niulang.walkthrough.play"] = (async (params: Record<string, unknown> | undefined, ctx) => {
    const r = await run(ctx.actor, ctx.agentEdits, "walkthrough.play", { ...params, by: byOf(ctx.actor) }) as Methods["walkthrough.play"]["result"];
    const { delivered } = play(ctx.connection, [...windows].filter(([, w]) => (w.item?.id ?? w.shows) === r.item).map(([id]) => id), { walkthrough: r.walkthrough, step: r.step, item: r.item });
    return { ...r, delivered, text: delivered ? `It is playing in the person's window now, from step ${r.step + 1} (Esc or Close stops it).` : r.text };
  }) as HostAddonHandler;
  for (const name of NIULANG_SESSION_METHODS) {
    if (name === "niulang.view.set" || (name === "niulang.walkthrough.play" && play)) continue;
    const m = name.slice("niulang.".length) as Method;
    out[name] = (async (params: Record<string, unknown> | undefined, ctx) => {
      // Who wrote it is the caller (from hello), whatever `by` a client sends.
      const { by: _ignored, who: _nor, ...rest } = params ?? {};
      if (m === "engine.get") await theEngine();
      // route.get reads only, except its `sweep`: that runs the engine and writes the STEP, so it needs what writing a
      // route does (edit_design, Zhinü D0069; batch 33 review fix 2). The session checks methods; this checks the flag.
      if (m === "route.get" && rest.sweep) {
        const role = ctx.actor.role ?? DEFAULT_ROLE;
        if (!roleAllows(role, "edit_design")) throw new Error(refusalMessage(role, "niulang.route.get with sweep", "edit_design"));
      }
      // The old cell field names beside the new ones for one version (session API 34, D0467).
      return legacyCellFields(m, await run(ctx.actor, ctx.agentEdits, m, { ...rest, by: byOf(ctx.actor), ...(DRIVES.has(m) ? { who: driverOf(ctx) } : {}) }, { id: ctx.whose ?? ctx.connection, writes: ctx.writes }) as never);
    }) as HostAddonHandler;
  }
  return out;
}

/** Shared by every design, or brought in from outside, or running a program of this computer (Qixi Q0094): the owner's (Qixi Q0058). */
const OWNERS = new Set(["library.add", "slicer.get", "slicer.set", "slicer.slice", "slicer.open", "slicer.stop", "slicer.now", "slicer.save"]);
/** Long work in the engine that writes nothing: not for someone who only looks. */
const HEAVY = new Set(["clash.sweep", "draw.check", "mesh.look", "body.exact", "make.check", "strength.stop", "motion.stop", "motion.drive", "motion.steer", "motion.park"]);

/**
 * What a signed-in person needs for each command (Qixi Q0058), from the list of what writes (kept.ts): reads for a
 * viewer, writes for an editor; a file path of the server's computer (`path`, `out`) for the owner. A command in
 * neither list: undefined, so the owner only.
 */
export function niulangAccess(method: string, params: unknown): AccessLevel | undefined {
  if (method === "niulang.view.set") return "viewer";
  const m = method.replace(/^niulang\./, "");
  if (!(m in NIULANG_WRITERS) && !NIULANG_READS.has(m)) return undefined;
  const p = (params ?? {}) as Record<string, unknown>;
  if (OWNERS.has(m) || p["out"] !== undefined || ((m === "step.import" || m === "motion.import") && p["path"] !== undefined)) return "owner";
  return writes(m, params) || HEAVY.has(m) ? "editor" : "viewer";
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
 * Start the engine when Niulang is first used (Niulang D0113, amended by Qixi Q0055, batch 41 s3), not on the first
 * build: loading OCCT's WebAssembly takes a second or two, which the first pad used to wait for. Until s3 that was at
 * the session's start, so every Qixi start ran the engine process (~150–190 MB) even for a day of Zhinü only; now the
 * first Niulang page request or call starts it, in the background. Its ready line says how long ("loaded in N ms", the
 * session map). Not in tests unless one sets NIULANG_ENGINE_WARM=1 (each test starts the engine it needs and closes it),
 * nor with NIULANG_ENGINE_WARM=0; a failure here is the first build's to report.
 */
/** In tests the helpers start only when a test asks (NIULANG_ENGINE_WARM=1): each test starts the engine it needs. */
const helpersOffInTests = () => !!process.env.VITEST && process.env.NIULANG_ENGINE_WARM !== "1";

/** The session's engine once something used it, for what the agent is told (`engineLine`). */
let engineNow: Engine | undefined;
const theEngine = async (): Promise<Engine> => (engineNow = (await import("@niulang/engine")).serverEngine());

/** A line for the chat's context while something is wrong with the engine (batch 44 E, Niulang 0239); else nothing. */
function withEngine(context: string | undefined): string | undefined {
  const p = context === undefined ? undefined : engineNow?.nativeProblem?.();
  return p ? `${context}\nNiulang's engine: ${p.text} ${p.fix} Say so only if the person asks or it explains a wait.` : context;
}

function warmEngine(): void {
  if (helpersOffInTests() || process.env.NIULANG_ENGINE_WARM === "0") return;
  void theEngine().then((e) => e.call("info", {}, { label: "engine: warm start" })).catch(() => undefined);
}

/** Stop the shared engine if it isn't building something (true when stopped, or when it wasn't running). */
async function engineCloseIfIdle(): Promise<boolean> {
  if (helpersOffInTests()) return true; // tests start and close their own engines
  const e = await theEngine();
  const stopped = e.closeIfIdle ? e.closeIfIdle() : (e.close(), true);
  if (stopped) engineStops++;
  return stopped;
}

/** How often the idle stop ended the engine: an item warmed before a stop is warmed again after it (n3's warm-up). */
let engineStops = 0;

export function niulangAddon(): HostAddon & { warm(): void; inUse: InUse } {
  const views: NiulangViews = new Map();
  const windows: NiulangWindows = new Map();
  // Reads in a worker thread (Qixi Q0054), one per session; QIXI_READ_WORKER=0 keeps them on the main thread.
  let reads: NiulangReadWorker | undefined;
  let host: AddonHost | undefined;
  let workspaceNow: string | undefined;
  let armsMade: ArmsAddon | undefined;
  let heatMade: Handlers | undefined;
  const armsFor = (kb: string, features: Pick<ReadonlySet<string>, "has">) => (armsMade ??= servoArmsOf(makeHandlers(kb, { features })));
  const heatOn = () => (host && workspaceNow && host.on().has(niulangAddonId("checks")) ? (heatMade ??= makeHandlers(workspaceNow, { features: liveFeatures(host) })) : undefined);
  let built = false;
  const niulangOn = () => {
    try {
      return !host || host.on().has(NIULANG_ADDON_ID);
    } catch {
      return false;
    }
  };
  // Niulang's helpers (the engine process, the read worker thread) run while Niulang is used (Qixi Q0055).
  const inUse = new InUse({
    wake: () => {
      if (!built || !niulangOn()) return;
      warmEngine();
      // Its modules load in its own thread before the page's first read (not in tests: each starts what it needs).
      if (!helpersOffInTests()) reads?.warm();
    },
    // The engine first (a build may still run: then nothing stops), then the read worker.
    sleep: async () => (await engineCloseIfIdle()) && (!reads || reads.sleep()),
  });
  const touching = (hs: Record<string, HostAddonHandler>): Record<string, HostAddonHandler> =>
    Object.fromEntries(Object.entries(hs).map(([m, h]) => [m, ((p, ctx) => {
      inUse.touch(ctx?.connection);
      return h(p, ctx);
    }) as HostAddonHandler]));
  return {
    manifest: NIULANG_ADDON_MANIFEST,
    addons: NIULANG_SUB_MANIFESTS,
    // Inside the session, Niulang's add-ons are the workspace's (Niulang D0048); a host without that passes none.
    handlers: (workspace, h) => {
      host = h;
      workspaceNow = workspace;
      built = true;
      if (readWorkerOn() && !reads) reads = new NiulangReadWorker();
      return touching(niulangHandlers(workspace, h ? liveFeatures(h) : undefined, views, windows, h?.editCell ? (d, c, a, w) => h.editCell!(d, c, a, w) : undefined, reads, h?.play ? (a, among, d) => h.play!(a, among, d) : undefined));
    },
    // A Niulang page is being loaded (its HTML, before its first call): start the helpers now, in the background.
    warm: () => inUse.touch(),
    // For a live run whose servo turns an assembly (Qixi Q0066). `workspace` is the session's.
    arms: () => (host && workspaceNow && host.on().has(niulangAddonId("motion")) ? armsFor(workspaceNow, liveFeatures(host)) : undefined),
    // A heat result as what a temperature sensor senses (Qixi Q0071).
    resultAt: () => {
      const h = heatOn();
      return h && heatAt((method, p) => h[method](p as never) as Promise<unknown>);
    },
    resultPlaces: () => {
      const h = heatOn();
      return h && heatPlaces((method, p) => h[method](p as never) as Promise<unknown>, heatSetups(workspaceNow!));
    },
    inUse,
    stop: () => {
      inUse.stop();
      return reads?.close();
    },
    tools: NIULANG_AGENT_TOOLS,
    prompt: NIULANG_PROMPT,
    // The view goes to the chat of the window that shows it (Zhinü D0290); the person's other windows (a Zhinü one)
    // see it as a line in their list instead of being told "no Zhinü design is open". With no window known: by person.
    context: (person, window) => {
      if (!window) return withEngine(views.get(person));
      const own = windows.get(window);
      if (own) return withEngine(own.context);
      return [...windows.values()].some((w) => w.person === person) ? undefined : withEngine(views.get(person));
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
    working: calculating,
    closed: (connection) => {
      windows.delete(connection);
      inUse.closed(connection);
    },
    access: niulangAccess,
    // Naming refs and keeping interfaces change the knowledge base's mechanical records (Zhinü D0069).
    capabilities: { "niulang.ref.name": "edit_design", "niulang.ref.rename": "edit_design", "niulang.interface.add": "edit_design", "niulang.pad": "edit_design", "niulang.mate.add": "edit_design", "niulang.mate.edit": "edit_design", "niulang.mate.decide": "edit_design", "niulang.mate.remove": "edit_design", "niulang.walkthrough.set": "annotate", ...Object.fromEntries(["feature.add", "feature.edit", "feature.rename", "feature.suppress", "feature.delete", "feature.move", "body.rollback", "feature.decide", "body.recompute", "body.import", "body.exact", "step.import", "direct", "assembly.create", "assembly.add", "assembly.remove", "assembly.supplied", "assembly.mirror", "assembly.place", "assembly.shape", "intent.add", "library.place", "library.add", "colour.set", "tolerance.set", "route.set", "route.remove", "route.decide", "route.length", "route.lengthDecide"].map((m) => [`niulang.${m}`, "edit_design"])) },
  };
}

// ── For Niulang's Vite config (round 2 wires it, docs/batch-9.md item 6) ────────────────────────────────

/** A page's HTML (no extension, or .html), not a module, asset or file request: as qixi-server.ts's niulangPage. */
export function isPageRequest(pathname: string): boolean {
  if (pathname.startsWith("/kb-file/") || pathname.startsWith("/api/") || pathname.startsWith("/@") || pathname.startsWith("/node_modules/") || pathname === "/rpc") return false;
  const last = pathname.slice(pathname.lastIndexOf("/") + 1);
  return !last.includes(".") || last.endsWith(".html");
}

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
      const { attachSession, handleApi, mayReadKbFile } = await import("@zhinu/server");
      // In middleware mode (no HTTP server of its own) a host owns the session: the Qixi server (Zhinü D0251),
      // which serves Zhinü and Niulang over one /rpc. Then this only serves /kb-file and /api.
      const addon = server.httpServer ? niulangAddon() : undefined;
      if (server.httpServer) attachSession(server.httpServer, {}, { ...opts.host, workspace, addons: [addon!] });
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url ?? "/", "http://localhost");
        // A page is coming (its HTML, before its first call): start Niulang's helpers now, in the background, as the
        // Qixi server does (Q0055; batch 41 fx5: without it the page's first read waited for the read worker's start).
        if (addon && isPageRequest(url.pathname)) addon.warm();
        // Zhinü's small HTTP API (this computer only): /api/whoami is who the app connects as (Niulang D0018).
        if (url.pathname.startsWith("/api/") && handleApi({}, req, res)) return;
        if (!url.pathname.startsWith("/kb-file/")) return next();
        const abs = mayReadKbFile(workspace, req as IncomingMessage, url.pathname) && kbFile(workspace, url.pathname.slice("/kb-file/".length));
        if (!abs) {
          res.writeHead(404, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: { message: "no such file in the knowledge base" } }));
        }
        sendKbFile(req, res, abs);
      });
    },
  };
}

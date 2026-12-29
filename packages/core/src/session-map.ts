/**
 * Session map (D0078): a typed graph of how this Zhinü session is set up,
 * drawn ComfyUI-style in the "⚙ Session" panel and readable by agents.
 *
 *   clients → inputs → processing → models → agents → session → outputs
 *
 * The server gathers plain facts (who is connected, the chat model, voice,
 * unit-context adapters, the open design) and `buildSessionMap` turns them
 * into nodes with typed ports and edges, each edge tagged with the people
 * whose data flows along it. `leaves` says, per person, which kinds of data
 * go to which hosts off this computer.
 *
 * Read-only for now. Built so a later version can edit by rewiring: node and
 * port ids are stable (derived from what they are, not from order), and each
 * node names the settings it owns and the config file they live in.
 *
 * Never put a secret in here: no API keys, tokens, MES headers, or URL
 * user-info / query strings (`safeHost`, `safeUrl`).
 */
import type { Actor } from "./provenance.ts";
import type { Role } from "./roles.ts";
import { type JobInfo, jobLine, type WorkerInfo } from "./jobs.ts";
import { type ChatAgentState, claudeCodeModeInfo } from "./claude-code-chat.ts";

/**
 * 2 (D0254): the server is the "Qixi server"; the map is drawn for one app (`buildSessionMap(f, { app })`);
 * one person's tabs of one app are one box (`connections`); an agent's own browser tab is the agent's;
 * jobs and workers (D0251) are boxes. Derived, never stored: nothing to migrate.
 * 3 (Qixi Q0015): the chat agent's box lists each chat (`MapNode.chats`): its provider, Claude Code's mode and the
 * permission cards waiting ("Claude Code · auto · 1 waiting"). Additive; still derived, nothing to migrate.
 */
export const SESSION_MAP_VERSION = 3;

/** What a wire carries; the UI colours wires by it. */
export type DataType = "audio" | "text" | "image" | "commands" | "files";
export const DATA_TYPES: readonly DataType[] = ["audio", "text", "image", "commands", "files"];

export type NodeStatus = "running" | "connected" | "idle" | "off" | "error" | "none";
/** Where a node runs: on this computer, off it, or the node doesn't say (an MCP agent's model). */
export type Where = "local" | "cloud" | "unknown";
export type MapColumn = "clients" | "inputs" | "processing" | "models" | "agents" | "session" | "outputs";
export const MAP_COLUMNS: readonly MapColumn[] = ["clients", "inputs", "processing", "models", "agents", "session", "outputs"];

/** How a client is connected. */
export type DeviceKind = "desktop" | "browser" | "phone" | "mcp" | "chat-agent" | "script";

export interface MapPort {
  /** Stable within its node, e.g. "audio", "text", "cmd". */
  id: string;
  dir: "in" | "out";
  type: DataType;
  label: string;
}

/**
 * A setting this node owns. Read-only now (`editable: false`); the later
 * "edit by rewiring" step changes these through their own methods
 * (`method`), so the map never becomes a second way to write config.
 */
export interface MapSetting {
  key: string;
  label: string;
  value: string | number | boolean | null;
  /** The config file that keeps it, e.g. "chat.json". */
  source: string;
  /** The protocol method that changes it today, e.g. "chat.configure". */
  method?: string;
  editable: false;
}

export interface ModelStats {
  calls: number;
  errors: number;
  lastLatencyMs?: number;
  avgLatencyMs?: number;
  lastError?: string;
  lastAt?: string;
  /** Only where the provider reports usage. */
  tokens?: { input: number; output: number };
}

export interface MapNode {
  id: string;
  kind: "client" | "input" | "processing" | "model" | "agent" | "service" | "server" | "output";
  column: MapColumn;
  title: string;
  subtitle?: string;
  /** Short facts shown in the box. */
  lines: string[];
  where?: Where;
  /** For cloud nodes: the host data goes to (never with credentials). */
  host?: string;
  status: NodeStatus;
  statusText?: string;
  /** The person this node belongs to (a client, or an agent's person). */
  person?: string;
  role?: Role;
  device?: DeviceKind;
  vision?: "yes" | "no" | "unknown";
  ports: MapPort[];
  settings: MapSetting[];
  stats?: ModelStats;
  /** The connections a client box stands for (one person's tabs of one app, D0254). */
  connections?: string[];
  /** The chat agent's box (Qixi Q0015): each chat window's agent, its mode and the cards waiting (the first one's id). */
  chats?: { window: string; person: string; provider: string; mode?: string; modeLabel?: string; waiting: number; first?: string }[];
}

export interface MapEdge {
  /** `edgeId(from, to)`: stable, also used by activity pulses. */
  id: string;
  from: { node: string; port: string };
  to: { node: string; port: string };
  type: DataType;
  /** People whose data flows here. */
  people: string[];
  label?: string;
  /** Present but not working now (e.g. voice not set up): drawn dashed, not counted as leaving. */
  off?: boolean;
}

export interface LeavingFlow {
  type: DataType;
  host: string;
  /** Title of the node it goes to. */
  to: string;
  what: string;
}

export interface SessionMap {
  version: typeof SESSION_MAP_VERSION;
  at: string;
  /** Everyone with a path: connected people and the people agents act for. */
  people: string[];
  nodes: MapNode[];
  edges: MapEdge[];
  /** Per person: what leaves this computer. Empty flows = nothing. */
  leaves: { person: string; flows: LeavingFlow[] }[];
}

/** A wire glowing: something just passed (no content). */
export interface ActivityPulse {
  edge: string;
  at: string;
}

export const edgeId = (from: string, fromPort: string, to: string, toPort: string): string => `${from}.${fromPort}->${to}.${toPort}`;

/** Facts the server knows; no secrets go in. */
export interface SessionFacts {
  at: string;
  /** `running: false`: the page has no session server (offline), drawn from what the page knows. */
  server: { url?: string; localOnly: boolean; running?: boolean };
  clients: { connection: string; actor: Actor; device: DeviceKind; app?: string; status?: string; agentBrowser?: boolean }[];
  /** Heavy jobs (D0251): the running ones. */
  jobs?: JobInfo[];
  /** Long-lived workers (engines, D0251). */
  workers?: WorkerInfo[];
  /** Add-ons that are on (D0127); absent: don't hide anything by add-on. */
  addons?: string[];
  chat: {
    provider: "openai-compatible" | "anthropic" | "claude-code";
    model: string;
    baseUrl?: string;
    effort?: string;
    /** Host the Anthropic SDK talks to (api.anthropic.com unless overridden). */
    anthropicHost: string;
    /** Probe of a local OpenAI-compatible server, when that's the provider. */
    probe?: { ok: boolean; error?: string };
    /** Whether the model has refused images (OpenAI-compatible), if known. */
    noVision?: boolean;
    /** People with a chat conversation now, and whether it's answering. */
    conversations: { person: string; running: boolean }[];
    /** Each chat's agent: Claude Code's mode and the permission cards waiting (Qixi Q0015; optional). */
    agents?: ChatAgentState[];
    stats?: ModelStats;
    /** The model that sees the person's own images, when it isn't the chat model (D0144). */
    images?: { via: "chat" | "none" | "claude-code" | "anthropic" | "openai-compatible"; label?: string; model?: string; where?: "local" | "cloud"; host?: string };
  };
  voice: {
    configured: boolean; available: boolean; running: boolean; model?: string; threads?: number; language?: string; error?: string;
    /** Which engine turns speech into text (D0145); absent = local Whisper. */
    engine?: "local" | "cloud" | "off";
    /** The cloud speech-to-text provider, when that's the engine. */
    cloud?: { label: string; host: string; model: string; where: "local" | "cloud"; error?: string };
  };
  unit: { localFile?: string; testLogs?: string; mes?: { enabled: boolean; url: string } };
  design?: { id: string; name: string };
  board?: { from: string } | null;
  kicadCli: { installed: boolean };
  /** Stats for MCP agents' models, by connection. */
  agentStats?: Record<string, ModelStats>;
}

const LOCAL_HOST = /^(localhost|127\.\d+\.\d+\.\d+|\[?::1\]?|0\.0\.0\.0)$/i;

/** scheme://[user-info@]host[:port][/path][?query][#fragment] (no URL global in portable code, D0019). */
const URL_RE = /^([a-z][\w+.-]*:)\/\/(?:[^@/?#]*@)?([^/?#]+)([^?#]*)/i;

/** The host[:port] of a URL, never user-info. */
export function safeHost(url: string | undefined): string | undefined {
  return url ? URL_RE.exec(url.trim())?.[2]?.toLowerCase() : undefined;
}

/** A URL without user-info, query or fragment (they can hold tokens). */
export function safeUrl(url: string | undefined): string | undefined {
  const m = url ? URL_RE.exec(url.trim()) : null;
  return m ? `${m[1]}//${m[2]}${m[3]}` : undefined;
}

export const isLocalHost = (host: string | undefined): boolean => !!host && LOCAL_HOST.test(host.replace(/:\d+$/, ""));

/** Where an agent's model runs, from the provider it gave in hello (e.g. "ollama (local)", "anthropic (cloud)"). */
export function whereOfProvider(provider: string): Where {
  if (/\blocal\b|ollama|llama\.cpp|lm ?studio/i.test(provider)) return "local";
  if (/\bcloud\b|\bremote\b|anthropic|openai|bedrock|vertex/i.test(provider)) return "cloud";
  return "unknown";
}

const DEVICE_LABEL: Record<DeviceKind, string> = {
  desktop: "desktop app",
  browser: "browser tab",
  phone: "phone (adb)",
  mcp: "MCP agent",
  "chat-agent": "built-in chat agent",
  script: "script",
};

const port = (id: string, dir: "in" | "out", type: DataType, label: string): MapPort => ({ id, dir, type, label });
const setting = (key: string, label: string, value: MapSetting["value"], source: string, method?: string): MapSetting => ({ key, label, value, source, ...(method ? { method } : {}), editable: false });

/** Built-in chat agent connections made by Claude Code's own MCP bridge belong to the chat agent, not to an outside agent. */
/** One line of model stats; tokens only for cloud models whose provider reports them. */
export function statsLine(s: ModelStats, where: Where | undefined): string {
  const parts = [`${s.calls} call${s.calls === 1 ? "" : "s"}`];
  if (s.lastLatencyMs !== undefined) parts.push(`last ${(s.lastLatencyMs / 1000).toFixed(1)} s`);
  if (s.errors) parts.push(`${s.errors} error${s.errors === 1 ? "" : "s"}`);
  if (where === "cloud" && s.tokens) parts.push(`${s.tokens.input} in / ${s.tokens.output} out tokens`);
  return parts.join(" · ");
}

const viaZhinuChat = (a: Actor) => a.kind === "agent" && /Zhinü chat/.test(a.provider);

/** Which app the map is drawn for (D0254): boxes that have nothing to do there are left out. */
export interface MapView {
  app?: "zhinu" | "niulang";
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function buildSessionMap(f: SessionFacts, view: MapView = {}): SessionMap {
  const app = view.app ?? "zhinu";
  const addonOn = (id: string) => !f.addons || f.addons.includes(id);
  const nodes: MapNode[] = [];
  const edges: MapEdge[] = [];
  const node = (n: MapNode) => (nodes.push(n), n);
  const edge = (from: string, fromPort: string, to: string, toPort: string, type: DataType, people: string[], extra: { label?: string; off?: boolean } = {}) => {
    const e: MapEdge = { id: edgeId(from, fromPort, to, toPort), from: { node: from, port: fromPort }, to: { node: to, port: toPort }, type, people: [...new Set(people)].sort(), ...(extra.label ? { label: extra.label } : {}), ...(extra.off ? { off: true } : {}) };
    edges.push(e);
    return e;
  };

  const humans = f.clients.filter((c) => c.actor.kind === "human");
  // One box per person, kind of device, app and whose tab it is (D0254): two tabs of Ben's are "Ben · 2 tabs", not two Bens.
  const groups = new Map<string, typeof humans>();
  for (const c of humans) {
    const key = [c.actor.kind === "human" ? c.actor.id : "", c.device, c.app ?? "", c.agentBrowser ? "agent" : "", c.actor.role ?? ""].join("\u0000");
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const agents = f.clients.filter((c) => c.actor.kind === "agent" && c.device !== "chat-agent" && !viaZhinuChat(c.actor));
  const chatPeople = humans.map((c) => c.actor.id);

  // The server's jobs port only while there are jobs or workers to wire (D0251).
  const hasJobs = (f.workers?.length ?? 0) > 0 || (f.jobs ?? []).some((j) => !j.worker && j.state === "running");
  // ── Session: the server itself ──
  const serverHost = f.server.running === false ? "not running" : (safeHost(f.server.url) ?? "in-process");
  node({
    id: "server", kind: "server", column: "session", title: "Qixi server", subtitle: serverHost,
    lines: f.server.running === false ? ["offline: this page works on its own", "no agents, no voice, no chat"] : [f.server.localOnly ? "accepts connections from this computer only" : "accepts connections from other computers", `${f.clients.length} connection${f.clients.length === 1 ? "" : "s"}`],
    where: "local", status: f.server.running === false ? "off" : "running", ports: [port("cmd", "in", "commands", "commands"), port("design", "out", "commands", "design"), port("files", "out", "files", "files"), ...(hasJobs ? [port("jobs", "out", "commands", "jobs")] : [])], settings: [],
  });

  // ── Clients (people's devices) and their inputs ──
  const inputs: Record<string, { title: string; type: DataType; out: DataType; lines: string[] }> = {
    "in:chat": { title: "Chat text", type: "text", out: "text", lines: ["typed in the chat panel"] },
    "in:mic": { title: "Microphone", type: "audio", out: "audio", lines: ["push to talk in the chat"] },
    "in:ink": { title: "Ink / pen", type: "image", out: "image", lines: ["drawn over the schematic or board"] },
    "in:scanner": { title: "Barcode scanner", type: "text", out: "text", lines: ["keyboard-wedge traveler scans"] },
    "in:camera": { title: "Camera", type: "image", out: "text", lines: ["barcode read in the page; only the code is sent"] },
    "in:images": { title: "Images", type: "image", out: "image", lines: ["pasted, dropped, attached, camera photos"] },
  };
  const feeders: Record<string, string[]> = { "in:chat": [], "in:mic": [], "in:ink": [], "in:scanner": [], "in:camera": [], "in:images": [] };
  const v = f.voice;
  const voiceEngine = v.engine ?? (v.configured ? "local" : "off");
  const voiceOn = voiceEngine === "cloud" ? !!v.cloud && !v.cloud.error : voiceEngine === "local" && v.configured;
  for (const group of groups.values()) {
    const c = group[0]!;
    if (c.actor.kind !== "human") continue;
    const id = `client:${c.connection}`;
    const person = c.actor.id;
    const phone = c.device === "phone";
    const many = group.length > 1 ? ` · ${plural(group.length, c.device === "desktop" ? "window" : "tab")}` : "";
    const statuses = [...new Set(group.flatMap((g) => (g.status ? [g.status] : [])))];
    const outs = [port("chat", "out", "text", "chat"), port("mic", "out", "audio", "mic"), port("ink", "out", "image", "ink"), port("images", "out", "image", "images"), phone ? port("camera", "out", "image", "camera") : port("scan", "out", "text", "scanner"), port("cmd", "out", "commands", "edits")];
    node({
      id, kind: "client", column: "clients",
      // An agent's own browser tab (the built-in browser, signed in as its person) is the agent's, not a second person.
      title: c.agentBrowser ? `${person}'s agent${many}` : `${person}${many}`,
      subtitle: (c.agentBrowser ? "agent's browser tab" : DEVICE_LABEL[c.device]) + (c.app ? ` · ${c.app}` : ""),
      lines: [`role: ${c.actor.role ?? "engineer"}`, ...(c.agentBrowser ? [`signed in as ${person}`] : []), ...statuses], where: "local", status: "connected",
      person, ...(c.actor.role ? { role: c.actor.role } : {}), device: c.device, ports: outs, settings: [], connections: group.map((g) => g.connection),
    });
    edge(id, "chat", "in:chat", "in", "text", [person]);
    edge(id, "mic", "in:mic", "in", "audio", [person], { off: !voiceOn });
    edge(id, "ink", "in:ink", "in", "image", [person]);
    edge(id, "images", "in:images", "in", "image", [person]);
    if (phone) edge(id, "camera", "in:camera", "in", "image", [person]);
    else edge(id, "scan", "in:scanner", "in", "text", [person]);
    edge(id, "cmd", "server", "cmd", "commands", [person], { label: "edits, reads" });
    feeders["in:chat"]!.push(person);
    feeders["in:mic"]!.push(person);
    feeders["in:ink"]!.push(person);
    feeders["in:images"]!.push(person);
    feeders[phone ? "in:camera" : "in:scanner"]!.push(person);
  }
  for (const [id, i] of Object.entries(inputs)) {
    const who = [...new Set(feeders[id])];
    const ports = id === "in:ink" ? [port("in", "in", "image", "strokes"), port("strokes", "out", "image", "strokes"), port("picture", "out", "image", "picture")] : [port("in", "in", i.type, i.title.toLowerCase()), port("out", "out", i.out, i.out)];
    node({ id, kind: "input", column: "inputs", title: i.title, lines: i.lines, where: "local", status: id === "in:mic" && !voiceOn ? "off" : who.length ? "connected" : "idle", ports, settings: [] });
  }

  // ── Models ──
  const c = f.chat;
  const configured = c.provider !== "openai-compatible" || !!c.model;
  const chatHost = c.provider === "openai-compatible" ? safeHost(c.baseUrl) : c.anthropicHost;
  const chatWhere: Where = !configured ? "local" : c.provider === "openai-compatible" ? (isLocalHost(chatHost) ? "local" : "cloud") : "cloud";
  const vision: MapNode["vision"] = c.provider === "openai-compatible" ? (c.noVision ? "no" : "unknown") : "yes";
  const chatRunning = c.conversations.some((x) => x.running);
  const chatStatus: NodeStatus = !configured ? "none" : c.probe && !c.probe.ok ? "error" : chatRunning ? "running" : c.probe?.ok ? "connected" : "idle";
  const providerName = c.provider === "anthropic" ? "Anthropic API" : c.provider === "claude-code" ? "Claude Code" : "OpenAI-compatible";
  node({
    id: "model:chat", kind: "model", column: "models", title: configured ? c.model || "claude-opus-5-5" : "none",
    subtitle: configured ? providerName : "no chat model configured",
    lines: configured
      ? [`${chatWhere === "local" ? "🖥 local" : "☁ cloud"} · ${chatHost ?? "?"}`, `vision: ${vision}`, ...(c.effort ? [`effort: ${c.effort}`] : []), ...(c.stats ? [statsLine(c.stats, chatWhere)] : [])]
      : ["Choose one in the chat panel (⚙). Everything else works without it."],
    where: chatWhere, ...(configured && chatHost ? { host: chatHost } : {}), status: chatStatus,
    ...(c.probe?.error ? { statusText: c.probe.error } : c.stats?.lastError ? { statusText: c.stats.lastError } : {}),
    vision, ports: [port("text", "in", "text", "text"), port("image", "in", "image", "image"), port("cmd", "out", "commands", "tool calls")],
    settings: [
      setting("provider", "Provider", c.provider, "chat.json", "chat.configure"),
      setting("model", "Model", c.model || null, "chat.json", "chat.configure"),
      setting("baseUrl", "Server", safeUrl(c.baseUrl) ?? null, "chat.json", "chat.configure"),
      ...(c.effort ? [setting("effort", "Effort", c.effort, "chat.json", "chat.configure")] : []),
    ],
    ...(c.stats ? { stats: c.stats } : {}),
  });

  // ── The model that sees the person's own images, when it isn't the chat model (D0144) ──
  const im = c.images;
  const imagesVia = im?.via ?? "chat";
  if (imagesVia !== "chat" && imagesVia !== "none") {
    const where: Where = im?.where ?? "unknown";
    node({
      id: "model:images", kind: "model", column: "models", title: im?.model || imagesVia, subtitle: `images: ${im?.label ?? imagesVia}`,
      lines: [`${where === "local" ? "🖥 local" : where === "cloud" ? "☁ cloud" : "?"} · ${im?.host ?? "?"}`, "describes your images for the chat model"],
      where, ...(im?.host ? { host: im.host } : {}), status: "idle", vision: "yes",
      ports: [port("image", "in", "image", "image"), port("text", "out", "text", "description")],
      settings: [setting("images", "Images", imagesVia, "chat.json", "chat.configure")],
    });
  }

  // ── Processing ──
  node({
    id: "proc:whisper", kind: "processing", column: "processing", title: "Whisper", subtitle: "speech to text, on this computer",
    lines: v.configured ? [`model: ${v.model ?? "base"} · ${v.threads ?? 4} threads`, `language: ${v.language ?? "auto"}`, ...(voiceEngine !== "local" ? [`not used: voice is ${voiceEngine === "cloud" ? "in the cloud" : "off"}`] : [])] : ["not set up (voice.json)"],
    where: "local", status: !v.configured || voiceEngine !== "local" ? "off" : v.error ? "error" : v.running ? "running" : "idle", ...(v.error ? { statusText: v.error } : {}),
    ports: [port("audio", "in", "audio", "audio"), port("text", "out", "text", "text")],
    settings: [setting("model", "Model", v.model ?? (v.configured ? "base" : null), "voice.json"), setting("threads", "Threads", v.threads ?? (v.configured ? 4 : null), "voice.json"), setting("language", "Language", v.language ?? null, "voice.json")],
  });
  if (voiceEngine === "cloud" && v.cloud) {
    const where: Where = v.cloud.where;
    node({
      id: "service:speech", kind: "service", column: "processing", title: v.cloud.label, subtitle: `voice → ${v.cloud.label} (${where})`,
      lines: [`${where === "local" ? "🖥" : "☁"} ${v.cloud.host}`, `model: ${v.cloud.model}`, "your own key"],
      where, host: v.cloud.host, status: v.cloud.error ? "error" : "idle", ...(v.cloud.error ? { statusText: v.cloud.error } : {}),
      ports: [port("audio", "in", "audio", "audio"), port("text", "out", "text", "text")], settings: [setting("engine", "Voice", "cloud", "speech.json", "voice.configure")],
    });
  }
  node({
    id: "proc:codes", kind: "processing", column: "processing", title: "Codes in images", subtitle: "plain code in the page, no model",
    lines: ["QR codes, barcodes, photo date and camera"], where: "local", status: "idle",
    ports: [port("image", "in", "image", "image"), port("text", "out", "text", "text")], settings: [],
  });
  node({
    id: "proc:ink", kind: "processing", column: "processing", title: "Ink description", subtitle: "plain code, no model",
    lines: ["\"circled R3\", \"arrow from U1.5 to J2\""], where: "local", status: feeders["in:ink"]!.length ? "idle" : "idle",
    ports: [port("strokes", "in", "image", "strokes"), port("text", "out", "text", "words + anchors")], settings: [],
  });
  const u = f.unit;
  const mesOn = !!u.mes?.enabled && !!u.mes.url;
  const mesHost = mesOn ? safeHost(u.mes!.url) : undefined;
  node({
    id: "proc:unit", kind: "processing", column: "processing", title: "Unit context", subtitle: "traveler scan → unit",
    lines: [`local file: ${u.localFile ? "yes" : "no"}`, `test logs: ${u.testLogs ? "yes" : "no"}`, `MES: ${mesOn ? mesHost : "off"}`], where: "local",
    status: "idle", ports: [port("scan", "in", "text", "scan"), port("text", "out", "text", "unit"), ...(mesOn ? [port("mes", "out", "text", "lookup")] : [])],
    settings: [setting("localFile", "Local file", u.localFile ?? null, "unit-context.json", "unit.config.set"), setting("testLogs", "Test-log folder", u.testLogs ?? null, "unit-context.json", "unit.config.set"), setting("mes", "MES", mesOn ? (safeUrl(u.mes!.url) ?? null) : null, "unit-context.json", "unit.config.set")],
  });
  if (mesOn) {
    const where: Where = isLocalHost(mesHost) ? "local" : "cloud";
    node({ id: "service:mes", kind: "service", column: "models", title: "MES", subtitle: "manufacturing system over HTTP", lines: [`${where === "local" ? "🖥" : "☁"} ${mesHost ?? "?"}`, "gets the scanned ID"], where, ...(mesHost ? { host: mesHost } : {}), status: "idle", ports: [port("in", "in", "text", "ID")], settings: [] });
  }

  // ── Wiring inputs → processing → model ──
  const off = !configured;
  edge("in:chat", "out", "model:chat", "text", "text", feeders["in:chat"]!, { label: "messages", off });
  if (voiceEngine === "cloud" && v.cloud) {
    edge("in:mic", "out", "service:speech", "audio", "audio", feeders["in:mic"]!, { label: "your voice", off: !voiceOn });
    edge("service:speech", "text", "model:chat", "text", "text", feeders["in:mic"]!, { label: "transcript", off: off || !voiceOn });
  } else {
    edge("in:mic", "out", "proc:whisper", "audio", "audio", feeders["in:mic"]!, { off: !voiceOn });
    edge("proc:whisper", "text", "model:chat", "text", "text", feeders["in:mic"]!, { label: "transcript", off: off || !voiceOn });
  }
  const shown = feeders["in:images"]!;
  edge("in:images", "out", "proc:codes", "image", "image", shown);
  edge("proc:codes", "text", "model:chat", "text", "text", shown, { label: "codes, date, camera", off });
  if (imagesVia === "chat" && configured && vision !== "no") edge("in:images", "out", "model:chat", "image", "image", shown, { label: "your images", off });
  else if (imagesVia !== "chat" && imagesVia !== "none") {
    edge("in:images", "out", "model:images", "image", "image", shown, { label: "your images" });
    edge("model:images", "text", "model:chat", "text", "text", shown, { label: "description", off });
  }
  edge("in:ink", "strokes", "proc:ink", "strokes", "image", feeders["in:ink"]!);
  edge("proc:ink", "text", "model:chat", "text", "text", feeders["in:ink"]!, { label: "what the ink means", off });
  if (configured && vision !== "no") edge("in:ink", "picture", "model:chat", "image", "image", feeders["in:ink"]!, { label: vision === "yes" ? "picture of the view" : "picture, if the model can see", off });
  edge("in:scanner", "out", "proc:unit", "scan", "text", feeders["in:scanner"]!);
  edge("in:camera", "out", "proc:unit", "scan", "text", feeders["in:camera"]!, { label: "decoded code" });
  const scanners = [...feeders["in:scanner"]!, ...feeders["in:camera"]!];
  edge("proc:unit", "text", "model:chat", "text", "text", scanners, { label: "unit on the bench", off });
  if (mesOn) edge("proc:unit", "mes", "service:mes", "in", "text", scanners, { label: "scanned ID" });

  // ── Agents: the built-in chat agent, and agents from outside (MCP) ──
  const viaClaudeCode = f.clients.some((x) => viaZhinuChat(x.actor));
  // Each chat's agent (Qixi Q0015): "Claude Code · auto · 1 waiting".
  const chats = (c.agents ?? []).map((a) => ({ window: a.window, person: a.person, provider: a.provider === "claude-code" ? "Claude Code" : providerName, ...(a.mode ? { mode: a.mode, modeLabel: claudeCodeModeInfo(a.mode).label.toLowerCase() } : {}), waiting: a.waiting.length, ...(a.waiting[0] ? { first: a.waiting[0].id } : {}) }));
  const chatLine = (x: (typeof chats)[number]) => [x.person, x.provider, ...(x.modeLabel ? [x.modeLabel] : []), ...(x.waiting ? [`${x.waiting} waiting`] : [])].join(" · ");
  const waitingAll = chats.reduce((n, x) => n + x.waiting, 0);
  node({
    id: "agent:chat", kind: "agent", column: "agents", title: "Chat agent", subtitle: "built in, runs in the server",
    lines: [c.conversations.length ? `for ${[...new Set(c.conversations.map((x) => x.person))].join(", ")}` : "starts with the first message", ...chats.map(chatLine), ...(viaClaudeCode ? ["via Claude Code's MCP bridge"] : []), "acts with its person's role"],
    where: "local", status: !configured ? "off" : chatRunning ? "running" : c.conversations.length ? "connected" : "idle", device: "chat-agent",
    ...(waitingAll ? { statusText: `${waitingAll} waiting for you` } : {}),
    ports: [port("in", "in", "commands", "tool calls"), port("cmd", "out", "commands", "commands")], settings: [],
    ...(chats.length ? { chats } : {}),
  });
  edge("model:chat", "cmd", "agent:chat", "in", "commands", chatPeople, { off });
  edge("agent:chat", "cmd", "server", "cmd", "commands", chatPeople, { label: "tools", off });
  for (const a of agents) {
    if (a.actor.kind !== "agent") continue;
    const who = a.actor.onBehalfOf ? [a.actor.onBehalfOf] : [];
    const where = whereOfProvider(a.actor.provider);
    const mid = `model:agent:${a.connection}`, aid = `agent:${a.connection}`;
    const stats = f.agentStats?.[a.connection];
    node({
      id: mid, kind: "model", column: "models", title: a.actor.model, subtitle: a.actor.provider,
      lines: [where === "local" ? "🖥 local" : where === "cloud" ? "☁ cloud" : "? where it runs isn't said", "reads the design through tools", ...(stats ? [statsLine(stats, where)] : [])],
      where, ...(where === "cloud" ? { host: a.actor.provider } : {}), status: "connected", vision: "unknown",
      ports: [port("cmd", "out", "commands", "tool calls")], settings: [], ...(stats ? { stats } : {}),
    });
    node({
      id: aid, kind: "agent", column: "agents", title: DEVICE_LABEL[a.device] + (a.app ? ` · ${a.app}` : ""), subtitle: a.actor.onBehalfOf ? `acts for ${a.actor.onBehalfOf}` : "acts for nobody in particular",
      lines: [`role: ${a.actor.role ?? "engineer"}`, ...(a.status ? [a.status] : [])], where: "local", status: "connected",
      ...(a.actor.onBehalfOf ? { person: a.actor.onBehalfOf } : {}), ...(a.actor.role ? { role: a.actor.role } : {}), device: a.device,
      ports: [port("in", "in", "commands", "tool calls"), port("cmd", "out", "commands", "commands")], settings: [],
    });
    edge(mid, "cmd", aid, "in", "commands", who);
    edge(aid, "cmd", "server", "cmd", "commands", who, { label: "tools" });
  }

  // ── Outputs ──
  const everyone = [...new Set([...chatPeople, ...agents.flatMap((a) => (a.actor.kind === "agent" && a.actor.onBehalfOf ? [a.actor.onBehalfOf] : []))])];
  // Schematic, Board and KiCad export are Zhinü's: Niulang's map leaves them out (D0254).
  if (app === "zhinu") {
    node({ id: "out:schematic", kind: "output", column: "outputs", title: "Schematic", lines: [f.design ? f.design.name : "no design open"], where: "local", status: f.design ? "connected" : "idle", ports: [port("in", "in", "commands", "changes")], settings: [] });
    node({ id: "out:board", kind: "output", column: "outputs", title: "Board", lines: [f.board ? `from ${f.board.from}` : "none attached"], where: "local", status: f.board ? "connected" : "idle", ports: [port("in", "in", "commands", "selection, probes")], settings: [] });
    node({ id: "out:kicad", kind: "output", column: "outputs", title: "KiCad export", subtitle: "checked with kicad-cli", lines: [f.kicadCli.installed ? "kicad-cli installed" : "kicad-cli not found: export without the check"], where: "local", status: f.kicadCli.installed ? "idle" : "off", ports: [port("in", "in", "files", "project files")], settings: [] });
    edge("server", "design", "out:schematic", "in", "commands", everyone);
    edge("server", "design", "out:board", "in", "commands", everyone);
    edge("server", "files", "out:kicad", "in", "files", everyone);
  }
  if (addonOn("niulang") && (app === "niulang" || f.addons?.includes("niulang"))) {
    node({ id: "out:mechanical", kind: "output", column: "outputs", title: "Mechanical items", subtitle: "牛郎 Niulang", lines: ["boards, enclosures, assemblies in the knowledge base"], where: "local", status: app === "niulang" ? "connected" : "idle", ports: [port("in", "in", "commands", "changes")], settings: [] });
    edge("server", "design", "out:mechanical", "in", "commands", everyone);
  }

  // ── Jobs and workers (D0251): heavy work in processes of its own ──
  // In the column right of the server (with the other things it sends commands to), so the server's wire to
  // them runs forward: from Processing, left of the server, the curve back to a worker's input cut through
  // the worker's own box (batch-12 merge, once DRC, pour and route workers showed up in the map).
  const workerJobs = new Map<string, JobInfo[]>();
  for (const j of f.jobs ?? []) if (j.worker) workerJobs.set(j.worker, [...(workerJobs.get(j.worker) ?? []), j]);
  for (const w of f.workers ?? []) {
    const busy = workerJobs.get(w.name) ?? [];
    const id = `worker:${w.name}`;
    node({
      id, kind: "processing", column: "outputs", title: w.title ?? w.name, subtitle: `worker process${w.pid ? ` · pid ${w.pid}` : ""}`,
      lines: [...(w.lines ?? []), ...(w.memory ? [`memory: ${Math.round(w.memory / (1 << 20))} MB`] : []), ...(busy.length ? busy.map(jobLine) : [w.state === "ready" ? "waiting for work" : w.state])],
      where: "local", status: w.state === "crashed" ? "error" : busy.length ? "running" : w.state === "ready" ? "idle" : "off", ...(w.lastError ? { statusText: w.lastError } : {}),
      ports: [port("in", "in", "commands", "requests")], settings: [],
    });
    edge("server", "jobs", id, "in", "commands", everyone);
  }
  for (const j of (f.jobs ?? []).filter((x) => !x.worker && x.state === "running")) {
    const id = `job:${j.id}`;
    node({
      id, kind: "processing", column: "outputs", title: j.label, subtitle: `${j.kind} job${j.pid ? ` · pid ${j.pid}` : ""}`,
      lines: [...(j.by ? [`for ${j.by}`] : []), ...(j.progress?.text ? [j.progress.text] : []), ...(j.progress?.fraction !== undefined ? [`${Math.round(j.progress.fraction * 100)}%`] : []), "stop it with jobs.cancel"],
      where: "local", status: "running", ports: [port("in", "in", "commands", "job")], settings: [],
    });
    edge("server", "jobs", id, "in", "commands", j.by ? [j.by] : everyone);
  }

  // Boxes of add-ons that are off (D0127, D0254): left out, with their wires.
  const hidden = new Set<string>(addonOn("units") ? [] : ["in:scanner", "in:camera", "proc:unit", "service:mes"]);
  const shownNodes = nodes.filter((n) => !hidden.has(n.id));
  const shownEdges = edges.filter((e) => !hidden.has(e.from.node) && !hidden.has(e.to.node));
  return { version: SESSION_MAP_VERSION, at: f.at, people: everyone.sort(), nodes: shownNodes, edges: shownEdges, leaves: leavesComputer(shownNodes, shownEdges, everyone) };
}

/** Per person: which data types reach which hosts off this computer (cloud nodes on their path, wires that work now). */
export function leavesComputer(nodes: MapNode[], edges: MapEdge[], people: string[]): SessionMap["leaves"] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return people.map((person) => {
    const flows: LeavingFlow[] = [];
    const add = (fl: LeavingFlow) => {
      if (!flows.some((x) => x.type === fl.type && x.host === fl.host && x.what === fl.what)) flows.push(fl);
    };
    for (const e of edges) {
      if (e.off || !e.people.includes(person)) continue;
      const to = byId.get(e.to.node), from = byId.get(e.from.node);
      if (to?.where === "cloud") add({ type: e.type, host: to.host ?? "unknown host", to: to.title, what: e.label ?? e.type });
      // An agent's model reads the design through its tools: that text goes to wherever the model runs.
      if (from?.kind === "model" && from.where !== "local") add({ type: "text", host: from.where === "cloud" ? (from.host ?? "unknown host") : `unknown (${from.subtitle ?? "agent"})`, to: from.title, what: "design data it reads" });
    }
    return { person, flows };
  });
}

/** One line per person, for agents and the panel's text export. */
export function describeLeaves(map: SessionMap): string[] {
  return map.leaves.map(({ person, flows }) => {
    if (!flows.length) return `${person}: nothing leaves this computer.`;
    const byHost = new Map<string, Set<string>>();
    for (const f of flows) byHost.set(f.host, (byHost.get(f.host) ?? new Set()).add(f.type));
    return `${person}: ${[...byHost].map(([h, t]) => `${[...t].join(", ")} → ${h}`).join("; ")}`;
  });
}

/** The map as short text (for agents). */
export function sessionMapText(map: SessionMap): string {
  const lines = ["What leaves this computer:", ...describeLeaves(map).map((l) => `  ${l}`), "", "Nodes:"];
  for (const col of MAP_COLUMNS) {
    for (const n of map.nodes.filter((x) => x.column === col)) {
      const badge = n.where === "local" ? "🖥" : n.where === "cloud" ? "☁" : n.where === "unknown" ? "?" : "";
      lines.push(`  [${col}] ${n.title}${n.subtitle ? ` (${n.subtitle})` : ""} ${badge} ${n.status}${n.statusText ? `: ${n.statusText}` : ""}${n.lines.length ? ` — ${n.lines.join("; ")}` : ""}`);
    }
  }
  lines.push("", "Paths:");
  for (const p of map.people) {
    const path = map.edges.filter((e) => e.people.includes(p) && !e.off).map((e) => `${e.from.node}→${e.to.node} (${e.type})`);
    lines.push(`  ${p}: ${path.join(", ")}`);
  }
  return lines.join("\n");
}

/** Node boxes laid out left to right by column (D0078); the graph is small, so no general layout engine. */
export interface MapLayout {
  width: number;
  height: number;
  boxes: Record<string, { x: number; y: number; w: number; h: number }>;
  /** Port centres, by `${node}.${port}`. */
  ports: Record<string, { x: number; y: number }>;
}

export const MAP_GEOMETRY = { nodeW: 200, colGap: 90, rowGap: 22, header: 38, line: 15, portRow: 18, pad: 24 } as const;

export function nodeHeight(n: MapNode): number {
  const g = MAP_GEOMETRY;
  const ins = n.ports.filter((p) => p.dir === "in").length, outs = n.ports.filter((p) => p.dir === "out").length;
  return g.header + n.lines.length * g.line + Math.max(ins, outs) * g.portRow + 10;
}

export function layoutSessionMap(map: SessionMap): MapLayout {
  const g = MAP_GEOMETRY;
  const cols = MAP_COLUMNS.filter((c) => map.nodes.some((n) => n.column === c));
  const boxes: MapLayout["boxes"] = {};
  const ports: MapLayout["ports"] = {};
  const heights = cols.map((c) => map.nodes.filter((n) => n.column === c).reduce((s, n) => s + nodeHeight(n) + g.rowGap, -g.rowGap));
  const tallest = Math.max(0, ...heights);
  cols.forEach((col, i) => {
    let y = g.pad + (tallest - heights[i]!) / 2;
    const x = g.pad + i * (g.nodeW + g.colGap);
    for (const n of map.nodes.filter((m) => m.column === col)) {
      const h = nodeHeight(n);
      boxes[n.id] = { x, y, w: g.nodeW, h };
      const top = y + g.header + n.lines.length * g.line + g.portRow / 2;
      n.ports.filter((p) => p.dir === "in").forEach((p, k) => (ports[`${n.id}.${p.id}`] = { x, y: top + k * g.portRow }));
      n.ports.filter((p) => p.dir === "out").forEach((p, k) => (ports[`${n.id}.${p.id}`] = { x: x + g.nodeW, y: top + k * g.portRow }));
      y += h + g.rowGap;
    }
  });
  return { width: g.pad * 2 + cols.length * g.nodeW + Math.max(0, cols.length - 1) * g.colGap, height: tallest + g.pad * 2, boxes, ports };
}

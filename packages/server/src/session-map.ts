/**
 * Session map in the server (D0078): gathers facts for `buildSessionMap`,
 * keeps per-model stats (latency, errors, tokens where the provider reports
 * them), and sends the map and activity pulses to the connections that asked
 * for them (called session.map). Pulses carry only an edge id and a time,
 * never content.
 */
import { spawnSync } from "node:child_process";
import { type Actor, buildSessionMap, type ClientInfo, type DeviceKind, edgeId, type Events, type ModelStats, type SessionFacts, type SessionMap } from "@zhinu/core";

/** What kind of client a connection is: what it said in hello, else a guess from how it connected. */
export function deviceOf(actor: Actor, info: { userAgent?: string; inProcess?: boolean }, said?: ClientInfo): DeviceKind {
  if (said?.kind) return said.kind;
  if (info.inProcess) return actor.kind === "agent" ? "chat-agent" : "script";
  const ua = info.userAgent ?? "";
  if (actor.kind === "agent") return /Zhinü chat/.test(actor.provider) ? "chat-agent" : "mcp";
  if (/Electron\//.test(ua)) return "desktop";
  // The server only answers this computer, so a phone gets here through `adb reverse` (D0076).
  if (/Android|iPhone|iPad|Mobile/.test(ua)) return "phone";
  if (/Mozilla\//.test(ua)) return "browser";
  return "script";
}

/**
 * An agent's own browser tab: the browser built into the Claude desktop app, which signs in as its person
 * (D0254). FITTED: recognised by "Claude/<version>" in an Electron user agent (Electron apps put their own
 * name and version there by default); QIXI_AGENT_BROWSER_UA (a regular expression) overrides it.
 */
export function isAgentBrowser(info: { userAgent?: string; inProcess?: boolean }): boolean {
  const ua = info.userAgent ?? "";
  if (info.inProcess || !ua) return false;
  const custom = process.env["QIXI_AGENT_BROWSER_UA"];
  if (custom) {
    try {
      return new RegExp(custom).test(ua);
    } catch {
      return false;
    }
  }
  return /Electron\//.test(ua) && /\bClaude\/\d/.test(ua);
}

let kicadCli: boolean | undefined;
function kicadCliInstalled(): boolean {
  if (kicadCli === undefined) {
    try {
      kicadCli = spawnSync("kicad-cli", ["version"], { stdio: "ignore", timeout: 5000 }).status === 0;
    } catch {
      kicadCli = false;
    }
  }
  return kicadCli;
}

/** Which app's view of the map (D0254): Niulang's when its page says so in hello, else Zhinü's. */
const viewOf = (app: string | undefined): "zhinu" | "niulang" => (app && /niulang/i.test(app) ? "niulang" : "zhinu");

interface Stat extends ModelStats {
  latencyTotal: number;
  latencyCount: number;
}

const PULSE_FLUSH_MS = 120;
const MAP_DEBOUNCE_MS = 150;

export class SessionMapHost {
  private subscribers = new Set<string>();
  private pulses: { edge: string; at: string }[] = [];
  private pulseTimer: ReturnType<typeof setTimeout> | undefined;
  private mapTimer: ReturnType<typeof setTimeout> | undefined;
  private stats = new Map<string, Stat>();
  /** Which box a connection is drawn in (one person's tabs share one, D0254), from the last map built. */
  private clientNode = new Map<string, string>();
  /** Chat models that refused images (OpenAI-compatible without vision). */
  private noVision = new Set<string>();
  private facts: () => Promise<Omit<SessionFacts, "kicadCli" | "agentStats"> & { chat: Omit<SessionFacts["chat"], "stats" | "noVision"> }>;
  private send: <E extends keyof Events>(clientId: string, event: E, data: Events[E]) => void;
  /** Which app a connection is (its hello's `client.app`): the map is drawn for that app (D0254). */
  private appOf: (clientId: string) => string | undefined;

  constructor(facts: SessionMapHost["facts"], send: SessionMapHost["send"], appOf: (clientId: string) => string | undefined = () => undefined) {
    this.facts = facts;
    this.send = send;
    this.appOf = appOf;
  }

  /** The key of the configured chat model, for stats. */
  static chatKey = (provider: string, model: string) => `chat:${provider}/${model}`;

  /** The map as `app` sees it (D0254): "niulang", or Zhinü's when absent. */
  async map(app?: string): Promise<SessionMap> {
    return this.build(await this.facts(), app);
  }

  private build(f: Awaited<ReturnType<SessionMapHost["facts"]>>, app?: string): SessionMap {
    const key = SessionMapHost.chatKey(f.chat.provider, f.chat.model);
    const st = this.stats.get(key);
    const agentStats: Record<string, ModelStats> = {};
    for (const c of f.clients) {
      const s = this.stats.get(`agent:${c.connection}`);
      if (s) agentStats[c.connection] = this.public(s);
    }
    const m = buildSessionMap({
      ...f,
      chat: { ...f.chat, ...(st ? { stats: this.public(st) } : {}), ...(this.noVision.has(key) ? { noVision: true } : {}) },
      kicadCli: { installed: kicadCliInstalled() },
      agentStats,
    }, { app: viewOf(app) });
    for (const n of m.nodes) for (const c of n.connections ?? []) this.clientNode.set(c, n.id);
    return m;
  }

  private public(s: Stat): ModelStats {
    const { latencyTotal: _t, latencyCount: _c, ...rest } = s;
    return rest;
  }

  subscribe(clientId: string): void {
    this.subscribers.add(clientId);
  }

  /** Stop sending this connection map events. */
  unsubscribe(clientId: string): void {
    this.subscribers.delete(clientId);
  }

  /** A connection closed. */
  drop(clientId: string): void {
    this.subscribers.delete(clientId);
    this.stats.delete(`agent:${clientId}`);
    this.clientNode.delete(clientId);
  }

  /** Something changed: send the map again (debounced), if anyone is watching. */
  changed(): void {
    if (!this.subscribers.size) return;
    clearTimeout(this.mapTimer);
    this.mapTimer = setTimeout(() => {
      void this.facts().then((f) => {
        const byApp = new Map<string, SessionMap>();
        for (const id of this.subscribers) {
          const app = viewOf(this.appOf(id));
          let m = byApp.get(app);
          if (!m) byApp.set(app, (m = this.build(f, app)));
          this.send(id, "sessionMap", m);
        }
      }).catch(() => undefined);
    }, MAP_DEBOUNCE_MS);
  }

  /** Wires that just carried something; sent in small batches. */
  pulse(...edges: string[]): void {
    if (!this.subscribers.size || !edges.length) return;
    const at = new Date().toISOString();
    for (const edge of edges) this.pulses.push({ edge, at });
    this.pulseTimer ??= setTimeout(() => {
      this.pulseTimer = undefined;
      const batch = this.pulses.splice(0);
      for (const id of this.subscribers) this.send(id, "sessionActivity", { pulses: batch });
    }, PULSE_FLUSH_MS);
  }

  private stat(key: string): Stat {
    let s = this.stats.get(key);
    if (!s) this.stats.set(key, (s = { calls: 0, errors: 0, latencyTotal: 0, latencyCount: 0 }));
    return s;
  }

  /** A model turn finished (or failed). */
  turn(key: string, latencyMs: number | undefined, error?: string): void {
    const s = this.stat(key);
    s.calls++;
    s.lastAt = new Date().toISOString();
    if (latencyMs !== undefined) {
      s.lastLatencyMs = Math.round(latencyMs);
      s.latencyTotal += latencyMs;
      s.latencyCount++;
      s.avgLatencyMs = Math.round(s.latencyTotal / s.latencyCount);
    }
    if (error) {
      s.errors++;
      s.lastError = error.slice(0, 200);
    }
    this.changed();
  }

  /** Tokens, only where the provider reports them. */
  usage(key: string, u: { input: number; output: number }): void {
    const s = this.stat(key);
    s.tokens = { input: (s.tokens?.input ?? 0) + u.input, output: (s.tokens?.output ?? 0) + u.output };
  }

  visionRefused(key: string): void {
    if (!this.noVision.has(key)) {
      this.noVision.add(key);
      this.changed();
    }
  }

  /** What an incoming request means for the wires (no content looked at beyond its kind). */
  observe(clientId: string, actor: Actor, device: DeviceKind, method: string, params: unknown, ok: boolean): void {
    if (actor.kind === "agent") {
      if (device === "chat-agent") {
        if (method !== "hello" && method !== "presence.set") this.pulse(edgeId("agent:chat", "cmd", "server", "cmd"));
      } else if (method !== "hello") {
        const s = this.stat(`agent:${clientId}`);
        s.calls++;
        if (!ok) s.errors++;
        this.pulse(edgeId(`model:agent:${clientId}`, "cmd", `agent:${clientId}`, "in"), edgeId(`agent:${clientId}`, "cmd", "server", "cmd"));
      }
      if (method === "dispatch" && ok) this.pulse(edgeId("server", "design", "out:schematic", "in"));
      return;
    }
    const me = this.clientNode.get(clientId) ?? `client:${clientId}`;
    switch (method) {
      case "voice.transcribe":
        this.pulse(edgeId(me, "mic", "in:mic", "in"), edgeId("in:mic", "out", "proc:whisper", "audio"));
        if (ok) this.pulse(edgeId("proc:whisper", "text", "model:chat", "text"));
        this.changed(); // whisper may have started or failed
        break;
      case "chat.send": {
        this.pulse(edgeId(me, "chat", "in:chat", "in"), edgeId("in:chat", "out", "model:chat", "text"));
        const atts = (params as { attachments?: { image?: unknown; text?: string }[] })?.attachments ?? [];
        if (atts.length) this.pulse(edgeId(me, "ink", "in:ink", "in"), edgeId("in:ink", "strokes", "proc:ink", "strokes"), edgeId("proc:ink", "text", "model:chat", "text"));
        if (atts.some((a) => a.image)) this.pulse(edgeId("in:ink", "picture", "model:chat", "image"));
        break;
      }
      case "unit.scan": {
        const via = (params as { via?: string })?.via;
        this.pulse(...(via === "camera" ? [edgeId(me, "camera", "in:camera", "in"), edgeId("in:camera", "out", "proc:unit", "scan")] : [edgeId(me, "scan", "in:scanner", "in"), edgeId("in:scanner", "out", "proc:unit", "scan")]));
        this.pulse(edgeId("proc:unit", "mes", "service:mes", "in"), edgeId("proc:unit", "text", "model:chat", "text"));
        break;
      }
      case "dispatch":
      case "undo":
      case "redo":
        this.pulse(edgeId(me, "cmd", "server", "cmd"));
        if (ok) this.pulse(edgeId("server", "design", "out:schematic", "in"));
        break;
      case "selection.set":
      case "layout.attach":
        this.pulse(edgeId(me, "cmd", "server", "cmd"), edgeId("server", "design", "out:board", "in"));
        break;
      case "cell.export":
        this.pulse(edgeId(me, "cmd", "server", "cmd"));
        if (ok) this.pulse(edgeId("server", "files", "out:kicad", "in"));
        break;
    }
  }

  close(): void {
    clearTimeout(this.mapTimer);
    clearTimeout(this.pulseTimer);
  }
}

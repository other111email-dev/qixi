/**
 * Session map (D0078) through the live session: nodes, edges, each person's
 * path, what leaves this computer, activity pulses, and no secrets.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, type ClientInfo, connectSession, describeLeaves, type Events, type SessionClient, type SessionMap, sessionMapText } from "@zhinu/core";
import { afterEach, describe, expect, it } from "vitest";
import { memorySocket } from "./memory.ts";
import { deviceOf } from "./session-map.ts";
import { Session } from "./session.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
process.env.ZHINU_FEATURES = "session-map,units"; // the add-on(s) under test (D0127); units: its boxes (scanner, unit context, MES) show only while it is on (D0254)

const REPO = join(import.meta.dirname, "../../..");
const SECRETS = ["sk-ant-SECRET-1234", "sk-local-SECRET-5678", "MES-SECRET-9999", "pw-SECRET", "TOKSECRET"];
process.env.ANTHROPIC_API_KEY = SECRETS[0];
process.env.ZHINU_OPENAI_API_KEY = SECRETS[1];

const ben: Actor = { kind: "human", id: "Ben" };
const tia: Actor = { kind: "human", id: "Tia" };
const tiasAgent: Actor = { kind: "agent", id: "qwen-agent", model: "qwen3-coder", provider: "qwen3-coder via ollama (local)", onBehalfOf: "Tia" };

const sessions: Session[] = [];
const clients: SessionClient[] = [];
afterEach(() => {
  for (const c of clients.splice(0)) c.close();
  for (const s of sessions.splice(0)) s.close();
});

/** A session with its own config folder: chat.json, voice.json, roles.json, unit-context.json as given. */
function setup(files: Record<string, unknown>) {
  const configDir = mkdtempSync(join(tmpdir(), "zhinu-map-cfg-"));
  for (const [name, v] of Object.entries(files)) writeFileSync(join(configDir, name), JSON.stringify(v));
  const session = new Session({ fixtures: join(REPO, "fixtures/kicad") }, { configDir, workspace: mkdtempSync(join(tmpdir(), "zhinu-map-ws-")), rpcUrl: () => "ws://localhost:5180/rpc" });
  sessions.push(session);
  const connect = async (a: Actor, opts: { userAgent?: string; client?: ClientInfo } = {}) => {
    const c = await connectSession("memory://session", a, memorySocket((ws) => session.connect(ws, opts.userAgent ? { userAgent: opts.userAgent } : {})), 5000, opts.client);
    clients.push(c);
    return c;
  };
  return { session, connect };
}

const node = (m: SessionMap, id: string) => m.nodes.find((n) => n.id === id);
const edgesOf = (m: SessionMap, person: string) => m.edges.filter((e) => e.people.includes(person));

const FULL = {
  "chat.json": { provider: "anthropic", model: "claude-opus-5-5" },
  "voice.json": { python: "/nonexistent/python3", model: "small", threads: 6, language: "en" },
  "roles.json": { people: { Tia: "technician" } },
  "unit-context.json": {
    testLogs: { dir: "/tmp/logs" },
    mes: { enabled: true, url: `https://user:${SECRETS[3]}@mes.example.com/api/units/{id}?token=${SECRETS[4]}`, headers: { authorization: `Bearer ${SECRETS[2]}` } },
  },
};

describe("session.map (D0078)", () => {
  it("draws people, devices, a cloud chat model, local voice, an MCP agent on a local model, and outputs", async () => {
    const { connect } = setup(FULL);
    const b = await connect(ben, { userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/140 Electron/39.0.0" });
    const t = await connect(tia, { userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile Safari/537.36" });
    const a = await connect(tiasAgent, { client: { kind: "mcp", app: "claude-code" } });
    await b.call("cell.open", { id: "fixture/rc_filter" });
    const m = await b.call("session.map", {});

    // Clients: Ben's desktop app, Tia's phone (a technician), Tia's MCP agent.
    const bc = node(m, `client:${b.hello.connection}`)!;
    expect(bc).toMatchObject({ kind: "client", person: "Ben", device: "desktop", column: "clients" });
    const tc = node(m, `client:${t.hello.connection}`)!;
    expect(tc).toMatchObject({ person: "Tia", device: "phone", role: "technician" });
    expect(tc.ports.some((p) => p.id === "camera")).toBe(true);
    expect(node(m, `agent:${a.hello.connection}`)).toMatchObject({ kind: "agent", device: "mcp", person: "Tia", role: "technician" });
    expect(node(m, `model:agent:${a.hello.connection}`)).toMatchObject({ title: "qwen3-coder", where: "local" });

    // Server, processing, models, outputs.
    expect(node(m, "server")).toMatchObject({ subtitle: "localhost:5180", status: "running" });
    expect(node(m, "server")!.lines).toContain("accepts connections from this computer only");
    expect(node(m, "proc:whisper")).toMatchObject({ where: "local", status: "idle" });
    expect(node(m, "proc:whisper")!.lines[0]).toBe("model: small · 6 threads");
    expect(node(m, "model:chat")).toMatchObject({ title: "claude-opus-5-5", where: "cloud", host: "api.anthropic.com", vision: "yes" });
    expect(node(m, "model:chat")!.settings.find((s) => s.key === "model")).toMatchObject({ value: "claude-opus-5-5", source: "chat.json", method: "chat.configure", editable: false });
    expect(node(m, "service:mes")).toMatchObject({ where: "cloud", host: "mes.example.com" });
    expect(node(m, "out:schematic")!.lines[0]).toMatch(/rc/i);
    for (const id of ["in:chat", "in:mic", "in:ink", "in:scanner", "in:camera", "proc:ink", "proc:unit", "agent:chat", "out:board", "out:kicad"]) expect(node(m, id), id).toBeDefined();

    // Every edge joins existing ports of the right direction, and its id is stable.
    for (const e of m.edges) {
      const from = node(m, e.from.node)?.ports.find((p) => p.id === e.from.port && p.dir === "out");
      const to = node(m, e.to.node)?.ports.find((p) => p.id === e.to.port && p.dir === "in");
      expect(from, `${e.id} from`).toBeDefined();
      expect(to, `${e.id} to`).toBeDefined();
      expect(e.id).toBe(`${e.from.node}.${e.from.port}->${e.to.node}.${e.to.port}`);
    }
    expect(new Set(m.nodes.map((n) => n.id)).size).toBe(m.nodes.length);

    // Ben's path: mic → Whisper → Opus ☁, chat text → Opus ☁.
    const benPath = edgesOf(m, "Ben").map((e) => e.id);
    expect(benPath).toEqual(expect.arrayContaining([
      `client:${b.hello.connection}.mic->in:mic.in`, "in:mic.out->proc:whisper.audio", "proc:whisper.text->model:chat.text", "in:chat.out->model:chat.text", "model:chat.cmd->agent:chat.in", "agent:chat.cmd->server.cmd",
    ]));
    // Tia's path includes her local agent; Ben's doesn't.
    expect(edgesOf(m, "Tia").map((e) => e.id)).toContain(`agent:${a.hello.connection}.cmd->server.cmd`);
    expect(benPath.some((id) => id.includes(a.hello.connection))).toBe(false);

    // What leaves this computer.
    const benLeaves = m.leaves.find((l) => l.person === "Ben")!.flows;
    expect(benLeaves).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "text", host: "api.anthropic.com" }),
      expect.objectContaining({ type: "image", host: "api.anthropic.com" }),
      expect.objectContaining({ type: "text", host: "mes.example.com" }),
    ]));
    expect(benLeaves.some((f) => f.type === "audio")).toBe(false); // speech is transcribed here
    const tiaLeaves = m.leaves.find((l) => l.person === "Tia")!.flows;
    expect(tiaLeaves.some((f) => f.to === "qwen3-coder")).toBe(false); // her agent's model is local
    expect(describeLeaves(m).join("\n")).toMatch(/Ben: .*text.*→ api\.anthropic\.com/);

    // No secrets anywhere, also not in the agent's text version.
    const json = JSON.stringify(m) + sessionMapText(m);
    for (const s of SECRETS) expect(json).not.toContain(s);
    expect(json).not.toContain("nonexistent/python3");
    // Agents can read it (get_session_map uses the same method).
    expect(await a.call("session.map", {})).toMatchObject({ version: 3 });
  });

  it("with no model and no voice still shows the session; nothing leaves", async () => {
    const { connect } = setup({});
    const b = await connect(ben, { userAgent: "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0" });
    const m = await b.call("session.map", {});
    expect(node(m, `client:${b.hello.connection}`)).toMatchObject({ device: "browser" });
    expect(node(m, "model:chat")).toMatchObject({ title: "none", status: "none" });
    expect(node(m, "proc:whisper")).toMatchObject({ status: "off" });
    expect(m.edges.find((e) => e.id === "in:mic.out->proc:whisper.audio")?.off).toBe(true);
    expect(node(m, "service:mes")).toBeUndefined();
    expect(m.leaves).toEqual([{ person: "Ben", flows: [] }]);
    expect(describeLeaves(m)).toEqual(["Ben: nothing leaves this computer."]);
  });

  it("a local OpenAI-compatible model keeps chat on this computer; an unreachable one shows an error", async () => {
    const { connect } = setup({ "chat.json": { provider: "openai-compatible", model: "qwen3:8b", baseUrl: "http://localhost:1/v1" } });
    const b = await connect(ben);
    const m = await b.call("session.map", {});
    expect(node(m, "model:chat")).toMatchObject({ title: "qwen3:8b", where: "local", host: "localhost:1", vision: "unknown", status: "error" });
    expect(m.leaves.find((l) => l.person === "Ben")!.flows).toEqual([]);
  });

  it("sends watchers the map again when someone joins, and pulses (no content) when edits pass", async () => {
    const { connect } = setup({});
    const b = await connect(ben, { client: { kind: "browser" } });
    await b.call("cell.open", { id: "fixture/rc_filter" });
    const maps: SessionMap[] = [];
    const pulses: Events["sessionActivity"]["pulses"] = [];
    b.on("sessionMap", (m) => maps.push(m));
    b.on("sessionActivity", (a) => pulses.push(...a.pulses));
    await b.call("session.map", { watch: true });

    const t = await connect(tia, { client: { kind: "phone" } });
    await expect.poll(() => maps.at(-1)?.nodes.some((n) => n.id === `client:${t.hello.connection}`)).toBe(true);

    const r1 = (await b.call("query.resolve", { target: "R1" })).anchors[0]!;
    await b.call("dispatch", { commands: { type: "symbol.move", args: { uuid: (r1 as { id: string }).id, at: { x: 100, y: 100 } } } });
    await expect.poll(() => pulses.map((p) => p.edge)).toEqual(expect.arrayContaining([`client:${b.hello.connection}.cmd->server.cmd`, "server.design->out:schematic.in"]));
    for (const p of pulses) expect(Object.keys(p).sort()).toEqual(["at", "edge"]);

    // Someone leaves: gone from the map.
    t.close();
    await expect.poll(() => maps.at(-1)?.nodes.some((n) => n.id === `client:${t.hello.connection}`)).toBe(false);
  });
});

describe("deviceOf", () => {
  it("guesses the device from how a client connected", () => {
    expect(deviceOf(ben, { userAgent: "Mozilla/5.0 Electron/39" })).toBe("desktop");
    expect(deviceOf(ben, { userAgent: "Mozilla/5.0 (Linux; Android 15) Mobile" })).toBe("phone");
    expect(deviceOf(ben, { userAgent: "Mozilla/5.0 Firefox/140" })).toBe("browser");
    expect(deviceOf(ben, {})).toBe("script");
    expect(deviceOf(tiasAgent, {})).toBe("mcp");
    expect(deviceOf(tiasAgent, { inProcess: true })).toBe("chat-agent");
    expect(deviceOf(ben, {}, { kind: "phone" })).toBe("phone");
  });
});

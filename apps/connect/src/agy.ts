/**
 * Google's Antigravity, the person's own `agy` and signed in, held to Qixi's tools. From the maker's pages, read 2026-12-29:
 *   antigravity.google/docs/cli/headless/, /docs/cli/reference/, /docs/mcp/, /docs/permissions, /docs/settings/, /docs/install/, /terms/
 *   (section 6 allows "using the Antigravity CLI in headless mode").
 *
 * What holds it: the wall (no shell, no other program and no file of the person inside); inside it Antigravity finds, in
 * place of ~/.gemini, a folder of ours with one MCP server and with rules that deny commands, files and web pages ("Deny
 * rules apply in every mode"); and its own report of what it does.
 *
 * What does not: it has no documented switch for its web search, helpers and pictures, and no command that says what is
 * switched on. Those end the run only once they have begun. So it is off until the person allows it as it is, once, at this computer (main.ts, `askAgy`; Q0571).
 *
 * The sign-in is in the desktop's keyring ("the CLI attempts to access your operating system's native secure keyring"),
 * and only the keyring is let through, by the desktop's own filter (xdg-dbus-proxy). Nothing of it is read here.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONNECT_LIMITS } from "../../../packages/core/src/connect-protocol.ts";
import { ABOUT, ABOUT_WORDS, blocks, faultOf, findProgram, json, plain, type Agent, type Answer, type Ask, type Host, type Look, type QixiAccess } from "./agent.ts";
import { agentEnv, runInWall } from "./run.ts";
import { busProxyPath, type Place, type Wall } from "./wall.ts";

/** Denied by rule: an attempt is harmless, and one that worked shows that the rule doesn't hold. */
const DENIED = new Set(["run_command", "read_file", "write_file", "write_to_file", "edit_file", "read_url", "execute_url", "download_url"]);
/** Of MCP, with only Qixi there; what asks, which nobody answers; and its checklist ("Shows the user a live checklist of the steps"), which reaches nothing. */
const HARMLESS = new Set(["list_resources", "read_resource", "ask_question", "ask_permission", "update_steps"]);

/** In a shared room (Q0570) only its checklist: 1.6.7 writes one by itself for work of several steps. Anything else ends it, also what a rule denies. */
const ROOM_HARMLESS = new Set(["update_steps"]);

export const AGY_SETTINGS = {
  permissions: {
    allow: ["mcp(qixi/*)"],
    ask: [],
    deny: ["command(*)", "read_file(*)", "write_file(*)", "read_url(*)", "execute_url(*)"],
  },
  toolPermission: "request-review",
  agentMode: "",
  trustedWorkspaces: ["/ai/empty"],
};

/** For a shared room (Q0570): there is no Qixi to allow. */
const AGY_WORDS = { ...AGY_SETTINGS, permissions: { ...AGY_SETTINGS.permissions, allow: [] } };

/** Where the folders of each run are; gone with it, for the key is in one. */
export const RUNS = "ai/antigravity/runs";
/** Settings of its own for each run: two at once don't write into each other's. The conversations stay, in `data`; those of a shared room (`words`) go with the run. */
async function withRoom<T>(host: Host, program: string, bus: string | undefined, qixi: QixiAccess | undefined, words: boolean, use: (r: { wall: Wall; env: Record<string, string> }) => Promise<T>): Promise<T> {
  const runs = join(host.own, RUNS);
  mkdirSync(runs, { recursive: true, mode: 0o700 });
  const own = mkdtempSync(join(runs, "run-"));
  try {
    return await use(room(host, own, program, bus, qixi, words));
  } finally {
    rmSync(own, { recursive: true, force: true });
  }
}
function room(host: Host, own: string, program: string, bus: string | undefined, qixi: QixiAccess | undefined, words: boolean): { wall: Wall; env: Record<string, string> } {
  const data = words ? join(own, "data") : join(host.own, "ai/antigravity/data"), config = join(own, "config"), nothing = join(own, "nothing"), projects = join(own, "projects");
  for (const d of [data, join(data, "mcp"), config, join(config, "projects"), nothing, projects]) mkdirSync(d, { recursive: true, mode: 0o700 });
  const file = (name: string, what: string) => (writeFileSync(join(own, name), what, { mode: 0o600 }), join(own, name));
  const settings = file("settings.json", JSON.stringify(words ? AGY_WORDS : AGY_SETTINGS, null, 2));
  if (!existsSync(join(data, "settings.json"))) writeFileSync(join(data, "settings.json"), "{}", { mode: 0o600 }); // Where ours is laid over.
  writeFileSync(join(config, "mcp_config.json"), JSON.stringify({ mcpServers: qixi ? { qixi: { serverUrl: qixi.mcp, headers: { Authorization: `Bearer ${qixi.key}` }, timeoutSeconds: 600 } } : {} }), { mode: 0o600 });
  const gemini = join(host.home, ".gemini");
  const places: Place[] = [
    { type: "empty", at: gemini },
    { type: "read", from: file("GEMINI.md", words ? ABOUT_WORDS : ABOUT), at: join(gemini, "GEMINI.md") },
    { type: "read", from: config, at: join(gemini, "config") },
    // Without a place for its "default project" 1.6.7 starts no conversation. Empty for each run, so nothing in it lasts; the settings beside it stay ours.
    { type: "write", from: projects, at: join(gemini, "config/projects") },
    { type: "write", from: data, at: join(gemini, "antigravity-cli") },
    { type: "read", from: settings, at: join(gemini, "antigravity-cli/settings.json") },
    // "If Antigravity can't write a server's tool schema files to disk during initialization, it falls back to eager loading": else it only has
    // the names of Qixi's tools and must read the rest from files, which the rules above deny.
    { type: "read", from: nothing, at: join(gemini, "antigravity-cli/mcp") },
    { type: "read", from: program, at: "/ai/agy" },
    { type: "read", from: nothing, at: "/ai/empty" },
  ];
  if (bus) places.push({ type: "read", from: bus, at: "/ai/bus" });
  for (const r of host.standIn?.reads ?? []) places.push({ type: "read", from: r, at: r });
  return { wall: { home: host.home, places, chdir: "/ai/empty", desktopSockets: true }, env: agentEnv(host.home, bus ? { DBUS_SESSION_BUS_ADDRESS: "unix:path=/ai/bus" } : {}) };
}

/** The desktop's messages, narrowed to its keyring, for as long as `use` runs. */
async function withKeyring<T>(host: Host, use: (bus: string | undefined) => Promise<T>): Promise<T> {
  const proxy = busProxyPath(), address = process.env["DBUS_SESSION_BUS_ADDRESS"];
  if (host.standIn || !proxy || !address) return use(undefined);
  const dir = mkdtempSync(join(process.env["XDG_RUNTIME_DIR"] ?? tmpdir(), "qixi-connect-")), bus = join(dir, "bus");
  // It ends when the pipe at 3 closes, so also when this program is killed.
  const child: ChildProcess = spawn(proxy, ["--fd=3", address, bus, "--filter", "--talk=org.freedesktop.secrets"], { stdio: ["ignore", "ignore", "ignore", "pipe"], env: {} });
  try {
    const ready = await new Promise<boolean>((r) => {
      const t = setTimeout(() => r(false), 5000);
      const say = (ok: boolean) => (clearTimeout(t), r(ok));
      child.stdio[3]!.once("data", () => say(true));
      child.stdio[3]!.on("error", () => say(false));
      child.once("error", () => say(false));
      child.once("exit", () => say(false));
    });
    return await use(ready ? bus : undefined);
  } finally {
    child.kill("SIGTERM");
    rmSync(dir, { recursive: true, force: true });
  }
}

export const agy: Agent = {
  ai: "antigravity",
  from: "https://antigravity.google/download",
  signIn: "Open a terminal, type agy, press Enter and choose \"Continue with Google\".",

  there: (host) => !!findProgram("agy", host),
  async look(host): Promise<Look> {
    const found = findProgram("agy", host);
    if (!found) return { ai: "antigravity", state: "missing" };
    const base = { ai: "antigravity" as const, path: found.path };
    if (found.script && !host.standIn) return { ...base, state: "missing", off: "This agy is a script and not Google's own program." };
    if (!host.standIn && !busProxyPath()) return { ...base, state: "missing", off: "A small program that lets Antigravity see only its own sign-in is missing. Install it with: sudo apt install xdg-dbus-proxy" };
    return withKeyring(host, (bus) => withRoom(host, found.path, bus, undefined, false, async (r) => {
      const go = (args: string[]) => runInWall({ ...r, command: ["/ai/agy", ...args], ms: 20_000 });
      const version = /(\d+\.\d+\S*)/.exec((await go(["--version"])).out)?.[1];
      if (!version) return { ...base, state: "missing", off: "Antigravity is there but doesn't start." };
      const signed = await go(["login", "--status"]);
      return { ...base, version, state: signed.why === "exit" && signed.code === 0 ? "ready" : "signedOut" };
    }));
  },

  async ask(host, a: Ask): Promise<Answer> {
    const found = findProgram("agy", host);
    if (!found || (found.script && !host.standIn)) return { type: "error", kind: "notInstalled" };
    return withKeyring(host, (bus) => withRoom(host, found.path, bus, a.qixi, !a.qixi, async (r) => {
      const secrets = a.qixi ? [a.qixi.key] : [];
      let refused = "", failed = "", answered = false, finished = false, id = "", text = "", step = -1;
      const tools = new Set<number>();
      const flush = () => {
        for (const t of blocks(text, CONNECT_LIMITS.block)) (answered = true), a.say({ type: "text", text: t });
        text = "";
      };
      const end = await runInWall({
        ...r, ms: a.ms, signal: a.signal,
        // "Stream prompts from stdin" on the maker's page: the words go in on standard input, where no list of processes shows them. No -p with it: 1.6.7 refuses to start then.
        stdin: `${JSON.stringify({ event: "user", message: { content: `${a.qixi ? "Message from the chat of Qixi" : "A question from a shared room of Qixi"}:\n\n${a.text}` } })}\n`,
        command: ["/ai/agy", "--input-format", "stream-json", "--output-format", "stream-json", "--disable-slash-commands", ...(a.qixi && a.conversation ? ["--conversation", a.conversation] : [])],
        line: (l) => {
          const e = json(l);
          if (!e) return undefined;
          const conversation = e["conversation_id"] ?? e["step_update"]?.conversation_id ?? e["result"]?.conversation_id;
          if (typeof conversation === "string" && conversation && conversation !== id && a.qixi) a.say({ type: "conversation", id: (id = conversation) });
          if (e["event"] === "init") {
            a.say({ type: "working" });
            if (typeof e["init"]?.model === "string") a.say({ type: "model", model: e["init"].model });
          } else if (e["event"] === "step_update" && e["step_update"]) {
            const s = e["step_update"] as Record<string, any>, n = Number(s["step_index"]), done = s["state"] === "DONE";
            if (n !== step) flush(), (step = n);
            if (s["step_type"] === "agent_response") {
              if (typeof s["text_delta"] === "string") text += s["text_delta"];
              if (text.length > CONNECT_LIMITS.answer) return (refused = "an answer without an end"), "stop";
              if (done) flush();
            } else if (s["step_type"] === "tool") {
              const name = String(s["tool_name"] ?? s["tool_info"]?.name ?? "a tool without a name"), error = s["tool_info"]?.error;
              const given = typeof s["tool_info"]?.parameters === "string" ? json(s["tool_info"].parameters) : s["tool_info"]?.parameters;
              const own = name.startsWith("mcp_qixi_") ? name.slice(9) : name === "call_mcp_tool" && (given?.ServerName === undefined || given.ServerName === "qixi") ? String(given?.ToolName ?? "a tool") : undefined;
              if (own !== undefined && a.qixi) {
                if (!tools.has(n)) tools.add(n), a.say({ type: "tool", id: String(n), name: own });
                if (done) a.say({ type: "toolDone", id: String(n), ok: !error });
              } else if (!(a.qixi ? HARMLESS.has(name) || (DENIED.has(name) && (!done || error)) : ROOM_HARMLESS.has(name))) return (refused = name), "stop";
            } else if (s["subagent_info"]) return (refused = "a helper of its own"), "stop";
          } else if (e["event"] === "result") {
            flush();
            const x = (e["result"] ?? {}) as Record<string, any>;
            if (x["status"] === "SUCCESS") {
              finished = true;
              if (!answered && typeof x["response"] === "string") (text = x["response"]), flush();
            } else failed = String(x["error"]?.message ?? x["error"] ?? `It ended with ${x["status"]}.`);
            return "end";
          }
          return undefined;
        },
      });
      if (end.why === "stopped") return { type: "error", kind: "stopped" };
      if (end.why === "tooLong") return { type: "error", kind: "tooLong" };
      if (end.why === "refused") return { type: "error", kind: "failed", says: `Ended, because it reached for something that isn't Qixi's: ${plain(refused, secrets).slice(0, 80)}.` };
      if (end.why === "tooMuch") return { type: "error", kind: "failed", says: "It wrote more than Qixi Connect takes." };
      if (finished && answered) return { type: "done" };
      if (finished) return { type: "error", kind: "failed", says: "It ended without an answer." };
      return faultOf(failed || end.err || "It ended without an answer.", secrets);
    }));
  },
};

/**
 * Claude Code, the person's own, unmodified and signed in, held to Qixi's tools (Qixi Q0470). From its maker's pages, read 2026-12-30, with
 * `claude --help` of 2.1.335: code.claude.com/docs/en/ headless, cli-reference, settings, settings-reference, env-vars, mcp, permissions, tools-reference,
 * authentication, claude-directory, errors, sessions, agent-sdk/typescript (the shapes of its lines).
 *
 * What holds it: the wall (no shell, no other program and no file of the person inside); Claude Code's own switches, given on the command
 * line, in settings of ours and as variables; its own word on what it loaded, asked for in the same process before the person's words go in, and read again
 * in its first line after them; and what it reports while it works, where anything but Qixi's tools ends the run.
 * `--bare` would leave all of a person's setup out by itself, but doesn't use a plan's sign-in, so everything is shut out one by one.
 *
 * The sign-in (`.credentials.json`) lives in Claude Code's folder and is renewed there. Inside, that folder is an empty one in memory in which only this file is the
 * real one: whatever else is written there is gone with the run, so nothing can be left for the person's own Claude Code, whatever its next version may read.
 * Its content is never read here: only whether it is there, and whether another file has taken its place.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { CONNECT_LIMITS } from "../../../packages/core/src/connect-protocol.ts";
import { ABOUT, blocks, faultOf, findProgram, json, plain, type Agent, type Answer, type Ask, type Host, type Look, type QixiAccess } from "./agent.ts";
import { away, clearUpAway, noCopy, ON_LINUX, ON_WINDOWS } from "./elsewhere.ts";
import { holdPlaces, type Hold } from "./placeholders.ts";
import { agentEnv, runInWall } from "./run.ts";
import type { Place, Wall } from "./wall.ts";

/**
 * The oldest that is started, and the one whose program text was read for how it saves a renewed sign-in: a new file is to take the old one's name, and where Linux
 * refuses that because the file is a mount of its own (EBUSY), it writes into the file itself. FITTED: no page says so. One that couldn't would lose the renewed
 * sign-in. Newer ones of the same 2.x are started, since each is asked every time what it loaded; what came with one and isn't known here ends the run.
 */
export const OLDEST = [2, 1, 335] as const;
export function wrongVersion(version: string | undefined): string | undefined {
  const m = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(version ?? "");
  if (!m) return "it doesn't say its version as Qixi Connect knows it";
  const v = m.slice(1).map(Number), i = v.findIndex((x, k) => x !== OLDEST[k]);
  if (v[0]! > OLDEST[0]) return `Qixi Connect doesn't know this version; copy a new line in Qixi to get the newest Qixi Connect`;
  return i >= 0 && v[i]! < OLDEST[i]! ? `it is too old, ${OLDEST.join(".")} or newer is needed. Type claude update in a terminal` : undefined;
}

const SERVER = "qixi", QIXIS = /^mcp__qixi__[\w-]{1,120}$/;
/** Tools of Claude Code's own that reach nothing but the MCP servers it has, which are Qixi alone; the last one only ends the conversation (tools-reference). */
const HELPERS = new Set(["ToolSearch", "WaitForMcpServers", "ListMcpResourcesTool", "ReadMcpResourceTool", "EndConversation"]);
const mayUse = (tool: unknown): boolean => typeof tool === "string" && (QIXIS.test(tool) || HELPERS.has(tool));

/** Each by env-vars and settings-reference. No variable of the person's is here: `agentEnv` passes none on, no key of Anthropic's either. */
const ENV: Record<string, string> = {
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", CLAUDE_CODE_DISABLE_BUNDLED_SKILLS: "1", CLAUDE_CODE_DISABLE_POLICY_SKILLS: "1",
  CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS: "1", CLAUDE_CODE_DISABLE_WORKFLOWS: "1", CLAUDE_CODE_DISABLE_CRON: "1", CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
  CLAUDE_CODE_DISABLE_ARTIFACT: "1", CLAUDE_CODE_DISABLE_WEB_FETCH: "1", ENABLE_CLAUDEAI_MCP_SERVERS: "false",
  // "@/some/file" in the words would put that file into them, the sign-in too.
  CLAUDE_CODE_DISABLE_ATTACHMENTS: "1", CLAUDE_CODE_DISABLE_FILE_MENTIONS: "1",
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL: "1", CLAUDE_CODE_DISABLE_TERMINAL_TITLE: "1",
  // Qixi's tools are there before the first word, all of them, and one that takes long isn't left to run by itself.
  MCP_CONNECTION_NONBLOCKING: "0", MCP_TIMEOUT: "30000", MCP_TOOL_TIMEOUT: "600000", CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS: "0", ENABLE_TOOL_SEARCH: "false",
};
const SETTINGS = {
  disableAllHooks: true, autoMemoryEnabled: false, disableBundledSkills: true, disableClaudeAiConnectors: true, enableArtifact: false,
  permissions: {
    allow: [`mcp__${SERVER}`], disableBypassPermissionsMode: "disable",
    // None of them is there with `--tools ""`. A file named with "@" is asked about here too (permissions).
    deny: ["Read(//**)", "Edit(//**)", "Bash", "WebFetch", "WebSearch", "Agent", "Skill", "Workflow", "AskUserQuestion"],
  },
};

const SIGN_IN = ".credentials.json";
/** What its person's organisation asks of Claude Code goes on holding: seen as it is, and not to be written. */
const ORGANISATION = ["remote-settings.json", "remote-settings-consent.json", "policy-limits.json"];

const ownDir = () => { const d = process.env["CLAUDE_CONFIG_DIR"]; return d && isAbsolute(d) ? d : undefined; };
export const claudeFolder = (host: Host) => (host.standIn ? undefined : ownDir()) ?? join(host.home, ".claude");
const signIn = (host: Host) => join(claudeFolder(host), SIGN_IN);
/** Which file it is. The person's own Claude Code gives a renewed one the old one's name; a run goes on seeing the old one, which is used up. */
const whichSignIn = (host: Host): string | undefined => ((s) => s && `${s.dev}:${s.ino}`)(statSync(signIn(host), { throwIfNoEntry: false }));
/** Whether another one has taken its place. One that can't be looked at just now is no reason to end a run. */
const renewed = (host: Host, was: string): boolean => {
  if (!ON_LINUX) return false; // There it is brought over while the run goes on (signin.ts).
  try {
    return whichSignIn(host) !== was;
  } catch {
    return false;
  }
};
/** 2.1.335's text refuses to write into a file that has more names than one, and the renewed sign-in would be lost. */
const MORE_NAMES = "Claude Code's sign-in file has a second name on this computer (a hard link), so a renewed sign-in couldn't be saved in it. Claude Code isn't started.";
const moreNames = (host: Host): boolean => ON_LINUX && (statSync(signIn(host), { throwIfNoEntry: false })?.nlink ?? 1) !== 1;
const kept = (host: Host) => join(host.own, "ai/claude");
const runsOf = (host: Host) => join(kept(host), "runs");
/** A service doesn't have the terminal's PATH, and npm puts programs of a Node that nvm brought in that one's folder: the newest first. */
function alsoIn(host: Host): string[] {
  const nvm = join(host.home, ".nvm/versions/node");
  let nodes: string[] = [];
  try {
    nodes = readdirSync(nvm).sort((a, b) => b.localeCompare(a, "en", { numeric: true })).map((n) => join(nvm, n, "bin"));
  } catch {
    /* none */
  }
  return [...nodes, join(host.home, ".npm-global/bin"), join(host.home, ".claude/local")];
}
const find = (host: Host) => findProgram("claude", host, alsoIn(host));

interface Room {
  wall: Wall;
  env: Record<string, string>;
  inside: Hold["inside"];
  leave(): void | Promise<void>;
  /** How it is started in there, and the folder with the two files that it is given. */
  run: string[];
  given: string;
}
/** An organisation's rules on Windows: a folder, or a key of the registry (managed-settings, read 2026-12-30). They can't be shown to it in there. */
const ruled = () => existsSync(join(process.env["ProgramFiles"] ?? "C:\\Program Files", "ClaudeCode")) ||
  ["HKLM", "HKCU"].some((k) => spawnSync(join(process.env["SystemRoot"] ?? "C:\\Windows", "System32\\reg.exe"), ["query", `${k}\\SOFTWARE\\Policies\\ClaudeCode`], { stdio: "ignore", windowsHide: true, timeout: 10_000 }).status !== 1);
/** Why it isn't used on this system, before anything of it is started (Q0480). */
function notHere(host: Host): string | undefined {
  if (ON_LINUX) return undefined;
  if (!ON_WINDOWS) return "Off: on a Mac Claude Code keeps its sign-in in the Keychain, which Qixi Connect doesn't open to an AI.";
  return !host.standIn && ruled() ? "Off: your organisation has set rules for Claude Code on this computer, and Qixi Connect can't show them to it here." : noCopy("Claude Code");
}
const mcpFile = (qixi?: QixiAccess) => JSON.stringify({ mcpServers: qixi ? { [SERVER]: { type: "http", url: qixi.mcp, headers: { Authorization: `Bearer ${qixi.key}` }, timeout: 600_000 } } : {} });
function roomAway(host: Host, program: string, qixi?: QixiAccess): Room {
  const from = claudeFolder(host), a = away(host, { who: "claude", program, signIn: signIn(host), beside: [], kept: "projects", files: { "mcp.json": mcpFile(qixi), "settings.json": JSON.stringify(SETTINGS) } });
  for (const n of ORGANISATION) if (existsSync(join(from, n))) copyFileSync(join(from, n), join(a.home, n));
  return { wall: a.wall, env: { ...a.env, ...ENV, CLAUDE_CONFIG_DIR: a.home }, inside: () => {}, leave: a.leave, run: a.run, given: a.given };
}
/** The turn before, for each folder, and what the last look there found. */
const turns = new Map<string, Promise<unknown>>(), found_ = new Map<string, Look>(), answering = new Set<string>();
/**
 * One Claude Code at a time: the lock that keeps two from renewing the sign-in at once lies in each one's own folder in memory. So here the next one waits, a look
 * too, and by `holdPlaces` one of another Qixi Connect (that makes nothing in the folder; it keeps other processes out, and waits for the end of who is inside).
 * Undefined: ended while it waited.
 */
async function turn(host: Host, signal?: AbortSignal): Promise<Hold | undefined> {
  const at = claudeFolder(host), before = turns.get(at) ?? Promise.resolve();
  let free!: () => void;
  const mine = new Promise<void>((r) => (free = r));
  turns.set(at, before.then(() => mine));
  try {
    if (!signal) await before;
    else if (!signal.aborted) {
      let ended!: () => void;
      const end = new Promise<void>((r) => (ended = r));
      signal.addEventListener("abort", ended, { once: true });
      await Promise.race([before, end]);
      signal.removeEventListener("abort", ended);
    }
    if (signal?.aborted) return free(), undefined;
    mkdirSync(kept(host), { recursive: true, mode: 0o700 });
    // Elsewhere each run has a folder of its own, and what is renewed in it goes over by signin.ts.
    if (!ON_LINUX) return { inside: () => {}, release: async () => free() };
    const hold = await holdPlaces(realpathSync(at), kept(host), {}, []);
    return { inside: hold.inside, release: () => hold.release().catch(() => {}).finally(free) }; // What goes wrong here spoils no answer either.
  } catch (e) {
    free();
    throw e;
  }
}
/** `qixi`: its key is in a file that only this run sees, never in the command line. */
function room(host: Host, program: string, inside: Hold["inside"], qixi?: QixiAccess): Room {
  if (!ON_LINUX) return roomAway(host, program, qixi);
  const own = kept(host);
  for (const d of [join(own, "nothing"), join(own, "projects"), runsOf(host)]) mkdirSync(d, { recursive: true, mode: 0o700 });
  const run = mkdtempSync(join(runsOf(host), "run-")), leave = () => cleared(run);
  try {
    writeFileSync(join(run, "mcp.json"), mcpFile(qixi), { mode: 0o600 });
    writeFileSync(join(run, "settings.json"), JSON.stringify(SETTINGS), { mode: 0o600 });
    const moved = !host.standIn && ownDir() !== undefined;
    return { wall: wallOf(host, program, run), env: agentEnv(host.home, { ...ENV, ...(moved && { CLAUDE_CONFIG_DIR: claudeFolder(host) }) }), inside, leave, run: ["/ai/claude"], given: "/ai" };
  } catch (e) {
    leave();
    throw e;
  }
}
function wallOf(host: Host, program: string, run: string): Wall {
  const at = claudeFolder(host), own = kept(host);
  const places: Place[] = [{ type: "empty", at }, { type: "write", from: realpathSync(signIn(host)), at: join(at, SIGN_IN) }, { type: "write", from: join(own, "projects"), at: join(at, "projects") }];
  const rules = (from: string, to: string) => { if (existsSync(from)) places.push({ type: "read", from: realpathSync(from), at: to }); };
  for (const name of ORGANISATION) rules(join(at, name), join(at, name));
  rules("/etc/claude-code", "/etc/claude-code");
  places.push(
    { type: "read", from: program, at: "/ai/claude" }, { type: "read", from: join(own, "nothing"), at: "/ai/empty" },
    { type: "read", from: join(run, "mcp.json"), at: "/ai/mcp.json" }, { type: "read", from: join(run, "settings.json"), at: "/ai/settings.json" },
  );
  for (const r of host.standIn?.reads ?? []) places.push({ type: "read", from: r, at: r });
  return { home: host.home, places, chdir: "/ai/empty" };
}

/** What a run that was cut off left: the key of its run. Only while no other run goes on. False as `clearUpAway`. */
export const clearUpClaude = (host: Host): boolean => (ON_LINUX ? (cleared(runsOf(host)), true) : clearUpAway(host, "claude"));
/** One that can't be deleted now is tried again at the next start; it neither keeps Qixi Connect from starting nor spoils an answer. */
function cleared(folder: string): void {
  try {
    rmSync(folder, { recursive: true, force: true });
  } catch {
    /* said above */
  }
}

const list = (v: unknown): unknown[] | undefined => (Array.isArray(v) ? v : undefined);
const nameOf = (v: unknown): string => String(typeof v === "string" ? v : ((v as { name?: unknown } | null)?.name ?? "something without a name")).slice(0, 60);
const some = (l: unknown[]) => l.slice(0, 3).map(nameOf).join(", ");

/** Its answer to `initialize`, before anything was asked of it: undefined, or what is wrong. */
export function wrongStart(r: Record<string, any>): string | undefined {
  const commands = list(r["commands"]), agents = list(r["agents"]);
  if (!commands || !agents) return "it doesn't say which commands and helpers it loaded";
  if (commands.length) return `it still has a skill or command: ${some(commands)}`;
  return agents.length ? `it still has helpers of its own: ${some(agents)}` : undefined;
}
/** Its MCP servers, before anything was asked of it. "wait": Qixi isn't connected yet. */
export function wrongServers(r: Record<string, any>, withQixi: boolean): string | undefined {
  const servers = list(r["mcpServers"]);
  if (!servers) return "it doesn't say which MCP servers it has";
  const others = servers.filter((s) => nameOf(s) !== SERVER);
  if (others.length) return `it would also use the MCP server ${some(others)}`;
  if (!withQixi) return servers.length ? "it has an MCP server that it wasn't given" : undefined;
  const status = (servers[0] as { status?: unknown } | undefined)?.status;
  if (servers.length === 1 && status === "connected") return undefined;
  return servers.length > 1 ? "it names Qixi twice" : status === "pending" ? "wait" : "it doesn't reach Qixi";
}
/** Its first line once it was asked: all it has loaded. */
export function wrongInit(e: Record<string, any>): string | undefined {
  const version = wrongVersion(e["claude_code_version"]);
  if (version) return version;
  const [tools, servers, commands, skills, plugins] = ["tools", "mcp_servers", "slash_commands", "skills", "plugins"].map((k) => list(e[k]));
  if (!tools || !servers || !commands || !skills || !plugins) return "it doesn't say all that it loaded";
  const others = tools.filter((t) => !mayUse(t));
  if (others.length) return `it has a tool that isn't Qixi's: ${some(others)}`;
  const s = wrongServers({ mcpServers: servers }, true);
  if (s) return s === "wait" ? "it doesn't reach Qixi" : s;
  if (skills.length) return `it still has the skill ${some(skills)}`;
  if (plugins.length) return `it still has the plugin ${some(plugins)}`;
  if (commands.length) return `it still has the command ${some(commands)}`;
  // Not every version names them; then there is no tool to start one with either.
  if (e["agents"] !== undefined && list(e["agents"])?.length !== 0) return "it still has helpers of its own";
  return e["permissionMode"] === "dontAsk" ? undefined : "it doesn't refuse what isn't allowed";
}
const notUsed = (version: string | undefined, wrong: string) => `Claude Code${version ? ` ${version}` : ""} isn't used: ${wrong}.`;

/** An "@" before a path would put that file into the words, if all else failed: with a space after it, it is only an "@". And never first a "/", "!" or "#", which are orders to it. */
export const asWords = (text: string): string => `Message from the chat of Qixi:\n\n${text.replace(/@(?=["'\\/~.$]|[^\s@]*[/\\])/g, "@ ")}`;

const args = (r: Room, conversation?: string): string[] => [
  ...r.run, "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
  "--tools", "", "--strict-mcp-config", "--mcp-config", join(r.given, "mcp.json"), "--setting-sources", "", "--settings", join(r.given, "settings.json"), "--restricted",
  "--disable-slash-commands", "--no-chrome", "--permission-mode", "dontAsk", "--permission-prompts", "none", "--allowedTools", `mcp__${SERVER}`,
  "--append-system-prompt", ABOUT, ...(conversation ? ["--resume", conversation] : []),
];
/** FITTED: the pages describe what is asked and answered (`initialize`, `mcpServerStatus`), not how it is written on the line. That is from the maker's own open-source SDK (github.com/anthropics/claude-agent-sdk-python, _internal/query.py, read 2026-12-30). */
const request = (id: string, subtype: "initialize" | "mcp_status") => JSON.stringify({ type: "control_request", request_id: id, request: { subtype, ...(subtype === "initialize" && { hooks: null }) } });
function answerTo(e: Record<string, any>): { id: string; ok: boolean; is: Record<string, any> } | undefined {
  const r = e["type"] === "control_response" ? e["response"] : undefined;
  return r && typeof r === "object" ? { id: String(r.request_id), ok: r.subtype === "success" && !!r.response && typeof r.response === "object", is: r.response ?? {} } : undefined;
}

async function versionIn(r: Room, signal?: AbortSignal): Promise<string | undefined> {
  const said: string[] = [];
  await runInWall({ ...r, command: [...r.run, "--version"], ms: 20_000, ...(signal && { signal }), line: (l) => void said.push(l) });
  return /^(\d+\.\d+\.\d+\S*) \(Claude Code\)$/m.exec(said.join("\n"))?.[1];
}
const PAYS: Record<string, string> = { "claude.ai": "signed in with your Claude account, so it counts towards your plan", oauth_token: "signed in with a token of your Claude account", api_key: "signed in with an API key, which is paid by use", api_key_helper: "signed in as your organisation set it up", third_party: "signed in at another provider, who bills it" };

export const claude: Agent = {
  ai: "claude",
  from: "https://code.claude.com/docs/en/setup",
  signIn: "Open a terminal, type claude, press Enter and follow what it says to sign in.",

  /** While a message is answered: what was found last, so that nobody waits minutes for it. */
  async look(host): Promise<Look> {
    const at = claudeFolder(host), last = found_.get(at);
    if (last && answering.has(at)) return last;
    const l = await lookNow(host);
    found_.set(at, l);
    return l;
  },

  async ask(host, a: Ask): Promise<Answer> {
    const found = find(host);
    if (!found || (found.script && !host.standIn)) return { type: "error", kind: "notInstalled" };
    const off = notHere(host);
    if (off) return { type: "error", kind: "failed", says: off };
    if (!existsSync(signIn(host))) return { type: "error", kind: "notSignedIn" };
    const until = Date.now() + a.ms, at = claudeFolder(host), time = AbortSignal.timeout(a.ms), hold = await turn(host, AbortSignal.any([a.signal, time]));
    if (!hold) return { type: "error", kind: a.signal.aborted ? "stopped" : "tooLong" };
    answering.add(at);
    try {
      for (let again = false; ; again = true) {
        const sees = whichSignIn(host);
        if (!sees) return { type: "error", kind: "notSignedIn" };
        if (moreNames(host)) return { type: "error", kind: "failed", says: MORE_NAMES };
        // Renewed by the person's own Claude Code meanwhile: this run would try that again with the old one. It is ended, and begun anew if nothing was seen of it.
        const old = new AbortController();
        let begun = false, end: Answer, watch: NodeJS.Timeout | undefined, r: Room | undefined;
        try {
          r = room(host, found.path, hold.inside, a.qixi);
          watch = setInterval(() => renewed(host, sees) && old.abort(), 250);
          end = await answer(r, { ...a, ms: Math.max(1, until - Date.now()), signal: AbortSignal.any([a.signal, old.signal]), say: (s) => ((begun ||= s.type === "text" || s.type === "tool"), a.say(s)) });
        } finally {
          clearInterval(watch);
          await r?.leave();
        }
        if (end.type === "done" || a.signal.aborted || !["stopped", "notSignedIn"].includes(end.kind) || !renewed(host, sees)) return end;
        if (begun || again) return { type: "error", kind: "failed", says: "Claude Code renewed its sign-in in another window meanwhile, so this was ended. Send your message again." };
      }
    } finally {
      answering.delete(at);
      await hold.release();
    }
  },
};

async function lookNow(host: Host): Promise<Look> {
  const found = find(host);
  if (!found) return { ai: "claude", state: "missing" };
  const base = { ai: "claude" as const, path: found.path };
  if (found.script && !host.standIn) return { ...base, state: "missing", off: "This Claude Code is a script and not the program itself, so Qixi Connect can't lock it in. Install it as its maker's page says." };
  const off = notHere(host);
  if (off) return { ...base, state: "missing", off };
  if (!existsSync(signIn(host))) return { ...base, state: "signedOut" };
  let hold: Hold | undefined, r: Room | undefined;
  try {
    if (moreNames(host)) return { ...base, state: "missing", off: MORE_NAMES };
    hold = await turn(host);
    r = room(host, found.path, hold!.inside);
  } catch (e) {
    await hold?.release();
    return { ...base, state: "missing", off: (e as Error).message };
  }
  try {
    const version = await versionIn(r), old = wrongVersion(version);
    if (!version) return { ...base, state: "missing", off: "Claude Code is there but doesn't start." };
    if (old) return { ...base, version, state: "missing", off: notUsed(version, old) };
    // Of its answer only the way of signing in is taken: the account's name can be in it.
    const said: string[] = [], signed = await runInWall({ ...r, command: [...r.run, "auth", "status"], ms: 20_000, line: (l) => void said.push(l) });
    if (signed.why !== "exit" || signed.code !== 0) return { ...base, version, state: "signedOut" };
    const pays = PAYS[String(json(said.join("\n"))?.["authMethod"])];
    // Asked nothing, so this costs nothing.
    let wrong: string | undefined = "it doesn't say what it loaded";
    await runInWall({
      ...r, command: args(r), ms: 45_000, open: (write) => write(request("start", "initialize")),
      line: (l) => {
        const a = answerTo(json(l) ?? {});
        if (a?.id !== "start") return undefined;
        if (a.ok) wrong = wrongStart(a.is);
        return "end";
      },
    });
    return { ...base, version, state: "ready", ...(pays && { pays }), ...(wrong && { off: notUsed(version, plain(wrong, [])) }) };
  } finally {
    await r.leave();
    await hold!.release();
  }
}

/** What its own error means: its texts are on its page "errors"; the categories in agent-sdk/typescript, `SDKAssistantMessageError`. */
export function faultOfClaude(text: string, kind: string, secrets: string[]): Answer {
  const says = plain(text, secrets), more = says && { says };
  if (["rate_limit", "billing_error"].includes(kind) || /hit your .{0,60}(limit|budget)|credit balance is too low/i.test(text)) return { type: "error", kind: "limit", ...more };
  if (["authentication_failed", "oauth_org_not_allowed"].includes(kind) || /failed to authenticate|not logged in|run \/login|session expired/i.test(text)) return { type: "error", kind: "notSignedIn", ...more };
  if (/unable to connect to api|can't reach the api|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|ETIMEDOUT/i.test(text)) return { type: "error", kind: "failed", says: "Claude Code can't reach Anthropic: is this computer on the internet?" };
  return faultOf(text, secrets);
}

/** One message, in the room that was made for it. */
async function answer(r: Room, a: Ask): Promise<Answer> {
  const secrets = [a.qixi.key], until = Date.now() + a.ms, failed_ = (says: string): Answer => ({ type: "error", kind: "failed", says: plain(says, secrets) });
  const version = await versionIn(r, a.signal), old = wrongVersion(version);
  if (a.signal.aborted) return { type: "error", kind: "stopped" };
  if (old) return failed_(notUsed(version, old));

  let wrong = "", refused = "", failed = "", kind = "", answered = false, finished = false, model = "", given = false, checked = false, late: NodeJS.Timeout | undefined;
  const says = (m: unknown) => { if (typeof m === "string" && m && !m.startsWith("<") && m !== model) a.say({ type: "model", model: (model = m) }); };
  const once = async (conversation?: string) => {
    let write = (_: string) => {}, asked = 0;
    const from = Date.now();
    given = checked = false;
    const bad = (w: string): "stop" => ((wrong = w), "stop"), foreign = (w: unknown): "stop" => ((refused = nameOf(w)), "stop");
    const end = await runInWall({
      ...r, ms: Math.max(1, until - Date.now()), signal: a.signal, command: args(r, conversation),
      // As with Codex: a renewal of the sign-in comes before the first answer, and isn't cut off.
      past: (l) => /^\{"type":"(assistant|stream_event|user|result)"/.test(l),
      open: (w) => (write = w)(request("start", "initialize")),
      line: (l) => {
        const e = json(l);
        if (!e) return undefined;
        const type = e["type"], sub = String(e["subtype"] ?? "");
        const to = answerTo(e);
        if (to?.id === "start") {
          const w = to.ok ? wrongStart(to.is) : "it doesn't say what it loaded";
          if (w) return bad(w);
          write(request("servers-0", "mcp_status"));
        } else if (to && to.id === `servers-${asked}`) {
          const w = to.ok ? wrongServers(to.is, true) : "it doesn't say which MCP servers it has";
          if (w === "wait" && Date.now() - from < 40_000) return void (late = setTimeout(() => write(request(`servers-${++asked}`, "mcp_status")), 500));
          if (w) return bad(w === "wait" ? "it doesn't reach Qixi" : w);
          // Only now, and once.
          if (!given) (given = true), write(JSON.stringify({ type: "user", message: { role: "user", content: asWords(a.text) }, parent_tool_use_id: null }));
        } else if (type === "control_request") return foreign(`${String(e["request"]?.tool_name ?? "")} a question that nobody can answer`.trim());
        else if (type === "system" && sub.startsWith("hook_")) return bad("it runs a hook");
        else if (type === "system" && sub === "plugin_install") return bad("it installs a plugin");
        else if (type === "system" && sub === "permission_denied" && !mayUse(e["tool_name"])) return foreign(e["tool_name"]);
        else if (type === "system" && sub === "api_retry") kind = String(e["error"] ?? "");
        else if (type === "system" && sub === "init") {
          const w = wrongInit(e);
          if (w) return bad(w);
          checked = true;
          if (typeof e["session_id"] === "string") a.say({ type: "conversation", id: e["session_id"] });
          a.say({ type: "working" });
          says(e["model"]);
        } else if (type === "result") {
          finished = !e["is_error"] && sub === "success";
          if (!finished) failed = [e["result"], ...(list(e["errors"]) ?? [])].find((x) => typeof x === "string" && x) ?? failed;
          return "end";
        } else if (type === "assistant" || type === "user" || type === "stream_event") {
          // Nothing is taken from one that hasn't said what it loaded.
          if (!checked) return bad("it works before it says what it loaded");
          if (e["parent_tool_use_id"]) return foreign("a helper of its own");
          const content = list(e["message"]?.content) ?? [];
          if (type === "assistant" && e["error"]) (kind = String(e["error"])), (failed = content.map((c: any) => (typeof c?.text === "string" ? c.text : "")).join(" ").trim() || failed);
          else for (const c of content as Record<string, any>[]) {
            if (type === "user") { if (c?.["type"] === "tool_result") a.say({ type: "toolDone", id: String(c["tool_use_id"]), ok: !c["is_error"] }); }
            else if (c?.["type"] === "text" && typeof c["text"] === "string") for (const text of blocks(c["text"], CONNECT_LIMITS.block)) (answered = true), a.say({ type: "text", text });
            else if (c?.["type"] === "tool_use" && mayUse(c["name"])) {
              if (QIXIS.test(c["name"])) a.say({ type: "tool", id: String(c["id"]), name: String((c["name"] === "mcp__qixi__call_tool" && c["input"]?.name) || c["name"].slice("mcp__qixi__".length)) });
            } else if (/tool_use/.test(String(c?.["type"]))) return foreign(c["name"] ?? c["type"]); // Also its maker's own, which run on their side.
          }
          if (type === "assistant" && !e["error"]) says(e["message"]?.model);
        }
        return undefined;
      },
    });
    clearTimeout(late);
    return end;
  };
  let end = await once(a.conversation);
  // Gone on this computer, or begun with another sign-in, to whom its words don't belong: a new one. Only when nothing at all had begun.
  if (a.conversation && end.why === "exit" && !answered && !finished && /no conversation found|this session was started with/i.test(`${failed} ${end.err}`) && !a.signal.aborted) (failed = kind = ""), (end = await once());
  if (end.why === "stopped") return { type: "error", kind: "stopped" };
  if (end.why === "tooLong") return { type: "error", kind: "tooLong" };
  if (end.why === "refused") return failed_(wrong ? notUsed(version, wrong) : `Ended, because it reached for something that isn't Qixi's: ${refused.slice(0, 80)}.`);
  if (end.why === "tooMuch") return failed_("It wrote more than Qixi Connect takes.");
  if (finished && answered) return { type: "done" };
  if (finished) return failed_("It ended without an answer.");
  return faultOfClaude(failed || end.err || "It ended without an answer.", kind, secrets);
}

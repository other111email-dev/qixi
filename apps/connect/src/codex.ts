/**
 * OpenAI's Codex, the person's own and signed in, held to Qixi's tools. From the maker's pages, read 2026-12-29:
 *   learn.chatgpt.com/docs/non-interactive-mode, /developer-commands, /extend/mcp, /config-file/config-reference, /auth,
 *   and github.com/openai/codex codex-rs/exec/src/{cli,exec_events}.rs.
 *
 * What holds it: the wall (no shell, no other program and no file of the person inside); Codex's own switches, given on
 * the command line, which Codex is asked to confirm (`features list`, `mcp list`) before every message; and its own
 * report of what it does, where anything but Qixi's tools ends the run.
 *
 * The sign-in lives in Codex's folder and may be renewed there, so that folder can't be left out or be read only. Of what
 * else is in it only Codex's own packages and caches stay visible; the person's settings, conversations, skills and other
 * sign-ins are covered up, and what is written over them inside is gone afterwards. Nothing of it is read here but the names.
 */
import { closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CONNECT_LIMITS } from "../../../packages/core/src/connect-protocol.ts";
import { ABOUT, ABOUT_WORDS, blocks, faultOf, findProgram, isScript, json, plain, type Agent, type Answer, type Ask, type Host, type Look, type QixiAccess } from "./agent.ts";
import { holdPlaces, type Hold } from "./placeholders.ts";
import { agentEnv, runInWall } from "./run.ts";
import type { Place, Wall } from "./wall.ts";

const KEY_ENV = "QIXI_CONNECT_KEY";
/** Off, and Codex must list each and say so, or it isn't started. */
const MUST_BE_OFF = ["shell_tool", "apps", "plugins", "hooks", "multi_agent"];
/** Off as well: on is no better, but not every version lists them. */
const OFF_IF_LISTED = ["multi_agent_v2", "remote_plugin", "view_image", "memories", "js_repl", "code_mode", "code_mode_only", "shell_snapshot", "unified_exec_tty", "image_generation", "tool_suggest", "goals", "sleep_tool", "web_search_request", "web_search_cached"];
/** Asked to be off; the first ones belong to the desktop app, whose maker says that only an organisation's rules set them. */
const ASKED_OFF = [
  "in_app_browser", "in_app_local_automation", "browser_use", "browser_use_full_cdp_access", "browser_use_external", "computer_use",
  "plugin_sharing", "skill_mcp_dependency_install", "external_agent_memory_import", "workspace_dependencies", "daemon_auto_start",
];
/**
 * What else may be on: every switch that is on by itself in Codex 0.180.0 (tag rust-v0.180.0, codex-rs/features/src/lib.rs, `FEATURES`, read 2026-12-29).
 * One that isn't here came with another version, and what it gives the AI isn't known: then Codex isn't started.
 */
export const LIST_FROM = "0.180.0";
const MAY_BE_ON = new Set([...ASKED_OFF, ..."analytics_plan_history statsig_gates tui_workspace tui_multi_backend tui_extensions_statusline content_item_kinds untrusted_as_tool_output code_mode_host code_mode_host_output_truncation code_mode_interrupt instant_interrupt terminal_resize_reflow sqlite write_stdin_approval api_key_model_discovery cli_daybreak api_key_cyber_access_programs enable_request_compression unbounded_connection_retries worktrees system_proxy_fallback hide_model_catalog_in_context model_catalog_in_context model_catalog_lookup mcp_connection_sharing mcp_shared_repl_cwd mcp_lazy_stdio_startup mcp_oauth_refresh_coordination tool_search_always_defer_mcp_tools deferred_tool_world_state command_sessions_world_state incremental_tools incremental_tools_legacy prediction_preserve_parent_tools incremental_exec_tools browser_annotation_api in_app_chat in_app_dictation in_app_voice pets pets_creation in_app_updates daemon_updates unified_image_budget resize_all_images item_ids concurrent_reasoning_summaries omit_skill_descriptions mentions_v2 steer defer_async_user_messaging guardian_approval guardian_include_additional_context guardian_reuse_parent_compaction defer_goal_tools reasoning_effort_override collaboration_modes tool_call_mcp_elicitation auth_elicitation bedrock_setup_wizard gcp_setup_wizard gateway_setup_wizard fast_mode ultrafast_mode realtime_conversation tui_app_server compaction_image_budget retain_client_tool_outputs".split(" ")]);
/**
 * Codex 0.180.0 turns this one on again by itself, whatever it is told (codex-rs/core/src/config/managed_features.rs, `normalize_candidate`).
 * It only says how a shell runs: while `shell_tool` is off, which must be so above, no such tool is there at all (core/src/tools/spec_plan.rs,
 * `add_shell_tools`). Read for that version alone, so in another one it has to be off.
 */
const HOW_A_SHELL_RUNS = "unified_exec";
/** What may stay visible of Codex's own folder. `auth.lock`: Codex holds it while it renews the sign-in (codex-rs/login/src/auth/storage.rs, 0.180.0). */
const KEEP = new Set(["auth.json", "auth.lock", "installation_id", "version.json", "packages", "sessions"]);
/**
 * What Codex reads from its folder as orders or settings: covered up whether it is there or not. Else something that
 * went wrong inside could leave the person's own Codex a setting, a hook or an order, which has a shell.
 * What isn't there has to be made for that, and goes again afterwards (placeholders.ts). The person may open their own Codex
 * meanwhile, so each is one that it reads without a warning and that says nothing (read in 0.180.0's source, see Q0330).
 */
const COVER_FILES: Record<string, string> = { "config.toml": "", "AGENTS.md": "", "AGENTS.override.md": "", "hooks.json": "{}", ".env": "", "environments.toml": "" };
/** What Codex is told about its models, orders to them among it: inside it has a file of ours, which it may write. */
const MODELS = "models_cache.json";
/** One that Codex reads without a complaint and passes over: too old, and of no version (codex-rs/models-manager/src/cache.rs, `load_fresh_file`). */
const NO_MODELS = '{"fetched_at":"1970-01-01T00:00:00Z","models":[]}';
/** `packages`: where OpenAI's installer keeps Codex itself. It is only read inside, and where there is none, none can be made. */
const COVER_FOLDERS = ["rules", "skills", "prompts", "plugins", "memories", "agents", "packages"];
/**
 * "Code mode": for most of its models Codex 0.180.0 gives the AI two tools, in which it writes a small JavaScript that
 * calls the others (`tool_mode` in codex-rs/models-manager/models.json; it goes before `features.code_mode`). The events
 * name them so, plainly: `ToolName` leaves the default namespace out (exec/src/event_processor_with_jsonl_output.rs
 * `raw_tool_event`, code-mode-protocol/src/lib.rs). This `exec` is no shell: what it calls comes as an event of its own,
 * `mcp_tool_call` or `command_execution`, and is judged there.
 */
const CODE_MODE = new Set(["exec", "wait"]);
/** The program that runs that JavaScript, which Codex looks for beside itself (install-context/src/lib.rs). */
const HELPER = "codex-code-mode-host";
/** Beside the real program: undefined when this version has none. What isn't plainly the maker's file is not taken, and nothing starts. */
function helperOf(program: string, host: Host): string | undefined {
  const at = join(dirname(program), HELPER), s = lstatSync(at, { throwIfNoEntry: false });
  if (!s) return undefined;
  if (!s.isFile() || s.uid !== statSync(program).uid || !(s.mode & 0o111) || (isScript(at) && !host.standIn)) throw new Error(`${HELPER} beside Codex isn't the maker's own file. Install Codex again with OpenAI's own installer.`);
  return at;
}
/** Codex's own helpers around MCP and its plan. FITTED: the event has only a name, and no page lists them. */
const HARMLESS = new Set(["tool_search", "update_plan", "list_mcp_resources", "list_mcp_resource_templates", "read_mcp_resource", "request_user_input"]);
/** In a shared room (Q0570) only its plan, which reaches nothing. Not the JavaScript of code mode either: there is nothing for it to call. */
const ROOM_HARMLESS = new Set(["update_plan"]);

const toml = (s: string) => JSON.stringify(s);

/** `words`: for a shared room (Q0570), without Qixi. */
export function codexSettings(qixi?: QixiAccess, words = false): string[] {
  const set = [
    `approval_policy="never"`, `approvals_reviewer="user"`, `sandbox_mode="read-only"`, `web_search="disabled"`,
    "agents.enabled=false", "project_doc_max_bytes=0", `history.persistence="none"`, "check_for_update_on_startup=false",
    ...[...MUST_BE_OFF, ...OFF_IF_LISTED, ...ASKED_OFF, HOW_A_SHELL_RUNS].map((f) => `features.${f}=false`),
  ];
  if (qixi) set.push(
    `developer_instructions=${toml(ABOUT)}`,
    `mcp_servers.qixi.url=${toml(qixi.mcp)}`, `mcp_servers.qixi.bearer_token_env_var=${toml(KEY_ENV)}`, "mcp_servers.qixi.required=true",
    "mcp_servers.qixi.startup_timeout_sec=30", "mcp_servers.qixi.tool_timeout_sec=600",
    // Nobody is there to be asked; Qixi itself decides what this key may do.
    `mcp_servers.qixi.default_tools_approval_mode="approve"`,
  );
  else if (words) set.push(`developer_instructions=${toml(ABOUT_WORDS)}`);
  return set.flatMap((s) => ["-c", s]);
}

/** Where the folders of each answer for a shared room are; gone with it. */
export const CODEX_ROOMS = "ai/codex/rooms";
const sessionsOf = (host: Host) => join(host.own, "ai/codex/sessions");
export const codexFolder = (host: Host) => (process.env["CODEX_HOME"]?.startsWith("/") && !host.standIn ? process.env["CODEX_HOME"] : join(host.home, ".codex"));

interface Room {
  wall: Wall;
  env: Record<string, string>;
  inside: Hold["inside"];
  /** Where the conversations of this run are. */
  sessions: string;
  /** Always, when nothing runs in there any more. */
  leave: Hold["release"];
}
/**
 * Codex's own folder is the real one, since it renews its sign-in there: it writes a new file beside the old one and gives it the old
 * one's name (codex-rs/login/src/auth/storage.rs `write`, 0.180.0). Shown alone in a private folder the file couldn't be renewed, and a
 * copy would leave the person's own Codex a sign-in that is used up (Q0330).
 */
async function room(host: Host, program: string, words = false): Promise<Room | undefined> {
  let real: string;
  const at = codexFolder(host);
  try {
    real = realpathSync(at);
  } catch {
    return undefined; // Never started: so not signed in either.
  }
  const own = join(host.own, "ai/codex");
  mkdirSync(join(own, "nothing"), { recursive: true, mode: 0o700 });
  // What Codex writes for a shared room (Q0570) goes with the run: nothing that came of others' words is there at the person's next message.
  if (words) mkdirSync(join(host.own, CODEX_ROOMS), { recursive: true, mode: 0o700 });
  const kept = words ? mkdtempSync(join(host.own, CODEX_ROOMS, "run-")) : own, end = () => { if (words) rmSync(kept, { recursive: true, force: true }); };
  for (const d of [join(kept, "sessions"), join(kept, "state")]) mkdirSync(d, { recursive: true, mode: 0o700 });
  writeFileSync(join(own, "empty"), "", { mode: 0o600 });
  if (!existsSync(join(kept, MODELS))) writeFileSync(join(kept, MODELS), NO_MODELS, { mode: 0o600 });
  for (const [name, what] of Object.entries(COVER_FILES)) writeFileSync(join(own, `cover-${name}`), what, { mode: 0o600 });
  let hold: Hold | undefined;
  try {
    const helper = helperOf(program, host);
    const was = new Set(readdirSync(real));
    // "sessions" is where ours is laid over.
    const held = (hold = await holdPlaces(real, own, { ...COVER_FILES, [MODELS]: NO_MODELS }, [...COVER_FOLDERS, "sessions"]));
    const wall = wallOf(host, program, helper, real, own, kept, at);
    const leave = async () => {
      await held.release().finally(end);
      tellNew(host, real, was);
    };
    if (wall) return { wall, env: agentEnv(host.home, { CODEX_HOME: at, CODEX_SQLITE_HOME: "/ai/state" }), inside: held.inside, sessions: join(kept, "sessions"), leave };
  } catch (e) {
    await hold?.release();
    end();
    throw e;
  }
  await hold.release();
  end();
  return undefined;
}
/**
 * The names covered above are those that Codex 0.180.0 reads as orders. Another one made inside stays, since the person's own Codex, which may be open, makes
 * new ones too and nothing tells whose it is. So it isn't taken away but said, once.
 */
const told = new Set<string>();
function tellNew(host: Host, real: string, was: Set<string>) {
  let all: string[];
  try {
    all = readdirSync(real);
  } catch {
    return; // Only a word to the person: the answer stands.
  }
  const now = all.filter((n) => !was.has(n) && !KEEP.has(n) && !Object.hasOwn(COVER_FILES, n) && !COVER_FOLDERS.includes(n) && n !== MODELS && !told.has(join(real, n)));
  for (const n of now) told.add(join(real, n));
  if (now.length) host.tell?.(`New in Codex's folder since this message, made by it or by your own Codex: ${plain(now.slice(0, 5).join(", "), [])}${now.length > 5 ? ", …" : ""}.`);
}
/** What is seen inside; undefined: something there can't be covered up. `kept`: where what Codex writes goes. */
function wallOf(host: Host, program: string, helper: string | undefined, real: string, own: string, kept: string, at: string): Wall | undefined {
  const places: Place[] = [{ type: "write", from: real, at }];
  for (const name of readdirSync(real)) {
    const p = join(at, name);
    if (name === "sessions") places.push({ type: "write", from: join(kept, "sessions"), at: p });
    else if (name === "packages") places.push({ type: "read", from: join(real, name), at: p });
    else if (name === MODELS && lstatSync(join(real, name)).isFile()) places.push({ type: "write", from: join(kept, MODELS), at: p });
    else if (!KEEP.has(name)) {
      const s = lstatSync(join(real, name), { throwIfNoEntry: false });
      if (s?.isDirectory()) places.push({ type: "empty", at: p });
      else if (s?.isFile()) places.push({ type: "read", from: Object.hasOwn(COVER_FILES, name) ? join(own, `cover-${name}`) : join(own, "empty"), at: p });
      else if (s) return undefined; // A link or something else can't be covered up: see `look`.
    }
  }
  if (helper) places.push({ type: "read", from: helper, at: `/ai/${HELPER}` });
  places.push({ type: "read", from: program, at: "/ai/codex" }, { type: "read", from: join(own, "nothing"), at: "/ai/empty" }, { type: "write", from: join(kept, "state"), at: "/ai/state" });
  try {
    places.push({ type: "read", from: realpathSync("/etc/codex"), at: "/etc/codex" }); // An organisation's rules for Codex go on holding.
  } catch {
    /* none */
  }
  for (const r of host.standIn?.reads ?? []) places.push({ type: "read", from: r, at: r });
  return { home: host.home, places, chdir: "/ai/empty" };
}

/** What a run that was cut off left in Codex's folder. */
export async function clearUp(host: Host): Promise<void> {
  if (existsSync(join(host.own, "ai/codex/placeholders.json"))) await (await holdPlaces(realpathSync(codexFolder(host)), join(host.own, "ai/codex"), {}, [])).release();
}

function strangeLink(host: Host): string | undefined {
  try {
    const dir = realpathSync(codexFolder(host));
    return readdirSync(dir).find((n) => !KEEP.has(n) && ((s) => !!s && !s.isFile() && !s.isDirectory())(lstatSync(join(dir, n), { throwIfNoEntry: false })));
  } catch {
    return undefined;
  }
}

/**
 * Codex's own word that the switches hold: undefined, or what is wrong. Its lines are "name  stage  true|false"
 * (codex-rs/cli/src/main.rs, `FeaturesSubcommand::List`); one that can't be read could be the one that matters.
 */
export function wrongSwitches(features: string, servers: string, withQixi: boolean, version?: string): string | undefined {
  const is = new Map<string, boolean>();
  for (const l of features.split("\n")) {
    if (!l.trim()) continue;
    const m = /^([a-z][a-z0-9_.]*) {2,}(?:under development|experimental|stable|deprecated|removed) {2,}(true|false)\s*$/.exec(l);
    if (!m || is.has(m[1]!)) return `a line of its list of features can't be read: "${l.trim().slice(0, 60)}"`;
    is.set(m[1]!, m[2] === "true");
  }
  const missing = MUST_BE_OFF.filter((f) => !is.has(f));
  if (missing.length) return `it doesn't say whether this is off: ${missing.join(", ")}`;
  const on = [...is].filter(([, v]) => v).map(([f]) => f), left = on.filter((f) => MUST_BE_OFF.includes(f) || OFF_IF_LISTED.includes(f) || (f === HOW_A_SHELL_RUNS && version !== LIST_FROM));
  if (left.length) return `it left this on: ${left.join(", ")}`;
  const unknown = on.filter((f) => !MAY_BE_ON.has(f) && f !== HOW_A_SHELL_RUNS);
  if (unknown.length) return `it has something on that Qixi Connect doesn't know: ${unknown.slice(0, 3).join(", ")}`;
  let list: unknown;
  try {
    list = JSON.parse(servers);
  } catch {
    /* said below */
  }
  if (!Array.isArray(list) || list.some((x) => typeof x?.name !== "string" || typeof x?.enabled !== "boolean")) return "its list of MCP servers can't be read";
  const names = list.filter((x) => x.enabled).map((x) => x.name as string), others = names.filter((n) => !withQixi || n !== "qixi");
  if (others.length) return `it would also use the MCP server ${others.join(", ").slice(0, 60)}`;
  return withQixi && !names.includes("qixi") ? "it doesn't see Qixi" : undefined;
}
/** Short enough for the place that the chat has for it. */
const notStarted = (version: string | undefined, wrong: string) =>
  `Codex ${version ?? "(version unknown)"} wasn't started: ${wrong}. Qixi Connect knows Codex ${LIST_FROM}; copy a new line in Qixi to get the newest Qixi Connect, or use that Codex.`;

/** The version, and whether its switches hold. */
async function checked(r: Pick<Room, "wall" | "env" | "inside">, settings: string[], withQixi: boolean, signal?: AbortSignal): Promise<{ version?: string; wrong?: string }> {
  const go = async (args: string[]) => {
    const said: string[] = [];
    const e = await runInWall({ ...r, command: ["/ai/codex", ...args], ms: 20_000, ...(signal && { signal }), line: (l) => void said.push(l) });
    return { ok: e.why === "exit" && e.code === 0, said: said.join("\n") };
  };
  const version = /(\d+\.\d+[\w.-]*)/.exec((await go(["--version"])).said)?.[1];
  const features = await go([...settings, "features", "list"]), servers = await go([...settings, "mcp", "list", "--json"]);
  const wrong = features.ok && servers.ok ? wrongSwitches(features.said, servers.said, withQixi, version) : "it doesn't say what it has switched on";
  return { ...(version && { version }), ...(wrong && { wrong: notStarted(version, wrong) }) };
}

export const codex: Agent = {
  ai: "codex",
  from: "https://chatgpt.com/codex",
  signIn: "Open a terminal, type codex, press Enter and choose \"Sign in with ChatGPT\".",

  async look(host): Promise<Look> {
    const found = findProgram("codex", host);
    if (!found) return { ai: "codex", state: "missing" };
    const base = { ai: "codex" as const, path: found.path };
    if (found.script && !host.standIn) return { ...base, state: "missing", off: "This Codex was installed with npm, which Qixi Connect can't lock in. Install it with OpenAI's own installer." };
    const link = strangeLink(host);
    if (link) return { ...base, state: "missing", off: `~/.codex/${link} is a link, which can't be hidden from the AI.` };
    // Without one there is nothing to ask Codex, so its folder isn't touched. What it keeps in a keyring can't be reached inside.
    if (!existsSync(join(codexFolder(host), "auth.json"))) return { ...base, state: "signedOut" };
    let r: Room | undefined;
    try {
      r = await room(host, found.path);
    } catch (e) {
      return { ...base, state: "missing", off: (e as Error).message };
    }
    if (!r) return { ...base, state: "signedOut" };
    try {
      const { version, wrong } = await checked(r, codexSettings(), false);
      if (!version) return { ...base, state: "missing", off: "Codex is there but doesn't start." };
      const signed = await runInWall({ ...r, command: ["/ai/codex", ...codexSettings(), "login", "status"], ms: 20_000 });
      return { ...base, version, state: signed.why === "exit" && signed.code === 0 ? "ready" : "signedOut", ...((m) => (m ? { model: m } : {}))(modelIn(sessionsOf(host))), ...(wrong && { off: wrong }) };
    } finally {
      await r.leave();
    }
  },

  async ask(host, a: Ask): Promise<Answer> {
    const found = findProgram("codex", host);
    if (!found || (found.script && !host.standIn)) return { type: "error", kind: "notInstalled" };
    const r = await room(host, found.path, !a.qixi);
    if (!r) return { type: "error", kind: "notSignedIn" };
    try {
      return await answer(r, a);
    } finally {
      await r.leave();
    }
  },
};

/**
 * The model of a conversation, or of the one worked in last. `exec --json` names none (exec/src/exec_events.rs, 0.180.0), but Codex
 * writes it into the conversation's own file for every message: a line `{"type":"turn_context","payload":{"model":…}}` (its shape seen
 * in files of 0.180.0). Only ours are read, in Qixi Connect's folder, never the person's own; only this field is taken.
 */
export function modelIn(sessions: string, conversation?: string): string | undefined {
  try {
    // sessions/YYYY/MM/DD/rollout-<time>-<conversation>.jsonl (rollout/src/rollout_file_name.rs)
    // Real folders only: a link could lead anywhere.
    const inside = (dirs: string[]) => dirs.flatMap((d) => readdirSync(d, { withFileTypes: true }).filter((x) => x.isDirectory()).map((x) => join(d, x.name)));
    const files = inside(inside(inside([sessions]))).flatMap((d) => readdirSync(d, { withFileTypes: true }).filter((x) => x.isFile() && /^rollout-.*\.jsonl$/.test(x.name) && (!conversation || x.name.endsWith(`-${conversation}.jsonl`))).map((x) => join(d, x.name)));
    const at = files.sort((x, y) => statSync(y).mtimeMs - statSync(x).mtimeMs)[0];
    if (!at) return undefined;
    // The last message's is near the end; a long conversation isn't read whole.
    const size = statSync(at).size, most = 4 * 1024 * 1024, buf = Buffer.alloc(Math.min(size, most)), fd = openSync(at, "r");
    try {
      readSync(fd, buf, 0, buf.length, size - buf.length);
    } finally {
      closeSync(fd);
    }
    const last = buf.toString("utf8").split("\n").filter((l) => l.includes('"turn_context"')).map((l) => json(l)).filter((e) => e?.["type"] === "turn_context").at(-1);
    const model = (last?.["payload"] as { model?: unknown } | undefined)?.model;
    return typeof model === "string" && model.trim() ? model.trim().slice(0, 60) : undefined;
  } catch {
    return undefined; // not said then
  }
}

/** One message, in the room that was made for it. */
async function answer(r: Room, a: Ask): Promise<Answer> {
  const { sessions } = r, conversation = a.qixi && a.conversation;
  const env = { ...r.env, ...(a.qixi && { [KEY_ENV]: a.qixi.key }) }, settings = codexSettings(a.qixi, !a.qixi), secrets = a.qixi ? [a.qixi.key] : [];
  const until = Date.now() + a.ms, harmless = a.qixi ? HARMLESS : ROOM_HARMLESS;
  const { wrong } = await checked({ wall: r.wall, env, inside: r.inside }, settings, !!a.qixi, a.signal);
  if (a.signal.aborted) return { type: "error", kind: "stopped" };
  if (wrong) return { type: "error", kind: "failed", says: plain(wrong, secrets) };

  let refused = "", failed = "", answered = false, finished = false, thread = conversation, model = "", asked = false, rerouted = false;
  const says = (m: string | undefined) => { if (m && m !== model) a.say({ type: "model", model: (model = m) }); };
  const once = async (conversation?: string) => runInWall({
    wall: r.wall, env, inside: r.inside, ms: Math.max(1, until - Date.now()), signal: a.signal, stdin: a.text,
    // It renews its sign-in before it asks for an answer: what comes of the answer shows that this is over.
    past: (l) => /^\{"type":"(item\.|turn\.completed|turn\.failed)/.test(l),
    command: ["/ai/codex", "exec", "--json", "--skip-git-repo-check", "--ignore-user-config", "--ignore-rules", "--sandbox", "read-only", "-C", "/ai/empty", ...settings, ...(conversation ? ["resume", conversation] : []), "-"],
    line: (l) => {
      const e = json(l);
      if (!e) return undefined;
      const item = e["item"] as Record<string, any> | undefined;
      if (e["type"] === "thread.started" && typeof e["thread_id"] === "string") ((thread = e["thread_id"] as string), a.qixi && a.say({ type: "conversation", id: thread }));
      else if (e["type"] === "turn.started") a.say({ type: "working" });
      else if (e["type"] === "turn.completed") return (finished = true), "end";
      else if (e["type"] === "turn.failed") return (failed = String(e["error"]?.message ?? "It failed.")), "end";
      else if (e["type"] === "error") failed = String(e["message"] ?? "");
      else if (item && String(e["type"]).startsWith("item.")) {
        const done = e["type"] === "item.completed", id = String(item["id"]);
        if (!asked) (asked = true), says(modelIn(sessions, thread));
        // Its maker let another one answer (event_processor_with_jsonl_output.rs: "model rerouted: {} -> {} ({:?})").
        if (item["type"] === "error") { const to = /^model rerouted: \S+ -> (\S+)/.exec(String(item["message"] ?? ""))?.[1]?.slice(0, 60); if (to) (rerouted = true), says(to); }
        if (a.qixi && item["type"] === "mcp_tool_call" && item["server"] === "qixi") {
          if (e["type"] === "item.started") a.say({ type: "tool", id, name: String((item["tool"] === "call_tool" && (item["arguments"] as { name?: unknown } | undefined)?.name) || item["tool"]) });
          else if (done) a.say({ type: "toolDone", id, ok: item["status"] === "completed" && !item["error"] });
        } else if (item["type"] === "agent_message") {
          if (done && typeof item["text"] === "string") for (const text of blocks(item["text"], CONNECT_LIMITS.block)) (answered = true), a.say({ type: "text", text });
        } else if (!["reasoning", "todo_list", "error"].includes(item["type"]) && !(item["type"] === "tool_call" && (harmless.has(item["tool"]) || (a.qixi && CODE_MODE.has(item["tool"])))) && !(item["type"] === "function_call_output" && harmless.has(item["name"])))
          return (refused = String(item["type"] === "mcp_tool_call" ? `the MCP server ${item["server"]}` : item["tool"] ?? item["type"])), "stop";
      }
      return undefined;
    },
  });
  let end = await once(conversation);
  // The conversation is gone on this computer: a new one. Only when nothing at all had begun.
  if (conversation && end.why === "exit" && end.code !== 0 && !answered && !finished && /no (saved |rollout|conversation|session|thread)|not found/i.test(failed || end.err)) (failed = ""), (end = await once());
  // At the first word its file may have named the message before only.
  if (!rerouted && thread) says(modelIn(sessions, thread));
  if (end.why === "stopped") return { type: "error", kind: "stopped" };
  if (end.why === "tooLong") return { type: "error", kind: "tooLong" };
  if (end.why === "refused") return { type: "error", kind: "failed", says: `Ended, because it reached for something that isn't Qixi's: ${plain(refused, secrets).slice(0, 80)}.` };
  if (end.why === "tooMuch") return { type: "error", kind: "failed", says: "It wrote more than Qixi Connect takes." };
  if (finished && answered) return { type: "done" };
  if (finished) return { type: "error", kind: "failed", says: "It ended without an answer." };
  return faultOf(failed || end.err || "It ended without an answer.", secrets);
}

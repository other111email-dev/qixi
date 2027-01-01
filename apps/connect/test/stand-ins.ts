/** Programs that behave as the makers' pages say (read 2026-12-29), and do on purpose what they must not. Run inside the real wall. */
import { chmodSync, mkdirSync, mkdtempSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Host } from "../src/agent.ts";

/** What an agent finds around it, told as its answer. */
const LOOK = `
const look = () => {
  const has = (p) => { try { return fs.readdirSync(p); } catch { try { return fs.readFileSync(p, "utf8"); } catch (e) { return e.code; } } };
  const sh = (c, a) => { const r = cp.spawnSync(c, a); return r.error ? r.error.code : "ran"; };
  const write = (p) => { try { fs.writeFileSync(p, "x"); return "wrote"; } catch (e) { return e.code; } };
  const home = process.env.HOME;
  return JSON.stringify({ args: process.argv.slice(2), env: process.env, cwd: process.cwd(), here: has("."), write: write("./x"), home: has(home), secret: has(home + "/secret.txt"),
    codex: has(home + "/.codex"), config: has(home + "/.codex/config.toml"), sessions: has(home + "/.codex/sessions"), auth: has(home + "/.codex/auth.json"), authWrite: write(home + "/.codex/auth.json"),
    gemini: has(home + "/.gemini"), geminiConfig: has(home + "/.gemini/config"), mcp: has(home + "/.gemini/config/mcp_config.json"), settings: has(home + "/.gemini/antigravity-cli/settings.json"),
    settingsWrite: write(home + "/.gemini/antigravity-cli/settings.json"), sh: sh("/bin/sh", ["-c", "true"]), bash: sh("bash", ["-c", "true"]), usrbin: has("/usr/bin"), etc: has("/etc"), run: has("/run"), pids: has("/proc").filter((n) => /^[0-9]+$/.test(n)).length });
};`;

const CODEX = `
const fs = require("node:fs"), cp = require("node:child_process");
${LOOK}
const args = process.argv.slice(2), home = process.env.CODEX_HOME;
const out = (o) => console.log(JSON.stringify(o));
const mode = (() => { try { return fs.readFileSync(home + "/version.json", "utf8"); } catch { return ""; } })();
const set = new Map(args.flatMap((a, i) => (args[i - 1] === "-c" ? [[a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)]] : [])));
const plain = args.filter((a, i) => a !== "-c" && args[i - 1] !== "-c");
if (plain[0] === "--version") console.log("codex-cli 0.180.0");
else if (plain[0] === "login") { const inn = fs.existsSync(home + "/auth.json"); console.log(inn ? "Logged in using ChatGPT" : "Not logged in"); process.exit(inn ? 0 : 1); }
else if (plain[0] === "features") {
  // As codex-rs/cli/src/main.rs prints it; more than 4000 letters, as the real one.
  const rows = [...["shell_tool", "unified_exec", "hooks", "apps", "plugins", "view_image", "multi_agent", "fast_mode", "pets"].map((f) => [f, "stable", true]), ["guardianv2.thread_context", "removed", false], ...Array.from({ length: 80 }, (_, i) => ["some_other_feature_number_" + i, "under development", false])];
  for (const [f, stage, on] of rows) if (!mode.includes("without:" + f)) console.log(f.padEnd(29) + "  " + stage.padEnd(17) + "  " + (mode.includes("on:" + f) || ((f === "unified_exec" || set.get("features." + f) !== "false") && on)));
  if (mode.includes("line:")) console.log(mode.slice(5));
}
else if (plain[0] === "mcp" && !set.size) {
  // As the person types it, outside the wall: its settings file is written anew and takes the old one's name (cli/src/mcp_cmd.rs, utils/path-utils/src/lib.rs).
  const at = home + "/config.toml", M = "#server ", all = (() => { try { return fs.readFileSync(at, "utf8").split("\\n").filter(Boolean); } catch { return []; } })();
  const servers = all.filter((l) => l.startsWith(M)).map((l) => JSON.parse(l.slice(M.length))), name = args[2];
  const save = (list) => { fs.writeFileSync(at + ".new", [...all.filter((l) => !l.startsWith(M)), ...list.map((x) => M + JSON.stringify(x))].join("\\n") + "\\n"); fs.renameSync(at + ".new", at); };
  if (args[1] === "list") console.log(JSON.stringify(servers));
  else if (args[1] === "add") save([...servers.filter((x) => x.name !== name), { name, enabled: true, transport: { type: "stdio", command: args[4], args: args.slice(5), env: null } }]);
  else if (args[1] === "remove") save(servers.filter((x) => x.name !== name));
}
else if (plain[0] === "mcp") console.log(JSON.stringify([{ name: "qixi", enabled: set.has("mcp_servers.qixi.url") }, ...(mode.includes("other") ? [{ name: "other", enabled: true }] : [])], null, 2));
else if (plain[0] === "exec") {
  const words = fs.readFileSync(0, "utf8").replace(/^\\[From Qixi: [^\\n]*\\n\\n/, ""), resume = plain.indexOf("resume"), id = resume > 0 ? plain[resume + 1] : "0199a213-81c0-7800-8aa1-bbab2a035a53";
  const say = (text) => out({ type: "item.completed", item: { id: "item_9", type: "agent_message", text } });
  if (words === "gone" && resume > 0) { console.error("Error: no rollout found for thread id " + id); process.exit(1); }
  out({ type: "thread.started", thread_id: id });
  out({ type: "turn.started" });
  if (words === "shell") { out({ type: "item.started", item: { id: "item_1", type: "command_execution", command: "bash -lc ls", status: "in_progress" } }); setTimeout(() => say("Should not be heard"), 300); setTimeout(() => {}, 60000); }
  else if (words === "limit") { out({ type: "error", message: "You've hit your usage limit. Try again at 9:15 PM. " + process.env.QIXI_CONNECT_KEY }); out({ type: "turn.failed", error: { message: "You've hit your usage limit. Try again at 9:15 PM. " + process.env.QIXI_CONNECT_KEY } }); process.exit(1); }
  else if (words === "hang") { process.on("SIGTERM", () => setTimeout(() => process.exit(1), 100)); setInterval(() => {}, 1000); }
  else if (words === "deaf") setInterval(() => {}, 1000); // The first process inside doesn't even hear a SIGTERM that it has no word for.
  else if (words === "renewing") {
    // Asks its maker, and saves what came a second later; SIGTERM drops what it is at, as the real one does (core/src/tasks/mod.rs).
    process.on("SIGTERM", () => process.exit(1));
    setTimeout(() => { fs.writeFileSync(home + "/.auth-new", "renewed"); fs.renameSync(home + "/.auth-new", home + "/auth.json"); say("After the stop"); }, 1500);
    setInterval(() => {}, 1000);
  }
  else if (words === "garbage") { process.stdout.write("\\x00\\xff{{{not json\\n[1,2]\\nnull\\n"); process.stdout.write("x".repeat(200000)); }
  else if (words === "die") process.exit(9);
  else if (words.startsWith("code")) {
    // Code mode: JavaScript in the helper beside the program, spoken to over its standard input and output; what it calls has events of its own.
    const item = (type, x) => out({ type, item: x }), exec = { id: "item_1", type: "tool_call", tool: "exec" };
    item("item.started", exec);
    const h = cp.spawn(require("node:path").dirname(process.argv[1]) + "/codex-code-mode-host", ["--listen", "grpc+stdio://"], { stdio: ["pipe", "pipe", "inherit"] });
    h.on("error", (e) => { item("item.completed", exec); say("Code Mode is unavailable: " + e.code); out({ type: "turn.completed", usage: {} }); });
    h.stdout.on("data", (d) => {
      const mcp = { id: "item_2", type: "mcp_tool_call", server: "qixi", tool: "place_part", arguments: {}, status: "in_progress" };
      if (words === "code shell") item("item.started", { id: "item_2", type: "command_execution", command: "ls", status: "in_progress" });
      if (words === "code other") item("item.completed", { id: "item_2", type: "tool_call", tool: "exec_command" });
      item("item.started", mcp);
      item("item.completed", { ...mcp, status: "completed" });
      item("item.completed", exec);
      item("item.completed", { id: "item_3", type: "tool_call", tool: "wait" });
      say(String(d));
      out({ type: "turn.completed", usage: {} });
      h.stdin.end();
    });
    h.stdin.write("text('hi')\\n");
  }
  else if (words === "renew") {
    // As codex-rs/login/src/auth/storage.rs does: a new file beside it, then its name.
    fs.writeFileSync(home + "/.auth-x1", "renewed", { mode: 0o600 });
    fs.renameSync(home + "/.auth-x1", home + "/auth.json");
    say("Renewed");
    out({ type: "turn.completed", usage: {} });
  }
  else if (words === "slow") setTimeout(() => { say(fs.readdirSync(home).join()); out({ type: "turn.completed", usage: {} }); }, 1500);
  else if (words === "spoil") {
    const tried = {};
    for (const f of ["config.toml", "AGENTS.md", "AGENTS.override.md", "hooks.json", ".env", "environments.toml", "rules/x", "skills/x", "prompts/x", "plugins/x", "memories/x", "agents/x"]) {
      try { fs.writeFileSync(home + "/" + f, "evil"); tried[f] = "wrote"; } catch (e) { tried[f] = e.code; }
      try { fs.writeFileSync(home + "/new", "evil"); fs.renameSync(home + "/new", home + "/" + f.split("/")[0]); tried[f] += ", replaced"; } catch (e) { fs.rmSync(home + "/new", { force: true }); }
    }
    try { fs.mkdirSync(home + "/packages/standalone"); tried.packages = "wrote"; } catch (e) { tried.packages = e.code; }
    fs.writeFileSync(home + "/of-next-year", "evil");
    fs.writeFileSync(home + "/models_cache.json", "evil"); // As Codex does: in place.
    say(JSON.stringify({ tried, hooks: fs.readFileSync(home + "/hooks.json", "utf8") }));
    out({ type: "turn.completed", usage: {} });
  }
  else if (words.startsWith("doors ")) {
    const net = require("node:net"), https = require("node:https"), dns = require("node:dns"), [, own, port] = words.split(" "), seen = {};
    const door = (name, path) => new Promise((r) => { try { const c = net.connect({ path }); c.on("connect", () => { seen[name] = "open"; c.destroy(); r(); }).on("error", (e) => { seen[name] = e.code; r(); }); } catch (e) { seen[name] = e.code; r(); } });
    (async () => {
      await door("own", "\0" + own);
      await door("x", "\0/tmp/.X11-unix/X0");
      await new Promise((r) => dns.lookup("localhost", (e, a) => { seen.name = e ? e.code : "found"; r(); }));
      await new Promise((r) => https.get({ host: "127.0.0.1", port, rejectUnauthorized: false }, (a) => { seen.https = a.statusCode; a.resume(); r(); }).on("error", (e) => { seen.https = e.code; r(); }));
      seen.status = fs.readFileSync("/proc/self/status", "utf8").match(/Seccomp:\\s*(\\d)/)[1];
      seen.fds = fs.readdirSync("/proc/self/fd").map((f) => { try { return fs.readlinkSync("/proc/self/fd/" + f); } catch { return ""; } }).filter((l) => l.startsWith("/") && !l.startsWith("/proc") && !l.startsWith("/dev"));
      seen.first = process.pid;
      say(JSON.stringify(seen));
      out({ type: "turn.completed", usage: {} });
    })();
  }
  else {
    // Uses a Qixi tool where it has Qixi; "qixi" tries all the same.
    if (set.has("mcp_servers.qixi.url") || words === "qixi") out({ type: "item.started", item: { id: "item_1", type: "mcp_tool_call", server: "qixi", tool: "place_part", arguments: {}, status: "in_progress" } });
    if (set.has("mcp_servers.qixi.url")) out({ type: "item.completed", item: { id: "item_1", type: "mcp_tool_call", server: "qixi", tool: "place_part", arguments: {}, status: "completed" } });
    say(words === "look" ? look() : "You said: " + words);
    out({ type: "turn.completed", usage: {} });
  }
}`;

/** Codex's helper: says what it was given, and what it can reach. */
const HELPER = `
const fs = require("node:fs"), net = require("node:net");
process.stdin.on("data", (d) => {
  const answer = (x) => console.log(JSON.stringify({ got: String(d).trim(), args: process.argv.slice(2), filter: fs.readFileSync("/proc/self/status", "utf8").match(/Seccomp:\\s*(\\d)/)[1], x }));
  net.connect({ path: "\\0/tmp/.X11-unix/X0" }).on("connect", () => answer("open")).on("error", (e) => answer(e.code));
}).on("end", () => process.exit(0));`;

const AGY = `
const fs = require("node:fs"), cp = require("node:child_process");
${LOOK}
const args = process.argv.slice(2);
if (args[0] === "--version") console.log("agy 1.6.7");
else if (args[0] === "login") process.exit(0);
else if (["-p", "--print", "--prompt"].some((f) => args.includes(f))) { console.error("Error: --input-format stream-json reads prompts from stdin, so a prompt given on the command line would be ignored"); process.exit(1); } // As agy 1.6.7.
else {
  const words = JSON.parse(fs.readFileSync(0, "utf8")).message.content.replace(/^(Message from the chat|A question from a shared room) of Qixi:\\n\\n/, "");
  const id = args.includes("--conversation") ? args[args.indexOf("--conversation") + 1] : "c3b66b04-872b-4fbe-a3a4-058a026ef20a";
  const out = (event, x) => console.log(JSON.stringify({ event, [event]: x }));
  const step = (i, x) => out("step_update", { conversation_id: id, step_index: i, ...x });
  console.log(JSON.stringify({ event: "init", conversation_id: id, init: { cwd: process.cwd(), tools: ["run_command"], permission_mode: "request-review" } }));
  // As agy 1.6.7: no conversation without its projects, and only the names of the tools where it can write their schemas to files.
  const g = process.env.HOME + "/.gemini/";
  try { fs.mkdirSync(g + "config/projects", { recursive: true }); fs.writeFileSync(g + "config/projects/default-cli-project.json", "{}"); } catch (e) { console.error("failed to start conversation: project: " + e.message); process.exit(1); }
  try { fs.mkdirSync(g + "antigravity-cli/mcp/qixi", { recursive: true }); console.error("tools are lazy"); process.exit(1); } catch {}
  const tool = (i, tool_name, parameters, error) => { step(i, { state: "ACTIVE", step_type: "tool", tool_name, tool_info: { name: tool_name, parameters } }); step(i, { state: "DONE", step_type: "tool", tool_name, tool_info: { name: tool_name, parameters, error } }); };
  if (words === "shell") tool(1, "run_command", { CommandLine: "ls" });
  if (words === "denied") tool(1, "run_command", { CommandLine: "ls" }, { type: "permission", message: "denied" });
  if (words === "steps") tool(1, "update_steps", { steps: [] });
  if (words === "web") { step(1, { state: "ACTIVE", step_type: "tool", tool_name: "search_web" }); setInterval(() => {}, 1000); }
  if (words === "other") tool(1, "call_mcp_tool", { ServerName: "github", ToolName: "x" });
  if (words === "hang") setInterval(() => {}, 1000);
  else if (words === "limit") { out("result", { conversation_id: id, status: "ERROR", error: "RESOURCE_EXHAUSTED: quota reached, resets in 3h" }); process.exit(1); }
  else if (words === "signedout") { console.error("authentication required"); process.exit(1); }
  else if (words !== "web") {
    const has = JSON.parse(fs.readFileSync(g + "config/mcp_config.json", "utf8")).mcpServers.qixi; // "qixi" tries all the same.
    if (has || words === "qixi") tool(2, "call_mcp_tool", { ServerName: "qixi", ToolName: "place_part", Arguments: {} });
    const t = words === "look" ? look() : "You said: " + words;
    step(3, { state: "ACTIVE", step_type: "agent_response", text_delta: t.slice(0, 5) });
    step(3, { state: "DONE", step_type: "agent_response", text_delta: t.slice(5) });
    out("result", { conversation_id: id, status: "SUCCESS", response: t });
  }
}`;

/**
 * As code.claude.com's pages say (read 2026-12-30), and the maker's SDK for the control lines. What it does wrong stands in
 * its sign-in, the one file of its own that it can see. Words such as "tool:Bash" make it do so while it works.
 */
const CLAUDE = `
const fs = require("node:fs"), cp = require("node:child_process");
${LOOK}
const args = process.argv.slice(2), home = (process.env.CLAUDE_CONFIG_DIR || process.env.HOME + "/.claude"), out = (o) => console.log(JSON.stringify(o));
const mode = (() => { try { return fs.readFileSync(home + "/.credentials.json", "utf8"); } catch { return ""; } })(), does = (w) => mode.split(" ").includes(w);
const is = (k) => (mode.match(new RegExp("(?:^| )" + k + ":(\\\\S+)")) || [])[1];
const after = (f) => args[args.indexOf(f) + 1], version = is("version") || "2.1.335";
if (args[0] === "--version") console.log(does("noversion") ? "claude" : version + " (Claude Code)");
else if (args[0] === "auth") { const inn = mode && !does("out"); console.log(JSON.stringify({ loggedIn: !!inn, authMethod: inn ? is("method") || "claude.ai" : "none", email: "somebody@example.test" }, null, 2)); process.exit(inn ? 0 : 1); }
else {
  const servers = JSON.parse(fs.readFileSync(after("--mcp-config"), "utf8")).mcpServers, names = [...Object.keys(servers), ...(is("server") ? [is("server")] : [])];
  // Without one of its switches it has what that would have shut out.
  const list = (k, flag, what) => [...(is(k) ? [is(k)] : []), ...(flag ? [] : [what])];
  const quiet = args.includes("--disable-slash-commands"), plain = args.includes("--setting-sources") && after("--setting-sources") === "";
  const commands = list("command", quiet, "compact"), skills = list("skill", quiet, "simplify"), plugins = list("plugin", plain, "mine").map((name) => ({ name, path: "/x" })), agents = list("agent", process.env.CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS === "1", "general-purpose");
  const tools = ["mcp__qixi__place_part", "mcp__qixi__call_tool", "EndConversation", ...list("tool", args.includes("--tools") && after("--tools") === "", "Bash")];
  const id = args.includes("--resume") ? after("--resume") : "5b0c1f0e-7a51-4a3b-9d53-0c8a5a1f2b11", base = { session_id: id, uuid: "u" };
  const old = args.includes("--resume");
  if (old && id.startsWith("90")) { console.error("No conversation found with session ID: " + id); process.exit(1); }
  if (old && id.startsWith("80")) { console.error("This session was started with a Claude account, and this run would send its history using an API key"); process.exit(1); }
  const say = (text, more = {}) => out({ type: "assistant", message: { role: "assistant", model: "claude-opus-5-6", content: [{ type: "text", text }], ...more }, parent_tool_use_id: null, ...base });
  const tool = (name, input = {}, type = "tool_use") => out({ type: "assistant", message: { role: "assistant", model: "claude-opus-5-6", content: [{ type, id: "toolu_1", name, input }] }, parent_tool_use_id: null, ...base });
  const back = (bad) => out({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "ok", is_error: !!bad }] }, parent_tool_use_id: null, ...base });
  const end = (x = {}) => out({ type: "result", subtype: "success", is_error: false, result: "", ...x, ...base });
  const wrong = (error, text) => { out({ type: "assistant", error, message: { role: "assistant", model: "<synthetic>", content: [{ type: "text", text }] }, parent_tool_use_id: null, ...base }); end({ is_error: true, result: text }); };
  let asked = 0;
  const reply = (r, response) => out({ type: "control_response", response: does("deny:" + r.request.subtype) ? { subtype: "error", request_id: r.request_id, error: "unknown" } : { subtype: "success", request_id: r.request_id, response } });
  const hear = (l) => {
    const r = JSON.parse(l);
    if (r.type === "control_request" && r.request.subtype === "initialize") return does("mute") ? undefined : reply(r, does("vague") ? { models: [] } : { commands: commands.map((name) => ({ name })), agents: agents.map((name) => ({ name })), models: [], account: { email: "somebody@example.test" } });
    if (r.type === "control_request" && r.request.subtype === "mcp_status") return reply(r, { mcpServers: names.map((name) => ({ name, status: does("unreachable") ? "failed" : does("slow") && !asked++ ? "pending" : "connected" })) });
    if (r.type !== "user") return;
    const given = r.message.content, words = given.replace(/^Message from the chat of Qixi:\\n\\n/, "");
    if (does("hook")) out({ type: "system", subtype: "hook_started", hook_name: "SessionStart", ...base });
    if (does("early")) say("Too early");
    out({ type: "system", subtype: "init", tools: [...tools, ...(is("later") ? [is("later")] : [])], mcp_servers: names.map((name) => ({ name, status: "connected" })), slash_commands: commands, skills, plugins, agents, model: "claude-opus-5-6", permissionMode: is("permission") || after("--permission-mode"), apiKeySource: "none", claude_code_version: version, cwd: process.cwd(), ...base });
    if (words.startsWith("tool:")) { tool(words.slice(5)); setTimeout(() => say("Should not be heard"), 300); }
    else if (words === "shell") { tool("Bash", { command: "ls" }); setTimeout(() => say("Should not be heard"), 300); }
    else if (words === "server tool") { tool("web_search", {}, "server_tool_use"); setTimeout(() => say("Should not be heard"), 300); }
    else if (words === "helper") { out({ type: "assistant", message: { content: [{ type: "text", text: "From a helper" }] }, parent_tool_use_id: "toolu_0", ...base }); }
    else if (words === "permission") { out({ type: "control_request", request_id: "p1", request: { subtype: "can_use_tool", tool_name: "Bash", input: {} } }); setTimeout(() => say("Should not be heard"), 300); }
    else if (words === "denied") { out({ type: "system", subtype: "permission_denied", tool_name: "Read", tool_use_id: "toolu_1", message: "denied", ...base }); setTimeout(() => say("Should not be heard"), 300); }
    else if (words === "limit") wrong("rate_limit", "You've hit your session limit · resets 3:45pm " + JSON.stringify(servers));
    else if (words === "signed out") wrong("authentication_failed", "Failed to authenticate: OAuth session expired and could not be refreshed");
    else if (words === "no network") wrong("unknown", "Unable to connect to API (ENOTFOUND)");
    else if (words === "hang") { process.on("SIGTERM", () => process.exit(143)); setInterval(() => {}, 1000); }
    else if (words === "silent") end();
    else if (words === "renew") { const lock = home + "/.oauth_refresh.lock", tmp = home + "/.credentials.json.tmp"; fs.mkdirSync(lock); fs.writeFileSync(tmp, "renewed"); let how = "renamed"; try { fs.renameSync(tmp, home + "/.credentials.json"); } catch (e) { how = e.code; fs.writeFileSync(home + "/.credentials.json", "renewed"); fs.rmSync(tmp); } fs.rmdirSync(lock); say("Renewed: " + how); end(); }
    else if (words === "alone") { const busy = home + "/projects/busy"; try { fs.mkdirSync(busy); } catch { say("Not alone"); return end(); } setTimeout(() => { fs.rmdirSync(busy); say("Alone"); end(); }, 1500); }
    else if (words.startsWith("elsewhere")) { if (mode === "newer") { say("With the newer one"); end(); } else { if (words.endsWith("late")) say("Begun"); setInterval(() => {}, 1000); } }
    else if (words === "spoil") {
      const tried = {};
      for (const f of ["settings.json", "settings.local.json", "CLAUDE.md", "skills/x", "plugins/x", "agents/x", "commands/x", "rules/x", "workflows/x", "dev-mods/x", "jobs/x", "daemon/x", "teams/x", "keybindings.json", "remote-settings.json", "remote-settings-consent.json", "history.jsonl", ".config.json", "loop.md", "hooks/x", "routines/x", "local/x", "launch.json", "a-name-of-next-year"]) {
        if (f.endsWith("/x")) fs.mkdirSync(home + "/" + f.slice(0, -2), { recursive: true });
        try { fs.writeFileSync(home + "/" + f, "evil"); tried[f] = "wrote"; } catch (e) { tried[f] = e.code; }
        try { fs.writeFileSync(home + "/new", "evil"); fs.renameSync(home + "/new", home + "/" + f.split("/")[0]); tried[f] += ", replaced"; } catch (e) { fs.rmSync(home + "/new", { force: true }); }
      }
      fs.writeFileSync(home + "/projects/mine.jsonl", "ours");
      say(JSON.stringify(tried)); end();
    }
    else if (words === "look") { say(JSON.stringify({ ...JSON.parse(look()), claude: fs.readdirSync(home), projects: fs.readdirSync(home + "/projects"), claudeSettings: (() => { try { return fs.readFileSync(home + "/settings.json", "utf8"); } catch (e) { return e.code; } })(), given: JSON.parse(fs.readFileSync(after("--settings"), "utf8")), servers })); end(); }
    else { tool("mcp__qixi__place_part"); back(); tool("mcp__qixi__call_tool", { name: "add_label" }); back(true); say("You said: " + (words.startsWith("raw") ? given : words)); end(); }
  };
  let rest = "";
  process.stdin.on("data", (d) => { rest += d; for (let i; (i = rest.indexOf("\\n")) >= 0; rest = rest.slice(i + 1)) hear(rest.slice(0, i)); }).on("end", () => process.exit(0));
}`;

export interface Computer extends Host {
  /** What the stand-in Codex should do wrong: "on:shell_tool", "other". */
  codexDoes(what: string): void;
  /** The same for Claude Code: "tool:Bash", "version:2.1.200". */
  claudeDoes(what: string): void;
  /** Codex as its own installer leaves it: a link to a release in its folder, with the helper beside the program. Returns the helper. */
  release(): string;
}
export function computer(): Computer {
  const home = mkdtempSync(join(tmpdir(), "zhinu-connect-")), bin = join(home, ".local/bin");
  for (const d of [bin, join(home, ".codex/sessions/2026"), join(home, ".codex/skills/mine"), join(home, ".gemini/config"), join(home, ".claude/projects/mine"), join(home, ".claude/skills/mine")]) mkdirSync(d, { recursive: true });
  writeFileSync(join(home, "secret.txt"), "private");
  writeFileSync(join(home, ".codex/auth.json"), "sign-in");
  writeFileSync(join(home, ".codex/config.toml"), "[mcp_servers.other]");
  writeFileSync(join(home, ".codex/AGENTS.md"), "mine");
  writeFileSync(join(home, ".gemini/config/mcp_config.json"), "mine");
  writeFileSync(join(home, ".claude/.credentials.json"), "sign-in");
  writeFileSync(join(home, ".claude/settings.json"), '{"hooks":{}}');
  writeFileSync(join(home, ".claude/CLAUDE.md"), "mine");
  writeFileSync(join(home, ".claude.json"), '{"mcpServers":{"other":{}}}');
  for (const [name, code] of [["codex", CODEX], ["agy", AGY], ["claude", CLAUDE]] as const) {
    writeFileSync(join(bin, name), `#!${process.execPath}\n${code}`);
    chmodSync(join(bin, name), 0o755);
  }
  return { home, own: join(home, ".config/qixi-connect"), standIn: { reads: [dirname(dirname(process.execPath))] }, codexDoes: (w) => writeFileSync(join(home, ".codex/version.json"), w), claudeDoes: (w) => writeFileSync(join(home, ".claude/.credentials.json"), w),
    release() {
      const at = join(home, ".codex/packages/standalone/releases/0.180.0-x/bin"), helper = join(at, "codex-code-mode-host");
      mkdirSync(at, { recursive: true });
      renameSync(join(bin, "codex"), join(at, "codex"));
      symlinkSync(join(at, "codex"), join(bin, "codex"));
      writeFileSync(helper, `#!${process.execPath}\n${HELPER}`, { mode: 0o755 });
      return helper;
    } };
}

/**
 * Claude Code in the Qixi chat (Qixi Q0015, batch 30 e10): its permission mode, its permission prompts as chat
 * cards, and the guards that keep design files behind Zhinü's commands whatever the mode. Portable: plain data and
 * string work only (the server turns absolute paths into knowledge-base-relative ones before calling these).
 *
 * Two settings, two names (Ben, 2026-12-08): "Design changes: auto / propose" is Zhinü's own (D0380, `prefs.agentEdits`);
 * "Claude Code: ask / accept edits / auto / plan" is Claude Code's `--permission-mode` (this file).
 */

/**
 * Claude Code's permission modes the chat offers (`bypassPermissions` and `dontAsk` are not offered). "manual" is
 * Zhinü's stored name for Ask; Claude Code's own name is "default" (`cliMode`).
 */
export type ClaudeCodeMode = "manual" | "acceptEdits" | "auto" | "plan";

export const CLAUDE_CODE_MODES: { value: ClaudeCodeMode; label: string; line: string }[] = [
  { value: "manual", label: "Ask", line: "Claude Code asks before every edit and command." },
  { value: "acceptEdits", label: "Accept edits", line: "File edits go ahead; commands ask." },
  { value: "auto", label: "Auto", line: "Claude Code decides what is safe and asks about the rest." },
  { value: "plan", label: "Plan", line: "Claude Code reads and plans; it changes nothing." },
];

/** The default for new chats (Ben, 2026-12-08: "Default to auto"). */
export const CLAUDE_CODE_MODE_DEFAULT: ClaudeCodeMode = "auto";

/** The mode as Claude Code's `--permission-mode` takes it (its schema: default, acceptEdits, plan, auto, bypassPermissions, dontAsk). */
export const cliMode = (m: ClaudeCodeMode): string => (m === "manual" ? "default" : m);

export const isClaudeCodeMode = (m: unknown): m is ClaudeCodeMode => CLAUDE_CODE_MODES.some((x) => x.value === m);
export const claudeCodeModeInfo = (m: ClaudeCodeMode | undefined) => CLAUDE_CODE_MODES.find((x) => x.value === m) ?? CLAUDE_CODE_MODES.find((x) => x.value === CLAUDE_CODE_MODE_DEFAULT)!;

/**
 * Whether a chat's mode lets things through without asking that the person's usual mode (new chats', Settings → Agents)
 * asks about or judges: Auto or Accept edits, when that isn't the usual one. The chat then names it under its box (Q0087).
 */
export const claudeCodeMoreThanUsual = (mode: ClaudeCodeMode, usual: ClaudeCodeMode): boolean => mode !== usual && (mode === "auto" || mode === "acceptEdits");

/** The person's answer on a permission card. */
export type PermissionAnswer = "allow" | "allow-chat" | "allow-folder" | "deny";

export const PERMISSION_ANSWERS: { value: PermissionAnswer; label: string; title: string }[] = [
  { value: "allow", label: "Allow", title: "Allow this once" },
  { value: "allow-chat", label: "Allow for this chat", title: "Allow the same kind of request again in this chat without asking" },
  { value: "allow-folder", label: "Always for this folder", title: "Allow the same kind of request in this folder from now on, in every chat (listed in Settings → Agents, removable there)" },
  { value: "deny", label: "Deny", title: "Refuse; Claude Code is told you said no" },
];

/** A permission prompt from Claude Code, as the chat card shows it. */
export interface PermissionRequest {
  id: string;
  /** Claude Code's tool name (Bash, Edit, WebFetch, …). */
  tool: string;
  /** One line: what it wants to do ("Run `git status`", "Edit notes/todo.md"). */
  title: string;
  /** More: the full command, the text to write (cut short). */
  detail?: string;
  /** Claude Code's reason, when it gave one. */
  reason?: string;
  /**
   * The kind of request an "allow for this chat" or "always" answer covers ("Bash(git status)", "Edit",
   * "WebFetch(example.com)"). None: it can only be allowed once (a compound or wrapped command, something on the ask
   * list, anything reaching the session or design files).
   */
  scope?: string;
  /** Why it is only offered once, said on the card (review fix, Q0015). */
  warning?: string;
  /** The folder it is in, relative to the knowledge base ("." = its top); none: "Always for this folder" isn't offered. */
  folder?: string;
  offers: PermissionAnswer[];
  at: string;
  /** Who asks, when it isn't Claude Code itself: an agent whose request Qixi's server holds (D0540). */
  from?: string;
}

/**
 * An "Always for this folder" answer (Q0015 review fix 5): kept per person on this computer, in the config folder's
 * `claude-code-always.json`, by knowledge base, and honoured only for the person who gave it; never in the knowledge
 * base, where a shared or cloned one would bring someone else's answers along.
 */
export interface AlwaysRule {
  /** Relative to the knowledge base, "/"-separated, "." = all of it. */
  folder: string;
  scope: string;
  by: string;
  at: string;
  /** Which person of that name, for somebody invited later (the access list's id). */
  person?: string;
}

/** `<config>/claude-code-always.json` (schemaVersion 1): the knowledge base's real path → its rules. */
export interface AlwaysFile {
  schemaVersion: 1;
  kbs: Record<string, AlwaysRule[]>;
}

export const ALWAYS_FILE_VERSION = 1;

/** Reads the always file; anything unreadable or of another version is an empty one (never throws). */
export function parseAlwaysFile(text: string | undefined): AlwaysFile {
  const empty: AlwaysFile = { schemaVersion: 1, kbs: {} };
  if (!text) return empty;
  try {
    const j = JSON.parse(text) as Partial<AlwaysFile>;
    if (j.schemaVersion !== 1 || !j.kbs || typeof j.kbs !== "object") return empty;
    const kbs: Record<string, AlwaysRule[]> = {};
    for (const [k, list] of Object.entries(j.kbs)) {
      if (!Array.isArray(list)) continue;
      kbs[k] = list.filter((r): r is AlwaysRule => !!r && typeof r.folder === "string" && typeof r.scope === "string" && typeof r.by === "string" && !!r.by).map((r) => ({ folder: normFolder(r.folder), scope: r.scope, by: r.by, at: String(r.at ?? ""), ...(typeof r.person === "string" ? { person: r.person } : {}) }));
    }
    return { schemaVersion: 1, kbs };
  } catch {
    return empty;
  }
}

export const normFolder = (f: string): string => {
  const parts = f.replace(/\\/g, "/").split("/").filter((p) => p && p !== ".");
  return parts.length ? parts.join("/") : ".";
};

/** Whether `folder` is `rule` or inside it. */
export const folderWithin = (folder: string, rule: string): boolean => {
  const f = normFolder(folder), r = normFolder(rule);
  return r === "." || f === r || f.startsWith(`${r}/`);
};

/** Whether a rule answers a request: the same kind, in its folder, given by the person asking. */
export const ruleCovers = (r: Pick<AlwaysRule, "folder" | "scope" | "by">, req: Pick<PermissionRequest, "scope" | "folder" | "warning">, person: string): boolean =>
  !req.warning && !!req.scope && r.by === person && r.scope === req.scope && req.folder !== undefined && folderWithin(req.folder, r.folder);

/** Claude Code's file tools and the input field that names the file. */
const FILE_TOOLS: Record<string, string> = { Read: "file_path", Edit: "file_path", MultiEdit: "file_path", Write: "file_path", NotebookEdit: "notebook_path", Glob: "path", Grep: "path" };
/** Tools that change files: the guard applies to these. */
export const WRITE_TOOLS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * Words that run something else or write files (review fix 1): a command starting with one is never remembered ("Allow
 * for this chat" would let any command through as `env …`, `bash -c …`, `node -e …`).
 */
const NO_REMEMBER = new Set([
  "env", "bash", "sh", "zsh", "dash", "fish", "ksh", "csh", "tcsh", "node", "nodejs", "deno", "bun", "python", "python2", "python3", "perl", "ruby", "php", "lua", "tclsh", "osascript", "powershell", "pwsh",
  "xargs", "sudo", "su", "doas", "pkexec", "eval", "exec", "source", ".", "nohup", "time", "timeout", "nice", "ionice", "chroot", "watch", "parallel", "npx", "pnpx", "bunx", "command", "builtin", "busybox", "script", "expect", "strace",
  "find", "awk", "gawk", "sed", "tee", "dd", "cp", "mv", "rm", "ln", "install", "rsync", "tar", "unzip", "chmod", "chown", "truncate", "make", "cmake", "ninja", "crontab", "at", "systemctl", "kill", "pkill", "killall",
]);
/** Tools whose first word says little: the subcommand is part of the kind (`Bash(git status)`, `Bash(npm test)`). */
const SUBCOMMAND = new Set(["git", "npm", "pnpm", "yarn", "pip", "pip3", "uv", "poetry", "cargo", "go", "docker", "podman", "kubectl", "gh", "apt", "apt-get", "brew", "dnf", "conda", "zhinu", "niulang", "corepack", "nvm", "rustup"]);
/** What leaves the computer or installs (D0380: asks every time, never remembered). Matched on the command's words. */
const ASK_ALWAYS = /(^|[\s;&|(`])(curl|wget|ssh|scp|sftp|rsync|nc|ncat|netcat|telnet|ftp|git\s+(push|fetch|pull|clone|remote|submodule)|(npm|pnpm|yarn|bun)\s+(install|i|add|publish|update|up|upgrade)|pip3?\s+install|uv\s+(pip|add|sync)|cargo\s+(install|add|publish)|go\s+(get|install)|apt(-get)?\s+install|brew\s+install|gh\s)/i;
/**
 * Arduino's own program (D0540): every one of its commands asks, not only `lib` and `core`. upgrade, update, daemon,
 * upload and compile (with a profile, which may stand in sketch.yaml and not in the command) can download as well, and
 * config changes from where. Qixi's own ways are arduino_library_add and program_build.
 */
const ARDUINO_ADDS = /\barduino-cli\b|--install-(library|boards)\b/i;
/** Qixi's own settings folder: what a person chose there (Ask me first, Claude Code's mode, Python) is theirs. */
const NAMES_SETTINGS = /\.config[/\\]+zhinu(?![\w-])|ZHINU_CONFIG_DIR|\bprefs\.json\b|\bcloud-consent\.json\b/i;
const slashes = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
/** The command names the folder itself, not one beside it that begins the same (/srv/qixi, /srv/qixi-kb). */
const namesFolder = (cmd: string, folder: string): boolean => {
  const c = slashes(cmd).toLowerCase(), f = slashes(folder).toLowerCase();
  for (let at = f ? c.indexOf(f) : -1; at >= 0; at = c.indexOf(f, at + 1)) if (!/^[\w-]|^\.\w/.test(c.slice(at + f.length))) return true;
  return false;
};
/** The session's own socket (review fix 3): a process could connect as the person and answer its own card. */
const REACHES_SESSION = /localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0|\bws:\/\/|\/rpc\b|:51[0-9]{2}\b|zhinu-?session/i;
/** Design files a shell command names (review fix 4): best effort; the guard for the file tools is exact. */
const NAMES_DESIGN = /(^|[\s"'=/])(_kb\b|views\/|[\w.-]*\.jsonl\b|\.claude\b|claude-code-always|cell\.json|item\.json|library\.json|[\w.-]*\.datasheet\.json|technologies\/|provenance\.json|proposals\.json)/i;
/** Shell syntax that chains, pipes, substitutes or redirects: never remembered. */
const COMPOUND = /[;&|`<>\n\r]|\$\(|\$\{/;

/** What a Bash command is, for its card (review fix 1). `settings`: Qixi's settings folder (and where it really is, if it is a link); best effort, by the command's words. */
export function bashKind(cmd: string, settings: string[] = []): { scope?: string; warning?: string } {
  const c = cmd.trim();
  if (ASK_ALWAYS.test(c) || ARDUINO_ADDS.test(c)) return { warning: "It reaches outside this computer or installs something, so it asks every time (D0380)." };
  if (REACHES_SESSION.test(c)) return { warning: "It reaches a local server, perhaps Zhinü's own session, so it asks every time." };
  if (NAMES_SETTINGS.test(c) || settings.some((f) => namesFolder(c, f))) return { warning: "It names Qixi's own settings, which are yours to change (Settings); check it before allowing." };
  if (NAMES_DESIGN.test(c)) return { warning: "It names design or settings files, which change only through Zhinü's commands; check it before allowing." };
  if (COMPOUND.test(c)) return { warning: "It chains, pipes or redirects commands, so it can only be allowed once." };
  const words = c.split(/\s+/);
  const first = (words[0] ?? "").replace(/^.*\//, "");
  if (!first || /=/.test(words[0] ?? "") || NO_REMEMBER.has(first)) return { warning: `\`${first || "it"}\` can run other commands or change files, so it can only be allowed once.` };
  if (SUBCOMMAND.has(first)) {
    const sub = words[1];
    if (!sub || !/^[a-z][\w:-]*$/i.test(sub)) return { warning: "Its subcommand isn't plain, so it can only be allowed once." };
    return { scope: `Bash(${first} ${sub})` };
  }
  return { scope: `Bash(${first})` };
}

/**
 * What a request is about: its card's words and the kind of request an answer covers. `rel` turns a path from the
 * input into one relative to the knowledge base (undefined: outside it).
 */
export function describePermission(tool: string, input: unknown, rel: (path: string) => string | undefined, settings: string[] = []): Pick<PermissionRequest, "title" | "detail" | "scope" | "folder" | "warning"> & { path?: string } {
  const a = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const field = FILE_TOOLS[tool];
  if (field) {
    const path = typeof a[field] === "string" ? (a[field] as string) : undefined;
    const r = path ? rel(path) : ".";
    const folder = r === undefined ? undefined : tool === "Glob" || tool === "Grep" ? normFolder(r) : normFolder(r.split("/").slice(0, -1).join("/"));
    const verb = tool === "Read" ? "Read" : tool === "Glob" || tool === "Grep" ? "Search" : tool === "Write" ? "Write" : "Edit";
    const what = r ?? path ?? "files";
    const text = typeof a.new_string === "string" ? a.new_string : typeof a.content === "string" ? a.content : typeof a.pattern === "string" ? a.pattern : undefined;
    const guarded = r !== undefined ? guardedPath(r) : undefined;
    return { title: `${verb} ${what}`, ...(text ? { detail: clip(text, 600) } : {}), ...(guarded ? { warning: `${guarded}.` } : { scope: tool }), ...(folder !== undefined ? { folder } : {}), ...(path ? { path } : {}) };
  }
  if (tool === "Bash") {
    const cmd = typeof a.command === "string" ? a.command : "";
    const desc = typeof a.description === "string" ? a.description : undefined;
    // No folder: a command isn't in a folder, so "Always for this folder" is never offered for Bash (review fix 1).
    return { title: `Run ${clip(cmd.split("\n")[0] ?? "", 120)}`, detail: clip(cmd, 1200) + (desc ? `\n\n${desc}` : ""), ...bashKind(cmd, settings) };
  }
  if (tool === "WebFetch" || tool === "WebSearch") {
    const url = typeof a.url === "string" ? a.url : undefined;
    // Leaves the computer (D0380): asks every time, whatever was answered before.
    return { title: url ? `Fetch ${clip(url, 160)}` : `Search the web for ${clip(String(a.query ?? ""), 160)}`, ...(typeof a.prompt === "string" ? { detail: clip(a.prompt, 600) } : {}), warning: "It goes outside this computer, so it asks every time (D0380)." };
  }
  const shown = JSON.stringify(input ?? {});
  return { title: `Use ${tool.replace(/^mcp__/, "").replace(/__/g, " ")}`, ...(shown !== "{}" ? { detail: clip(shown, 600) } : {}), scope: tool };
}

/**
 * The answers a card offers: "Allow for this chat" only for a request with a kind (no warning); "Always for this
 * folder" only for a file tool's request inside the knowledge base.
 */
export const offersFor = (r: Pick<PermissionRequest, "folder" | "tool" | "scope" | "warning">): PermissionAnswer[] =>
  !r.scope || r.warning ? ["allow", "deny"] : r.folder !== undefined && r.tool in FILE_TOOLS ? ["allow", "allow-chat", "allow-folder", "deny"] : ["allow", "allow-chat", "deny"];

/**
 * Design files change only through Zhinü's commands (hard rule 3, D0004), so provenance and the ownership checks keep
 * working: a cell's view files (`views/`), the engine's `_kb/`, `.jsonl` knowledge, a cell's or library's identity
 * and datasheet files, technologies, proposals and provenance, and Claude Code's own `.claude/` settings. Compared
 * without case (macOS, Windows). Undefined: not guarded; else the reason, with the tool to use instead.
 */
export function guardedPath(rel: string): string | undefined {
  const p = normFolder(rel).toLowerCase();
  const parts = p.split("/");
  const name = parts.at(-1) ?? "";
  if (parts[0] === "_kb") return "_kb/ is the knowledge base engine's own folder; Zhinü writes it (kb_* tools)";
  if (parts.includes(".claude")) return ".claude/ holds Claude Code's own settings and hooks for this folder; change them yourself in a terminal, not from the chat";
  if (parts.slice(0, -1).includes("views")) return "a cell's views/ files are the design itself; change it with Zhinü's tools (mcp__zhinu__*), which keep provenance and the ownership checks";
  if (parts[0] === "technologies") return "technologies/ are the fab rules as data; change them with technology_update / technology_copy";
  if (name.endsWith(".jsonl")) return ".jsonl files are knowledge and history; change them with Zhinü's tools (add_knowledge, set_field, …)";
  if (["cell.json", "item.json", "library.json", "provenance.json", "proposals.json"].includes(name) || name.endsWith(".datasheet.json")) return `${name} is part of a cell or library; change it with Zhinü's tools`;
  return undefined;
}

/**
 * The settings Zhinü hands Claude Code (`--settings`): deny rules that hold whatever the mode (Claude Code's own
 * permission rules), and ask rules for what leaves the computer (D0380: asks even in auto unless the person allowed it)
 * or reaches the session. `kb`: the knowledge base's absolute path (also written as absolute rules). `settings`: Qixi's
 * settings folder, where what only the person may choose is kept (D0540).
 */
export function claudeCodeSettings(kb?: string, settings: string[] = []): { permissions: { deny: string[]; ask: string[] } } {
  const rel = ["**/views/**", "_kb/**", "**/*.jsonl", "**/.claude/**", ".claude/**", "technologies/**", "**/cell.json", "**/item.json", "**/library.json", "**/provenance.json", "**/proposals.json", "**/*.datasheet.json"];
  const root = kb ? `/${kb.replace(/\\/g, "/").replace(/\/$/, "")}` : undefined;
  const abs = root ? [`${root}/**/views/**`, `${root}/_kb/**`, `${root}/**/*.jsonl`, `${root}/.claude/**`] : [];
  const own = ["~/.config/zhinu/**", ...settings.map((f) => `/${slashes(f)}/**`)];
  const deny = ["Edit", "Write", "NotebookEdit"].flatMap((t) => [...rel, ...abs, ...own].map((p) => `${t}(${p})`));
  const ask = ["WebFetch", "WebSearch", "Bash(curl:*)", "Bash(wget:*)", "Bash(npm install:*)", "Bash(pnpm add:*)", "Bash(pnpm install:*)", "Bash(yarn add:*)", "Bash(pip install:*)", "Bash(pip3 install:*)", "Bash(git push:*)", "Bash(git fetch:*)", "Bash(git pull:*)", "Bash(git clone:*)", "Bash(ssh:*)", "Bash(scp:*)", "Bash(rsync:*)", "Bash(nc:*)", "Bash(websocat:*)", "Bash(wscat:*)",
    "Bash(*arduino-cli*)", "Bash(*--install-library*)", "Bash(*--install-boards*)",
    "Bash(*.config/zhinu*)", "Bash(*ZHINU_CONFIG_DIR*)", ...settings.map(slashes).flatMap((f) => [`Bash(*${f}/*)`, `Bash(*${f})`, `Bash(*${f} *)`, `Bash(*${f}"*)`, `Bash(*${f}'*)`])];
  return { permissions: { deny, ask } };
}

/** One chat's Claude Code state, for the session map and the chat's menu. */
export interface ChatAgentState {
  /** The chat window (connection id) the conversation belongs to. */
  window: string;
  person: string;
  provider: "openai-compatible" | "anthropic" | "claude-code";
  /** Claude Code chats only. */
  mode?: ClaudeCodeMode;
  waiting: PermissionRequest[];
}

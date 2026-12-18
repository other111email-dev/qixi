/**
 * Connect your AI (Qixi Q0049; the installer plan, point 3): add Setup's MCP entry, or Qixi's own bridge once Qixi is
 * installed, to Claude Desktop, Claude Code, Copilot CLI or VS Code (Copilot). Ben, 2026-12-16: "it could configure
 * something it recommends, but user still needs be one to click install for now".
 *
 * Every change is planned first (`planConnect`: the file, the entry before and after) and shown; `applyConnect` runs
 * only on the person's click, refuses if the file changed since it was shown, backs the file up into Setup's state
 * folder, then writes it atomically keeping its mode. Only the one `qixi` entry is touched; everything else in the
 * file is kept as it was read. A file that isn't plain JSON (VS Code allows comments) is never rewritten: the person
 * gets the lines to paste instead, as other apps do.
 *
 * File places and entry shapes are checked against each app's own docs (batch 40 c5, read 2026-12-17 by claude-opus-5-5;
 * the report docs/batch-40-reports/c5.md has the quotes):
 * - Claude Desktop: https://modelcontextprotocol.io/docs/develop/connect-local-servers ("The file is located at:"
 *   %APPDATA%\Claude, ~/Library/Application Support/Claude, ~/.config/Claude; `mcpServers` → command, args, env).
 *   Linux is a beta (https://claude.com/download, https://code.claude.com/docs/en/desktop-linux).
 * - Claude Code: https://code.claude.com/docs/en/mcp (`claude mcp add [options] <name> -- <command> [args...]`,
 *   `--transport stdio`, `--scope user`; an entry with no `type` is read as stdio) and
 *   https://code.claude.com/docs/en/settings (`~/.claude.json` holds "MCP server configurations").
 * - Copilot CLI: https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers
 *   (`~/.copilot/mcp-config.json`, `mcpServers`, `tools` default `*`; STDIO is "the standard MCP protocol type name,
 *   so it's compatible with VS Code") and https://docs.github.com/en/copilot/how-tos/use-copilot-agents/use-copilot-cli
 *   (`COPILOT_HOME` moves the folder).
 * - VS Code: https://code.visualstudio.com/docs/copilot/reference/mcp-configuration: a server "across your workspaces"
 *   goes in the Copilot user file `$COPILOT_HOME/mcp-config.json` (or `~/.copilot/mcp-config.json`), `mcpServers`,
 *   `type: "stdio"`; the profile `mcp.json` (`servers`) belongs to the "deprecated Local harness" (removed February
 *   2027), so Setup no longer writes it. VS Code and Copilot CLI therefore share one file and one entry.
 */
import { existsSync } from "node:fs";
import { backupFile, readText, sha256, showCommand, writeAtomic } from "./files.ts";
import { pathFor, setupStateDir, type SetupEnv, xdgConfig } from "./platform.ts";

export const SERVER_NAME = "qixi";

export interface McpEntry {
  command: string;
  args: string[];
  env?: Record<string, string>;
}

export type AiAppId = "claude-desktop" | "claude-code" | "copilot-cli" | "vscode";

export interface AiApp {
  id: AiAppId;
  name: string;
  /** The config file Setup edits. */
  file(e: SetupEnv): string;
  /** Is the app on this computer (its settings folder is there)? */
  present(e: SetupEnv): boolean;
  /** The object holding the servers in that file. */
  key: "mcpServers";
  entry(m: McpEntry): Record<string, unknown>;
  /** A command line the person may prefer (the app's own way). */
  command?(m: McpEntry): string | undefined;
  after: string;
}

const appData = (e: SetupEnv) => e.env.APPDATA || pathFor(e).join(e.home, "AppData", "Roaming");
const macSupport = (e: SetupEnv) => pathFor(e).join(e.home, "Library", "Application Support");
/** Copilot's own folder (Copilot CLI and VS Code's Copilot read `mcp-config.json` there); `COPILOT_HOME` moves it. */
const copilotHome = (e: SetupEnv) => e.env.COPILOT_HOME || pathFor(e).join(e.home, ".copilot");
/** VS Code's user settings folder (it holds the profile `mcp.json` too); its presence means VS Code is installed. */
const vscodeUser = (e: SetupEnv) => {
  const p = pathFor(e);
  if (e.platform === "win32") return p.join(appData(e), "Code", "User");
  if (e.platform === "darwin") return p.join(macSupport(e), "Code", "User");
  return p.join(xdgConfig(e), "Code", "User");
};
/** The Copilot user file's entry (Copilot CLI and VS Code). */
const copilotEntry = (m: McpEntry) => ({ type: "stdio", command: m.command, args: m.args, ...env(m), tools: ["*"] });
const env = (m: McpEntry) => (m.env && Object.keys(m.env).length ? { env: m.env } : {});

export const AI_APPS: AiApp[] = [
  {
    id: "claude-desktop",
    name: "Claude Desktop",
    file: (e) => {
      const p = pathFor(e);
      if (e.platform === "win32") return p.join(appData(e), "Claude", "claude_desktop_config.json");
      if (e.platform === "darwin") return p.join(macSupport(e), "Claude", "claude_desktop_config.json");
      return p.join(xdgConfig(e), "Claude", "claude_desktop_config.json");
    },
    present(e) {
      return existsSync(pathFor(e).dirname(this.file(e)));
    },
    key: "mcpServers",
    entry: (m) => ({ command: m.command, args: m.args, ...env(m) }),
    after: "Quit Claude Desktop completely and open it again; Qixi shows in its tools.",
  },
  {
    id: "claude-code",
    name: "Claude Code",
    file: (e) => pathFor(e).join(e.home, ".claude.json"),
    present(e) {
      const p = pathFor(e);
      return existsSync(this.file(e)) || existsSync(p.join(e.home, ".claude"));
    },
    key: "mcpServers",
    entry: (m) => ({ type: "stdio", command: m.command, args: m.args, ...env(m) }),
    // The docs: `--env` must not sit right before the name, so it goes first.
    command: (m) => showCommand("claude", ["mcp", "add", ...Object.entries(m.env ?? {}).flatMap(([k, v]) => ["--env", `${k}=${v}`]), "--transport", "stdio", "--scope", "user", SERVER_NAME, "--", m.command, ...m.args]),
    after: "Start a new Claude Code session; /mcp lists Qixi.",
  },
  {
    id: "copilot-cli",
    name: "Copilot CLI",
    file: (e) => pathFor(e).join(copilotHome(e), "mcp-config.json"),
    present(e) {
      return existsSync(copilotHome(e));
    },
    key: "mcpServers",
    entry: copilotEntry,
    // `copilot mcp add SERVER-NAME -- COMMAND [ARGS...]` (add-mcp-servers); its env option wasn't read, so none with env.
    command: (m) => (m.env && Object.keys(m.env).length ? undefined : showCommand("copilot", ["mcp", "add", SERVER_NAME, "--", m.command, ...m.args])),
    after: "Start Copilot CLI again; /mcp lists Qixi. (VS Code's Copilot reads the same file.)",
  },
  {
    id: "vscode",
    name: "VS Code (Copilot)",
    // The Copilot user file, not the profile mcp.json (the deprecated Local harness's): see the header.
    file: (e) => pathFor(e).join(copilotHome(e), "mcp-config.json"),
    present(e) {
      return existsSync(vscodeUser(e)) || existsSync(this.file(e));
    },
    key: "mcpServers",
    entry: copilotEntry,
    after: "Open a new Copilot chat in VS Code; Qixi shows under Copilot Global (MCP: List Servers). Copilot CLI reads the same file.",
  },
];

export const aiApp = (id: string) => AI_APPS.find((a) => a.id === id);

export type ConnectState = "not-found" | "not-connected" | "connected-setup" | "connected-qixi" | "connected-other" | "unreadable";

export interface ConnectPlan {
  app: AiAppId;
  name: string;
  file: string;
  mode: "add" | "remove";
  /** "write": Setup can make the change; "none": nothing to change; "manual": paste the lines yourself. */
  action: "write" | "none" | "manual";
  before?: unknown;
  after?: unknown;
  /** Lines to paste (always given, so the person can also do it by hand). */
  snippet: string;
  command?: string;
  reason?: string;
  /** Other AI apps that read this same file and entry (Copilot CLI and VS Code): the change reaches them too. */
  sharedWith?: string[];
  /** The file's hash when planned: `applyConnect` refuses if it changed since. */
  fileHash?: string;
  backupDir: string;
  then: string;
}

type Json = Record<string, unknown>;

function readConfig(file: string): { json?: Json; raw?: string; error?: string } {
  const raw = readText(file);
  if (raw === undefined) return {};
  if (!raw.trim()) return { raw, json: {} };
  try {
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return { raw, error: "its top level isn't a JSON object" };
    return { raw, json: v as Json };
  } catch {
    return { raw, error: "it isn't plain JSON (comments or a typo), so Setup won't rewrite it" };
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What's in an app's config now: no entry, Setup's, Qixi's bridge, or something else named qixi. */
export function connectState(e: SetupEnv, app: AiApp, setup: McpEntry, qixi?: McpEntry): ConnectState {
  const file = app.file(e);
  if (!existsSync(file) && !app.present(e)) return "not-found";
  const c = readConfig(file);
  if (c.error) return "unreadable";
  const cur = (c.json?.[app.key] as Json | undefined)?.[SERVER_NAME];
  if (!cur) return "not-connected";
  if (same(cur, app.entry(setup))) return "connected-setup";
  if (qixi && same(cur, app.entry(qixi))) return "connected-qixi";
  return "connected-other";
}

export function planConnect(e: SetupEnv, appId: AiAppId, server: McpEntry, mode: "add" | "remove" = "add"): ConnectPlan {
  const app = aiApp(appId);
  if (!app) throw new Error(`No AI app "${appId}"`);
  const file = app.file(e);
  const entry = app.entry(server);
  const snippet = JSON.stringify({ [app.key]: { [SERVER_NAME]: entry } }, null, 2);
  const base = {
    app: app.id, name: app.name, file, mode, snippet, backupDir: pathFor(e).join(setupStateDir(e), "backups", app.id), then: app.after,
    ...(app.command?.(server) ? { command: app.command(server)! } : {}),
    // One file, one entry (batch 40 rf): connecting or removing Qixi here does the same for these apps.
    ...(() => { const s = AI_APPS.filter((a) => a.id !== app.id && a.file(e) === file).map((a) => a.name); return s.length ? { sharedWith: s } : {}; })(),
  };
  if (!existsSync(file) && !app.present(e)) return { ...base, action: "manual", reason: `${app.name} wasn't found on this computer (no ${pathFor(e).dirname(file)}). If you use it elsewhere, paste these lines into its MCP settings.` };
  const c = readConfig(file);
  if (c.error) return { ...base, action: "manual", reason: `${file}: ${c.error}. Paste these lines into it yourself.` };
  const servers = (c.json?.[app.key] ?? {}) as Json;
  if (typeof servers !== "object" || Array.isArray(servers)) return { ...base, action: "manual", reason: `${file}: "${app.key}" isn't an object; paste the lines yourself.` };
  const before = servers[SERVER_NAME];
  const fileHash = c.raw === undefined ? undefined : sha256(c.raw);
  if (mode === "remove") {
    if (before === undefined) return { ...base, action: "none", reason: `${app.name} has no Qixi entry.` };
    return { ...base, action: "write", before, ...(fileHash ? { fileHash } : {}) };
  }
  if (same(before, entry)) return { ...base, action: "none", before, after: entry, reason: `${app.name} already has this entry.`, ...(fileHash ? { fileHash } : {}) };
  return { ...base, action: "write", ...(before !== undefined ? { before } : {}), after: entry, ...(fileHash ? { fileHash } : {}) };
}

export interface ConnectResult {
  ok: boolean;
  backup?: string;
  message: string;
}

/** Make the change a plan showed (the person's click): backup first, the one entry only, the rest of the file kept. */
export function applyConnect(e: SetupEnv, plan: ConnectPlan, now = new Date()): ConnectResult {
  if (plan.action !== "write") return { ok: false, message: plan.reason ?? "Nothing for Setup to change here." };
  const app = aiApp(plan.app)!;
  if (app.file(e) !== plan.file) return { ok: false, message: "That plan is for another file; look again." };
  const c = readConfig(plan.file);
  if (c.error) return { ok: false, message: `${plan.file}: ${c.error}` };
  const hashNow = c.raw === undefined ? undefined : sha256(c.raw);
  if (hashNow !== plan.fileHash) return { ok: false, message: `${plan.file} changed since it was shown; nothing was written. Look at the change again.` };
  const json: Json = c.json ?? {};
  const servers = { ...((json[app.key] as Json | undefined) ?? {}) };
  if (plan.mode === "remove") delete servers[SERVER_NAME];
  else servers[SERVER_NAME] = plan.after;
  const out = { ...json, [app.key]: servers };
  const backup = backupFile(plan.file, plan.backupDir, now);
  // Keep the file's indentation style where it's obvious (two spaces otherwise).
  const indent = /^\{\n(\t| +)"/.exec(c.raw ?? "")?.[1] ?? 2;
  writeAtomic(plan.file, `${JSON.stringify(out, null, indent)}\n`, undefined, { followLink: true });
  const verb = plan.mode === "remove" ? "Removed Qixi from" : "Connected Qixi to";
  const shared = plan.sharedWith?.length ? ` ${plan.sharedWith.join(" and ")} ${plan.sharedWith.length === 1 ? "reads" : "read"} the same file, so ${plan.mode === "remove" ? "Qixi is gone there too" : "Qixi is there too"}.` : "";
  return { ok: true, ...(backup ? { backup } : {}), message: `${verb} ${app.name} (${plan.file}).${shared}${backup ? ` The file as it was is kept in ${backup}.` : ""} ${plan.mode === "add" ? app.after : ""}`.trim() };
}

/** For an app Setup doesn't know: the lines to paste and the command line. */
export function otherAppLines(server: McpEntry): { json: string; command: string } {
  return {
    json: JSON.stringify({ mcpServers: { [SERVER_NAME]: { command: server.command, args: server.args, ...env(server) } } }, null, 2),
    command: showCommand(server.command, server.args),
  };
}

/**
 * How a person's own coding agent is told about this Qixi (Q0081): its address, and a header with the key. Each form is
 * from its maker's documentation, read 2026-12-27; of these only Antigravity's app was tried with a real Qixi yet (by its settings file):
 *  - Claude Code: https://code.claude.com/docs/en/mcp
 *  - GitHub Copilot CLI: https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers
 *  - Antigravity, its command and its app: https://antigravity.google/docs/mcp
 *  - Codex: https://learn.chatgpt.com/docs/config-file/config-reference (`url`, `http_headers`). `codex mcp add` has no
 *    way to give a header there, so it is a piece of its settings file.
 */
export const AGENTS = [
  { id: "claude", name: "Claude Code" },
  { id: "copilot", name: "GitHub Copilot" },
  { id: "antigravity", name: "Antigravity" },
  { id: "codex", name: "Codex" },
  { id: "another", name: "Another" },
] as const;
export type AgentId = (typeof AGENTS)[number]["id"];

/** What the key is called in the person's list. */
export const agentKeyName = (a: AgentId): string => (a === "another" ? "Another program" : AGENTS.find((x) => x.id === a)!.name);

/** For a double-quoted word of a shell. */
export const shellQuote = (s: string): string => `"${s.replace(/(["\\$`])/g, "\\$1")}"`;
/** An address as one word of a shell: in quotes only when it needs them (zsh reads [::1] as a pattern). */
const shellWord = (s: string): string => (/^[\w:/.-]+$/.test(s) ? s : shellQuote(s));
/** A basic string of TOML 1.0: JSON's, with DEL escaped too. */
export const tomlString = (s: string): string => JSON.stringify(s).replace(/\u007f/g, "\\u007F");

/** One step: what to do, and what there is to copy for it. */
export interface AgentStep { say: string; copy: { label: string; text: string; lines?: number }[] }

export function agentSteps(agent: AgentId, url: string, key: string): AgentStep[] {
  const bearer = `Bearer ${key}`, header = `Authorization: ${bearer}`;
  const parts = [{ label: "Address", text: url }, { label: "Header", text: header }];
  const run = (text: string, then: string): AgentStep => ({ say: `Run this in a terminal on your own computer, then start ${then}.`, copy: [{ label: "Command", text }] });
  switch (agent) {
    case "claude":
      return [run(`claude mcp add --transport http qixi ${shellWord(url)} --header ${shellQuote(header)}`, "Claude Code")];
    case "copilot":
      return [run(`copilot mcp add --transport http --header ${shellQuote(header)} qixi ${shellWord(url)}`, "Copilot in the terminal (copilot)")];
    case "antigravity":
      return [
        run(`agy mcp add --type http -H ${shellQuote(header)} qixi ${shellWord(url)}`, "Antigravity"),
        { say: "Or in its app: Plugins, Installed, MCP Servers, +, Custom. Give it this address, and this as an extra header.", copy: parts },
      ];
    case "codex":
      return [{
        say: "Put this at the end of the file .codex/config.toml in your home folder, then start Codex. If a [mcp_servers.qixi] is there already, replace it.",
        copy: [{ label: "Lines for config.toml", text: `[mcp_servers.qixi]\nurl = ${tomlString(url)}\nhttp_headers = { "Authorization" = ${tomlString(bearer)} }`, lines: 3 }],
      }];
    case "another":
      return [{ say: "Any program that speaks MCP over HTTP: give it this address and this header.", copy: parts }];
  }
}

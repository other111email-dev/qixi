/** The chat's Claude Code doesn't inherit the knowledge base variables (D0467): the Qixi server sets ZHINU_KB to the person's. */
import { expect, it } from "vitest";
import { claudeEnv } from "./claude-code.ts";

it("leaves out ZHINU_KB and ZHINU_WORKSPACE, keeps the rest and the person's own MCP settings", () => {
  const env = claudeEnv({ ZHINU_KB: "/home/user/kb", ZHINU_WORKSPACE: "/home/user/kb", PATH: "/bin", MCP_TIMEOUT: "5000" });
  expect(env).not.toHaveProperty("ZHINU_KB");
  expect(env).not.toHaveProperty("ZHINU_WORKSPACE");
  expect(env).toMatchObject({ PATH: "/bin", MCP_TIMEOUT: "5000", MCP_CONNECTION_NONBLOCKING: "false" });
});

it("says in words where to log in when Claude Code's login lapsed (batch 28 e2)", async () => {
  const { loginHelp } = await import("./claude-code.ts");
  const said = loginHelp("Not logged in · Please run /login")!;
  expect(said).toMatch(/isn't logged in/);
  expect(said).toContain("claude auth login");
  expect(said).toMatch(/send your message again/);
  expect(said).toContain("Settings → Model");
  expect(loginHelp("Overloaded")).toBeUndefined();
  expect(loginHelp("Invalid API key · Please run /login")).toMatch(/isn't logged in/);
  expect(loginHelp("OAuth token has expired. Please obtain a new token or refresh your existing token.")).toMatch(/isn't logged in/);
  // Only the real logged-out / bad-key messages (review): other words with "auth" or "log in" aren't about the login.
  expect(loginHelp("API Error: 400 authorization header for the tool server was malformed")).toBeUndefined();
  expect(loginHelp("the blog in the docs folder")).toBeUndefined();
  expect(loginHelp("Couldn't find the author of R4")).toBeUndefined();
  expect(loginHelp(undefined)).toBeUndefined();
});

it("on a server says that it is the server's Claude Code, and how to use one's own (Q0081)", async () => {
  const { cantStart, loginHelp } = await import("./claude-code.ts");
  expect(cantStart("spawn claude ENOENT")).toBe("Couldn't start Claude Code (spawn claude ENOENT). Is it installed? npm install -g @anthropic-ai/claude-code");
  expect(loginHelp("Not logged in")).not.toMatch(/server/);
  for (const said of [cantStart("spawn claude ENOENT", true), loginHelp("Not logged in", true)!]) {
    expect(said).toMatch(/on this server/);
    expect(said).toContain('"My own coding agent"');
    expect(said).not.toContain("on this computer");
  }
});

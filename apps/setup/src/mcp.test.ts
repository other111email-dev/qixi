// Setup's MCP face (Qixi Q0049) over stdio with a test client: exactly four tools, none that installs or changes
// anything but Setup's own suggestion file; on a fake home with a fake payload.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, describe, expect, it } from "vitest";
import { fakeHome, fakePayload, SIMULATES_POSIX } from "./core/fixture.test-helpers.ts";
import { installPaths, setupStateDir } from "./core/platform.ts";

let client: Client | undefined;
afterEach(async () => {
  await client?.close();
  client = undefined;
});

const text = (r: unknown) => JSON.parse((r as { content: { text: string }[] }).content[0]!.text);

describe("qixi-setup MCP (stdio)", () => {
  it.skipIf(SIMULATES_POSIX)("answers status, options, recommend and repo, and has no install tool", async () => {
    const e = fakeHome();
    mkdirSync(join(e.home, "Documents"));
    const payload = fakePayload("0.4.0");
    client = new Client({ name: "setup-test-client", version: "1.0.0" });
    const env = Object.fromEntries(Object.entries({ ...e.env, PATH: process.env.PATH, QIXI_SETUP_PAYLOAD: payload }).filter((x): x is [string, string] => typeof x[1] === "string"));
    await client.connect(new StdioClientTransport({ command: process.execPath, args: ["--no-warnings", join(import.meta.dirname, "mcp-main.ts")], env, stderr: "pipe" }));

    const tools = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(tools).toEqual(["options", "recommend", "repo", "status"]);
    expect(tools.some((t) => /install|upgrade|downgrade|uninstall|remove|connect|write|run/i.test(t))).toBe(false);
    expect(client.getInstructions()).toContain("can't install");

    const status = text(await client.callTool({ name: "status", arguments: {} }));
    expect(status).toMatchObject({ installed: null, carried: { version: "0.4.0", kbSchemaVersion: 21, platform: "linux" }, setup: { version: "0.1.0" } });
    expect(status.knowledgeBase.where).toBe(join(e.home, "Documents", "Qixi"));

    const options = text(await client.callTool({ name: "options", arguments: {} }));
    expect(options.installFolder).toBe(installPaths(e).appDir);
    expect(options.extras.map((x: { id: string }) => x.id)).toEqual(["python", "numpy-scipy"]);
    expect(options.aiApps.map((a: { id: string; state: string }) => `${a.id}:${a.state}`)).toEqual(["claude-desktop:not-found", "claude-code:not-found", "copilot-cli:not-found", "vscode:not-found"]);

    const rec = text(await client.callTool({ name: "recommend", arguments: { install: true, extras: ["python"], connect: ["claude-code"], note: "plots need Python" } }));
    expect(rec.shownInWindow).toMatchObject({ install: true, extras: ["python"], connect: ["claude-code"], by: "setup-test-client 1.0.0" });
    const saved = JSON.parse(readFileSync(join(setupStateDir(e), "recommend.json"), "utf8"));
    expect(saved.note).toBe("plots need Python");
    // Bad ids are refused by the tool's schema.
    const bad = await client.callTool({ name: "recommend", arguments: { extras: ["rm -rf /"] } });
    expect(bad.isError).toBe(true);

    const repo = text(await client.callTool({ name: "repo", arguments: {} }));
    expect(repo).toMatchObject({
      repo: "https://github.com/other111email-dev/qixi",
      releases: "https://github.com/other111email-dev/qixi/releases",
    });

    // Nothing was installed and no AI config was made.
    expect(existsSync(installPaths(e).root)).toBe(false);
    expect(existsSync(join(e.home, ".claude.json"))).toBe(false);
  }, 30_000);
});

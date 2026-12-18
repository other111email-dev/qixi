#!/usr/bin/env node
/**
 * Setup's MCP face under plain Node (development and the tests' stdio client; Qixi Q0049). The packaged app runs the
 * same server from its Electron main process with `--mcp` (main.ts).
 */
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { processContext } from "./context.ts";
import { runMcp } from "./mcp.ts";

const self = fileURLToPath(import.meta.url);
// In a packaged Setup this file is <resources>/app/setup/src/mcp-main.ts, run by Setup's own program as Node: how AI
// apps start Setup on Windows (core/install.ts windowsSetupEntry, batch 40 q6). Then the payload Setup carries is in
// <resources>.
const resources = dirname(dirname(dirname(dirname(self))));
const packaged = basename(resources) === "resources" && existsSync(join(resources, "app", "main.mjs"));
const asNode = process.env.ELECTRON_RUN_AS_NODE === "1";
await runMcp(processContext({
  setupEntry: { command: process.execPath, args: [self], ...(asNode ? { env: { ELECTRON_RUN_AS_NODE: "1" } } : {}) },
  ...(packaged ? { resourcesPath: resources } : {}),
}));

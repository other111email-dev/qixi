#!/usr/bin/env node
/**
 * Setup's MCP face under plain Node (development and the tests' stdio client; Qixi Q0049). The packaged app runs the
 * same server from its Electron main process with `--mcp` (main.ts).
 */
import { fileURLToPath } from "node:url";
import { processContext } from "./context.ts";
import { runMcp } from "./mcp.ts";

await runMcp(processContext({ setupEntry: { command: process.execPath, args: [fileURLToPath(import.meta.url)] } }));

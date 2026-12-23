#!/usr/bin/env node
/**
 * zhinu-mcp: the MCP bridge (stdio) into a live Qixi session. The program, and its options, are in bridge.ts; this
 * file only turns on the compile cache and picks the pre-built bundle or the source (apps/qixi/src/node-start.ts,
 * Q0053). Setup's "Qixi's own bridge", the chat's Claude Code and .mcp.json all start this file.
 */
import { startNode } from "../../../apps/qixi/src/node-start.ts";

await startNode("mcp", new URL("./bridge.ts", import.meta.url));

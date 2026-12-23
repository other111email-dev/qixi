#!/usr/bin/env node
/**
 * zhinu: the command-line tool. The program is cli.ts (its commands are listed there); this file only turns on the
 * compile cache and picks the pre-built bundle or the source (apps/qixi/src/node-start.ts, Q0053).
 */
import { startNode } from "../../../apps/qixi/src/node-start.ts";

await startNode("cli", new URL("./cli.ts", import.meta.url));

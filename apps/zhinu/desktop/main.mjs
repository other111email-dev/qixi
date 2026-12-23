/**
 * The desktop app's entry (Electron's main process; the app itself is app.mjs, see there). This file only turns on
 * Node's compile cache and picks the pre-built bundle or the source (apps/qixi/src/node-start.ts, Q0053): Electron 45's
 * Node (24.22) has `module.enableCompileCache` and strips types.
 */
// First: in a smoke run it prints its first step before the app's modules load (batch 40 q4). Shared with app.mjs
// (and with the bundle, where it stays its own file), so there is one smoke run's state.
import "./smoke-steps.mjs";
import { startNode } from "../../qixi/src/node-start.ts";

await startNode("desktop", new URL("./app.mjs", import.meta.url));

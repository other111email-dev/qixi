/**
 * Niulang's dev server (port 5183, NIULANG_APP_PORT to move it), with Zhinü's session attached (batch 9,
 * Niulang D0018): `/rpc` is the session's WebSocket with the Niulang add-on (`niulangSessionPlugin`,
 * Niulang D0017), `/kb-file/<path>` the knowledge base's files (STEP for the viewer), `/api/whoami` who is at
 * this computer. One process over the knowledge base in $ZHINU_KB (else $NIULANG_KB, else the
 * fixture, so `pnpm dev` works from a fresh checkout; the fixture is then written to, like any workspace).
 */
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { niulangSessionPlugin } from "@niulang/kb/session-addon";
import { defineConfig } from "vite";
import { bundleReport } from "../../scripts/bundle-report.ts";
import { words } from "../../scripts/words/plugin.ts";
import { keepWasmCode } from "../qixi/src/keep-wasm-code.ts";

keepWasmCode(); // before any thread starts

const fixture = fileURLToPath(new URL("../../fixtures/niulang/ecc83-kb", import.meta.url));

export default defineConfig({
  // Not under vitest: its server has no HTTP server to attach the session to (the tests start their own).
  plugins: [words(), react(), bundleReport(), ...(process.env.VITEST ? [] : [niulangSessionPlugin({ workspace: (process.env.ZHINU_KB || process.env.ZHINU_WORKSPACE) ?? process.env.NIULANG_KB ?? fixture, host: { mcp: () => import("@zhinu/mcp/http").then((m) => m.mcpHttp) } })])],
  server: {
    port: Number(process.env.NIULANG_APP_PORT ?? 5183),
    strictPort: true,
  },
  optimizeDeps: { include: ["three", "three/examples/jsm/controls/OrbitControls.js", "occt-import-js"] },
});

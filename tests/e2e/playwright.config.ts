/**
 * Browser tests of the web app (Playwright + its open-source Chromium build,
 * PLAN §9). A throwaway Zhinü (own workspace and settings) runs on port 5190,
 * with a mock of the Digi-Key / Mouser / Nexar APIs beside it for part search
 * (D0101; no real keys). ZHINU_E2E_PORT moves the app (the mock goes to port
 * + 7) for running one spec beside other work; ZHINU_E2E_SKIP_PREVIEW=1 skips
 * the built-app server that only the offline specs use.
 *
 * Workers (batch 35 O): every Playwright worker gets its own Zhinü server, so its own fixture knowledge base,
 * settings and demos folder; a spec never shares a server's state with a spec running beside it. Worker i (its
 * TEST_PARALLEL_INDEX, kept when a worker restarts) gets app port base + 2i and preview base + 2i + 1; the
 * distributor mock stays one, at base + 7, shared (it keeps no state). So at most 3 workers per base port.
 * How many: `--workers N` / `-j N` on the command line, else ZHINU_E2E_WORKERS, else 2 for a whole run and 1 when
 * the command names specs (one spec run beside other work shouldn't start two servers); see workers.ts.
 * Playwright loads this file again in every worker: there it sets ZHINU_E2E_PORT to that worker's own port, which
 * every spec already reads (`process.env.ZHINU_E2E_PORT ?? 5190`), and baseURL follows.
 *
 * Speed tests (batch 36 f5, Q0033): a test that measures time (a p95, a frame budget, a "quick") is tagged `@perf`.
 * With two browsers beside it SwiftShader slows them past their bounds (batch 35: the 3D orbit p95 1.3 s, alone
 * 0.2–0.5 s), so a run with more than one worker leaves them out, and `pnpm e2e` runs them after, in a second pass
 * with one worker (`--grep @perf --workers=1`). Naming a perf spec on its own runs it (one worker).
 */
import { defineConfig } from "@playwright/test";
import { ECC83_SPECS, KICAD_DEMOS } from "./demos.ts";
import { runTmp } from "./run-tmp.ts";
import { CORE_SPECS } from "./core-specs.ts";
import { e2eWorkers, MAX_WORKERS, picksSpecs, workerPort } from "./workers.ts";

// This run's temp folder (ZHINU_E2E_TMP): the servers' folders below and the specs' own go in it, removed at the end.
runTmp();

// The run's base port: ZHINU_E2E_PORT as the runner got it, kept for the workers in ZHINU_E2E_BASE_PORT.
const BASE = Number(process.env.ZHINU_E2E_BASE_PORT ?? process.env.ZHINU_E2E_PORT ?? 5190);
process.env.ZHINU_E2E_BASE_PORT = String(BASE);
// In a worker its own server's port; in the runner (no TEST_PARALLEL_INDEX) worker 0's.
const PARALLEL = process.env.TEST_PARALLEL_INDEX;
// The runner works the count out from its command line and hands it to the workers (a worker's config load gets no
// CLI arguments). A count Playwright reads but the config can't (`--workers 50%`) is refused: it would start more
// workers than servers (batch 35 review, chain B).
const ARGS = process.argv.slice(2);
if (PARALLEL === undefined && ARGS.some((a, i) => /^(--workers|-j)=?$/.test(a) ? !/^\d+$/.test(ARGS[i + 1] ?? "") : /^(--workers|-j)=(?!\d+$)/.test(a)))
  throw new Error("e2e: give --workers / -j as a number (each worker gets its own server)");
const WORKERS = PARALLEL === undefined ? e2eWorkers(ARGS, process.env.ZHINU_E2E_WORKERS) : Number(process.env.ZHINU_E2E_WORKERS_RUN ?? 1);
if (PARALLEL === undefined) {
  if (WORKERS > MAX_WORKERS) throw new Error(`e2e: at most ${MAX_WORKERS} workers (ports base + 2i, the mock at base + 7); asked for ${WORKERS}`);
  process.env.ZHINU_E2E_WORKERS_RUN = String(WORKERS);
} else if (Number(PARALLEL) >= WORKERS) throw new Error(`e2e: worker ${PARALLEL} has no server (the run has ${WORKERS})`);
const PORT = PARALLEL === undefined ? BASE : workerPort(BASE, Number(PARALLEL));
process.env.ZHINU_E2E_PORT = String(PORT);
// Add-ons on in this run (D0127): all by default; ZHINU_E2E_FEATURES=core is the core-only pass.
const FEATURES = process.env.ZHINU_E2E_FEATURES ?? "all";
// The core-only pass runs the specs where that can matter (core-specs.ts), unless the command names some. Said to the
// workers like the worker count: a worker's config load gets no command line.
if (PARALLEL === undefined) process.env.ZHINU_E2E_CORE_LIST = FEATURES === "core" && process.env.ZHINU_E2E_CORE_ALL !== "1" && !picksSpecs(ARGS) ? "1" : "";
const MOCK = BASE + 7;
// Never a real Claude Code from the e2e servers (Qixi Q0015): a chat set to Claude Code runs the stand-in, which sends
// permission prompts on request (`ask <Tool> <json>`). A run may point it elsewhere with ZHINU_CLAUDE_BIN.
const FAKE_CLAUDE = process.env.ZHINU_CLAUDE_BIN ?? new URL("../../packages/mcp/test/fake-claude.mjs", import.meta.url).pathname;
const ENDPOINTS = JSON.stringify({ digikey: `http://127.0.0.1:${MOCK}`, mouser: `http://127.0.0.1:${MOCK}`, nexar: `http://127.0.0.1:${MOCK}`, nexarIdentity: `http://127.0.0.1:${MOCK}` });

/** A Zhinü dev server on `port` over its own knowledge base, settings and demos folder (in this run's temp folder). */
function appServer(port: number) {
  return {
    // KICAD_DEMOS_DIR: a folder of links to the installed demos plus one ecc83 per spec that changes it (demos.ts).
    command: `bash -c 'D="$(mktemp -d -p "$ZHINU_E2E_TMP" demos-XXXXXX)" && [ -d "$D" ] || { echo "e2e: no temp demos folder; refusing to start" >&2; exit 1; }; if [ -d "${KICAD_DEMOS}" ]; then for x in "${KICAD_DEMOS}"/*; do ln -s "$x" "$D/"; done; for n in ${ECC83_SPECS.join(" ")}; do ln -s "${KICAD_DEMOS}/ecc83" "$D/ecc83-$n"; done; fi; K="$(mktemp -d -p "$ZHINU_E2E_TMP" kb-XXXXXX)" && C="$(mktemp -d -p "$ZHINU_E2E_TMP" cfg-XXXXXX)" && [ -n "$D" ] && [ -d "$K" ] && [ -d "$C" ] || { echo "e2e: no temp folders for the test server (ZHINU_E2E_TMP=$ZHINU_E2E_TMP); refusing to start" >&2; exit 1; }; unset ZHINU_WORKSPACE; export KICAD_DEMOS_DIR="$D" ZHINU_KB="$K" ZHINU_CONFIG_DIR="$C" ZHINU_AGENT_EDITS=${JSON.stringify(process.env.ZHINU_AGENT_EDITS ?? "propose")} ZHINU_FEATURES=${JSON.stringify(FEATURES)} ZHINU_CLAUDE_BIN=${JSON.stringify(FAKE_CLAUDE)} ZHINU_PART_ENDPOINTS=${JSON.stringify(ENDPOINTS)}; cd ../../apps/zhinu/web && exec pnpm exec vite --port ${port} --strictPort'`,
    url: `http://localhost:${port}`,
    reuseExistingServer: false,
    timeout: 60_000,
  };
}

/** The built app on a plain static server on `port`; only the first one builds (they'd all write the same folder). */
function previewServer(port: number, build: boolean) {
  return {
    command: `bash -c 'cd ../../apps/zhinu/web && ${build ? "pnpm exec vite build >/dev/null && " : ""}exec pnpm exec vite preview --port ${port} --strictPort'`,
    url: `http://localhost:${port}`,
    reuseExistingServer: false,
    timeout: 120_000,
  };
}

export default defineConfig({
  testDir: ".",
  // Niulang (niulang/playwright.config.ts), the perf gates (perf/) and the Qixi server with both apps (qixi/playwright.config.ts) have their own configs and servers.
  // Anchored: a bare "qixi/**" glob would also match a repo folder whose name starts with "qixi" and ignore every spec.
  // The perf gates (perf/, batch 41 b1) have their own config and server too (built pages).
  testIgnore: [/[\\/]tests[\\/]e2e[\\/]niulang[\\/]/, /[\\/]tests[\\/]e2e[\\/]qixi[\\/]/, /[\\/]tests[\\/]e2e[\\/]perf[\\/]/],
  ...(process.env.ZHINU_E2E_CORE_LIST ? { testMatch: CORE_SPECS.map((n) => new RegExp(`[\\\\/]e2e[\\\\/]${n.replaceAll(".", "\\.")}$`)) } : {}),
  timeout: 60_000,
  // Files go to the workers whole: a file's tests run in order on one worker (one server), as before.
  fullyParallel: false,
  workers: WORKERS,
  // Speed tests only alone (see the top): a run with two or more workers leaves `@perf` out.
  ...(WORKERS > 1 ? { grepInvert: /@perf\b/ } : {}),
  globalTeardown: "./run-tmp.ts",
  use: { baseURL: `http://localhost:${PORT}`, viewport: { width: 1280, height: 800 }, browserName: "chromium" },
  // ZHINU_AGENT_EDITS: the specs were written for Manual mode (D0041); Auto (D0380) is set per spec with the chat's chip.
  webServer: [
    ...Array.from({ length: WORKERS }, (_, i) => appServer(workerPort(BASE, i))),
    // Part search (D0101): stand-ins for the distributors' APIs, one for all workers.
    {
      command: `node ../../packages/server/src/parts/mock-distributors.ts ${MOCK}`,
      url: `http://127.0.0.1:${MOCK}/`,
      reuseExistingServer: false,
      timeout: 30_000,
    },
    // The built app without a Qixi server: how the phone app runs offline (D0045). Playwright starts the web
    // servers one after another, so the first builds and the others serve the same build.
    ...(process.env.ZHINU_E2E_SKIP_PREVIEW === "1" ? [] : Array.from({ length: WORKERS }, (_, i) => previewServer(workerPort(BASE, i) + 1, i === 0))),
  ],
});

/**
 * The perf gates (batch 41 b1, Q0052): counts of work before the first drawing (RPCs, send waves, /kb-file requests,
 * page bytes) and of the server's directory reads, against the accepted counts in gates.json. A Qixi server with the
 * BUILT pages (server.ts) on PERF_PORT (default 5930); the pages must be built first
 * (`pnpm --filter @qixi/server-app build:pages`).
 * Run: cd tests/e2e && npx playwright test -c perf/playwright.config.ts   (or `pnpm perf:gates` from the top)
 */
import { defineConfig } from "@playwright/test";
import { runTmp } from "../run-tmp.ts";

runTmp();
const PORT = Number(process.env.PERF_PORT ?? 5930);
process.env.PERF_PORT = String(PORT);

export default defineConfig({
  testDir: ".",
  timeout: 180_000,
  fullyParallel: false,
  workers: 1,
  globalTeardown: "../run-tmp.ts",
  use: { baseURL: `http://localhost:${PORT}`, viewport: { width: 1360, height: 820 }, browserName: "chromium" },
  webServer: [
    {
      command: `bash -c 'cd ../../.. && PERF_PORT=${PORT} exec node tests/e2e/perf/server.ts'`,
      url: `http://localhost:${PORT}/niulang/`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});

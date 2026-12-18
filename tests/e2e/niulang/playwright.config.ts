/**
 * Niulang's browser tests (batch 8, Niulang D0015; on the session since batch 9, D0018): one server on port
 * 5203 (NIULANG_E2E_PORT), Niulang's Vite server with Zhinü's session and the Niulang add-on, over a throwaway
 * copy of fixtures/niulang/ecc83-kb (real-server.ts).
 * Run: cd tests/e2e && npx playwright test -c niulang/playwright.config.ts --workers=1
 */
import { defineConfig } from "@playwright/test";
import { runTmp } from "../run-tmp.ts";

// This run's temp folder (ZHINU_E2E_TMP): the server's copy of the knowledge base goes in it, removed at the end.
runTmp();

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);

export default defineConfig({
  testDir: ".",
  timeout: 90_000,
  fullyParallel: false,
  workers: 1,
  globalTeardown: "../run-tmp.ts",
  use: { baseURL: `http://localhost:${PORT}`, viewport: { width: 1360, height: 820 }, browserName: "chromium" },
  webServer: [
    {
      command: `bash -c 'cd ../../.. && NIULANG_E2E_PORT=${PORT} exec node tests/e2e/niulang/real-server.ts'`,
      url: `http://localhost:${PORT}`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});

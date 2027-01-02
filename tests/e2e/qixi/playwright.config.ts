/**
 * Both apps against the one Qixi server (Zhinü D0251): port 5208 (QIXI_E2E_PORT), server.ts.
 * Run: cd tests/e2e && npx playwright test -c qixi/playwright.config.ts --workers=1
 */
import { defineConfig } from "@playwright/test";
import { runTmp } from "../run-tmp.ts";

// This run's temp folder (ZHINU_E2E_TMP): the server's copy of the knowledge base goes in it, removed at the end.
runTmp();

// Everybody in these tests is new: the welcome (Q0540) would lie over what they do. Its own spec turns it on.
process.env.QIXI_WELCOME ??= "0";
// Who signs in to a spec's own Qixi isn't asked to agree to the rules first (Q0590). A spec about them starts it with QIXI_RULES: "".
process.env.QIXI_RULES ??= "later";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208);

export default defineConfig({
  testDir: ".",
  timeout: 90_000,
  fullyParallel: false,
  workers: 1,
  globalSetup: "./connect-file.ts",
  globalTeardown: "../run-tmp.ts",
  use: { baseURL: `http://localhost:${PORT}`, viewport: { width: 1360, height: 820 }, browserName: "chromium" },
  // QIXI_E2E_OWN=1: for specs that start a Qixi of their own only (b46-reconnect, b58-phone-…); the shared one takes 1 GB of a run's 3.
  webServer: process.env.QIXI_E2E_OWN ? [] : [
    {
      command: `bash -c 'cd ../../.. && QIXI_E2E_PORT=${PORT} exec node tests/e2e/qixi/server.ts'`,
      url: `http://localhost:${PORT}/niulang/`,
      reuseExistingServer: false,
      timeout: 90_000,
    },
  ],
});

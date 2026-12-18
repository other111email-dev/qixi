/**
 * Batch 32 g1 in Firefox (Ben's browser): Playwright's own Firefox build, which comes with @playwright/test (no new
 * package; `npx playwright install firefox` downloads the browser). Skipped where it isn't installed.
 * The checks are in b32-g1-ctrl-wheel.shared.ts.
 */
import { existsSync } from "node:fs";
import { firefox, test } from "@playwright/test";
import { ctrlWheelSpec } from "./b32-g1-ctrl-wheel.shared.ts";

const installed = (() => {
  try {
    return existsSync(firefox.executablePath());
  } catch {
    return false;
  }
})();
test.skip(!installed, "Playwright's Firefox isn't installed (cd tests/e2e && npx playwright install firefox)");
test.use({ browserName: "firefox" });

ctrlWheelSpec(test, "projects/b32g1-plot-firefox");

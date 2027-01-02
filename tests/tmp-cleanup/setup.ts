/**
 * Vitest setup file for every package (`setupFiles` in each vitest config; the guard test checks):
 * records the temp folders a test file makes and removes them after it (track.ts, docs/later.md N).
 * Its `afterAll` is registered first, so with vitest's default stacked hooks it runs last, after the file's
 * own `afterAll` has closed its sessions and servers.
 * It also gives the file a throwaway KiCad config, so kicad-cli never writes the person's (kicad-config.ts, batch 41 f1).
 */
import { afterAll } from "vitest";
import { cleanupTmp, installTmpTracking, KEEP_ENV } from "./track.ts";
import { isolateKicadConfig } from "./kicad-config.ts";

// Nobody in a test is asked to agree to the rules before Qixi opens (Q0590), unless the test is about that: it takes this away.
// A gate for server mode asks all the same: `rulesLater: true` in what it is given.
process.env["QIXI_RULES"] ??= "later";

// Made before tracking starts: it is removed below, and isn't one of the file's own folders to keep or report.
const restoreKicadConfig = isolateKicadConfig();
installTmpTracking();

type Task = { result?: { state?: string }; tasks?: Task[] };
const failed = (t: Task): boolean => t.result?.state === "fail" || (t.tasks ?? []).some(failed);

// vitest wants the first argument (the context) destructured.
// eslint-disable-next-line no-empty-pattern
afterAll(({}, suite) => {
  const keepAsked = process.env[KEEP_ENV] === "1";
  // No suite to look at: keep when asked rather than lose a failure's folders.
  const keep = keepAsked && (suite ? failed(suite as unknown as Task) : true);
  restoreKicadConfig();
  const { kept } = cleanupTmp(keep);
  if (kept.length) {
    const why = keep ? `${KEEP_ENV}=1 and a test failed` : "could not remove";
    process.stderr.write(`tmp-cleanup: kept ${kept.length} temp folder(s) (${why}):\n${kept.map((d) => `  ${d}\n`).join("")}`);
  }
});

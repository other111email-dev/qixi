/**
 * The fixture builder's generated board STEP lands in a git-ignored folder (batch 29 c2): made from KiCad's GPL demo
 * board, it is never committed. When the fixture moved from products/ to projects/ (2026-11-28) the one written under
 * products/ stayed behind as an untracked folder; this keeps the builder's path and the ignore line together.
 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BOARD_STEP_PATH } from "./fixture.ts";

const REPO = join(import.meta.dirname, "../../..");
const inGit = (() => {
  try {
    execFileSync("git", ["rev-parse", "--git-dir"], { cwd: REPO, stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
})();

it.skipIf(!inGit)("the board STEP the builder makes is ignored by git, and isn't under the old products/ name", () => {
  expect(BOARD_STEP_PATH).toMatch(/^projects\/ecc83-pp\//);
  const path = `fixtures/niulang/ecc83-kb/${BOARD_STEP_PATH}`;
  // --no-index: ignored whether or not a copy exists or is tracked; exit 0 = ignored, 1 = not.
  expect(() => execFileSync("git", ["check-ignore", "-q", "--no-index", path], { cwd: REPO, stdio: "pipe" })).not.toThrow();
});

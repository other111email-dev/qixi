// The e2e run folder (tests/e2e/run-tmp.ts): only a folder this run made, in the right place, is ever deleted.
import { mkdirSync, mkdtempSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { OWNER_ENV, ownedRunTmp, RUN_ENV } from "../e2e/run-tmp.ts";

const pid = 4242;
const own = (dir: string) => ({ [RUN_ENV]: dir, [OWNER_ENV]: String(pid) });

test("a run folder this runner made is its to delete", () => {
  const dir = mkdtempSync(join(tmpdir(), "zhinu-e2e-run-"));
  expect(ownedRunTmp(own(dir), pid)).toBe(dir);
});

test("an inherited ZHINU_E2E_TMP is never deleted", () => {
  const dir = mkdtempSync(join(tmpdir(), "zhinu-e2e-run-"));
  expect(ownedRunTmp({ [RUN_ENV]: dir }, pid)).toBeNull();
  expect(ownedRunTmp({ [RUN_ENV]: dir, [OWNER_ENV]: "1" }, pid)).toBeNull();
});

test("only a zhinu-e2e-run-XXXXXX folder directly in the temp folder, and not a link", () => {
  const other = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
  expect(ownedRunTmp(own(other), pid)).toBeNull();
  const nested = join(mkdtempSync(join(tmpdir(), "zhinu-x-")), "zhinu-e2e-run-abc123");
  mkdirSync(nested);
  expect(ownedRunTmp(own(nested), pid)).toBeNull();
  expect(ownedRunTmp(own("/home"), pid)).toBeNull();
  expect(ownedRunTmp(own(join(tmpdir(), "zhinu-e2e-run-nothere")), pid)).toBeNull();
  const link = join(tmpdir(), `zhinu-e2e-run-L${String(process.pid).padStart(5, "0").slice(-5)}`);
  symlinkSync(other, link);
  try {
    expect(ownedRunTmp(own(link), pid)).toBeNull();
  } finally {
    import("node:fs").then((fs) => fs.rmSync(link, { force: true }));
  }
});

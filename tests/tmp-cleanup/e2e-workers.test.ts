// How many e2e workers (and so Zhinü servers) a run gets (tests/e2e/workers.ts, batch 35 O).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { ADDON_AWARE, CORE_SPECS } from "../e2e/core-specs.ts";
import { DEFAULT_WORKERS, e2eWorkers, MAX_WORKERS, picksSpecs, workerPort } from "../e2e/workers.ts";

test("a whole run gets two workers", () => {
  expect(e2eWorkers(["test"], undefined)).toBe(DEFAULT_WORKERS);
  expect(e2eWorkers(["test", "--reporter", "line"], undefined)).toBe(2);
  expect(e2eWorkers(["test", "--shard=1/4"], undefined)).toBe(2);
});

test("a run that names specs gets one", () => {
  expect(e2eWorkers(["test", "b30-w-workspace.spec.ts"], undefined)).toBe(1);
  expect(e2eWorkers(["test", "--grep", "offline"], undefined)).toBe(1);
  expect(e2eWorkers(["test", "-g", "offline"], undefined)).toBe(1);
  expect(e2eWorkers(["test", "--grep=offline"], undefined)).toBe(1);
});

test("--workers / -j wins, then ZHINU_E2E_WORKERS", () => {
  expect(e2eWorkers(["test", "--workers=1"], "3")).toBe(1);
  expect(e2eWorkers(["test", "--workers", "3", "app.spec.ts"], undefined)).toBe(3);
  expect(e2eWorkers(["test", "-j", "2", "app.spec.ts"], undefined)).toBe(2);
  expect(e2eWorkers(["test", "-j1"], undefined)).toBe(1);
  expect(e2eWorkers(["test", "app.spec.ts"], "2")).toBe(2);
  expect(e2eWorkers(["test"], "1")).toBe(1);
});

test("a percentage or nonsense counts as not given", () => {
  expect(e2eWorkers(["test", "--workers=50%"], undefined)).toBe(2);
  expect(e2eWorkers(["test"], "two")).toBe(2);
  expect(e2eWorkers(["test"], "0")).toBe(2);
});

test("the values of valued options aren't spec filters", () => {
  expect(e2eWorkers(["test", "--project", "chromium", "--retries", "1", "-c", "playwright.config.ts"], undefined)).toBe(2);
});

test("worker ports stay clear of the shared mock at base + 7", () => {
  const ports = Array.from({ length: MAX_WORKERS }, (_, i) => workerPort(5190, i)).flatMap((p) => [p, p + 1]);
  expect(ports).toEqual([5190, 5191, 5192, 5193, 5194, 5195]);
  expect(ports).not.toContain(5197);
});

test("the core-only run's list: every spec in it exists, and every spec that acts on add-ons being off is in it", () => {
  const dir = join(import.meta.dirname, "../e2e");
  expect(CORE_SPECS.filter((n) => !existsSync(join(dir, n)))).toEqual([]);
  expect(new Set(CORE_SPECS).size).toBe(CORE_SPECS.length);
  // A spec that only skips itself without its add-on has nothing to run there.
  const aware = readdirSync(dir).filter((n) => n.endsWith(".spec.ts")).filter((n) =>
    readFileSync(join(dir, n), "utf8").split("\n").some((l) => /\b(addonsOn|coreOnly)\b|features\.(list|set)/.test(l) && !/test\.skip\(!addonsOn|^import /.test(l)));
  expect(aware.map((n) => n.replace(".spec.ts", "")).sort()).toEqual([...ADDON_AWARE].sort());
});

test("a run that names specs leaves the core-only list aside", () => {
  expect(picksSpecs(["test", "--reporter", "line", "--grep-invert", "@perf"])).toBe(false);
  expect(picksSpecs(["test", "--grep", "@perf", "--workers=1"])).toBe(false);
  expect(picksSpecs(["test", "zoom.spec.ts"])).toBe(true);
  expect(picksSpecs(["test", "--grep", "offline"])).toBe(true);
});

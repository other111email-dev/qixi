// How many e2e workers (and so Zhinü servers) a run gets (tests/e2e/workers.ts, batch 35 O).
import { expect, test } from "vitest";
import { DEFAULT_WORKERS, e2eWorkers, MAX_WORKERS, workerPort } from "../e2e/workers.ts";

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

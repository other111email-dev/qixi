/** One solver at a time on the whole computer, also where each knowledge base of a server keeps its results apart (Qixi Q0112). No solver is needed here. */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { calculating, startRun, stopStrength } from "./strength.ts";

const top = mkdtempSync(join(tmpdir(), "qixi-lock-")), own = join(top, "own"), shared = join(top, "shared");
afterEach(() => { vi.unstubAllEnvs(); rmSync(top, { recursive: true, force: true }); });

it("waits for one of another knowledge base, and says so without saying whose; while it runs, the server knows", async () => {
  vi.stubEnv("NIULANG_STRENGTH_DIR", own);
  vi.stubEnv("NIULANG_LOCK_DIR", shared);
  mkdirSync(shared, { recursive: true });
  const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  try {
    writeFileSync(join(shared, "running.lock"), String(other.pid));
    const run = () => startRun(top, { study: "strength", item: "i", body: "b", by: "Mei" }, ({ stop }) => new Promise((ok) => stop.addEventListener("abort", () => ok())));
    expect(run).toThrow(/^Another simulation is running on this computer: one at a time/);
    expect(calculating()).toBe(false);
    rmSync(join(shared, "running.lock"));
    run();
    expect(calculating()).toBe(true);
    expect([existsSync(join(shared, "running.lock")), readdirSync(own).includes("running.lock")]).toEqual([true, false]);
    await stopStrength();
    expect([calculating(), existsSync(join(shared, "running.lock"))]).toEqual([false, false]);
  } finally {
    other.kill();
  }
});

it.skipIf(process.platform !== "linux")("where they share no folder, the lock is a name that ends with its process (Q0144)", async () => {
  const name = `qixi-test-${process.pid}`;
  vi.stubEnv("NIULANG_STRENGTH_DIR", own);
  vi.stubEnv("NIULANG_LOCK_NAME", name);
  const other = spawn(process.execPath, ["-e", `require("node:net").createServer().listen("\\0${name}", () => console.log("has it"))`], { stdio: ["ignore", "pipe", "ignore"] });
  const over = new Promise((ok) => other.once("exit", ok));
  await new Promise((ok) => other.stdout!.once("data", ok));
  const run = () => startRun(top, { study: "strength", item: "i", body: "b", by: "Mei" }, ({ stop }) => new Promise((ok) => stop.addEventListener("abort", () => ok())));
  expect(run).toThrow(/^Another simulation is running on this computer/);
  other.kill("SIGKILL");
  await over;
  for (let i = 0; i < 2; i++) { // and again, once the first is done
    run();
    expect([calculating(), readdirSync(own).includes("running.lock")]).toEqual([true, false]);
    await stopStrength();
    expect(calculating()).toBe(false);
  }
});

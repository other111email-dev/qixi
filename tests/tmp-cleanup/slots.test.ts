// scripts/safe-run.sh's slots and CPU cap (batch 30 t1, t2; Q0014), through its dry run with faked inputs:
// /proc/meminfo, /proc/loadavg, the core count and the running processes come from env overrides, and the
// slot locks live in a folder of the test's own (held by a `flock … sleep` the test starts).
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";

const SAFE_RUN = join(import.meta.dirname, "../../scripts/safe-run.sh");
const held: ChildProcess[] = [];
afterAll(() => {
  for (const p of held) p.kill("SIGKILL");
});

type Machine = { availPct?: number; load?: number; cores?: number; procs?: string; env?: Record<string, string>; hold?: (1 | 2)[]; files?: Record<string, string> };

/** Runs `safe-run.sh --dry-run [extra] true` on a faked machine; returns its lines by key (decision, cpu, slots, …). */
async function dryRun(m: Machine, extra: string[] = []): Promise<Record<string, string>> {
  const dir = mkdtempSync(join(tmpdir(), "zhinu-slots-"));
  const total = 16_000_000;
  writeFileSync(join(dir, "meminfo"), `MemTotal: ${total} kB\nMemFree: 100 kB\nMemAvailable: ${Math.round((total * (m.availPct ?? 75)) / 100)} kB\n`);
  writeFileSync(join(dir, "loadavg"), `${(m.load ?? 0.5).toFixed(2)} 0.40 0.30 1/200 12345\n`);
  for (const [f, v] of Object.entries(m.files ?? {})) writeFileSync(join(dir, f), v);
  for (const s of m.hold ?? []) {
    const lock = join(dir, s === 1 ? "zhinu-heavy-test.lock" : "zhinu-heavy-test-2.lock");
    const p = spawn("flock", [lock, "sleep", "60"], { stdio: "ignore" });
    held.push(p);
  }
  if (m.hold?.length) await new Promise((r) => setTimeout(r, 300));
  const env: Record<string, string> = {
    ...process.env,
    ZHINU_SAFE_MEMINFO: join(dir, "meminfo"),
    ZHINU_SAFE_LOADAVG: join(dir, "loadavg"),
    ZHINU_SAFE_NPROC: String(m.cores ?? 4),
    ZHINU_SAFE_PROCS: m.procs ?? "bash node",
    ZHINU_SAFE_LOCK_DIR: dir,
    ZHINU_SAFE_LOG: join(dir, "resource.log"),
    ZHINU_SAFE_CONF_DIR: dir,
    ...m.env,
  };
  for (const k of ["ZHINU_SAFE_CPU", "ZHINU_SAFE_SLOTS", "ZHINU_SAFE_SLOT2_LOAD", "ZHINU_SAFE_MEM"]) if (!m.env?.[k]) delete env[k];
  const r = spawnSync("bash", [SAFE_RUN, "--dry-run", ...extra, "true"], { env, encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
  return Object.fromEntries(r.stdout.trim().split("\n").map((l) => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 2)]));
}

describe("slots (t1)", () => {
  test("both free: slot 1", async () => {
    const d = await dryRun({});
    expect(d.decision).toBe("slot 1 (slot 1 free)");
    expect(d.slots).toMatch(/^2 /);
    expect(d.seen).toContain("load 0.50 on 4 cores");
  });

  test("slot 1 busy, plenty of memory and low load: slot 2", async () => {
    const d = await dryRun({ hold: [1], availPct: 60, load: 2 });
    expect(d.decision).toMatch(/^slot 2 \(slot 1 busy, slot 2 open \(memory 60%, load 2.00 < 4\)\)/);
  });

  test("slot 1 busy, memory at half or less: wait", async () => {
    for (const availPct of [50, 30]) {
      const d = await dryRun({ hold: [1], availPct });
      expect(d.decision).toBe(`wait (slot 1 busy; slot 2 shut: memory available ${availPct}%, need over 50%)`);
    }
  });

  test("slot 1 busy, load at or over the cores: wait", async () => {
    for (const load of [4, 6.5]) {
      const d = await dryRun({ hold: [1], load });
      expect(d.decision).toBe(`wait (slot 1 busy; slot 2 shut: load ${load.toFixed(2)}, need under 4)`);
    }
    const both = await dryRun({ hold: [1], load: 5, availPct: 20 });
    expect(both.decision).toBe("wait (slot 1 busy; slot 2 shut: memory available 20%, need over 50%; load 5.00, need under 4)");
  });

  test("the load limit follows the cores and ZHINU_SAFE_SLOT2_LOAD", async () => {
    expect((await dryRun({ hold: [1], load: 5, cores: 8 })).decision).toMatch(/^slot 2 /);
    expect((await dryRun({ hold: [1], load: 5, env: { ZHINU_SAFE_SLOT2_LOAD: "6" } })).decision).toMatch(/^slot 2 .*load 5.00 < 6/);
  });

  test("OBS or Firefox running: one slot", async () => {
    for (const procs of ["firefox", "obs", "bash firefox-bin node"]) {
      const d = await dryRun({ hold: [1], procs });
      expect(d.decision).toMatch(/^wait \(slot 1 busy; one slot only \((firefox|obs|firefox-bin) running\)\)$/);
      expect(d.slots).toMatch(/^1 /);
    }
    // A process whose name only contains "firefox" or "obs" doesn't count.
    expect((await dryRun({ hold: [1], procs: "firefoxdriver jobs" })).decision).toMatch(/^slot 2 /);
    // Slot 1 free: taken as before, OBS or not.
    expect((await dryRun({ procs: "obs" })).decision).toBe("slot 1 (slot 1 free)");
  });

  test("one slot only while slot 2 still runs: slot 1 free, but wait", async () => {
    expect((await dryRun({ hold: [2], procs: "firefox" })).decision).toBe("wait (slot 2 busy; one slot only (firefox running))");
    expect((await dryRun({ hold: [2], env: { ZHINU_SAFE_SLOTS: "1" } })).decision).toBe("wait (slot 2 busy; one slot only (ZHINU_SAFE_SLOTS=1))");
    expect((await dryRun({ hold: [2], files: { "safe-slots": "1" } })).decision).toMatch(/^wait \(slot 2 busy; one slot only \(.*safe-slots\)\)$/);
    // Two slots allowed: slot 1 is taken beside it, as before.
    expect((await dryRun({ hold: [2] })).decision).toBe("slot 1 (slot 1 free)");
  });

  test("both busy: wait", async () => {
    expect((await dryRun({ hold: [1, 2] })).decision).toBe("wait (both slots busy)");
  });

  test("ZHINU_SAFE_SLOTS=1 forces one slot", async () => {
    const d = await dryRun({ hold: [1], env: { ZHINU_SAFE_SLOTS: "1" } });
    expect(d.decision).toBe("wait (slot 1 busy; one slot only (ZHINU_SAFE_SLOTS=1))");
  });

  test("--small: own memory cap, same slots", async () => {
    const d = await dryRun({ hold: [1] }, ["--small"]);
    expect(d["memory cap"]).toBe("1G, no swap (--small)");
    expect(d.decision).toMatch(/^slot 2 /);
  });
});

test("the coordinator's files: safe-slots and safe-slot2-load, the env wins", async () => {
  expect((await dryRun({ hold: [1], files: { "safe-slots": "1\n" } })).decision).toMatch(/one slot only \(.*safe-slots\)\)$/);
  expect((await dryRun({ hold: [1], load: 5, files: { "safe-slot2-load": "6\n" } })).decision).toMatch(/^slot 2 .*load 5.00 < 6/);
  expect((await dryRun({ hold: [1], load: 5, files: { "safe-slot2-load": "6" }, env: { ZHINU_SAFE_SLOT2_LOAD: "4" } })).decision).toMatch(/^wait .*need under 4/);
  expect((await dryRun({ hold: [1], files: { "safe-slots": "1" }, env: { ZHINU_SAFE_SLOTS: "2" } })).decision).toMatch(/^slot 2 /);
});

describe("CPU cap (t2)", () => {
  test("350% with no OBS or Firefox", async () => {
    expect((await dryRun({})).cpu).toBe("350% (no OBS or Firefox)");
  });
  test("200% while OBS or Firefox runs", async () => {
    expect((await dryRun({ procs: "obs" })).cpu).toBe("200% (obs running)");
    const both = await dryRun({ procs: "firefox obs" });
    expect(both.cpu).toBe("200% (firefox obs running)");
    expect(both.seen).toContain("OBS/Firefox: firefox obs");
  });
  test("an explicit ZHINU_SAFE_CPU wins", async () => {
    expect((await dryRun({ procs: "firefox", env: { ZHINU_SAFE_CPU: "150%" } })).cpu).toBe("150% (ZHINU_SAFE_CPU set)");
    expect((await dryRun({ env: { ZHINU_SAFE_CPU: "400%" } })).cpu).toBe("400% (ZHINU_SAFE_CPU set)");
  });
});

test("a real run logs its slot, cap, reason and command, and holds the slot while it runs", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zhinu-slots-run-"));
  writeFileSync(join(dir, "meminfo"), "MemTotal: 16000000 kB\nMemAvailable: 12000000 kB\n");
  writeFileSync(join(dir, "loadavg"), "0.50 0.40 0.30 1/200 12345\n");
  const env = {
    ...process.env,
    ZHINU_SAFE_MEMINFO: join(dir, "meminfo"),
    ZHINU_SAFE_LOADAVG: join(dir, "loadavg"),
    ZHINU_SAFE_NPROC: "4",
    ZHINU_SAFE_PROCS: "",
    ZHINU_SAFE_LOCK_DIR: dir,
    ZHINU_SAFE_LOG: join(dir, "resource.log"),
    ZHINU_SAFE_CONF_DIR: dir,
    ZHINU_SAFE_NO_SWEEP: "1",
  };
  delete (env as Record<string, string | undefined>).ZHINU_SAFE_CPU;
  delete (env as Record<string, string | undefined>).ZHINU_SAFE_SLOTS;
  // A suite run under safe-run with ZHINU_SAFE_MEM set must not change the cap this test expects.
  delete (env as Record<string, string | undefined>).ZHINU_SAFE_MEM;
  delete (env as Record<string, string | undefined>).ZHINU_SAFE_SLOT2_LOAD;
  // The first holds slot 1 for a moment; the second, started meanwhile, gets slot 2; a dry run then sees both busy.
  const first = spawn("bash", [SAFE_RUN, "sleep", "3"], { env, stdio: "ignore" });
  held.push(first);
  await new Promise((r) => setTimeout(r, 800));
  const second = spawn("bash", [SAFE_RUN, "sleep", "2"], { env, stdio: "ignore" });
  held.push(second);
  await new Promise((r) => setTimeout(r, 800));
  const probe = spawnSync("bash", [SAFE_RUN, "--dry-run", "true"], { env, encoding: "utf8" });
  expect(probe.stdout).toContain("decision: wait (both slots busy)");
  await Promise.all([first, second].map((p) => new Promise((r) => p.on("exit", r))));
  const log = spawnSync("cat", [join(dir, "resource.log")], { encoding: "utf8" }).stdout;
  expect(log).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d pid \d+ slot 1, cpu 350% \(no OBS or Firefox\), memory 3G: slot 1 free; .*; cmd: sleep 3$/m);
  expect(log).toMatch(/ slot 2, cpu 350% .*slot 2 open \(memory 75%, load 0.50 < 4\).*; cmd: sleep 2$/m);
  expect(log).toMatch(/ slot 1 done: exit 0 after \d+s; cmd: sleep 3$/m);
  expect(log).toMatch(/ slot 2 done: exit 0 after \d+s; cmd: sleep 2$/m);
}, 30_000);

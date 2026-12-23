/**
 * Niulang's helpers run while Niulang is used (Qixi Q0055, batch 41 s3): woken by the first use, stopped after the
 * idle time with no connection that used Niulang still open, never while busy, and nothing at rest keeps a timer
 * that wakes the process.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_IDLE_MS, idleMsFromEnv, InUse } from "./in-use.ts";

afterEach(() => vi.useRealTimers());

const make = (o: { busy?: () => boolean; idleMs?: number } = {}) => {
  const log: string[] = [];
  const u = new InUse({
    idleMs: o.idleMs ?? 1000,
    wake: () => log.push("wake"),
    sleep: () => {
      if (o.busy?.()) return false;
      log.push("sleep");
      return true;
    },
  });
  return { u, log };
};

describe("Niulang's helpers in use", () => {
  it("start on the first use only, not before", () => {
    vi.useFakeTimers();
    const { u, log } = make();
    expect(log).toEqual([]);
    u.touch();
    u.touch("c1");
    u.touch("c1");
    expect(log).toEqual(["wake"]);
    expect(u.awake).toBe(true);
    u.stop();
  });

  it("stop after the idle time once nothing that used Niulang is open, and start again on the next use", async () => {
    vi.useFakeTimers();
    const { u, log } = make();
    u.touch("page");
    await vi.advanceTimersByTimeAsync(5000);
    expect(log).toEqual(["wake"]); // the page is still open: kept
    u.closed("page");
    await vi.advanceTimersByTimeAsync(999);
    expect(log).toEqual(["wake"]);
    await vi.advanceTimersByTimeAsync(2);
    expect(log).toEqual(["wake", "sleep"]);
    expect(u.awake).toBe(false);
    expect(vi.getTimerCount()).toBe(0); // at rest: no timer left
    u.touch();
    expect(log).toEqual(["wake", "sleep", "wake"]);
    u.stop();
  });

  it("each use restarts the clock; an agent's calls (no page) keep them for the idle time after the last", async () => {
    vi.useFakeTimers();
    const { u, log } = make();
    u.touch();
    await vi.advanceTimersByTimeAsync(800);
    u.touch();
    await vi.advanceTimersByTimeAsync(800);
    expect(log).toEqual(["wake"]);
    await vi.advanceTimersByTimeAsync(300);
    expect(log).toEqual(["wake", "sleep"]);
  });

  it("never stop while busy (a build still running): the clock starts again", async () => {
    vi.useFakeTimers();
    let busy = true;
    const { u, log } = make({ busy: () => busy });
    u.touch();
    await vi.advanceTimersByTimeAsync(3500);
    expect(log).toEqual(["wake"]);
    expect(u.awake).toBe(true);
    busy = false;
    await vi.advanceTimersByTimeAsync(1000);
    expect(log).toEqual(["wake", "sleep"]);
  });

  it("a use while they are stopping starts them again (review rs: the stop awaits the engine)", async () => {
    vi.useFakeTimers();
    const log: string[] = [];
    let finish: (v: boolean) => void = () => undefined;
    const u = new InUse({ idleMs: 1000, wake: () => log.push("wake"), sleep: () => new Promise<boolean>((ok) => { log.push("stopping"); finish = ok; }) });
    u.touch();
    await vi.advanceTimersByTimeAsync(1000);
    expect(log).toEqual(["wake", "stopping"]);
    u.touch("page"); // a Niulang page while the engine stops
    finish(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toEqual(["wake", "stopping", "wake"]);
    expect(u.awake).toBe(true);
    u.closed("page");
    u.stop();
  });

  it("idle 0 never stops them; the default is 10 min ($NIULANG_IDLE_MS)", async () => {
    vi.useFakeTimers();
    const { u, log } = make({ idleMs: 0 });
    u.touch();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(10 * DEFAULT_IDLE_MS);
    expect(log).toEqual(["wake"]);
    expect(DEFAULT_IDLE_MS).toBe(600_000);
    expect(idleMsFromEnv({})).toBe(600_000);
    expect(idleMsFromEnv({ NIULANG_IDLE_MS: "0" })).toBe(0);
    expect(idleMsFromEnv({ NIULANG_IDLE_MS: "1500" })).toBe(1500);
    expect(idleMsFromEnv({ NIULANG_IDLE_MS: "soon" })).toBe(600_000);
  });
});

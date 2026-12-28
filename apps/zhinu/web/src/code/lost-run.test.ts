/** A run that ended with the connection is said after the page loaded itself again, once, and only when it is really gone. */
import type { LiveState } from "@zhinu/core";
import { beforeEach, expect, it, vi } from "vitest";

vi.hoisted(() => vi.stubGlobal("location", { search: "", href: "http://localhost/" })); // role.ts reads it as it loads
const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  vi.resetModules();
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
});
const run = { id: "r1", cell: "my/blink", program: "blink", status: "playing" } as LiveState;
/** A page that follows `states`, then loses its server. */
async function page(...states: (LiveState | null)[]) {
  const { follow } = await import("./use-live.ts");
  let tell!: (s: LiveState | null) => void, close!: () => void;
  const client = { on: (_: string, f: typeof tell) => ((tell = f), () => undefined), call: async () => ({ state: null }), closed: new Promise<void>((r) => (close = r)) };
  follow(client as never, () => undefined);
  await Promise.resolve();
  for (const s of states) tell(s);
  close();
  await client.closed;
  await Promise.resolve();
  vi.resetModules(); // loaded again
  return import("./lost-run.ts");
}

it("says it for the cell it ran in, not for another one, nor while it still runs", async () => {
  const m = await page(run), was = m.lostRun();
  expect(m.endedWords(was, null, "my/blink")).toMatch(/^The live run of blink has ended/);
  expect(m.endedWords(was, null, "my/other")).toBeUndefined();
  expect(m.endedWords(was, run, "my/blink")).toBeUndefined();
  m.saidLostRun("my/blink");
  expect(m.lostRun()).toBeNull();
  vi.resetModules();
  expect((await import("./lost-run.ts")).lostRun()).toBeNull(); // once
});

it("not for a run that was stopped or ended by itself a moment before, that failed, or none", async () => {
  for (const states of [[run, null], [run, { ...run, status: "error" } as LiveState], [null]]) {
    expect((await page(...states)).lostRun()).toBeNull();
    expect(kept.size).toBe(0);
  }
});

it("not for one this page has just stopped, though the connection went before the answer", async () => {
  (await import("./lost-run.ts")).stoppedHere("r1");
  expect((await page(run)).lostRun()).toBeNull();
});

/**
 * Every script runs as an agent's (D0503 review fix 2): the person's own window sends computed traces that an
 * agent may have written or a shared cell may carry, so python.evaluate never runs one as "the person's", and
 * each request uses the Settings → Python of the person it is for.
 */
import { describe, expect, it } from "vitest";
import type { Actor, PythonPrefs } from "@zhinu/core";
import { pythonHandlers } from "./handlers.ts";
import type { PythonRunner } from "./runner.ts";

describe("python.evaluate", () => {
  it("runs as an agent's script for a person too, with that person's settings", async () => {
    const calls: { author: string; prefs?: PythonPrefs }[] = [];
    const runner = { run: async (_req: unknown, author: string, _force: unknown, prefs?: PythonPrefs) => (calls.push({ author, ...(prefs ? { prefs } : {}) }), { ok: true }) } as unknown as PythonRunner;
    const h = pythonHandlers({ runner: () => runner, project: () => undefined, prefsOf: (a: Actor) => (a.kind === "human" ? { timeoutS: 7 } : {}) });
    const ben: Actor = { kind: "human", id: "Ben" };
    await h["python.evaluate"]({ code: 'V("A")', data: { x: [0, 1], signals: [{ name: "A", y: [1, 2] }] } }, { actor: ben });
    expect(calls).toEqual([{ author: "agent", prefs: { timeoutS: 7 } }]);
  });
});

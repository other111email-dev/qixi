/** The first call that looks through KiCad's symbols reads them all: others are served meanwhile, whichever call it is (batch 49 item 7). */
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectSession } from "@zhinu/core";
import { afterAll, describe, expect, it, vi } from "vitest";
import { serve } from "./index.ts";
import { SymbolLibraries } from "./library.ts";

const dirs = [0, 1, 2].map(() => mkdtempSync(join(tmpdir(), "zhinu-first-")));
process.env.ZHINU_KB = dirs[0]!;
process.env.ZHINU_CONFIG_DIR = dirs[1]!;
process.env.ZHINU_CACHE_DIR = dirs[2]!;
process.env.ZHINU_FEATURES = "core";
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

describe.skipIf(!new SymbolLibraries().available)("the first look through KiCad's symbols (needs KiCad's libraries)", () => {
  it.each([["libraries.list", {}], ["library.search", { query: "op amp" }]] as const)("%s waits for the read, and the session answers others", { timeout: 60_000 }, async (method, params) => {
    const ready = vi.spyOn(SymbolLibraries.prototype, "ready");
    const http = await serve(0, {});
    const url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
    const s = await connectSession(url, { kind: "human", id: "Ben" }, WebSocket as never), mei = await connectSession(url, { kind: "human", id: "Mei" }, WebSocket as never);
    try {
      let done = false, answers = 0;
      const first = (s.call(method as "libraries.list", params as never) as Promise<unknown>).finally(() => (done = true));
      while (!done) {
        await mei.call("prefs.get", {});
        answers++;
      }
      await first;
      expect(ready).toHaveBeenCalled();
      // Read in one go, Mei would have one answer before it or one after it.
      expect(answers).toBeGreaterThan(10);
    } finally {
      s.close();
      mei.close();
      http.close();
      ready.mockRestore();
    }
  });
});

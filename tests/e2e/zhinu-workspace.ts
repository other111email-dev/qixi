/**
 * Specs that change Ben's Zhinü Workspace (`prefs.workspace.zhinu`: Find a cell… adds, a × takes off, batch 30 e6,
 * D0500) put it back after them: every spec on a worker shares that worker's server (one per worker, batch 35 O), and a long Workspace changes what later specs see
 * (the cell search's list, what opens first). Recent can't be put back (`prefs.set` merges it, newest kept).
 * Call at the top of a spec file: `restoreWorkspaceAfter();`.
 */
import { test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const rpc = () => `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
// The connect waits longer than connectSession's 5 s: the spec's last test may have left the server busy (b27-u2's e24
// opens the vme-wren demo, a long import; in the core-only pass the next test, e21, skips at once, so the afterAll
// connected while the import still held the server and timed out; batch 35 fix K).
const CONNECT_MS = 45_000; // under the hook's own 60 s

export function restoreWorkspaceAfter() {
  let saved: string[] = [];
  test.beforeAll(async () => {
    const c = await connectSession(rpc(), { kind: "human", id: "Ben" }, WebSocket as never, CONNECT_MS);
    try {
      saved = (await c.call("prefs.get", {})).workspace?.zhinu ?? [];
    } finally {
      c.close();
    }
  });
  test.afterAll(async () => {
    const c = await connectSession(rpc(), { kind: "human", id: "Ben" }, WebSocket as never, CONNECT_MS);
    try {
      await c.call("prefs.set", { prefs: { workspace: { zhinu: saved } } });
    } finally {
      c.close();
    }
  });
}

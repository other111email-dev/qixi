/**
 * Counting send waves without a clock (batch 41 b1, Q0052). The page's WebSocket goes through Playwright's
 * routeWebSocket; replies (and events) from the server are held back, then released together once every
 * request the page has sent is answered and the page has sent nothing for `quietMs`. Each release is one wave:
 * whatever the page sends next could only be sent after a reply, as over a slow network where every round trip
 * costs the same. So the count is the depth of the page's chain of requests, the same on a fast or slow machine
 * and however long the server takes. (The timing-based count in scripts/bench, which reproduces the open
 * breakdown's 9–15, moves with load; this one doesn't.)
 */
import type { BrowserContext } from "@playwright/test";

export interface Lockstep {
  /** Each RPC the page sent: method, the wave it was sent in (1 = before any reply), and when (ms from start). */
  sends: { method: string; wave: number; at: number }[];
  /** When the page sent its first RPC (`hello`), as Date.now(); undefined before (batch 41 p2). */
  firstSendAt(): number | undefined;
  /** How many times replies were released so far. */
  releases(): number;
  /** RPCs and waves sent up to now (call when the page has drawn). */
  snapshot(): { rpcs: number; waves: number; methods: Record<string, number> };
}

const parse = (m: string | Buffer): { id?: unknown; method?: string } | undefined => {
  try {
    return JSON.parse(typeof m === "string" ? m : m.toString("utf8"));
  } catch {
    return undefined;
  }
};

/**
 * `quietMs`: how long the page must stay quiet before a release. A send after a timer longer than this would land
 * in this wave or the next depending on how long the server took, so it is longer than every timer that sends on
 * the open paths: the longest found (b1, 2026-12-20) is Zhinü's layout save, 800 ms after a change
 * (apps/zhinu/web/src/App.tsx, `setTimeout(save, 800)`). `maxHoldMs`: a request that is never answered (none is
 * expected) releases anyway after this, so a gate fails on its count, not on a hang.
 */
export async function lockstep(context: BrowserContext, { quietMs = 1000, maxHoldMs = 60_000 } = {}): Promise<Lockstep> {
  const t0 = Date.now();
  const sends: Lockstep["sends"] = [];
  const outstanding = new Map<string, number>();
  let held: (() => void)[] = [];
  let released = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let conn = 0;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(release, quietMs);
  };
  const release = () => {
    timer = undefined;
    const oldest = Math.min(...outstanding.values());
    if (outstanding.size && Date.now() - oldest < maxHoldMs) return schedule();
    if (!held.length) return;
    released++;
    const go = held;
    held = [];
    for (const f of go) f();
  };
  await context.routeWebSocket(/\/rpc\b/, (ws) => {
    const c = ++conn;
    const server = ws.connectToServer();
    ws.onMessage((m) => {
      const j = parse(m);
      if (j?.id !== undefined && j.method) {
        outstanding.set(`${c}:${String(j.id)}`, Date.now());
        sends.push({ method: j.method, wave: released + 1, at: Date.now() - t0 });
        schedule();
      }
      server.send(m);
    });
    server.onMessage((m) => {
      const j = parse(m);
      if (j?.id !== undefined) {
        outstanding.delete(`${c}:${String(j.id)}`);
        schedule();
      }
      held.push(() => ws.send(m));
      // Events alone (no reply pending, nothing sent) still go out after the quiet time.
      if (!timer) schedule();
    });
  });
  return {
    sends,
    firstSendAt: () => (sends.length ? t0 + sends[0]!.at : undefined),
    releases: () => released,
    snapshot() {
      const methods: Record<string, number> = {};
      for (const s of sends) methods[s.method] = (methods[s.method] ?? 0) + 1;
      return { rpcs: sends.length, waves: sends.reduce((w, s) => Math.max(w, s.wave), 0), methods };
    },
  };
}

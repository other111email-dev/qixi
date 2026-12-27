/**
 * The page's own line to Qixi, in the test's hands (batch 47 item 7): cut it and give it back without stopping a server,
 * refuse one method with words of the test's choosing, let it go silent without a close (batch 50), or lose one event. Call it before the page is opened.
 */
import type { Page, WebSocketRoute } from "@playwright/test";

export async function lineOf(page: Page) {
  const open = new Set<WebSocketRoute>();
  /** Method → the answer it gets instead of the server's. */
  const refuse = new Map<string, string>();
  /** Method → calls that wait for `release`. */
  const held = new Map<string, (() => void)[]>();
  /** Connections that are open and carry nothing any more, either way. */
  const dead = new Set<WebSocketRoute>();
  /** The event of which the next one is lost on the way. */
  let lose: string | undefined;
  let away = false;
  /** Every message from the server arrives this many ms late, in order. */
  let late = 0;
  await page.routeWebSocket(/\/rpc(\?|$)/, (ws) => {
    if (away) return void ws.close();
    const server = ws.connectToServer();
    open.add(ws);
    server.onMessage((m) => {
      if (dead.has(ws)) return;
      if (lose !== undefined && (JSON.parse(String(m)) as { event?: string }).event === lose) return void (lose = undefined);
      if (!late) return ws.send(m);
      setTimeout(() => ws.send(m), late); // the same wait for each keeps their order
    });
    ws.onMessage((m) => {
      if (dead.has(ws)) return;
      const r = JSON.parse(String(m)) as { id: number; method: string }, why = refuse.get(r.method), wait = held.get(r.method);
      if (why) return ws.send(JSON.stringify({ id: r.id, error: { message: why } }));
      if (wait) return void wait.push(() => server.send(m));
      server.send(m);
    });
  });
  await page.route("**/api/whoami", (r) => (away ? r.abort() : r.continue()));
  return {
    refuse,
    hold: (method: string) => void held.set(method, []),
    release: (method: string) => {
      const waiting = held.get(method) ?? [];
      held.delete(method);
      waiting.forEach((f) => f());
    },
    async cut() {
      away = true;
      for (const ws of open) await ws.close();
      open.clear();
    },
    /** The connections there are now go silent; new ones work. */
    silence: () => open.forEach((ws) => dead.add(ws)),
    slow: (ms: number) => void (late = ms),
    loseNext: (event: string) => void (lose = event),
    lost: () => lose === undefined,
    back: () => void (away = false),
  };
}

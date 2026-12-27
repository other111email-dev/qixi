/**
 * The page's own line to Qixi, in the test's hands (batch 47 item 7): cut it and give it back without stopping a server,
 * and refuse one method with words of the test's choosing. Call it before the page is opened.
 */
import type { Page, WebSocketRoute } from "@playwright/test";

export async function lineOf(page: Page) {
  const open = new Set<WebSocketRoute>();
  /** Method → the answer it gets instead of the server's. */
  const refuse = new Map<string, string>();
  /** Method → calls that wait for `release`. */
  const held = new Map<string, (() => void)[]>();
  let away = false;
  await page.routeWebSocket(/\/rpc(\?|$)/, (ws) => {
    if (away) return void ws.close();
    const server = ws.connectToServer();
    open.add(ws);
    ws.onMessage((m) => {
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
    back: () => void (away = false),
  };
}

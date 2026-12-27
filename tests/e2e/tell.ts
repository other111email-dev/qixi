/**
 * What a page shows and did, for a failure that comes only on GitHub (batch 50 item 13, round 14): there the log keeps
 * the expected and received values and the first open page, which may be an earlier spec's. The picture goes into the
 * test's results (kept with a red run), the words into the log. It changes nothing on the page, and the failure stays.
 */
import type { Page, TestInfo } from "@playwright/test";

/** Call before the page is opened: keeps the last calls, events and connections of its line to Qixi, and its pointer. */
export function watchPage(page: Page) {
  const line: string[] = [], methods = new Map<string, string>();
  const t0 = Date.now(), add = (m: string) => void (line.push(`${((Date.now() - t0) / 1000).toFixed(2)} ${m}`), line.length > 60 && line.shift());
  let n = 0;
  page.on("load", () => add("page loaded"));
  page.on("websocket", (ws) => {
    if (!/\/rpc(\?|$)/.test(ws.url())) return;
    const k = ++n;
    add(`line ${k} opened`);
    ws.on("close", () => add(`line ${k} closed`));
    ws.on("framesent", (f) => {
      const r = JSON.parse(String(f.payload)) as { id: number; method: string };
      methods.set(`${k}:${r.id}`, r.method);
      if (!/^(pointer|presence)\./.test(r.method)) add(`→ ${r.method}`);
    });
    ws.on("framereceived", (f) => {
      const r = JSON.parse(String(f.payload)) as { id?: number; event?: string; error?: { message: string }; data?: { seq?: number } };
      if (r.error) add(`← ${methods.get(`${k}:${r.id}`)} refused: ${r.error.message}`);
      else if (r.event && !/^(pointers?|presence)$/.test(r.event)) add(`← event ${r.event} ${r.data?.seq ?? ""}`);
    });
  });
  return {
    async tell(info: TestInfo, name: string, more: Record<string, unknown> = {}) {
      const seen = await page.evaluate(() => ({
        url: location.pathname + location.search,
        bar: document.querySelector<HTMLElement>("header.bar")?.innerText.replace(/\s+/g, " ").slice(0, 300),
        said: [...document.querySelectorAll<HTMLElement>("[role=status], [role=alert]")].map((e) => e.innerText).filter(Boolean),
        chat: document.querySelector<HTMLElement>(".chat-list")?.innerText.replace(/\s+/g, " ").slice(-400),
        ink: { ...document.querySelector<HTMLElement>(".uink")?.dataset },
      })).catch((e: Error) => ({ gone: e.message }));
      await page.screenshot({ path: info.outputPath(`${name}.png`) }).catch(() => undefined);
      console.log(`${name}: ${JSON.stringify({ ...seen, ...more })}\n${line.join("\n")}`);
    },
  };
}

/**
 * The service worker asks the server for the page first (batch 49; apps/zhinu/web/page-visits.ts): the first visit after an
 * update shows the new page, and with no server the kept one still opens (hard rule 1, D0020, D0045). The built pages are
 * served here by a server of the test's own, so that it can be updated and stopped. The preview server has built them.
 */
import { createServer, type Server } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { extname, join } from "node:path";
import { expect, type Page, test } from "@playwright/test";

const DIST = join(import.meta.dirname, "../../apps/zhinu/web/dist");
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".webmanifest": "application/manifest+json" };

/** The built pages as version `v.now`: its page says so, and its worker differs, as after an update. */
function serve(v: { now: number; status?: number }): Server {
  return createServer((q, r) => {
    const path = new URL(q.url!, "http://x").pathname, file = join(DIST, path === "/" ? "index.html" : path);
    if (path === "/" && v.status) return void r.writeHead(v.status).end("Bad gateway");
    if (path === "/sign-in") return void r.writeHead(200, { "content-type": "text/html" }).end("sign in here");
    if (!existsSync(file) || !statSync(file).isFile()) return void r.writeHead(404).end();
    let body: Buffer | string = readFileSync(file);
    if (path === "/" || path === "/index.html") body = body.toString().replace("<head>", `<head><meta name="v" content="${v.now}">`);
    if (path === "/sw.js") body = body.toString().replace(/(url:"index\.html",revision:")[^"]*/, `$1v${v.now}`);
    r.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-cache" }).end(body);
  });
}
const version = (page: Page) => page.locator('meta[name="v"]').getAttribute("content");
/** The worker of version `v` is in charge, and its page alone is kept: a few seconds after the visit that brought it. */
const settled = (page: Page, v: number) => expect.poll(() => page.evaluate(async () => {
  const r = await navigator.serviceWorker.getRegistration(), kept: string[] = [];
  for (const n of await caches.keys()) for (const q of await (await caches.open(n)).keys()) if (new URL(q.url).pathname === "/index.html") kept.push(new URL(q.url).search);
  return navigator.serviceWorker.controller && r?.active?.state === "activated" ? kept.join() : "";
}), { timeout: 60_000 }).toBe(`?__WB_REVISION__=v${v}`);

test("a new version is there on the first visit; with no server the kept page opens, but never for the sign-in page", async ({ page }) => {
  test.setTimeout(150_000);
  test.skip(!existsSync(join(DIST, "sw.js")), "the pages aren't built (ZHINU_E2E_SKIP_PREVIEW)");
  const v: Parameters<typeof serve>[0] = { now: 1 };
  let server = serve(v);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port, home = `http://localhost:${port}/`;
  const stop = () => new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); });
  try {
    await page.goto(home);
    await settled(page, 1);
    v.now = 2;
    await page.goto(`${home}?design=my%2Fa`);
    expect(await version(page)).toBe("2");
    // And once the new worker is in charge, a window whose code comes when it opens does open.
    await settled(page, 2);
    await page.getByRole("button", { name: "Plot", exact: true }).first().click();
    await expect(page.getByText("Nothing plotted yet").or(page.getByTestId("chunk-failed")).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("chunk-failed")).toHaveCount(0);
    await page.goto(`${home}sign-in`);
    await expect(page.locator("body")).toHaveText("sign in here");

    // A proxy that can't reach Qixi, then nothing at all.
    v.status = 502;
    await page.goto(home);
    await expect(page.locator(".conn-offline")).toBeVisible({ timeout: 15_000 });
    await stop();
    await page.goto(`${home}?design=my%2Fa`);
    expect(await version(page)).toBe("2");
    await expect(page.locator(".conn-offline")).toBeVisible({ timeout: 15_000 });
    const tab = await page.context().newPage();
    await tab.goto(`${home}sign-in`);
    await expect(tab.getByRole("status")).toContainText("Qixi can't be reached just now");
    await expect(tab.getByRole("button", { name: "Try again" })).toBeVisible();
    await tab.close();

    // And back: the server's page again at once.
    delete v.status;
    v.now = 3;
    server = serve(v);
    await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
    await page.goto(home);
    expect(await version(page)).toBe("3");
  } finally {
    await stop();
  }
});

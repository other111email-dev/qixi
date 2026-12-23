/**
 * The page draws only meshes (batch 41 m1, Niulang 0238): opening ecc83-in-enclosure fetches no STEP and no
 * occt-import-js (its JavaScript or its 7.6 MB of WebAssembly); its meshes come by a hash address that a reload takes
 * from the browser's cache.
 *
 * With `QIXI_STEP_MESHES=0` in the server's environment (the server makes no meshes, as before batch 41) the spec only
 * measures, for the report's "before" column; it asserts nothing then.
 */
import { type CDPSession, expect, type Page, test } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";

const BEFORE = process.env.QIXI_STEP_MESHES === "0";
const ITEM = "ecc83-in-enclosure";

interface Req { url: string; bytes: number; cached: boolean; status?: number }

/** Every request the page makes, with the bytes it took on the wire and whether the browser's cache answered it. */
async function network(page: Page): Promise<{ cdp: CDPSession; reqs: Map<string, Req> }> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  const reqs = new Map<string, Req>();
  cdp.on("Network.requestWillBeSent", (e) => reqs.set(e.requestId, { url: e.request.url, bytes: 0, cached: false }));
  cdp.on("Network.requestServedFromCache", (e) => { const r = reqs.get(e.requestId); if (r) r.cached = true; });
  cdp.on("Network.responseReceived", (e) => { const r = reqs.get(e.requestId); if (r) { r.status = e.response.status; if (e.response.fromDiskCache || e.response.fromPrefetchCache) r.cached = true; } });
  cdp.on("Network.loadingFinished", (e) => { const r = reqs.get(e.requestId); if (r) r.bytes = e.encodedDataLength; });
  return { cdp, reqs };
}

async function openDrawn(page: Page) {
  await page.goto(`/?item=${ITEM}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 90_000 });
  // The side panels and any late model reads: give them time to ask.
  await page.waitForTimeout(3000);
}

const path = (u: string) => new URL(u).pathname;
const isStep = (u: string) => /\.(step|stp)$/i.test(decodeURIComponent(path(u)));
const isOcct = (u: string) => /occt-import-js|\.wasm$/i.test(path(u));
const isMesh = (u: string) => path(u).startsWith("/kb-file/") && path(u).endsWith(".mesh");

function summary(reqs: Map<string, Req>) {
  const all = [...reqs.values()];
  const sum = (xs: Req[]) => xs.reduce((n, r) => n + r.bytes, 0);
  return {
    requests: all.length,
    bytes: sum(all),
    stepBytes: sum(all.filter((r) => isStep(r.url))),
    meshBytes: sum(all.filter((r) => isMesh(r.url))),
    occtBytes: sum(all.filter((r) => isOcct(r.url))),
    steps: all.filter((r) => isStep(r.url)).length,
    meshes: all.filter((r) => isMesh(r.url)).length,
    meshes404: all.filter((r) => isMesh(r.url) && r.status === 404).length,
    occt: all.filter((r) => isOcct(r.url)).map((r) => path(r.url).split("/").pop()),
  };
}

/**
 * The renderers' memory: the PSS of the test browser's renderer processes (/proc, Linux; one Playwright run at a time
 * on this machine, so they are this test's). The JS heap alone leaves out WebAssembly's memory (occt-import-js).
 */
function rendererPssMB(): number | undefined {
  let kb = 0, seen = 0;
  for (const pid of readdirSync("/proc").filter((d) => /^\d+$/.test(d))) {
    try {
      const cmd = readFileSync(`/proc/${pid}/cmdline`, "utf8");
      if (!cmd.includes("chrome-headless-shell") || !cmd.includes("--type=renderer")) continue;
      const m = /^Pss:\s+(\d+) kB/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, "utf8"));
      if (m) { kb += Number(m[1]); seen++; }
    } catch { /* gone, or not ours */ }
  }
  return seen ? +(kb / 1024).toFixed(1) : undefined;
}

/** The page's JavaScript heap and the renderer's memory (Chromium's own numbers). */
async function memory(cdp: CDPSession) {
  await cdp.send("HeapProfiler.collectGarbage").catch(() => undefined);
  const { metrics } = await cdp.send("Performance.getMetrics").catch(async () => {
    await cdp.send("Performance.enable");
    return cdp.send("Performance.getMetrics");
  });
  const m = Object.fromEntries(metrics.map((x) => [x.name, x.value]));
  return { jsHeapUsedMB: +((m.JSHeapUsedSize ?? 0) / 2 ** 20).toFixed(1), jsHeapTotalMB: +((m.JSHeapTotalSize ?? 0) / 2 ** 20).toFixed(1), rendererPssMB: rendererPssMB() };
}

test(`opening ${ITEM} fetches no STEP and no occt-import-js; its meshes by hash`, async ({ page }) => {
  const { cdp, reqs } = await network(page);
  await cdp.send("Performance.enable");
  await openDrawn(page);
  const s = summary(reqs);
  const mem = await memory(cdp);
  console.log(`[b41-m1] ${BEFORE ? "before (QIXI_STEP_MESHES=0)" : "after"}: ${JSON.stringify({ ...s, ...mem })}`);
  if (BEFORE) return;
  expect(s.steps, "no STEP fetched").toBe(0);
  expect(s.occt, "no occt-import-js (script or WebAssembly) fetched").toEqual([]);
  expect(s.meshes, "the enclosure's base and lid come as meshes").toBeGreaterThanOrEqual(2);
  expect(s.meshes404, "no mesh asked for that isn't there").toBe(0);
  for (const r of [...reqs.values()].filter((x) => isMesh(x.url))) expect(new URL(r.url).searchParams.get("v"), `${path(r.url)} asked by its STEP hash`).toMatch(/^[0-9a-f]{16}$/);
});

test(`a reload takes ${ITEM}'s meshes from the browser's cache`, async ({ page }) => {
  test.skip(BEFORE, "measuring the before column only");
  const { reqs } = await network(page);
  await openDrawn(page);
  reqs.clear();
  await page.reload();
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 90_000 });
  await page.waitForTimeout(3000);
  const meshes = [...reqs.values()].filter((r) => isMesh(r.url));
  console.log(`[b41-m1] reload: ${JSON.stringify(meshes.map((r) => ({ mesh: path(r.url).split("/").pop(), cached: r.cached, status: r.status, bytes: r.bytes })))}`);
  expect(meshes.length).toBeGreaterThanOrEqual(2);
  // Each mesh from the cache (no request reached the server) or a 304 (nothing sent again).
  for (const r of meshes) expect(r.cached || r.status === 304, `${path(r.url)} not downloaded again`).toBe(true);
});

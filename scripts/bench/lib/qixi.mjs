// Qixi cases (batch 41 b1): a throwaway server over a copy of a knowledge base, headless Chromium, samples at the
// start and end of each case only. Every case returns one flat record per run; run.mjs takes medians.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { addLatency, chromium, connected, niulangReady, tracePage, traceSummary, zhinuReady } from "./page.mjs";
import { childrenMatching, load, meter, treeOf } from "./proc.mjs";

const HERE = import.meta.dirname;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A free TCP port at or after `from` (each chain has its own range, docs/batch-41.md "Chains"). */
export async function freePort(from) {
  for (let p = from; p < from + 50; p++) {
    const ok = await new Promise((r) => {
      const s = createServer().once("error", () => r(false)).once("listening", () => s.close(() => r(true)));
      s.listen(p, "127.0.0.1");
    });
    if (ok) return p;
  }
  throw new Error(`bench: no free port in ${from}…${from + 49}`);
}

/**
 * Starts the throwaway server. `env` is the run's throwaway environment (run.mjs: ZHINU_KB, config folders).
 * Resolves once it prints its port, with the time from spawn and the meter reading at that moment.
 */
export async function startServer(ctx, { kb = ctx.kb, rpcLog } = {}) {
  const port = await freePort(ctx.port);
  const real = resolve(homedir(), "Desktop/Qixi");
  if (resolve(kb).startsWith(real)) throw new Error(`bench: refusing to serve ${kb}: copies only`);
  // A checkout with s1's start (Q0053: compile cache, pre-built bundle, listen first) is started the way Qixi starts,
  // `node apps/qixi/src/main.ts`, so its start-up is measured; an older one (main 3f68c95e) and the RPC log go
  // through the bench launcher, which imports the server from source. Both print a line once the server is ready.
  const asQixi = !rpcLog && existsSync(join(ctx.repo, "apps/qixi/src/node-start.ts"));
  const args = asQixi ? [join(ctx.repo, "apps/qixi/src/main.ts")] : [join(HERE, "../qixi-server.mjs"), "--repo", ctx.repo, "--port", String(port)];
  const t0 = performance.now();
  const child = spawn(process.execPath, args, {
    cwd: ctx.repo,
    env: { ...process.env, ...ctx.env, ZHINU_KB: kb, ...(asQixi ? { QIXI_PORT: String(port), QIXI_PAGES: "built" } : {}), ...(rpcLog ? { BENCH_RPC_LOG: rpcLog } : {}) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const m = meter({ server: { roots: () => [child.pid] } }).start();
  let err = "";
  child.stderr.on("data", (d) => (err = (err + d).slice(-4000)));
  await new Promise((ok, no) => {
    let out = "";
    child.stdout.on("data", (d) => {
      out += d;
      if (/BENCH-LISTENING \d+|Qixi server on /.test(out)) ok();
    });
    child.once("exit", (c) => no(new Error(`bench server exited (${c}) before listening:\n${err}`)));
    setTimeout(() => no(new Error(`bench server: no port after 120 s\n${err}`)), 120_000);
  });
  const portMs = Math.round(performance.now() - t0);
  const atPort = m.end();
  return {
    child, port, t0, portMs, atPort,
    base: `http://localhost:${port}`,
    async stop() {
      if (child.exitCode !== null) return;
      child.kill("SIGTERM");
      await Promise.race([new Promise((r) => child.once("exit", r)), sleep(10_000)]);
      if (child.exitCode === null) child.kill("SIGKILL");
    },
  };
}

/** The browser, and a meter over the server's tree and the browser's. */
async function withBrowser(ctx, server, fn) {
  const browser = await chromium.launch({ headless: !ctx.headed });
  try {
    const m = () => meter({
      server: { roots: () => [server.child.pid] },
      // The browser Playwright started (its processes only: this harness's own Node process isn't counted).
      browser: { roots: () => childrenMatching(process.pid, /chrom/i) },
    });
    return await fn(browser, m);
  } finally {
    await browser.close();
  }
}

const newPage = async (browser, ctx) => {
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  return { context, page: await context.newPage() };
};

/** Page main-thread time (CDP) since the page opened. */
async function mainThread(page) {
  try {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");
    const m = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((x) => [x.name, x.value]));
    return { mainTaskS: +m.TaskDuration.toFixed(2), scriptS: +m.ScriptDuration.toFixed(2), heapMb: +(m.JSHeapUsedSize / 1e6).toFixed(1) };
  } catch {
    return {};
  }
}

const flat = (prefix, o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [`${prefix}${k[0].toUpperCase()}${k.slice(1)}`, v]));

// ---------------------------------------------------------------------------------------------------------- cases

/** The server alone: process start until its port answers. */
export async function serverStart(ctx) {
  const l = load();
  const s = await startServer(ctx);
  await s.stop();
  return { ...l, portMs: s.portMs, serverCpuS: s.atPort.cpuS.server, serverPssMb: s.atPort.pssMb.server };
}

/**
 * Start to drawn, cold: a fresh server and a fresh browser, the page asked for as soon as the port answers.
 * `app`: "zhinu" | "niulang"; `target`: a cell id, an item id, or "" for the empty start. `kb`: another folder
 * (the empty start uses an empty one). Gives ready from process start, `page` (page request → drawn), the work
 * of the whole tree and, for Niulang, the RPC waterfall up to drawn.
 */
export async function coldOpen(ctx, { app, target, kb, latencyMs = 0, rpcLog }) {
  const l = load();
  const s = await startServer(ctx, { kb, rpcLog });
  try {
    return await withBrowser(ctx, s, async (browser, mk) => {
      const m = mk().start();
      const { context, page } = await newPage(browser, ctx);
      if (latencyMs) await addLatency(context, latencyMs);
      const tPage = performance.now();
      const tr = tracePage(page, tPage);
      const url = app === "zhinu" ? `${s.base}/${target ? `?design=${encodeURIComponent(target)}` : ""}` : `${s.base}/niulang/${target ? `?item=${encodeURIComponent(target)}` : ""}`;
      await page.goto(url, { waitUntil: "commit" });
      if (!target) await connected(page);
      else if (app === "zhinu") await zhinuReady(page, target);
      else await niulangReady(page);
      const pageMs = Math.round(performance.now() - tPage);
      const work = m.end();
      const main = await mainThread(page);
      const sum = traceSummary(tr, pageMs);
      await context.close();
      return {
        ...l, portMs: s.portMs, readyMs: Math.round(tPage - s.t0) + pageMs, pageMs,
        serverCpuS: +(s.atPort.cpuS.server + work.cpuS.server).toFixed(2), browserCpuS: work.cpuS.browser,
        serverPssMb: work.pssMb.server, browserPssMb: work.pssMb.browser, ...main, ...sum, trace: ctx.keepTraces ? tr : undefined,
      };
    });
  } finally {
    await s.stop();
  }
}

/**
 * Warm: one server; the page opens `from`, then switches to `to` inside the same page (Zhinü: the Workspace's
 * "open in front window" event; Niulang: `?item=` and popstate, as tests/e2e/niulang/switch-speed.spec.ts), or
 * reloads (`to` = "reload"). The first open is the warm-up; the numbers are the switch's.
 */
export async function warmSwitch(ctx, { app, from, to }) {
  const s = await startServer(ctx);
  try {
    return await withBrowser(ctx, s, async (browser, mk) => {
      const { context, page } = await newPage(browser, ctx);
      const tTrace = performance.now();
      const tr = tracePage(page, tTrace);
      if (app === "zhinu") {
        await page.goto(`${s.base}/?design=${encodeURIComponent(from)}`, { waitUntil: "commit" });
        await zhinuReady(page, from);
      } else {
        await page.goto(`${s.base}/niulang/?item=${encodeURIComponent(from)}`, { waitUntil: "commit" });
        await niulangReady(page);
      }
      await sleep(ctx.settleMs); // let the first open's tail (side panels) finish, so the switch is measured alone
      const l = load();
      const before = app === "niulang" ? await page.getByTestId("viewer").getAttribute("data-loaded") : undefined;
      const r0 = tr.rpc.length, h0 = tr.http.length;
      const m = mk().start();
      const t0 = performance.now();
      if (to === "reload") {
        await page.reload({ waitUntil: "commit" });
        if (app === "zhinu") await zhinuReady(page, from);
        else await niulangReady(page);
      } else if (app === "zhinu") {
        await page.evaluate((cell) => window.dispatchEvent(new CustomEvent("zhinu-open-cell-front", { detail: { cell } })), to);
        await zhinuReady(page, to);
      } else {
        await page.evaluate((id) => {
          const u = new URL(location.href);
          u.searchParams.set("item", id);
          history.pushState(null, "", u);
          window.dispatchEvent(new PopStateEvent("popstate"));
        }, to);
        await niulangReady(page, 180_000, before);
      }
      const ms = Math.round(performance.now() - t0);
      const work = m.end();
      // The trace's times are from its own start: what was sent before the switch was drawn.
      const t = performance.now() - tTrace;
      const rpc = tr.rpc.slice(r0), http = tr.http.slice(h0);
      await context.close();
      return {
        ...l, readyMs: ms, serverCpuS: work.cpuS.server, browserCpuS: work.cpuS.browser, serverPssMb: work.pssMb.server, browserPssMb: work.pssMb.browser,
        rpcs: rpc.filter((r) => r.sent <= t).length, httpRequests: http.length,
      };
    });
  } finally {
    await s.stop();
  }
}

/**
 * The page at rest: open `target`, let it settle, then CPU of the browser and the server over `ctx.idleS` seconds
 * (two samples, start and end), as cores.
 */
export async function idle(ctx, { app, target }) {
  const s = await startServer(ctx);
  try {
    return await withBrowser(ctx, s, async (browser, mk) => {
      const { context, page } = await newPage(browser, ctx);
      if (app === "zhinu") {
        await page.goto(`${s.base}/${target ? `?design=${encodeURIComponent(target)}` : ""}`, { waitUntil: "commit" });
        await (target ? zhinuReady(page, target) : connected(page));
      } else {
        await page.goto(`${s.base}/niulang/${target ? `?item=${encodeURIComponent(target)}` : ""}`, { waitUntil: "commit" });
        await (target ? niulangReady(page) : connected(page));
      }
      await sleep(ctx.settleMs);
      const l = load();
      const m = mk().start();
      await sleep(ctx.idleS * 1000);
      const w = m.end();
      await context.close();
      return { ...l, browserCores: +(w.cpuS.browser / w.wallS).toFixed(3), serverCores: +(w.cpuS.server / w.wallS).toFixed(3), browserPssMb: w.pssMb.browser, serverPssMb: w.pssMb.server };
    });
  } finally {
    await s.stop();
  }
}

/**
 * Ben's (c): the open with `ms` added to every round trip. One server; a first open without delay (the warm-up:
 * the knowledge base indexed), then the same open in a fresh browser context with the delay, then without, so
 * `extraMs` is what the delay alone costs. Also the RPCs and waves of the delayed open.
 */
export async function latency(ctx, { app, target, ms = 100 }) {
  const s = await startServer(ctx);
  try {
    return await withBrowser(ctx, s, async (browser) => {
      const open = async (delay) => {
        const { context, page } = await newPage(browser, ctx);
        if (delay) await addLatency(context, delay);
        const t0 = performance.now();
        const tr = tracePage(page, t0);
        const url = app === "zhinu" ? `${s.base}/?design=${encodeURIComponent(target)}` : `${s.base}/niulang/?item=${encodeURIComponent(target)}`;
        await page.goto(url, { waitUntil: "commit" });
        await (app === "zhinu" ? zhinuReady(page, target) : niulangReady(page));
        const pageMs = Math.round(performance.now() - t0);
        const sum = traceSummary(tr, pageMs);
        await context.close();
        return { pageMs, rpcs: sum.rpcs, waves: sum.waves, httpRequests: sum.httpRequests };
      };
      await open(0);
      await sleep(ctx.settleMs);
      const l = load();
      const slow = await open(ms);
      await sleep(ctx.settleMs);
      const fast = await open(0);
      return { ...l, delayMs: ms, pageMs: slow.pageMs, pageMsNoDelay: fast.pageMs, extraMs: slow.pageMs - fast.pageMs, ...flat("delayed", { rpcs: slow.rpcs, waves: slow.waves, httpRequests: slow.httpRequests }) };
    });
  } finally {
    await s.stop();
  }
}

/**
 * A Niulang feature edit through the session (`niulang.feature.edit`, a human actor, as the breakdown did), with
 * the item open in a page or with no page. The radius goes between two values each run; the first edit of the
 * server is the warm-up. Reply time, and (with a page) until the view shows the new shape.
 */
export async function featureEdit(ctx, { item, feature, values, page: withPage }) {
  const s = await startServer(ctx);
  const { connectSession } = await import(new URL(`file://${resolve(HERE, "../../../packages/core/src/client.ts")}`).href);
  const c = await connectSession(`ws://localhost:${s.port}/rpc`, { kind: "human", id: "Bench" }, WebSocket, 120_000);
  try {
    return await withBrowser(ctx, s, async (browser, mk) => {
      let page;
      if (withPage) {
        ({ page } = await newPage(browser, ctx));
        await page.goto(`${s.base}/niulang/?item=${encodeURIComponent(item)}`, { waitUntil: "commit" });
        await niulangReady(page);
      } else await c.call("niulang.item.get", { item });
      const edit = async (v) => {
        const before = page ? await page.getByTestId("viewer").getAttribute("data-loaded") : undefined;
        const m = mk().start();
        const t0 = performance.now();
        await c.call("niulang.feature.edit", { feature, set: { radius: v } });
        const replyMs = Math.round(performance.now() - t0);
        if (page) await niulangReady(page, 120_000, before);
        const shownMs = Math.round(performance.now() - t0);
        const w = m.end({ pss: false });
        return { replyMs, shownMs, serverCpuS: w.cpuS.server, browserCpuS: w.cpuS.browser };
      };
      await edit(values[1]); // warm-up (the first build of a server is cold)
      await sleep(ctx.settleMs);
      const l = load();
      const runs = [];
      for (let i = 0; i < ctx.edits; i++) {
        runs.push(await edit(values[i % 2]));
        await sleep(ctx.settleMs);
      }
      const med = (k) => [...runs.map((r) => r[k])].sort((a, b) => a - b)[Math.floor(runs.length / 2)];
      return {
        ...l, replyMs: med("replyMs"), shownMs: withPage ? med("shownMs") : undefined, serverCpuS: med("serverCpuS"), browserCpuS: withPage ? med("browserCpuS") : undefined,
        replyFirstMs: runs[0].replyMs, replyLastMs: runs.at(-1).replyMs, edits: runs.length,
      };
    });
  } finally {
    c.close();
    await s.stop();
  }
}

/** An empty knowledge base folder for the empty starts. */
export function emptyKb(tmp) {
  const d = mkdtempSync(join(tmp, "empty-kb-"));
  mkdirSync(d, { recursive: true });
  return d;
}

export { treeOf };

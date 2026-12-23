// The page side of the benchmark (batch 41 b1): every WebSocket RPC (sent, replied, bytes) and HTTP request a page
// makes, the "send waves" before a moment, ready signals for both apps, and the added-latency route (Ben's (c)).
// Playwright comes from tests/e2e (the repo's own copy; no new dependency).
import { createRequire } from "node:module";
import { resolve } from "node:path";

const HERE = import.meta.dirname;
export const { chromium } = createRequire(resolve(HERE, "../../../tests/e2e/package.json"))("@playwright/test");

const parse = (payload) => {
  try {
    return JSON.parse(typeof payload === "string" ? payload : payload.toString("utf8"));
  } catch {
    return undefined;
  }
};
const size = (payload) => (typeof payload === "string" ? Buffer.byteLength(payload) : payload.length);

/**
 * Records a page's RPCs and HTTP requests, times in ms from `t0` (performance.now() of this process). Call before
 * the page navigates. `rpc`: { id, m, sent, bytesSent, reply, bytes, err } per call (each connection's ids apart);
 * `events`: server broadcasts; `http`: { url, start, end, bytes, status }.
 */
export function tracePage(page, t0) {
  const now = () => Math.round(performance.now() - t0);
  const rpc = [], events = [], http = [];
  let conn = 0;
  page.on("websocket", (ws) => {
    if (!/\/rpc\b/.test(ws.url())) return;
    const c = ++conn, open = new Map();
    ws.on("framesent", (f) => {
      const m = parse(f.payload);
      if (m?.id === undefined || !m.method) return;
      const r = { conn: c, id: m.id, m: m.method, sent: now(), bytesSent: size(f.payload) };
      open.set(m.id, r);
      rpc.push(r);
    });
    ws.on("framereceived", (f) => {
      const m = parse(f.payload);
      if (!m) return;
      const r = m.id !== undefined ? open.get(m.id) : undefined;
      if (r) {
        r.reply = now();
        r.bytes = size(f.payload);
        r.err = !!m.error;
        open.delete(m.id);
      } else if (m.event) events.push({ event: m.event, at: now(), bytes: size(f.payload) });
    });
  });
  const starts = new Map();
  page.on("request", (q) => starts.set(q, now()));
  const done = async (q, status) => {
    let bytes = 0;
    try {
      const s = await q.sizes();
      bytes = s.responseBodySize + s.responseHeadersSize;
    } catch {
      // failed or aborted
    }
    const u = new URL(q.url());
    http.push({ url: u.pathname + u.search, start: starts.get(q), end: now(), bytes, status });
  };
  page.on("requestfinished", async (q) => done(q, (await q.response())?.status() ?? 0));
  page.on("requestfailed", (q) => done(q, -1));
  return { rpc, events, http };
}

/**
 * Send waves before `until` ms: how many times the page waited for a reply before sending its next batch. Sends
 * in time order; a new wave starts when any reply arrived between two consecutive sends. This is the definition
 * that reproduces the open breakdown's 9–15 waves from its traces (checked on every trace in
 * docs/batch-41-reports/baseline/niulang-open-traces/). It depends on timing (which replies happen to arrive
 * between sends); the gates count waves in lockstep instead (tests/perf, lockstep.mjs), which doesn't.
 */
export function waves(rpc, until = Infinity) {
  const sends = rpc.filter((r) => r.sent <= until).map((r) => r.sent).sort((a, b) => a - b);
  const replies = rpc.filter((r) => r.reply !== undefined).map((r) => r.reply).sort((a, b) => a - b);
  let n = 0, last;
  for (const s of sends) {
    if (last === undefined || replies.some((rp) => rp > last && rp <= s)) n++;
    last = s;
  }
  return n;
}

/** What a trace says up to a moment (the ready time): RPCs, waves, bytes, HTTP requests and bytes, /kb-file. */
export function traceSummary(tr, until) {
  const rpc = tr.rpc.filter((r) => r.sent <= until);
  const http = tr.http.filter((h) => h.start !== undefined && h.start <= until);
  const kbFile = http.filter((h) => h.url.startsWith("/kb-file/"));
  const count = {};
  for (const r of rpc) count[r.m] = (count[r.m] ?? 0) + 1;
  return {
    rpcs: rpc.length,
    waves: waves(tr.rpc, until),
    rpcReplyBytes: rpc.reduce((s, r) => s + (r.bytes ?? 0), 0),
    rpcErrors: rpc.filter((r) => r.err).length,
    httpRequests: http.length,
    httpBytes: http.reduce((s, h) => s + h.bytes, 0),
    kbFileRequests: kbFile.length,
    kbFile404: kbFile.filter((h) => h.status === 404).length,
    wasm: http.filter((h) => h.url.endsWith(".wasm")).reduce((s, h) => s + h.bytes, 0),
    methods: count,
    rpcsTotal: tr.rpc.length,
  };
}

/** Zhinü has drawn `cell`: its schematic window shows a scene, and its canvas has a view scale. */
export async function zhinuReady(page, cell, timeout = 180_000) {
  await page.waitForFunction(
    (id) => {
      for (const s of document.querySelectorAll(".schematic")) {
        if (s.getAttribute("data-cell") !== id || !s.getAttribute("data-path")) continue;
        if (s.querySelector("canvas.viewer[data-view]") ?? document.querySelector("canvas.viewer[data-view]")) return true;
      }
      return false;
    },
    cell,
    { timeout, polling: 50 },
  );
}

/** Either app is connected to its session (the empty-start signal the head-to-head used). */
export const connected = (page, timeout = 180_000) => page.locator(".conn-live").first().waitFor({ state: "visible", timeout });

/** Niulang's viewer has drawn an item (`data-loaded` set and not 0). Returns the value (it changes per load). */
export async function niulangReady(page, timeout = 180_000, before) {
  const h = await page.waitForFunction(
    (b) => {
      const v = document.querySelector('[data-testid="viewer"]')?.getAttribute("data-loaded");
      return v && v !== "0" && v !== b ? v : false;
    },
    before ?? null,
    { timeout, polling: 50 },
  );
  return h.jsonValue();
}

/**
 * Adds `ms` to every round trip of a browser context (Ben's (c), a remote server): each HTTP request waits `ms`
 * before it goes out, and each WebSocket message from the server reaches the page `ms` later (order kept), so a
 * request-reply pair costs `ms` more on either path. Playwright's own routing, no proxy.
 */
export async function addLatency(context, ms) {
  await context.route("**/*", async (route) => {
    await new Promise((r) => setTimeout(r, ms));
    await route.continue().catch(() => {});
  });
  await context.routeWebSocket(/\/rpc\b/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => server.send(m));
    server.onMessage((m) => setTimeout(() => ws.send(m), ms));
  });
}

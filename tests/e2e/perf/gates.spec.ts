/**
 * Perf gates (batch 41 b1, Q0052; docs/batch-41.md b1 "Perf gates in the tests"). They count work, not time, so they
 * hold on any machine: RPCs and send waves before the first drawing of a Niulang item and a Zhinü cell, /kb-file
 * requests, page bytes, and the server's directory reads for a read-only call. Each is a no-regression gate against
 * gates.json (gates.ts). The idle gate is the one that measures time (main-thread busy share at rest); its slack
 * is wide, and p1 tightens it.
 *
 * The later batch 41 items tighten the gate they improve: v1 the Niulang waves and RPCs, z1 Zhinü's, m1 /kb-file
 * and page bytes, n1 the directory reads, p1 the idle share, p2 the page bytes.
 */
import { type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { gate } from "./gates.ts";
import { lockstep } from "./lockstep.ts";

const PORT = Number(process.env.PERF_PORT ?? 5930);
const FS = `http://127.0.0.1:${PORT + 1}/fs`;
const readdirs = async () => ((await (await fetch(FS)).json()) as { readdir: number }).readdir;

/** HTTP requests of a page from now on: path, response bytes (body + headers), when it finished (Date.now()). */
function http(page: Page) {
  const list: { path: string; bytes: number; status: number; done: number }[] = [];
  const pending: Promise<void>[] = [];
  page.on("requestfinished", (q) =>
    void pending.push(
      (async () => {
        const done = Date.now();
        const s = await q.sizes().catch(() => undefined);
        const r = await q.response().catch(() => null);
        list.push({ path: new URL(q.url()).pathname, bytes: s ? s.responseBodySize + s.responseHeadersSize : 0, status: r?.status() ?? 0, done });
      })(),
    ),
  );
  return { list, settled: () => Promise.all(pending) };
}

const niulangDrawn = (page: Page) =>
  page.waitForFunction(() => {
    const v = document.querySelector('[data-testid="viewer"]')?.getAttribute("data-loaded");
    return !!v && v !== "0";
  }, null, { timeout: 150_000, polling: 50 });

const zhinuDrawn = (page: Page, cell: string) =>
  page.waitForFunction(
    (id) => [...document.querySelectorAll(".schematic")].some((s) => s.getAttribute("data-cell") === id && !!s.getAttribute("data-path") && !!document.querySelector("canvas.viewer[data-view]")),
    cell,
    { timeout: 150_000, polling: 50 },
  );

/** Opens `path` in a fresh context in lockstep, waits for `drawn`, and gates what was asked before the drawing. */
async function openGate(browser: import("@playwright/test").Browser, id: string, path: string, drawn: (p: Page) => Promise<unknown>) {
  const context = await browser.newContext();
  try {
    const ls = await lockstep(context);
    const page = await context.newPage();
    const h = http(page);
    const asked = Date.now();
    await page.goto(path, { waitUntil: "commit" });
    await drawn(page);
    const s = ls.snapshot();
    // Requests that started before the drawing have all finished by now; count what finished so far.
    await h.settled();
    const kbFile = h.list.filter((r) => r.path.startsWith("/kb-file/"));
    // What the page had to load before its first RPC (batch 41 p2, F20): the bytes of the requests finished before
    // the `hello` went out. Bytes, not time, so the gate holds on a busy machine; the time is printed beside it.
    const hello = ls.firstSendAt() ?? Infinity;
    const before = h.list.filter((r) => r.done <= hello && !r.path.startsWith("/kb-file/"));
    gate(id, {
      rpcs: s.rpcs,
      waves: s.waves,
      kbFileRequests: kbFile.length,
      pageBytes: h.list.reduce((n, r) => n + r.bytes, 0),
      bytesBeforeHello: before.reduce((n, r) => n + r.bytes, 0),
    }, { methods: s.methods, kbFile404: kbFile.filter((r) => r.status === 404).length, requests: h.list.length, requestsBeforeHello: before.length, helloMs: hello - asked });
  } finally {
    await context.close();
  }
}

test.describe("perf gates: before the first drawing", { tag: "@perf" }, () => {
  test("Niulang item (ecc83-enclosure)", async ({ browser }) => {
    await openGate(browser, "niulang-open:ecc83-enclosure", "/niulang/?item=ecc83-enclosure", niulangDrawn);
  });
  test("Niulang assembly (ecc83-in-enclosure)", async ({ browser }) => {
    await openGate(browser, "niulang-open:ecc83-in-enclosure", "/niulang/?item=ecc83-in-enclosure", niulangDrawn);
  });
  test("Zhinü cell (fixture/rc_filter: the repo's own test design, always listed)", async ({ browser }) => {
    await openGate(browser, "zhinu-open:fixture/rc_filter", "/?design=fixture%2Frc_filter", (p) => zhinuDrawn(p, "fixture/rc_filter"));
  });
});

test.describe("perf gates: the server", { tag: "@perf" }, () => {
  test("a read-only call doesn't make the next read walk the knowledge base again", async () => {
    const c = await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Perf" }, WebSocket as never, 60_000);
    try {
      const call = c.call as (m: string, p: unknown) => Promise<unknown>;
      // Directory reads of a step, the least of three tries: a page's work left over from an earlier test (an
      // autosave, the ink index) can read directories in the same moment, never fewer.
      const least = async (step: () => Promise<void>) => {
        let n = Infinity;
        for (let i = 0; i < 3; i++) {
          const a = await readdirs();
          await step();
          n = Math.min(n, (await readdirs()) - a);
        }
        return n;
      };
      // Kept: open once; then what another read costs while it stays kept.
      await call("niulang.items.list", {});
      const kept = await least(async () => void (await call("niulang.items.list", {})));
      // A read-only call the page makes on every open (sketch.list), then the same read again.
      const afterRead = await least(async () => {
        await call("niulang.sketch.list", { item: "ecc83-enclosure" });
        await call("niulang.items.list", {});
      });
      gate("server:read-only-call", { keptReaddirs: kept, readOnlyThenListReaddirs: afterRead });
    } finally {
      c.close();
    }
  });
});

test.describe("perf gates: a page at rest", { tag: "@perf" }, () => {
  for (const [app, path, drawn] of [
    ["niulang", "/niulang/?item=ecc83-enclosure", niulangDrawn],
    ["zhinu", "/?design=fixture%2Frc_filter", (p: Page) => zhinuDrawn(p, "fixture/rc_filter")],
  ] as const) {
    test(`${app}: main-thread busy share over 5 s at rest`, async ({ page }) => {
      await page.goto(path);
      await drawn(page);
      await page.waitForTimeout(3000);
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Performance.enable");
      const task = async () => (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "TaskDuration")!.value;
      const t0 = await task(), w0 = Date.now();
      await page.waitForTimeout(5000);
      const busy = (await task()) - t0, wall = (Date.now() - w0) / 1000;
      // Per mille, so the file holds whole numbers like the other gates.
      gate(`idle:${app}`, { busyPerMille: Math.round((busy / wall) * 1000) });
    });
  }
});

test.describe("perf gates: the server's memory", { tag: "@perf" }, () => {
  // Batch 41 s3 (F3, F21): the server's memory after 5 loads of a Niulang item, and what those loads kept. Last in the
  // file (one worker, in order): the server has already served the gates above, as a server has in a day's use.
  const MEM = `http://127.0.0.1:${PORT + 1}/mem`;
  const mem = async () => (await (await fetch(MEM)).json()) as { heapAfterGc: number; pss: number };
  const MB = 1024 * 1024;
  test("Niulang item loaded 5 times: the server's retained heap and the PSS of its process tree", async ({ page }) => {
    await page.goto("/niulang/?item=ecc83-enclosure");
    await niulangDrawn(page);
    await page.waitForTimeout(2000);
    const first = await mem();
    // Each reload is a new document: the viewer's data-loaded starts empty, so waiting for it again waits for the draw.
    for (let i = 0; i < 4; i++) {
      await page.reload();
      await niulangDrawn(page);
    }
    await page.waitForTimeout(2000);
    const fifth = await mem();
    // Whole MB, as the other gates hold whole numbers. Gated: the retained heap and the PSS after the fifth load (with
    // a slack, gates.json). Growth (what loads 2–5 kept that load 1 didn't; n1 measured ~0.5 MB) is printed, not gated:
    // a fraction of ~0 can't be a limit; the heap after GC catches a leak of any size that matters.
    gate("server:memory-5-niulang-loads", {
      heapAfterGcMb: Math.round(fifth.heapAfterGc / MB),
      pssMb: Math.round(fifth.pss / MB),
    }, {
      heapGrowthMb: +((fifth.heapAfterGc - first.heapAfterGc) / MB).toFixed(1),
      firstPssMb: Math.round(first.pss / MB),
      firstHeapAfterGcMb: Math.round(first.heapAfterGc / MB),
    });
  });
});

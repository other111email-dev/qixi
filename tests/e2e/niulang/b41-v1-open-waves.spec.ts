/**
 * Opening an item: the calls and send waves before it is first drawn (batch 41 v1; Ben, 2026-12-20: "yes please" to
 * (a) only the waves before the first drawing count, (d) a no-regression gate, not a fixed number).
 *
 * The last accepted counts are in `b41-v1-open-waves.json` next to this file. The gate fails when a count grows; a
 * deliberate change that needs more updates the file in the same commit, with a line in its `why` saying why. Counts
 * are work, not time, so they hold on any machine. Also: each side call once per open, no `body.get` that fails, and
 * no repeat round after the item is drawn.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { countOf, traceRpcs } from "./rpc-trace.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const ben: Actor = { kind: "human", id: "Ben" };
const root = () => readFileSync(join(tmpdir(), `niulang-e2e-root-${PORT}`), "utf8").trim();
type Call = (m: string, p: unknown) => Promise<unknown>;
async function session<T>(f: (call: Call) => Promise<T>): Promise<T> {
  const c = await connectSession(`ws://localhost:${PORT}/rpc`, ben, WebSocket as never, 30_000, { app: "niulang" });
  try {
    return await f((m, p) => c.call(m as never, p as never));
  } finally {
    c.close();
  }
}
// rectangleSketch({ width: w, height: h }) from @niulang/core, written out (the e2e package doesn't depend on it).
const rect = (w: number, h: number) => ({ kind: "sketch", schemaVersion: 3, title: `Rectangle ${w} × ${h}`, plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
  { id: "bottom", type: "line", from: [0, 0], to: [w, 0] }, { id: "right", type: "line", from: [w, 0], to: [w, h] },
  { id: "top", type: "line", from: [w, h], to: [0, h] }, { id: "left", type: "line", from: [0, h], to: [0, 0] },
], constraints: [], external: [] });

interface Gate { why: string[]; items: Record<string, { rpcs: number; waves: number }> }
const gate = JSON.parse(readFileSync(join(import.meta.dirname, "b41-v1-open-waves.json"), "utf8")) as Gate;

/** Opens the page on an item; the time it was first drawn (the viewer's data-loaded left 0), on the page's clock. */
async function openDrawn(page: Page, item: string) {
  await page.addInitScript(() => {
    const w = window as unknown as { __drawnAt?: number };
    new MutationObserver(() => {
      const v = document.querySelector("[data-testid=viewer]")?.getAttribute("data-loaded");
      if (w.__drawnAt === undefined && v && v !== "0") w.__drawnAt = Date.now();
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-loaded"], childList: true });
  });
  await page.goto(`/?item=${item}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  return (await page.evaluate(() => (window as unknown as { __drawnAt?: number }).__drawnAt))!;
}

/** The cells this spec makes (a part and three nested assemblies), removed after, so the other specs see the fixture as it was. */
const MADE = ["e2e-v1-plate", "e2e-v1-inner", "e2e-v1-middle", "e2e-v1-top"];
test.beforeAll(async () => {
  await session(async (call) => {
    await call("niulang.feature.add", { item: "e2e-v1-plate", itemTitle: "E2E v1 plate", project: "ecc83-pp", feature: { feature: "pad", title: "Plate", sketch: rect(20, 12), length: 3 } });
    await call("niulang.assembly.create", { title: "E2E v1 inner", project: "ecc83-pp", parts: [{ item: "e2e-v1-plate" }, { item: "e2e-v1-plate" }] });
    await call("niulang.assembly.create", { title: "E2E v1 middle", project: "ecc83-pp", parts: [{ item: "e2e-v1-inner" }, { item: "e2e-v1-plate" }] });
    await call("niulang.assembly.create", { title: "E2E v1 top", project: "ecc83-pp", parts: [{ item: "e2e-v1-middle" }, { item: "e2e-v1-plate" }] });
  });
});
test.afterAll(async () => {
  const rows = await session(async (call) => (await call("niulang.items.list", {})) as { id: string; dir: string }[]);
  for (const r of rows.filter((x) => MADE.includes(x.id))) rmSync(join(root(), r.dir), { recursive: true, force: true });
});

for (const item of Object.keys(gate.items)) {
  test(`${item}: calls and send waves before it is drawn stay within the last accepted counts`, async ({ page }) => {
    const trace = traceRpcs(page);
    const drawn = await openDrawn(page, item);
    const b = trace.before(drawn);
    // Side panels after the drawing: give them time to ask, then look at everything this open sent.
    await page.waitForTimeout(3000);
    const all = countOf(trace.calls);
    // The page's read cache (calls.ts): how many answers it held at most, for its bound (the cache rule, batch 41).
    const cache = await page.evaluate(() => (window as unknown as { __niulangCalls?: { cacheSize(): { now: number; max: number } } }).__niulangCalls?.cacheSize());
    console.log(`[b41-v1] ${item}: read cache ${JSON.stringify(cache)}`);
    const after = countOf(trace.after(drawn));
    console.log(`[b41-v1] ${item}: before drawn ${b.rpcs} calls in ${b.waves} waves ${JSON.stringify(b.counts)}; after drawn ${JSON.stringify(after)}; errors ${JSON.stringify(trace.calls.filter((r) => r.err).map((r) => r.method))}`);
    const was = gate.items[item]!;
    expect(b.waves, `send waves before ${item} is drawn (last accepted ${was.waves})`).toBeLessThanOrEqual(was.waves);
    expect(b.rpcs, `calls before ${item} is drawn (last accepted ${was.rpcs})`).toBeLessThanOrEqual(was.rpcs);
    // Every call once per open (the side panels' reads), and no body.get that fails (an imported STEP has no tree).
    for (const m of ["niulang.measurements.get", "niulang.mates.get", "niulang.sketch.list", "niulang.review.last", "niulang.fit.check", "niulang.items.list", "kb.ink.list"]) {
      expect(all[m] ?? 0, `${m} once per open`).toBeLessThanOrEqual(1);
    }
    expect(trace.calls.filter((r) => r.err).map((r) => r.method)).toEqual([]);
    expect(all["kb.ink.get"] ?? 0, "ink is read in one call (kb.ink.list with its marks), not one kb.ink.get per place").toBe(0);
  });
}

test("a three-level nested assembly opens in one call: depth adds no wave, every level drawn", async ({ page }) => {
  const trace = traceRpcs(page);
  const drawn = await openDrawn(page, "e2e-v1-top");
  const b = trace.before(drawn);
  console.log(`[b41-v1] e2e-v1-top (3 levels): before drawn ${b.rpcs} calls in ${b.waves} waves ${JSON.stringify(b.counts)}`);
  const was = gate.items["e2e-v1-top"] ?? gate.items["ecc83-in-enclosure"]!;
  expect(b.waves).toBeLessThanOrEqual(was.waves);
  // One open, no assembly.get per level.
  expect(b.counts["niulang.open"]).toBe(1);
  expect(b.counts["niulang.assembly.get"] ?? 0).toBe(0);
  // Every plate at every level is drawn: 1 (top) + 1 (middle) + 2 (inner) = 4 plates.
  const shown = await page.evaluate(() => (window as unknown as { niulangTest: { model(): { instances: { id: string; view: { item: { id: string }; bodies: unknown[] } }[] } } }).niulangTest.model().instances.filter((i) => i.view.item.id === "e2e-v1-plate").map((i) => i.id));
  expect(shown).toHaveLength(4);
  // For the report: every level drawn (before v1 a sub-assembly showed only its own bodies: none here), light and dark.
  const shots = join(import.meta.dirname, "../shots/batch-41/v1-shots"); // Q0050: never into docs/
  await page.getByTestId("viewer").screenshot({ path: join(shots, "nested-assembly-light.png") });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForTimeout(500);
  await page.getByTestId("viewer").screenshot({ path: join(shots, "nested-assembly-dark.png") });
  await page.emulateMedia({ colorScheme: "light" });
  // Switching among cells (no change in between): the read cache's most entries, for its bound (calls.ts READ_CACHE_MAX).
  for (const id of ["ecc83-enclosure", "ecc83-in-enclosure", "e2e-v1-plate", "e2e-v1-top"]) {
    const before = await page.getByTestId("viewer").getAttribute("data-loaded");
    await page.evaluate((x) => { const u = new URL(location.href); u.searchParams.set("item", x); history.pushState(null, "", u); window.dispatchEvent(new PopStateEvent("popstate")); }, id);
    await expect.poll(() => page.getByTestId("viewer").getAttribute("data-loaded"), { timeout: 30_000 }).not.toBe(before);
    await page.waitForTimeout(1500);
  }
  const cache = await page.evaluate(() => (window as unknown as { __niulangCalls: { cacheSize(): { now: number; max: number } } }).__niulangCalls.cacheSize());
  console.log(`[b41-v1] read cache after switching five cells: ${JSON.stringify(cache)}`);
});

test("after an outside edit to the open part: each read once", async ({ page }) => {
  const trace = traceRpcs(page);
  const drawn = await openDrawn(page, "e2e-v1-plate");
  await page.waitForTimeout(2000);
  const t0 = Date.now();
  const feature = await session(async (call) => {
    const tree = (await call("niulang.body.get", { item: "e2e-v1-plate" })) as { features: { feature: { id: string } }[] };
    const id = tree.features[0]!.feature.id;
    await call("niulang.feature.edit", { feature: id, set: { length: 4 } });
    return id;
  });
  await expect.poll(() => trace.calls.filter((r) => r.sent > t0).length, { timeout: 20_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(4000);
  const after = countOf(trace.after(t0));
  const changes = trace.events("kbChanged", t0);
  console.log(`[b41-v1] after an outside edit (feature ${feature}): ${trace.after(t0).length} calls ${JSON.stringify(after)} for ${changes} kbChanged events (drawn at +${drawn - t0} ms)`);
  // Each read at most once per change the server announced (the edit writes in more than one burst); the list of cells
  // not at all (the edit made or removed no cell, Niulang D0052).
  for (const [m, n] of Object.entries(after)) if (m.startsWith("niulang.") && m !== "niulang.view.set") expect(n, `${m} once per change after the edit`).toBeLessThanOrEqual(Math.max(1, changes));
  expect(after["niulang.items.list"] ?? 0, "the list of cells isn't read again for an edit inside a cell").toBe(0);
  // Put it back for the next run on this server.
  await session((call) => call("niulang.feature.edit", { feature, set: { length: 3 } }));
});

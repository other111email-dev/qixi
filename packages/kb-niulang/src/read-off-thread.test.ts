/**
 * Niulang's reads in a worker thread (Qixi Q0054, batch 41 s2): the worker answers what the main thread would; a writer
 * on the main thread is seen by the next read in the worker; the worker never writes; if it stops, reads run here.
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { legacyCellFields } from "@niulang/core";
import type { Actor } from "@zhinu/core";
import type { HostAddonHandler } from "@zhinu/server";
import { afterAll, describe, expect, it } from "vitest";
import { makeHandlers } from "./handlers.ts";
import { NIULANG_READS } from "./kept.ts";
import { MAIN_THREAD_READS, NiulangReadWorker, offThread } from "./read-off-thread.ts";
import { isPageRequest, niulangHandlers } from "./session-addon.ts";

const FIXTURE = fileURLToPath(new URL("../../../fixtures/niulang/ecc83-kb", import.meta.url));
const copy = () => {
  const d = join(mkdtempSync(join(tmpdir(), "niulang-reads-")), "kb");
  cpSync(FIXTURE, d, { recursive: true });
  return d;
};
const ben: Actor = { kind: "human", id: "Ben" };
const ctx = { actor: ben, connection: "c1" } as unknown as Parameters<HostAddonHandler>[1];
type View = { bodies: { refs: { id: string; name: string }[] }[] };

describe("which calls run in the worker", () => {
  it("every read but none that writes (a conditional writer with its writing params stays here)", () => {
    for (const m of NIULANG_READS) expect(offThread(m, {})).toBe(!MAIN_THREAD_READS.has(m));
    expect(offThread("ref.rename", {})).toBe(false);
    expect(offThread("drive", { keep: true })).toBe(false);
    expect(offThread("measure", { show: true })).toBe(false);
    expect(offThread("no.such.method", {})).toBe(false);
  });
});

describe("Niulang's reads in a worker thread", () => {
  const root = copy();
  const reads = new NiulangReadWorker();
  const h = niulangHandlers(root, undefined, undefined, undefined, undefined, reads);
  const call = (m: string, p: object) => (h[`niulang.${m}`] as HostAddonHandler)(p as never, ctx);
  afterAll(() => reads.close());

  it("review.last goes to the worker while nothing ran here (the same empty journal in both)", async () => {
    const n = reads.calls;
    await call("review.last", { item: "ecc83-enclosure" });
    expect(reads.calls).toBe(n + 1);
  }, 120_000);

  it("answers as the main thread does (items.list, item.get, sketch.list, measurements.get)", async () => {
    const here = makeHandlers(root); // the same copy (answers name its folders)
    // As the session answers: with the old cell field names beside the new ones (legacyCellFields).
    const strip = (x: unknown) => JSON.parse(JSON.stringify(x, (k, v) => (k === "timings" || k === "dir" ? undefined : v)));
    expect(strip(await call("items.list", {}))).toEqual(strip(legacyCellFields("items.list" as never, await here["items.list"]({}) as never)));
    expect(strip(await call("item.get", { item: "ecc83-enclosure" }))).toEqual(strip(legacyCellFields("item.get" as never, await here["item.get"]({ item: "ecc83-enclosure" }) as never)));
    expect(strip(await call("sketch.list", { item: "ecc83-enclosure" }).catch((e: Error) => e.message))).toEqual(strip(await here["sketch.list"]({ item: "ecc83-enclosure" } as never).catch((e: Error) => e.message)));
    expect(strip(await call("measurements.get", { item: "ecc83-enclosure" }))).toEqual(strip(legacyCellFields("measurements.get" as never, await here["measurements.get"]({ item: "ecc83-enclosure" } as never) as never)));
    expect(reads.calls).toBeGreaterThanOrEqual(4);
  }, 120_000);

  it("a writer runs here and the next read in the worker sees it", async () => {
    const view = (await call("item.get", { item: "ecc83-enclosure" })) as View;
    const ref = view.bodies.flatMap((b) => b.refs)[0]!;
    const before = reads.calls;
    await call("ref.rename", { ref: ref.id, name: "Off-thread test face" });
    expect(reads.calls).toBe(before); // the writer didn't go to the worker
    const again = (await call("item.get", { item: "ecc83-enclosure" })) as View;
    expect(again.bodies.flatMap((b) => b.refs).find((r) => r.id === ref.id)?.name).toBe("Off-thread test face");
    expect(reads.calls).toBe(before + 1);
    // review.last reads this thread's undo journal once a writer ran here: it stays here from now on.
    await call("review.last", { item: "ecc83-enclosure" });
    expect(reads.calls).toBe(before + 1);
  }, 120_000);

  // Batch 41 fx1: writers that aren't Niulang's (kb.whiteboard.*, kb.ink.*, cell.*, files, chat, another program) never
  // tell the worker to forget; its kept copy must still see them (the tree signature, checked on every open).
  it("a change no Niulang writer made (a file written outside, a whiteboard view) is seen by the next read in the worker", async () => {
    type Row = { id: string; title: string; views?: string[] };
    const row = async () => ((await call("items.list", {})) as Row[]).find((r) => r.id === "ecc83-enclosure")!;
    const readme = join(root, "projects/ecc83-pp/ecc83-enclosure/README.md");
    const text = readFileSync(readme, "utf8");
    const boards = join(root, "projects/ecc83-pp/ecc83-enclosure/views/whiteboard");
    const first = await row(); // kept in the worker now
    const n = reads.calls;
    try {
      writeFileSync(readme, text.replace(/^title: .*$/m, `title: ${first.title} (changed outside)`));
      expect((await row()).title).toBe(`${first.title} (changed outside)`);
      expect(first.views ?? []).not.toContain("whiteboard");
      mkdirSync(boards, { recursive: true });
      writeFileSync(join(boards, "Lid ideas.json"), JSON.stringify({ id: "wb-fx1", name: "Lid ideas", strokes: [], shapes: [] }));
      expect((await row()).views).toContain("whiteboard");
      expect(reads.calls).toBe(n + 2); // both answered by the worker
    } finally {
      writeFileSync(readme, text);
      rmSync(boards, { recursive: true, force: true });
    }
  }, 120_000);

  it("an error in the worker arrives as the same error", async () => {
    await expect(call("item.get", { item: "no-such-item" })).rejects.toThrow(/no-such-item/);
  }, 60_000);

  it("if the worker stops, reads run on the main thread", async () => {
    const r = new NiulangReadWorker();
    const h2 = niulangHandlers(copy(), undefined, undefined, undefined, undefined, r);
    const call2 = (m: string, p: object) => (h2[`niulang.${m}`] as HostAddonHandler)(p as never, ctx);
    await call2("items.list", {});
    await (r as unknown as { worker: { terminate(): Promise<number> } }).worker.terminate();
    await new Promise((ok) => setTimeout(ok, 50));
    expect(r.usable).toBe(false);
    expect(JSON.stringify(await call2("items.list", {}))).toMatch(/ecc83-enclosure/);
    await r.close();
  }, 120_000);
});

describe("the worker's kept knowledge bases (the cache rule)", () => {
  it("are dropped after the idle time with no read, and the next read opens again and answers", async () => {
    const r = new NiulangReadWorker(undefined, { idleMs: 200 });
    const root = copy();
    const opts = { writerKind: "human" as const, agentEdits: "direct" as const };
    await r.call(root, "human", opts, ["core"], "items.list", {});
    await r.call(root, "human", opts, ["core"], "items.list", {});
    expect(r.idleDrops).toBe(0);
    await new Promise((ok) => setTimeout(ok, 400));
    expect(r.idleDrops).toBe(1);
    expect(JSON.stringify(await r.call(root, "human", opts, ["core"], "items.list", {}))).toMatch(/ecc83-enclosure/);
    await r.close();
  }, 60_000);
});

describe("the worker's idle stop (Qixi Q0055, batch 41 s3)", () => {
  it("sleep stops the thread without breaking it (not while a read waits); the next read starts it again", async () => {
    const r = new NiulangReadWorker();
    const root = copy();
    const opts = { writerKind: "human" as const, agentEdits: "direct" as const };
    expect(r.sleep()).toBe(true); // never started
    const pending = r.call(root, "human", opts, ["core"], "items.list", {});
    expect(r.sleep()).toBe(false); // a read waits: kept
    await pending;
    expect(r.running).toBe(true);
    expect(r.sleep()).toBe(true);
    expect(r.running).toBe(false);
    await new Promise((ok) => setTimeout(ok, 100));
    expect(r.usable).toBe(true); // stopped on purpose, not broken
    expect(JSON.stringify(await r.call(root, "human", opts, ["core"], "items.list", {}))).toMatch(/ecc83-enclosure/);
    expect(r.running).toBe(true);
    await r.close();
  }, 120_000);
});

// Batch 41 fx5: a fresh server's first Niulang read waits for this worker's start, so what it loads is what that read
// costs. routes.ts took editCellHeadless from @zhinu/server's index: the whole server, its chat agent and the Anthropic
// SDK came into the worker (1,123 modules, ~3 CPU-s with Node's compile cache, ~4.3 without; 639 modules after).
describe("what the read worker loads (its start is the first read's wait)", () => {
  it("never the server's package index, its chat agent or the Anthropic SDK", () => {
    const worker = fileURLToPath(new URL("./handlers.ts", import.meta.url));
    const code = `import { registerHooks } from "node:module";
const urls = [];
registerHooks({ resolve(s, c, next) { const r = next(s, c); urls.push(r.url); return r; } });
await import(${JSON.stringify(worker)});
console.log(JSON.stringify(urls));`;
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    const urls = JSON.parse(r.stdout.trim().split("\n").pop()!) as string[];
    expect(urls.filter((u) => /packages\/server\/src\/index\.ts$|@anthropic-ai\/sdk|packages\/agent\/src\/|packages\/server\/src\/session\.ts$/.test(u))).toEqual([]);
    // A bound with room (639 measured, 2026-12-21; 778 on 2026-12-27, after 800; 786 on 2027-01-01, after 800 again; 783 on 2027-01-02, after 803): a new heavy import shows here before it shows as a slow first open.
    expect(new Set(urls).size).toBeLessThan(800);
  }, 120_000);
});

describe("which requests are a page (the Vite dev server warms Niulang's helpers on them, as the Qixi server does)", () => {
  it("the page's HTML, not its modules, files or the API", () => {
    for (const p of ["/", "/index.html", "/niulang/", "/whiteboard"]) expect(isPageRequest(p)).toBe(true);
    for (const p of ["/src/main.tsx", "/@vite/client", "/@fs/x/y.ts", "/node_modules/.vite/deps/react.js", "/kb-file/a/b", "/kb-file/x", "/api/whoami", "/rpc", "/favicon.ico"]) expect(isPageRequest(p)).toBe(false);
  });
});

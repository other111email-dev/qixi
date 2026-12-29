/**
 * The kept knowledge base holds (batch 41 n1, Niulang 0237 amending D0142): every handler is a named writer or a read;
 * reads after a kept open leave it kept (sketch.list, measurements.get, mates.get made every page load read the whole
 * knowledge base again); a write drops it; a change from outside is seen by the next read; a change in the folders
 * nothing reads (_kb/local/backups, trash) isn't a change. On a copy of the ECC83 knowledge base.
 */
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { NiulangSessionMethods } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeHandlers, treeSignature } from "./handlers.ts";
import { NIULANG_READS, NIULANG_WRITERS, writes } from "./kept.ts";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";

const FIXTURE = fileURLToPath(new URL("../../../fixtures/niulang/ecc83-kb", import.meta.url));
const PART = "ecc83-enclosure";
const ASM = "ecc83-in-enclosure";
const ENCLOSURE_README = "projects/ecc83-pp/ecc83-enclosure/README.md";
type H = ReturnType<typeof makeHandlers>;
/**
 * The server's heap growth over 5 page loads after a first (batch 41 n1, measured on this fixture, 5 runs, 2026-12-20):
 * 0.498–0.509 MB. One opened ECC83 knowledge base, kept alive, is 0.20–0.31 MB of heap. The bound is twice the measured
 * growth and under it plus one retained knowledge base per load (~1.5 MB), so keeping an opened knowledge base per page
 * load (the kind of growth F3 was suspected to be) fails it. Measure again (KEPT_HEAP_OUT=<file>) before changing it.
 */
const MEASURED_GROWTH_BOUND = 1.0e6;
const statsOf = (h: H) => (h as unknown as { keptStats(): { reads: number; kept: number } }).keptStats();

describe("which Niulang handlers write", () => {
  it("every handler is a named writer or a read, never both, and the lists name no handler that isn't there", () => {
    const root = mkdtempSync(join(tmpdir(), "niulang-kept-names-"));
    try {
      const names = Object.keys(makeHandlers(root));
      const unlisted = names.filter((n) => !(n in NIULANG_WRITERS) && !NIULANG_READS.has(n));
      // A new handler: read what it does and put it in NIULANG_WRITERS (it writes, or may) or NIULANG_READS (kept.ts).
      expect(unlisted).toEqual([]);
      expect(Object.keys(NIULANG_WRITERS).filter((n) => NIULANG_READS.has(n))).toEqual([]);
      expect([...Object.keys(NIULANG_WRITERS), ...NIULANG_READS].filter((n) => !names.includes(n))).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("a handler that writes only with some params is a writer for those only; an unknown name writes", () => {
    expect(writes("drive", { assembly: "a", value: 10 })).toBe(false);
    expect(writes("drive", { assembly: "a", value: 10, keep: true, by: "Ben" })).toBe(true);
    expect(writes("measure", { item: "a", a: { ref: "x" } })).toBe(false);
    expect(writes("measure", { item: "a", a: { ref: "x" }, show: true })).toBe(true);
    expect(writes("route.get", { assembly: "a" })).toBe(false);
    expect(writes("route.get", { assembly: "a", sweep: true })).toBe(true);
    expect(writes("route.length", { assembly: "a", route: "r" })).toBe(false);
    expect(writes("route.length", { assembly: "a", route: "r", apply: true })).toBe(true);
    expect(writes("explode", { assembly: "a" })).toBe(false);
    expect(writes("explode", { assembly: "a", auto: true })).toBe(true);
    expect(writes("sheet.flat", { item: "a", write: false })).toBe(false);
    expect(writes("sheet.flat", { item: "a" })).toBe(true);
    expect(writes("sketch.list", { item: "a" })).toBe(false);
    expect(writes("feature.add", {})).toBe(true);
    expect(writes("some.new.method", {})).toBe(true);
  });
});

describe("the kept knowledge base (handlers on a copy of the ECC83 knowledge base)", () => {
  let dir: string;
  let h: H;
  beforeAll(async () => {
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    process.env.QIXI_CURA = ""; // none: "every read" below must not slice with, or open, the person's own Cura
    dir = mkdtempSync(join(tmpdir(), "niulang-kept-"));
    cpSync(FIXTURE, dir, { recursive: true });
    h = makeHandlers(dir, { writerKind: "human" });
    await h["items.list"]({});
  }, 120_000);
  afterAll(() => {
    serverEngine().close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("every read, called after a kept open, leaves it kept", async () => {
    const view = await h["item.get"]({ item: PART });
    const body = view.bodies[0]!.body.id;
    const ref = view.bodies[0]!.refs[0]?.id ?? "";
    const p = { item: PART, assembly: ASM, body, sketch: "none", drawing: "none", text: "washer", subject: `item:${PART}`, about: `item:${PART}`, at: [0, 0, 0], from: { ref }, to: { ref }, a: { ref }, ref } as Record<string, unknown>;
    const before = statsOf(h).reads;
    const failed: string[] = [];
    for (const name of [...NIULANG_READS].sort()) {
      // Errors are fine (a sketch "none" isn't there): what counts is that the call didn't drop the kept copy.
      await (h as unknown as Record<string, (x: unknown) => Promise<unknown>>)[name]!(name === "assembly.get" ? { item: ASM } : p).catch(() => undefined);
      if (statsOf(h).reads !== before) failed.push(name);
    }
    expect(failed).toEqual([]);
    expect((await h["item.get"]({ item: PART })).timings).toMatchObject({ kb: "kept" });
  }, 120_000);

  it("a write drops it, and the next read sees what it wrote", async () => {
    const view = await h["item.get"]({ item: PART });
    const ref = view.bodies.flatMap((b) => b.refs)[0]!;
    const reads = statsOf(h).reads;
    await h["ref.rename"]({ ref: ref.id, name: "Kept test face", by: "Ben" });
    const again = await h["item.get"]({ item: PART });
    // Read again after the write: by this item.get, or by the writer's own open after it wrote (batch 41 n3: a writer
    // no longer drops the copy at its end, so the copy it read after writing is the one kept).
    expect(statsOf(h).reads).toBeGreaterThan(reads);
    expect(again.bodies.flatMap((b) => b.refs).find((r) => r.id === ref.id)?.name).toBe("Kept test face");
  }, 120_000);

  it("a change from outside (another program, git, an agent's file write) is seen by the next read", async () => {
    await h["items.list"]({});
    const path = join(dir, ENCLOSURE_README);
    const text = readFileSync(path, "utf8");
    try {
      const title = /^title: (.*)$/m.exec(text)![1]!;
      writeFileSync(path, text.replace(/^title: .*$/m, `title: ${title} (changed outside)`));
      const row = (await h["items.list"]({})).find((r) => r.id === PART)!;
      expect(row.title).toBe(`${title} (changed outside)`);
    } finally {
      writeFileSync(path, text);
    }
  });

  it("ink drawn on the 3D view leaves it kept: nothing Niulang makes is read from it (Qixi Q0107)", async () => {
    await h["item.get"]({ item: PART });
    const before = statsOf(h).reads;
    mkdirSync(join(dir, "chat", "ink"), { recursive: true });
    await h["item.get"]({ item: PART }); // chat/ itself may be new
    const reads = statsOf(h).reads;
    expect(reads - before).toBeLessThanOrEqual(1);
    writeFileSync(join(dir, "chat", "ink", "view-x.json"), JSON.stringify({ schemaVersion: 3, id: "ink-x", kind: "ink", space: "x", marks: [] }));
    await h["item.get"]({ item: PART });
    expect(statsOf(h).reads).toBe(reads);
    writeFileSync(join(dir, "chat", "note.md"), "# Not ink\n");
    await h["item.get"]({ item: PART });
    expect(statsOf(h).reads).toBe(reads + 1);
  }, 120_000);

  it("a same-size change inside one clock tick, its time set back, is still seen (racy files hashed, batch 41 n3)", async () => {
    const path = join(dir, ENCLOSURE_README);
    const text = readFileSync(path, "utf8");
    try {
      const title = /^title: (.*)$/m.exec(text)![1]!;
      // Written now, so it is inside the racy window when the next read keeps the knowledge base.
      const one = text.replace(/^title: .*$/m, `title: ${title} AAAA`);
      const t = new Date(); // a whole millisecond, so both writes get exactly this time
      writeFileSync(path, one);
      utimesSync(path, t, t);
      expect((await h["items.list"]({})).find((r) => r.id === PART)!.title).toBe(`${title} AAAA`);
      // The same size, and the file's time put back as it was: the tree signature (sizes and times) is the same.
      const sig = treeSignature(dir);
      writeFileSync(path, one.replace(`${title} AAAA`, `${title} BBBB`));
      utimesSync(path, t, t);
      expect(treeSignature(dir)).toBe(sig);
      expect((await h["items.list"]({})).find((r) => r.id === PART)!.title).toBe(`${title} BBBB`);
    } finally {
      writeFileSync(path, text);
    }
  });

  it("files in _kb's backups, trash, index and metrics aren't a change; _kb/local/cells.json is", async () => {
    const sig = treeSignature(dir);
    for (const f of ["_kb/local/backups/2026-12-20/x.json", "_kb/local/trash/x.md", "_kb/local/index/x.jsonl", "_kb/local/metrics/x.jsonl", "_kb/local/migrations/x.log", "_kb/trash/y.md", "_kb/backups/y.json"]) {
      mkdirSync(join(dir, f, ".."), { recursive: true });
      writeFileSync(join(dir, f), "x\n");
    }
    expect(treeSignature(dir)).toBe(sig);
    await h["items.list"]({});
    const reads = statsOf(h).reads;
    writeFileSync(join(dir, "_kb/local/backups/2026-12-20/x.json"), "changed\n");
    await h["items.list"]({});
    expect(statsOf(h).reads).toBe(reads);
    // Not the same folder names deeper down: a cell's own "trash" folder is part of it.
    mkdirSync(join(dir, "projects/ecc83-pp/trash"), { recursive: true });
    writeFileSync(join(dir, "projects/ecc83-pp/trash/z.md"), "z\n");
    expect(treeSignature(dir)).not.toBe(sig);
    rmSync(join(dir, "projects/ecc83-pp/trash"), { recursive: true });
    const cells = join(dir, "_kb/local/cells.json");
    const was = readFileSync(cells, "utf8");
    const s2 = treeSignature(dir);
    writeFileSync(cells, `${was.trimEnd()} \n`);
    expect(treeSignature(dir)).not.toBe(s2);
    writeFileSync(cells, was);
  });

  it("a mesh and the mesh thread's temporary file while it writes one aren't a change (batch 41 rn)", () => {
    const sig = treeSignature(dir);
    const step = "projects/ecc83-pp/x.step";
    try {
      writeFileSync(join(dir, `${step}.mesh.4242.3.17.tmp`), "half a mesh");
      writeFileSync(join(dir, `${step}.mesh`), "a mesh");
      expect(treeSignature(dir)).toBe(sig);
      // Anything else ending in .tmp still is.
      writeFileSync(join(dir, "projects/ecc83-pp/notes.tmp"), "x");
      expect(treeSignature(dir)).not.toBe(sig);
    } finally {
      for (const f of [`${step}.mesh.4242.3.17.tmp`, `${step}.mesh`, "projects/ecc83-pp/notes.tmp"]) rmSync(join(dir, f), { force: true });
    }
  });
});

describe("through the session: a page load's reads keep it (the perf gate)", () => {
  let dir: string;
  let http: Server;
  let url: string;
  const ben: Actor = { kind: "human", id: "Ben" };
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-kept-session-"));
    cpSync(FIXTURE, dir, { recursive: true });
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  }, 60_000);
  afterAll(() => {
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  it("items.list, sketch.list, measurements.get, mates.get, fit.check, then item.get finds it kept", async () => {
    const b = await connectSession<Methods & NiulangSessionMethods>(url, ben, WebSocket as never);
    try {
      await b.call("niulang.items.list", {});
      await b.call("niulang.item.get", { item: PART });
      await b.call("niulang.sketch.list", { item: PART });
      await b.call("niulang.measurements.get", { item: PART });
      await b.call("niulang.mates.get", { assembly: ASM });
      await b.call("niulang.fit.check", { assembly: ASM });
      await b.call("niulang.measurements.get", { item: ASM });
      await b.call("niulang.items.list", {});
      expect((await b.call("niulang.item.get", { item: PART })).timings).toMatchObject({ kb: "kept" });
      expect((await b.call("niulang.assembly.get", { item: ASM })).timings).toMatchObject({ kb: "kept" });
    } finally {
      b.close();
    }
  }, 120_000);

  it("the server's heap after 5 page loads (each its own connection) stays within its bound of the first", async () => {
    setFlagsFromString("--expose-gc");
    const gc = runInNewContext("gc") as () => void;
    const heap = () => {
      gc();
      gc();
      return process.memoryUsage().heapUsed;
    };
    const load = async () => {
      const b = await connectSession<Methods & NiulangSessionMethods>(url, ben, WebSocket as never);
      try {
        await b.call("niulang.items.list", {});
        await b.call("niulang.assembly.get", { item: ASM });
        await b.call("niulang.sketch.list", { item: ASM });
        await b.call("niulang.mates.get", { assembly: ASM });
        await b.call("niulang.fit.check", { assembly: ASM });
        await b.call("niulang.measurements.get", { item: ASM });
        await b.call("niulang.review.last", { item: ASM });
      } finally {
        b.close();
      }
      await new Promise((r) => setTimeout(r, 200)); // the connection's close reaches the server
    };
    await load();
    const first = heap();
    for (let i = 0; i < 5; i++) await load();
    const grown = heap() - first;
    // KEPT_HEAP_OUT=<file>: the measured growth appended there (how the bound was chosen; report n1).
    if (process.env.KEPT_HEAP_OUT) appendFileSync(process.env.KEPT_HEAP_OUT, `${grown}\n`);
    expect(grown).toBeLessThan(MEASURED_GROWTH_BOUND);
  }, 180_000);
});

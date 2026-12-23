// The knowledge base's index in a worker thread (Q0054, batch 41 s2): the same nodes as openKb on the main thread, and
// a file written on the main thread is in the next answer.
import { cpSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openKb } from "@zhinu/kb-host";
import { afterAll, describe, expect, it } from "vitest";
import { KbIndexWorker } from "./kb-index-off-thread.ts";

const REPO = join(import.meta.dirname, "../../..");
const kb = join(mkdtempSync(join(tmpdir(), "zhinu-kbidx-")), "kb");
cpSync(join(REPO, "fixtures/niulang/ecc83-kb"), kb, { recursive: true });

describe("KbIndexWorker", () => {
  const w = new KbIndexWorker();
  afterAll(() => w.close());

  it("answers each node's kind, path and parent, as openKb has them", async () => {
    const off = await w.nodes(kb);
    const on = (await openKb(kb)).index.nodes;
    expect(Object.keys(off).sort()).toEqual(Object.keys(on).sort());
    for (const [id, n] of Object.entries(on)) expect(off[id]).toEqual({ kind: n.kind, path: n.path, ...(n.parent ? { parent: n.parent } : {}) });
  }, 60_000);

  it("sees a file written since (it never keeps an old index)", async () => {
    writeFileSync(join(kb, "projects/ecc83-pp/ecc83-pp/knowledge/zz-new.md"), "---\nid: zz-new-note\ntitle: New\nkind: note\n---\n\nNew.\n");
    expect((await w.nodes(kb))["zz-new-note"]).toMatchObject({ path: "projects/ecc83-pp/ecc83-pp/knowledge/zz-new.md" });
  }, 60_000);

  it("a failing worker falls back to the main thread", async () => {
    const x = new KbIndexWorker();
    (x as unknown as { broken: boolean }).broken = true;
    expect(Object.keys(await x.nodes(kb)).length).toBeGreaterThan(5);
    await x.close();
  }, 60_000);

  it("stops its thread after the idle time with no call, and starts again on the next (batch 41 s3, Q0055)", async () => {
    const x = new KbIndexWorker({ idleMs: 200 });
    await x.nodes(kb);
    expect(x.running).toBe(true);
    await new Promise((ok) => setTimeout(ok, 500));
    expect(x.running).toBe(false);
    expect(x.idleStops).toBe(1);
    expect(Object.keys(await x.nodes(kb)).length).toBeGreaterThan(5);
    expect((x as unknown as { broken: boolean }).broken).toBe(false); // an idle stop isn't a failure
    await x.close();
  }, 60_000);
});

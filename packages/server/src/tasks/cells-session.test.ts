/** A closed cell read for a task (Q0125): once while its files stay the same, and never as what this session's knowledge is merged against. */
import { mkdtempSync, utimesSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectSession } from "@zhinu/core";
import { expect, it, vi } from "vitest";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "rooms";
const reads = vi.hoisted(() => [] as { dir: string; remember: unknown }[]);
vi.mock("../workspace.ts", async (original) => {
  const real = await original<typeof import("../workspace.ts")>();
  return { ...real, readProjectDir: (dir: string | undefined, o?: { remember?: boolean }) => (dir && reads.push({ dir, remember: o?.remember }), real.readProjectDir(dir, o)) };
});
const { serve } = await import("../index.ts");

it("reads it once, without remembering", async () => {
  const http = await serve(0, { fixtures: join(import.meta.dirname, "../../../../fixtures/kicad") }), url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  const c = await connectSession(url, { kind: "human", id: "Ben" }, WebSocket as never, 5000);
  try {
    const { designId: id } = await c.call("cell.create", { name: "Night light" } as never) as unknown as { designId: string };
    await c.call("cell.open", { id: "fixture/rc_filter" });
    await new Promise((r) => setTimeout(r, 300));
    const t = await c.call("tasks.add", { title: "Look at it", link: { kind: "cell", id, label: "" } });
    expect(t.links).toMatchObject([{ id }]);
    await c.call("tasks.do", { task: t.id, lease: 0, what: "take" });
    await c.call("cell.open", { id: "fixture/rc_filter" });
    reads.length = 0;
    for (let i = 0; i < 3; i++) await c.call("tasks.changes", { task: t.id });
    const dir = reads[0]?.dir;
    expect(reads).toEqual([{ dir, remember: false }]);
    // Saved by somebody meanwhile: read again.
    utimesSync(join(dir!, "schematic.jsonl"), new Date(), new Date(Date.now() + 5000));
    await c.call("tasks.changes", { task: t.id });
    expect(reads).toHaveLength(2);
  } finally {
    c.close();
    http.close();
  }
}, 30_000);

/**
 * How often one call looks at the knowledge base (batch 52 item 3). Each look at the cell index asks for every cell's
 * time stamps and each scan walks every folder, so a look per cell made the lists slow as the workspace grew: six
 * times slower in Ben's. Counted, not timed: a call looks as often in a workspace of many cells as in one of a few.
 */
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { cellReadmeText } from "@zhinu/kb";
import { indexReads } from "@zhinu/kb-host";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
import { workspaceScans } from "./workspace.ts";

const tmp = [mkdtempSync(join(tmpdir(), "zhinu-ws-")), mkdtempSync(join(tmpdir(), "zhinu-cfg-")), mkdtempSync(join(tmpdir(), "zhinu-cache-"))];
const WS = tmp[0]!;
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = tmp[1];
process.env.ZHINU_CACHE_DIR = tmp[2];
process.env.ZHINU_FEATURES = "units";
const ben: Actor = { kind: "human", id: "Ben" };

let c: SessionClient;
let close: () => void;
beforeAll(async () => {
  // With the test designs: each is asked for its cell too.
  const http = await serve(0, { fixtures: join(import.meta.dirname, "../../../fixtures/kicad") });
  close = () => http.close();
  c = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, ben, WebSocket as never);
});
afterAll(() => {
  c.close();
  close();
  for (const d of tmp) rmSync(d, { recursive: true, force: true });
});

const put = (rel: string, text: string) => {
  mkdirSync(dirname(join(WS, rel)), { recursive: true });
  writeFileSync(join(WS, rel), text);
};
/** A cell made outside Qixi: its README and an empty schematic, here a copy of the example `blink`. */
function cell(id: string, folder = id) {
  put(`projects/${folder}/${folder}/README.md`, cellReadmeText({ id, kind: "cell", schemaVersion: 3, title: id, example: "blink" }, `# ${id}\n`));
  put(`projects/${folder}/${folder}/views/schematic/project.json`, JSON.stringify({ format: "zhinu", name: id, rootFile: `${id}.kicad_sch` }));
  put(`projects/${folder}/${folder}/production/units/U-${id}/record.md`, `---\nid: unit-U-${id}\nkind: unit\nserial: U-${id}\ntype: board\nitem: ${id}\n---\n`);
}
const ids = async () => (await c.call("cells.list", {})).map((d) => d.id);

/** Looks and scans of one call: the least of three, for the folder watcher may look on its own meanwhile. */
async function looks(call: () => Promise<unknown>): Promise<{ index: number; scans: number }> {
  const got: { index: number; scans: number }[] = [];
  for (let i = 0; i < 3; i++) {
    const index = indexReads.count, scans = workspaceScans.count;
    await call();
    got.push({ index: indexReads.count - index, scans: workspaceScans.count - scans });
  }
  return { index: Math.min(...got.map((g) => g.index)), scans: Math.min(...got.map((g) => g.scans)) };
}

it("a call looks at the knowledge base a fixed number of times, however many cells there are", { timeout: 60_000 }, async () => {
  const { designId: open } = await c.call("cell.create", { name: "Open one" });
  const { designId: closed } = await c.call("cell.create", { name: "Closed one", open: false });
  await c.call("cell.open", { id: open });
  // At most: looks at the index, scans. A call that names a cell looks once more, for the cell's id of today (cellNamesNow).
  const calls: Record<string, [call: () => Promise<unknown>, index: number, scans: number]> = {
    "cells.list": [() => c.call("cells.list", {}), 1, 1],
    "cell.outline": [() => c.call("cell.outline", { id: closed }), 2, 1],
    "cell.pages": [() => c.call("cell.pages", { id: closed }), 2, 1],
    "cell.symbol": [() => c.call("cell.symbol", { id: closed }), 2, 1],
    "cell.items": [() => c.call("cell.items", {}), 4, 1],
    "examples.list": [() => c.call("examples.list", { app: "zhinu" }), 1, 1],
    "examples.list, Niulang's": [() => c.call("examples.list", { app: "niulang" }), 1, 1],
    "projects.list": [() => c.call("projects.list", {}), 1, 0],
    "prefs.get": [() => c.call("prefs.get", {}), 1, 0],
    "units.list": [() => c.call("units.list" as never, {} as never), 4, 1],
  };
  const all = async () => {
    const out: Record<string, { index: number; scans: number }> = {};
    for (const [name, [call]] of Object.entries(calls)) out[name] = await looks(call);
    return out;
  };
  for (const id of ["few-1", "few-2"]) cell(id);
  const few = await all();
  for (let i = 0; i < 12; i++) cell(`many-${i}`);
  expect(await ids()).toContain("many-11");
  expect(await all()).toEqual(few);
  for (const [name, [, index, scans]] of Object.entries(calls)) {
    expect(few[name]!.index, `${name}: looks at the index`).toBeLessThanOrEqual(index);
    expect(few[name]!.scans, `${name}: scans`).toBeLessThanOrEqual(scans);
  }
});

it("a cell made, renamed, moved or deleted outside Qixi is seen by the very next call", async () => {
  cell("outside");
  expect(await ids()).toContain("outside");
  expect((await c.call("cell.outline", { id: "outside" }).catch((e: Error) => e.message))).not.toMatch(/^No cell/);
  cell("outside-renamed", "outside"); // another id in the same folder
  expect(await ids()).toContain("outside-renamed");
  expect(await ids()).not.toContain("outside");
  renameSync(join(WS, "projects/outside"), join(WS, "projects/elsewhere"));
  const moved = (await c.call("cells.list", {})).find((d) => d.id === "outside-renamed");
  expect(moved?.project?.folder).toBe("elsewhere");
  rmSync(join(WS, "projects/elsewhere"), { recursive: true });
  expect(await ids()).not.toContain("outside-renamed");
});

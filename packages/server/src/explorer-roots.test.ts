/**
 * The explorer's roots through the live session (D0139): the person's own
 * list, the workspace's shared one in _kb/explorer.json (an engineer's shared
 * setting, refused for technicians), and circuit.cir written as soon as a
 * design with a folder opens (D0140).
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
import { placeOf } from "./workspace.ts";
const WS = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
const CFG = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = CFG;
writeFileSync(join(CFG, "roles.json"), JSON.stringify({ people: { Tess: "technician" } }));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const tess: Actor = { kind: "human", id: "Tess" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

it("a person's own roots, the workspace's shared roots, and who may share them", async () => {
  const c = await connectSession(url, ben, WebSocket as never);
  const t = await connectSession(url, tess, WebSocket as never);
  expect(await c.call("explorer.roots.get", {})).toEqual({ shared: null, person: null, canShare: true });
  const mine = { schemaVersion: 4 as const, roots: [{ kind: "folder" as const, dir: "/tmp", label: "Scratch" }, { kind: "kb" as const }] };
  const r = await c.call("explorer.roots.set", { roots: mine });
  expect(r.person?.roots.map((x) => x.kind)).toEqual(["folder", "kb"]);
  // Per person: Tess still has none of her own.
  expect((await t.call("explorer.roots.get", {})).person).toBeNull();
  // Shared: in the workspace, for the team; a technician can't change it.
  await expect(t.call("explorer.roots.setShared", { roots: mine })).rejects.toThrow(/can't change shared settings/);
  await c.call("explorer.roots.setShared", { roots: { schemaVersion: 4, roots: [{ kind: "kb" }], showDesignRoot: true } });
  expect(JSON.parse(readFileSync(join(WS, "_kb", "explorer.json"), "utf8"))).toEqual({ schemaVersion: 4, roots: [{ kind: "kb" }], showDesignRoot: true });
  expect((await t.call("explorer.roots.get", {})).shared?.showDesignRoot).toBe(true);
  // Back to the shared list; nonsense is refused.
  expect((await c.call("explorer.roots.set", { roots: null })).person).toBeNull();
  await expect(c.call("explorer.roots.set", { roots: { schemaVersion: 2, roots: [{ kind: "disk" }] } as never })).rejects.toThrow(/isn't valid/);
  // A shared list saved before the product root (version 1, D0139) still works: the product root comes first (D0156).
  writeFileSync(join(WS, "_kb", "explorer.json"), JSON.stringify({ schemaVersion: 1, roots: [{ kind: "workspace", label: "Team KB" }, { kind: "source" }] }));
  const old = (await t.call("explorer.roots.get", {})).shared!;
  expect(old.schemaVersion).toBe(4);
  expect(old.roots).toEqual([{ kind: "product" }, { kind: "kb", label: "Team KB" }, { kind: "source" }]);
  // A version 2 list (the root was "workspace" before D0467) reads as "kb".
  writeFileSync(join(WS, "_kb", "explorer.json"), JSON.stringify({ schemaVersion: 2, roots: [{ kind: "workspace" }] }));
  expect((await t.call("explorer.roots.get", {})).shared?.roots).toEqual([{ kind: "kb" }]);
  // A list that is just D0156's old default, as an older Zhinü saved it, reads as today's default (batch 26 d8, D0471).
  writeFileSync(join(WS, "_kb", "explorer.json"), JSON.stringify({ schemaVersion: 2, roots: [{ kind: "product" }, { kind: "workspace" }, { kind: "source" }] }));
  expect((await t.call("explorer.roots.get", {})).shared?.roots).toEqual([{ kind: "kb" }]);
  c.close();
  t.close();
});

it("circuit.cir is written when a design with a folder opens (D0140)", async () => {
  const c = await connectSession(url, ben, WebSocket as never);
  await c.call("cell.open", { id: "fixture/rc_filter" });
  const p = (await c.call("state.get", {}))!.project;
  const r1 = Object.values(p.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]?.reference === "R1")!;
  await c.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: r1.uuid, name: "Value", value: "22k" } } });
  await c.call("cell.open", { id: "fixture/reused_sheet" }); // saves rc_filter: it has a folder now
  const dir = (await c.call("files.list", {})).workspace!;
  await c.call("cell.open", { id: "fixture/rc_filter" });
  const listing = await c.call("files.list", {});
  expect(listing.design?.exists).toBe(true);
  const circuit = placeOf(listing.design!.dir, "circuit.cir"); // views/schematic/derived/ (Qixi Q0008)
  expect(circuit).toBe(join(listing.design!.dir, "derived", "circuit.cir"));
  rmSync(circuit, { force: true });
  await c.call("cell.open", { id: "fixture/reused_sheet" });
  await c.call("cell.open", { id: "fixture/rc_filter" });
  expect(existsSync(circuit)).toBe(true);
  expect(readFileSync(circuit, "utf8")).toMatch(/22k/i);
  expect(dir).toBe(WS);
  c.close();
});

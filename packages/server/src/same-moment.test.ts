/**
 * Two changes at the same moment, from two windows (batch 47 item 5): two units into one slot, one unit into two slots,
 * one slot emptied twice, one rework copied or taken back twice, one whiteboard's blocks built twice. Exactly one is
 * done, the other is told why, and the records say what the answers said.
 */
import { existsSync, mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { inTurn, writesOf } from "@zhinu/kb-host";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { serve } from "./index.ts";
import { SymbolLibraries } from "./library.ts";
const KICAD_SYMBOLS = new SymbolLibraries().available;
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
process.env.ZHINU_FEATURES = "units,system";

const REPO = join(import.meta.dirname, "../../..");
const ann: Actor = { kind: "human", id: "Ann" };
const bot: Actor = { kind: "agent", id: "chat-1", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Bob" };

let url = "";
let close: () => void;
let a: SessionClient, b: SessionClient;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
  a = await connectSession(url, ann, WebSocket as never);
  b = await connectSession(url, bot, WebSocket as never);
  await a.call("cell.create", { name: "bench" });
});
afterAll(() => (a.close(), b.close(), close()));

let n = 0;
let P = "", Q = "", X = "", Y = "";
beforeEach(async () => {
  n++;
  [P, Q, X, Y] = [`P-${n}`, `Q-${n}`, `X-${n}`, `Y-${n}`];
  for (const serial of [P, Q]) await a.call("units.create", { type: "assembly", serial });
  for (const serial of [X, Y]) await a.call("units.create", { type: "board", serial });
});
/**
 * Both under way before either has written: another write holds the knowledge base's turn until both have been sent and
 * have looked, as a slow one does. (On a small knowledge base one would otherwise be done before the other arrives.)
 */
async function together<T>(send: () => Promise<T>[]): Promise<PromiseSettledResult<T>[]> {
  let go = () => {};
  const held = inTurn(writesOf(process.env.ZHINU_KB!), () => new Promise<void>((done) => (go = done)));
  const sent = Promise.allSettled(send());
  await new Promise((done) => setTimeout(done, 300));
  go();
  await held;
  return sent;
}
/** Which of the two was done, and what the other was told. */
async function both(one: () => Promise<unknown>, two: () => Promise<unknown>) {
  const r = await together(() => [one(), two()]);
  const done = r.flatMap((x, i) => (x.status === "fulfilled" ? [i] : []));
  const told = r.flatMap((x) => (x.status === "rejected" ? [String((x.reason as Error).message)] : []));
  return { done, told };
}
const inside = async (serial: string) => (await a.call("units.get", { serial })).tree.children.map((c) => `${c.slot}=${c.serial}`);
const events = async (serial: string, kind: string) => (await a.call("units.get", { serial })).timeline.filter((e) => e.kind === kind && e.unit === serial).length;

it("two units into one slot: one is in, the other is told which", async () => {
  const r = await both(() => a.call("units.install", { parent: P, slot: "A1", child: X }), () => b.call("units.install", { parent: P, slot: "A1", child: Y }));
  expect(r.done).toHaveLength(1);
  const won = [X, Y][r.done[0]!]!;
  expect(r.told).toEqual([`Not installed: ${P} A1 holds ${won}; remove it first`]);
  expect(await inside(P)).toEqual([`A1=${won}`]);
  expect(await events(P, "install")).toBe(1);
  // Different slots at the same moment: both.
  const free = await both(() => a.call("units.install", { parent: Q, slot: "A1", child: won === X ? Y : X }), () => b.call("units.install", { parent: P, slot: "A2", child: Q }));
  expect(free.told).toEqual([]);
});

it("one unit into two slots: it is in one of them", async () => {
  const r = await both(() => a.call("units.install", { parent: P, slot: "A1", child: X }), () => b.call("units.install", { parent: Q, slot: "A1", child: X }));
  expect(r.done).toHaveLength(1);
  const won = [P, Q][r.done[0]!]!;
  expect(r.told[0]).toMatch(new RegExp(`Not installed: ${X} is in ${won} A1`));
  expect([...(await inside(P)), ...(await inside(Q))]).toEqual([`A1=${X}`]);
});

it("two assemblies into each other: one goes in, never both", async () => {
  const r = await both(() => a.call("units.install", { parent: P, slot: "A1", child: Q }), () => b.call("units.install", { parent: Q, slot: "A1", child: P }));
  expect(r.done).toHaveLength(1);
  expect(r.told[0]).toMatch(/Not installed: .* is inside /);
});

it("one slot emptied twice: one takes it out, the other is told who did", async () => {
  await a.call("units.install", { parent: P, slot: "A1", child: X });
  const r = await both(() => a.call("units.remove", { parent: P, slot: "A1" }), () => b.call("units.remove", { parent: P, slot: "A1" }));
  expect(r.done).toHaveLength(1);
  expect(r.told[0]).toMatch(new RegExp(`Not removed: nothing is in ${P} A1\\. ${X} was taken out of it by (Ann|test-model for Bob) \\(`));
  expect(await events(P, "remove")).toBe(1);
  // Taken out and put in at once: the record is one of the two orders, and says what the answers said.
  await a.call("units.install", { parent: P, slot: "A1", child: X });
  const swap = await both(() => a.call("units.remove", { parent: P, slot: "A1" }), () => b.call("units.install", { parent: P, slot: "A1", child: Y }));
  expect(await inside(P)).toEqual(swap.done.includes(1) ? [`A1=${Y}`] : []);
});

it("rework copied to a unit twice is there once; taken back twice, once", async () => {
  await a.call("units.log", { serial: X, event: { kind: "rework", action: "wire", from: "U1.3", to: "J1.2", text: "pull-up" } });
  const id = (await a.call("units.get", { serial: X })).asBuilt[0]!.id;
  const again = await connectSession(url, ann, WebSocket as never);
  const r = (await together(() => [a, again].map((w) => w.call("units.applyRework", { from: X, id, to: [Y], force: true })))).map((x) => (x as PromiseFulfilledResult<{ applied: unknown[]; message: string }>).value);
  again.close();
  expect(r.map((x) => x.applied.length).sort()).toEqual([0, 1]);
  expect(r.find((x) => !x.applied.length)!.message).toContain(`Nothing applied. Skipped ${Y} (already has it).`);
  expect((await a.call("units.get", { serial: Y })).asBuilt).toHaveLength(1);

  // Written down by hand while it is being copied: the copy sees it.
  await a.call("units.log", { serial: P, event: { kind: "rework", action: "wire", from: "U2.1", to: "J2.1", text: "by hand" } });
  const src = (await a.call("units.get", { serial: P })).asBuilt[0]!.id;
  const [, copied] = await together<unknown>(() => [
    b.call("units.log", { serial: Q, event: { kind: "rework", action: "wire", from: "U2.1", to: "J2.1", text: "by hand" } }),
    a.call("units.applyRework", { from: P, id: src, to: [Q], force: true }),
  ]);
  expect((copied as PromiseFulfilledResult<{ message: string }>).value.message).toContain(`Skipped ${Q} (already has it)`);
  expect((await a.call("units.get", { serial: Q })).asBuilt).toHaveLength(1);

  const event = { kind: "rework" as const, action: "wire" as const, from: "U1.3", to: "J1.2", text: "taken off", reverts: id };
  const back = await both(() => a.call("units.log", { serial: X, event }), () => b.call("units.log", { serial: X, event }));
  expect(back.done).toHaveLength(1);
  expect(back.told[0]).toMatch(new RegExp(`Not taken back: rework ${id} of ${X} was already taken back by (Ann|test-model for Bob)`));
  expect(await events(X, "rework")).toBe(2);
  // One that was never there.
  await expect(a.call("units.log", { serial: Y, event })).rejects.toThrow(`Not taken back: ${Y} has no rework ${id}`);
});

it.skipIf(!KICAD_SYMBOLS)("one whiteboard's blocks built twice: each block is there once", async () => {
  const { designId } = await a.call("cell.create", { name: "twice" });
  await b.call("cell.open", { id: designId });
  const p = (await a.call("state.get", {}))!.project;
  const block = (id: string, x: number) => ({ id, kind: "block", box: { x, y: 60, w: 40, h: 40 }, label: id });
  await a.call("dispatch", { commands: [
    { type: "sketch.create", args: { id: "sk", name: "idea", kind: "schematic", sheet: `/${p.sheets[p.rootFile]!.uuid}` } },
    { type: "sketch.shapes.put", args: { sketch: "sk", shapes: [block("one", 20), block("two", 100), block("three", 180), { id: "l", kind: "link", from: "one", to: "two", label: "SIG" }] } },
  ] as never });
  const r = await both(() => a.call("sketch.expand", { sketch: "sk", pace: 200 }), () => b.call("sketch.expand", { sketch: "sk", pace: 200 }));
  expect(r.done).toHaveLength(1);
  expect(r.told[0]).toMatch(/Nothing built: (Ann|test-model for Bob) is having a whiteboard's blocks built/);
  const st = (await a.call("state.get", {}))!.project;
  const made = Object.values(st.sheets).flatMap((d) => d.symbols).map((s) => s.fields["Block"]).filter(Boolean).sort();
  expect(made).toEqual(["one", "three", "two"]);
  // Done: the next one may start, and finds nothing left.
  expect(await a.call("sketch.expand", { sketch: "sk" })).toMatchObject({ blocks: [], skipped: 3 });
  // One that fails doesn't stand in the way of the next.
  await expect(a.call("sketch.expand", { sketch: "nope" })).rejects.toThrow(/No whiteboard/);
  expect(await b.call("sketch.expand", { sketch: "sk" })).toMatchObject({ skipped: 3 });
});

it.skipIf(!KICAD_SYMBOLS)("a whiteboard's blocks go on into the cell they were started in, whatever its window opens meanwhile", async () => {
  const other = await a.call("cell.create", { name: "elsewhere" });
  const { designId } = await a.call("cell.create", { name: "started" });
  const p = (await a.call("state.get", {}))!.project;
  const block = (id: string, x: number) => ({ id, kind: "block", box: { x, y: 60, w: 40, h: 40 }, label: id });
  await a.call("dispatch", { commands: [
    { type: "sketch.create", args: { id: "sk", name: "idea", kind: "schematic", sheet: `/${p.sheets[p.rootFile]!.uuid}` } },
    { type: "sketch.shapes.put", args: { sketch: "sk", shapes: [block("one", 20), block("two", 100), block("three", 180)] } },
  ] as never });
  const building = a.call("sketch.expand", { sketch: "sk", pace: 400 });
  await new Promise((done) => setTimeout(done, 100));
  await a.call("cell.open", { id: other.designId });
  expect((await building).blocks).toHaveLength(3);
  const blocks = async () => Object.values((await a.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).map((s) => s.fields["Block"]).filter(Boolean).sort();
  expect(await blocks()).toEqual([]);
  await a.call("cell.open", { id: designId });
  expect(await blocks()).toEqual(["one", "three", "two"]);
});

it.skipIf(!KICAD_SYMBOLS)("a cell deleted while its blocks are being built stays deleted, and the building says so", async () => {
  await a.call("cell.create", { name: "doomed" });
  const p = (await a.call("state.get", {}))!.project;
  const block = (id: string, x: number) => ({ id, kind: "block", box: { x, y: 60, w: 40, h: 40 }, label: id });
  await a.call("dispatch", { commands: [
    { type: "sketch.create", args: { id: "sk", name: "idea", kind: "schematic", sheet: `/${p.sheets[p.rootFile]!.uuid}` } },
    { type: "sketch.shapes.put", args: { sketch: "sk", shapes: [block("one", 20), block("two", 100), block("three", 180)] } },
  ] as never });
  const building = a.call("sketch.expand", { sketch: "sk", pace: 1500 }).then(() => "all built", (e: Error) => e.message);
  await new Promise((done) => setTimeout(done, 300));
  const cell = "projects/doomed/doomed", at = join(process.env.ZHINU_KB!, cell);
  expect((await a.call("files.delete", { paths: [cell], confirm: true })).status).toBe("trashed");
  expect(existsSync(at)).toBe(false);
  expect(await building).toMatch(/^Building stopped: the cell was deleted, or read again from disk, .* Built before that: one\./);
  // Longer than a save waits.
  await new Promise((done) => setTimeout(done, 1200));
  expect(existsSync(at)).toBe(false);
});

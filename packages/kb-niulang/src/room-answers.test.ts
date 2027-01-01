/**
 * What an AI that answers in a shared room can do to other people's work (Q0572, section 3), on a whole server with Niulang and a stand-in for
 * the AI's service: it undoes its own changes alone, two answers can't change one cell, an assembly neither, and nothing is written after Stop.
 */
import { cpSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { serverEngine } from "@niulang/engine";
import { type AccessLevel, type Actor, connectSession, GENERAL_ROOM, RULES_VERSION, type SessionClient, type ShownCallRow } from "@zhinu/core";
import { AccessStore, Gate, serve } from "@zhinu/server";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { Worker } from "../../server/src/jobs.ts";
import { type Stub, STUB_KEY, stubAi } from "../../server/src/ai/stub.ts";
import { niulangAddon } from "./session-addon.ts";

const KB = mkdtempSync(join(tmpdir(), "niulang-rooms-kb-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-rooms-cfg-"));
process.env.ZHINU_FEATURES = "all";
delete process.env.ANTHROPIC_API_KEY;
vi.setConfig({ testTimeout: 120_000 });

let http: Server, port = 0, stub: Stub, ben: SessionClient, mei: SessionClient, george: SessionClient;
const store = new AccessStore(), open: SessionClient[] = [];
async function enter(person: string, level: AccessLevel) {
  const { token } = store.redeem(store.invite({ person, level, by: "test" }).code, "")!, headers = { cookie: `qixi_device_${port}=${token}`, origin: `http://127.0.0.1:${port}` };
  const c = await connectSession(`ws://127.0.0.1:${port}/rpc`, { kind: "human", id: person } as Actor, class extends WebSocket { constructor(url: string) { super(url, { headers } as never); } } as never, 5000);
  open.push(c);
  return c;
}
const named = (...names: string[]): ShownCallRow => ({ is: "rules", rest: "yes", rules: names.map((name) => ({ who: { kind: "person", who: { name } }, which: "any", may: "design" })) });
const rules = async (here: ShownCallRow, c = ben) => c.call("rooms.mine", { access: { of: (await c.call("rooms.mine", {})).version!, here, tools: { here: { is: "yes", rules: [], rest: true } } } });
beforeAll(async () => {
  cpSync(fileURLToPath(new URL("../../../fixtures/niulang/ecc83-kb", import.meta.url)), KB, { recursive: true });
  stub = await stubAi();
  process.env.ANTHROPIC_BASE_URL = stub.anthropic;
  http = await serve(0, {}, { workspace: KB, addons: [niulangAddon()], gate: new Gate({ signIn: true, store }) });
  port = (http.address() as AddressInfo).port;
  [ben, mei, george] = [await enter("Ben", "owner"), await enter("Mei", "editor"), await enter("George", "editor")];
  for (const c of open) await c.call("safety.rules", { version: RULES_VERSION });
  for (const c of [ben, mei]) await c.call("ai.own.set", { kind: "anthropic", key: STUB_KEY, model: "claude-haiku-5-5", keep: true });
  await rules(named("Mei", "George"));
  await rules({ is: "off", rules: [], rest: "off" }, mei);
}, 120_000);
afterAll(() => {
  for (const c of open) c.close();
  serverEngine().close();
  http?.close();
  stub?.close();
});
beforeEach(() => void ((stub.acts = undefined), (stub.say = undefined), (stub.wait = async () => undefined), (stub.calls = [])));
async function asks(c: SessionClient, text: string, ai = "Ben's Claude"): Promise<string> {
  const m = await c.call("rooms.write", { room: GENERAL_ROOM, text: `@${ai} ${text}` });
  for (let i = 0; i < 1200; i++) {
    await new Promise((ok) => setTimeout(ok, 50));
    const all = (await ben.call("rooms.read", { room: GENERAL_ROOM, limit: 200 })).messages, turn = all.find((x) => x.id === m.id)?.turns?.[0];
    if (turn && turn.state !== "writing") return turn.why ?? all.findLast((x) => x.ai && x.at > m.at)!.text;
  }
  throw new Error(`no answer to ${text}`);
}
/** What came back from each tool, as the AI read it. */
const results = () => (stub.calls.filter((c) => c.path.endsWith("/messages")).at(-1)!.body["messages"] as { content: unknown }[])
  .flatMap((m) => (Array.isArray(m.content) ? (m.content as { type: string; content?: unknown }[]).filter((b) => b.type === "tool_result").map((b) => JSON.stringify(b.content)) : [])).filter((x) => !x.includes("tool_reference"));
/** `first` is held before its last word, with all its tools done, while `then` runs. */
async function during(first: [SessionClient, NonNullable<Stub["acts"]>, string?], then: () => Promise<void>): Promise<void> {
  let go = () => undefined as void, held = false;
  const until = new Promise<void>((ok) => (go = ok)), [who, acts, ai] = first;
  stub.acts = acts;
  stub.wait = async () => void (!held && results().length === acts.length && ((held = true), await until));
  const a = asks(who, "begin", ai);
  while (!held) await new Promise((ok) => setTimeout(ok, 30));
  const r = results();
  expect(r.filter((x) => /Error/.test(x)), r.join("\n")).toEqual([]);
  try {
    await then();
  } finally {
    go();
    await a;
  }
}
const ASM = "ecc83-in-enclosure", place = (instance: string, x: number): [string, object] => ["niulang_assembly_place", { assembly: ASM, instance, at: [x, 0, 0] }];

it("its layout_undo takes back its own change alone: not a board that Ben replaced by hand, nor its own under somebody else's", async () => {
  await ben.call("cell.create", { name: "Small panel" });
  const id = (await ben.call("cells.list", {})).find((c) => c.label === "Small panel")!.id, size = { w: 50, h: 40 };
  await ben.call("layout.start", { from: "blank", size });
  await ben.call("layout.start", { from: "blank", size: { w: 20, h: 10 }, replace: true });
  const board = async () => JSON.stringify((await ben.call("layout.get", {})).layout), bens = await board();
  const line = (why: string): [string, object] => ["draw_layout_shape", { kind: "circle", layer: "F.SilkS", points: [{ x: 5, y: 5 }], radius: 1, why }];
  stub.acts = [["open_cell", { id }], ["layout_undo", {}]];
  await asks(mei, "undo it");
  expect(results().at(-1)).toMatch(/Error.*(isn't yours|nothing of yours)/i);
  expect(await board()).toBe(bens);
  // Its own, in this answer or a later one for the same person.
  stub.acts = [["open_cell", { id }], line("a mark")];
  await asks(mei, "mark it");
  expect(await board()).not.toBe(bens);
  stub.acts = [["open_cell", { id }], ["layout_undo", {}]];
  await asks(george, "undo it"); // asked by somebody else: not George's to undo
  expect(results().at(-1)).toMatch(/Error/);
  expect(await board()).not.toBe(bens);
  await asks(mei, "undo it");
  expect(results().at(-1)).toMatch(/Undid/);
  const back = await board();
  // Ben undid or changed something since: then neither undo nor redo.
  stub.acts = [["open_cell", { id }], line("another mark")];
  await asks(mei, "mark it");
  await ben.call("layout.undo", {});
  const undone = await board();
  stub.acts = [["open_cell", { id }], ["layout_undo", { redo: true }]];
  await asks(mei, "redo it");
  expect(results().at(-1)).toMatch(/Error/);
  expect(await board()).toBe(undone);
  expect(back.length).toBeGreaterThan(0);
  stub.acts = [["open_cell", { id }], ["layout_start", { from: "blank", replace: true }]];
  await asks(mei, "start over");
  expect(results().at(-1)).toMatch(/Error.*shared room/);
  expect(await board()).toBe(undone);
});

it("an assembly is taken by the answer that changes it, whatever the call names beside it", async () => {
  await during([mei, [place("ECC83 board", 1)]], async () => {
    for (const act of [place("ECC83 board", 2), ["niulang_assembly_add", { assembly: ASM, item: "ecc83-enclosure-bad" }], ["niulang_drive", { assembly: ASM, instance: "ECC83 board", value: 3, keep: true }]] as [string, object][]) {
      stub.acts = [act];
      await asks(mei, "and this", "my Claude");
      expect(results().at(-1), act[0]).toMatch(/Ben's Claude is changing this cell now/);
    }
    // The part that was to be added isn't what is changed: it stays free.
    stub.acts = [["niulang_pad", { item: "ecc83-enclosure-bad", title: "Plate", rectangle: { width: 20, height: 10 }, newBody: true, length: 3, reason: "a plate" }]];
    await asks(mei, "the part", "my Claude");
    expect(results().at(-1)).not.toMatch(/is changing this cell|Error/);
  });
  stub.acts = [place("ECC83 board", 4)];
  await asks(mei, "now", "my Claude");
  expect(results().at(-1)).not.toMatch(/Error|is changing/);
});

it("nothing is written once its person pressed Stop, also by a call that had been running for long: a rebuild, a refill", async () => {
  let held: (() => void) | undefined, hold = false;
  const gate = async <T,>(r: T): Promise<T> => (hold && ((hold = false), await new Promise<void>((ok) => (held = ok))), r);
  const engine = serverEngine(), call = engine.call.bind(engine), request = Worker.prototype.request;
  const spies = [
    vi.spyOn(engine, "call").mockImplementation((async (...a: Parameters<typeof call>) => gate(await call(...a))) as never),
    vi.spyOn(Worker.prototype, "request").mockImplementation(function (this: Worker, ...a: Parameters<typeof request>) { const job = request.apply(this, a); return { ...job, done: job.done.then(gate) } as never; }),
  ];
  // Every file of the projects with what is in it.
  const files = async () => readdirSync(join(KB, "projects"), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name)).sort().map((f) => `${f} ${readFileSync(f).toString("base64")}`).join("\n");
  const stopped = async (acts: NonNullable<Stub["acts"]>, now: () => Promise<string>) => {
    stub.acts = acts;
    const before = await now(), m = await ben.call("rooms.write", { room: GENERAL_ROOM, text: "@my Claude go" });
    hold = true;
    for (let i = 0; i < 1200 && !held; i++) await new Promise((ok) => setTimeout(ok, 50));
    expect(held, "the long call began").toBeDefined();
    const turn = (await ben.call("rooms.read", { room: GENERAL_ROOM, limit: 200 })).messages.find((x) => x.id === m.id)!.turns![0]!;
    await ben.call("rooms.ai.stop", { room: GENERAL_ROOM, message: m.id, member: turn.member });
    held!();
    held = undefined;
    await new Promise((ok) => setTimeout(ok, 1500));
    expect((await now()) === before, "nothing changed").toBe(true);
  };
  try {
    await stopped([["niulang_pad", { item: "ecc83-enclosure-bad", title: "Late", rectangle: { width: 30, height: 30 }, newBody: true, length: 3, reason: "late" }]],
      files);
    const id = (await ben.call("cells.list", {})).find((c) => c.label === "Small panel")!.id;
    await ben.call("cell.open", { id });
    const at = (x: number, y: number) => ({ x: x * 1e6, y: y * 1e6 });
    await ben.call("layout.edit", { ops: [{ op: "add_zone", zone: { net: "GND", layers: ["F.Cu"], fills: [], outline: [at(2, 2), at(18, 2), at(18, 8), at(2, 8)] } }] });
    await stopped([["open_cell", { id }], ["refill_pours", {}]], async () => `${(await ben.call("layout.get", {})).rev}\n${await files()}`);
  } finally {
    for (const s of spies) s.mockRestore();
  }
});

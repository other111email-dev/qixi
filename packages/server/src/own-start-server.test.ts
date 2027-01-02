/** A Qixi server's agents with no window (Claude Code through the bridge), viewers, people removed (Q0074); and one's own computer, as before. */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AccessLevel, type Actor, connectSession, projectForNew, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { WebSocket as WS } from "ws";
import { Gate } from "./access/gate.ts";
import { DEFAULT_LIMITS } from "./access/server-mode.ts";
import { AccessStore } from "./access/store.ts";
import { serve } from "./index.ts";

const KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_KB = KB;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "all";
const FIX = join(import.meta.dirname, "../../../fixtures/kicad");
const store = new AccessStore(), gate = new Gate({ store, server: { origin: "https://q.example", host: "q.example", limits: { ...DEFAULT_LIMITS, freeBytes: 1 }, rulesLater: true } });
let http: Server;
const open: SessionClient[] = [];
const human = (id: string): Actor => ({ kind: "human", id });
const agent = (id: string): Actor => ({ kind: "agent", id, model: "m", provider: "p" });
async function connect(to: Server, headers: Record<string, string>, actor: Actor): Promise<SessionClient> {
  const Socket = class extends WS { constructor(url: string) { super(url, { headers }); } };
  const c = await connectSession(`ws://127.0.0.1:${(to.address() as AddressInfo).port}/rpc`, actor, Socket as never, 5000);
  open.push(c);
  return c;
}
const page = (person: string, level: AccessLevel = "editor") => {
  const { token } = store.redeem(store.invite({ person, level, by: "test" }).code, "")!;
  return connect(http, { host: "q.example", origin: "https://q.example", cookie: `__Host-qixi_device=${token}`, "x-forwarded-for": "203.0.113.9" }, human(person));
};
const bridge = (id: string) => connect(http, { authorization: `Bearer ${gate.programToken}` }, agent(id));
const left = async (c: SessionClient) => (c.close(), await c.closed);
const row = async (c: SessionClient, id = "blink") => (await c.call("examples.list", { app: "zhinu" })).examples.find((x) => x.id === id)!;

beforeAll(async () => {
  http = await serve(0, { fixtures: FIX }, { gate });
});
afterAll(() => {
  for (const c of open) c.close();
  http.close();
});

it("an agent with no window works in its own person's last cell or in none, never in another's", { timeout: 120_000 }, async () => {
  const mei = await page("Mei");
  await mei.call("examples.add", { id: "blink" });
  await mei.call("cell.open", { id: "my/blink" });
  const first = await bridge("cc1"), owner = first.hello.access!.person;
  expect([first.hello.designId, first.hello.recentDesignId]).toEqual([undefined, undefined]);
  expect(await first.call("state.get", {})).toBeNull();
  expect(await first.call("examples.add", { id: "blink" })).toEqual({ designId: "blink", made: false });
  expect(await first.call("examples.add", { id: "knob-dimmer" })).toEqual({ designId: "knob-dimmer", made: true });
  expect((await mei.call("state.get", {}))!.designId).toBe("blink");

  // The owner worked in a cell of their own, closed the window, and Mei opened hers since: the owner's is put away, and opened again for the agent.
  const own = await page(owner, "owner");
  await own.call("cell.open", { id: "my/knob-dimmer" });
  await left(first);
  await left(own);
  await mei.call("cell.open", { id: "fixture/rc_filter" });
  await mei.call("cell.open", { id: "my/blink" });
  const second = await bridge("cc2");
  expect(second.hello.designId).toBe("knob-dimmer");
  expect((await second.call("state.get", {}))!.designId).toBe("knob-dimmer");
  // It still follows a window the owner opens later.
  const later = await page(owner, "owner");
  await later.call("cell.open", { id: "fixture/rc_filter" });
  expect((await second.call("state.get", {}))!.designId).toBe("fixture/rc_filter");
  await later.call("cell.open", { id: "my/knob-dimmer" });
  await later.call("cell.move", { cell: "knob-dimmer", project: "elsewhere" });
  await left(later);
  await left(second);

  // Moved into another project: found by its id. Deleted: none, and not Mei's.
  const third = await bridge("cc3");
  expect(third.hello.designId).toBe("knob-dimmer");
  await left(third);
  await mei.call("cell.open", { id: "fixture/rc_filter" });
  rmSync(join(KB, "projects/elsewhere/knob-dimmer.cell"), { recursive: true });
  const fourth = await bridge("cc4");
  expect(fourth.hello.designId).toBeUndefined();
  expect(await fourth.call("state.get", {})).toBeNull();
});

it("an agent whose window closed isn't left on another's cell; the same with sign-in outside server mode", { timeout: 60_000 }, async () => {
  const s2 = new AccessStore(), g2 = new Gate({ signIn: true, store: s2 }), wifi = await serve(0, { fixtures: FIX }, { gate: g2 });
  try {
    const port = (wifi.address() as AddressInfo).port;
    const of = (person: string, level: AccessLevel) => ({ cookie: `qixi_device_${port}=${s2.redeem(s2.invite({ person, level, by: "test" }).code, "")!.token}`, origin: `http://127.0.0.1:${port}` });
    const program = (id: string) => connect(wifi, { authorization: `Bearer ${g2.programToken}` }, agent(id));
    const cc = await program("w1"), owner = cc.hello.access!.person;
    const own = await connect(wifi, of(owner, "owner"), human(owner));
    await own.call("cell.open", { id: "fixture/rc_filter" });
    // The owner's own last cell, as before.
    expect((await cc.call("state.get", {}))!.designId).toBe("fixture/rc_filter");
    const annH = of("Ann", "editor"), ann = await connect(wifi, annH, human("Ann"));
    await ann.call("cell.open", { id: "fixture/buses" });
    const Socket = class extends WS { constructor(url: string) { super(url, { headers: annH }); } };
    const hers = await connectSession(`ws://127.0.0.1:${port}/rpc`, agent("w2"), Socket as never, 5000, undefined, { follow: ann.hello.connection });
    open.push(hers);
    const mei = await connect(wifi, of("Mei", "editor"), human("Mei"));
    await mei.call("cell.open", { id: "fixture/reused_sheet" });
    await left(ann);
    await left(own);
    await mei.call("cell.open", { id: "fixture/reused_sheet" });
    expect((await hers.call("state.get", {}))!.designId).toBe("fixture/buses");
    for (const c of [cc, await program("w3")]) expect((await c.call("state.get", {}))!.designId).toBe("fixture/rc_filter");
  } finally {
    wifi.close();
  }
});

it("the owner's agent, there already, keeps the owner's cell when their window closes and somebody else opens one", { timeout: 60_000 }, async () => {
  const s2 = new AccessStore(), g2 = new Gate({ signIn: true, store: s2 }), wifi = await serve(0, { fixtures: FIX }, { gate: g2 });
  try {
    const port = (wifi.address() as AddressInfo).port, program = { authorization: `Bearer ${g2.programToken}` };
    const cc = await connect(wifi, program, agent("o1")), owner = cc.hello.access!.person;
    const by = (code: string) => ({ cookie: `qixi_device_${port}=${s2.redeem(code, "")!.token}`, origin: `http://127.0.0.1:${port}` });
    // Qixi's own window on its own computer.
    const own = await connect(wifi, by(s2.appCode(owner)), human(owner));
    await own.call("cell.open", { id: "fixture/rc_filter" });
    expect((await cc.call("state.get", {}))!.designId).toBe("fixture/rc_filter");
    await left(own);
    const mei = await connect(wifi, by(s2.invite({ person: "Mei", level: "editor", by: "test" }).code), human("Mei"));
    await mei.call("cell.open", { id: "fixture/reused_sheet" });
    expect((await cc.call("state.get", {}))!.designId).toBe("fixture/rc_filter");
  } finally {
    wifi.close();
  }
});

it("a viewer starts on nobody's cell and can look at everybody's; a removed person's copy stays, with no name said", { timeout: 60_000 }, async () => {
  const zoe = await page("Zoe");
  await zoe.call("examples.add", { id: "oled" });
  const vi = await page("Vi", "viewer");
  expect(vi.hello.designId ?? vi.hello.recentDesignId).toBeUndefined();
  expect((await vi.call("cells.list", {})).find((c) => c.id === "oled")!.by).toBe("Zoe");
  await vi.call("cell.open", { id: "my/oled" });
  expect((await vi.call("state.get", {}))!.designId).toBe("oled");
  // Signed out everywhere, she is still one of the people here; removed, as an owner does it, she isn't.
  for (const d of store.list().devices.filter((x) => x.person === "Zoe")) store.removeDevice(d.id);
  expect((await vi.call("cells.list", {})).find((c) => c.id === "oled")!.by).toBe("Zoe");
  expect(store.removePerson("Zoe")).toBe(true);
  expect((await vi.call("cells.list", {})).find((c) => c.id === "oled")!.by).toBeUndefined();
  const ann = await page("Ann");
  expect((await row(ann, "oled")).cell).toBe("oled");
  expect(await ann.call("examples.add", { id: "oled" })).toEqual({ designId: "oled", made: false });
  // Changing a cell that was still only KiCad's files keeps it in a project of the person's own.
  await ann.call("cell.open", { id: "fixture/reused_sheet" });
  await ann.call("dispatch", { commands: { type: "page.add", args: { cell: (await ann.call("state.get", {}))!.project.rootFile } } } as never);
  await expect.poll(async () => (await ann.call("projects.list", {})).find((p) => p.items.includes("reused_sheet")), { timeout: 15_000 }).toMatchObject({ by: "Ann" });
});

it("on one's own computer, without sign-in, all is as before", { timeout: 60_000 }, async () => {
  const mine = await serve(0, { fixtures: FIX });
  try {
    const ben = await connect(mine, {}, human("Ben"));
    await ben.call("cell.open", { id: "my/blink" });
    // Another window is offered the cell opened last, whoever it says it is; an agent works there; what is there is there.
    expect((await connect(mine, {}, human("Someone"))).hello.recentDesignId).toBe("blink");
    const cc = await connect(mine, {}, agent("cc-own"));
    expect(cc.hello.designId).toBe("blink");
    expect(await cc.call("examples.add", { id: "blink" })).toEqual({ designId: "blink", made: false });
    expect((await row(ben)).cell).toBe("blink");
    expect((await ben.call("cells.list", {})).some((c) => c.by)).toBe(false);
    const projects = await ben.call("projects.list", {});
    expect(projects.some((p) => p.by || p.others)).toBe(false);
    expect(projectForNew("my/blink", projects)).toBeUndefined(); // it stands by itself: the next one does too (Qixi Q0577)
    await left(ben);
    expect((await cc.call("state.get", {}))!.designId).toBe("blink");
  } finally {
    mine.close();
  }
  expect(readFileSync(join(KB, "projects/blink.cell/README.md"), "utf8")).toContain("Mei");
});

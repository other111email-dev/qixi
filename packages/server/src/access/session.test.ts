/** Signed-in people on a live session (Q0058): who the server says they are, and what each may call. */
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { hostname, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { type AccessLevel, type Actor, connectSession, type Methods, onCallError, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket as WS } from "ws";
import { serve } from "../index.ts";
import { Gate } from "./gate.ts";
import { GUARDS, METHOD_ACCESS } from "./methods.ts";
import { exportDesign } from "../export.ts";
import { AccessStore } from "./store.ts";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "all";
const REPO = join(import.meta.dirname, "../../../..");

let http: Server, port = 0;
const store = new AccessStore();
const gate = new Gate({ signIn: true, store });
const open: SessionClient[] = [];

/** A socket with headers, as a browser (its cookie) or a program (its token) sends them. */
const socket = (headers: Record<string, string>) =>
  class extends WS {
    constructor(url: string) {
      super(url, { headers });
    }
  } as never;
const url = () => `ws://127.0.0.1:${port}/rpc`;
const device = (person: string, level: AccessLevel) => {
  const { token } = store.redeem(store.invite({ person, level, by: "test" }).code, "")!;
  return { token, id: store.byToken(token)!.device, headers: { cookie: `qixi_device_${port}=${token}`, origin: `http://127.0.0.1:${port}` } };
};
async function join_(headers: Record<string, string>, actor: Actor, follow?: string): Promise<SessionClient> {
  const c = await connectSession(url(), actor, socket(headers), 5000, undefined, follow ? { follow } : undefined);
  open.push(c);
  return c;
}
const human = (id: string): Actor => ({ kind: "human", id });
const agent = (id: string, onBehalfOf?: string): Actor => ({ kind: "agent", id, model: "m", provider: "p", ...(onBehalfOf ? { onBehalfOf } : {}) });
const why = (p: Promise<unknown>) => p.then(() => "", (e: Error) => e.message);

beforeAll(async () => {
  http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") }, { gate });
  port = (http.address() as AddressInfo).port;
});
afterAll(() => {
  for (const c of open) c.close();
  http.close();
});

describe("who is speaking", () => {
  it("a device is its person, whatever hello says", async () => {
    const mei = await join_(device("Mei", "editor").headers, { ...human("Ben") });
    expect(mei.hello.access).toMatchObject({ person: "Mei", level: "editor", via: "device", signIn: true });
    // Their own id, by which the page keeps what is theirs: a name can be given to somebody else later.
    expect(mei.hello.access?.id).toBe(gate.store.personId("Mei"));
    expect(mei.hello.access?.id).toBeTruthy();
    expect(mei.hello.defaultHuman).toBeUndefined();
    const on = (await mei.call("presence.list", {})) as unknown as { actor: Actor }[];
    expect(JSON.stringify(on)).not.toContain('"id":"Ben"');
    // Asking for the engineer's role gives a viewer none.
    const v = await join_(device("Vi", "viewer").headers, { ...human("Vi"), role: "engineer" } as Actor);
    expect(v.hello.role).toBe("technician");
  });

  it("an agent on a device works for that person only", async () => {
    const d = device("Ann", "editor");
    const page = await join_(d.headers, human("Ann"));
    const mine = await join_(d.headers, agent("ann-agent", "Ben"), page.hello.connection);
    expect(mine.hello.access!.person).toBe("Ann");
    // Another person's window, or their agent's name, isn't theirs to use.
    const other = device("Oto", "editor");
    expect(await why(join_(other.headers, agent("oto-agent"), page.hello.connection))).toMatch(/someone else's/);
    expect(await why(join_(other.headers, agent("ann-agent")))).toMatch(/connect with another id/);
    // Nor once hers has gone: under its id, another person's agent has nothing of its to undo.
    const id = (await mine.call("cell.create", { name: "Ann's" } as never)).designId;
    await mine.call("cell.open", { id } as never);
    await mine.call("dispatch", { commands: { type: "page.add", args: { cell: (await mine.call("state.get", {}))!.project.rootFile } } } as never);
    mine.close();
    await mine.closed;
    const later = await join_(other.headers, agent("ann-agent"));
    await later.call("cell.open", { id } as never);
    expect(await later.call("undo", {} as never)).toBeNull();
  });

  it("a program with the token is an agent, never a person", async () => {
    const headers = { authorization: `Bearer ${gate.programToken}` };
    expect(await why(join_(headers, human("Ben")))).toMatch(/as an agent/);
    const bridge = await join_(headers, agent("bridge", "Mei"));
    expect(bridge.hello.access).toMatchObject({ level: "owner", via: "program" });
    expect(bridge.hello.access!.person).not.toBe("Mei");
    // Nor does an agent let anyone in.
    for (const [m, p] of [["access.list", {}], ["access.invite", { person: "X", level: "owner" }], ["access.phone", {}], ["access.setLevel", { person: "Mei", level: "owner" }]] as const) expect(await why(bridge.call(m, p as never)), m).toMatch(/for a person to decide/);
    // The owner's window it follows (the built-in chat's Claude Code): for that owner. Not an editor's.
    const own = await join_(device("Olga", "owner").headers, human("Olga"));
    expect((await join_(headers, agent("cc"), own.hello.connection)).hello.access!.person).toBe("Olga");
    const ed = await join_(device("Edi", "editor").headers, human("Edi"));
    expect(await why(join_(headers, agent("cc2"), ed.hello.connection))).toMatch(/someone else's/);
  });
});

describe("what each may call", () => {
  const all = Object.entries(METHOD_ACCESS) as [keyof Methods, AccessLevel][];
  const REFUSED = /You have the permission Viewer|server admin/;

  it("every method is refused without sign-in: no connection opens at all", async () => {
    const tries = [{}, { origin: `http://127.0.0.1:${port}` }, { cookie: `qixi_device_${port}=${"a".repeat(43)}`, origin: `http://127.0.0.1:${port}` }, { authorization: `Bearer ${"a".repeat(43)}` }];
    for (const headers of tries as Record<string, string>[]) {
      // Not through connectSession: even a client that says nothing first gets no answer to any method.
      const heard = await new Promise<string[]>((resolve) => {
        const got: string[] = [], s = new WS(url(), { headers });
        s.on("open", () => all.forEach(([method], id) => s.send(JSON.stringify({ id, method, params: {} }))));
        s.on("message", (m) => got.push(String(m)));
        s.on("error", () => resolve(got));
        s.on("close", () => resolve(got));
      });
      expect(heard).toEqual([]);
    }
  });

  it("a connection whose device was removed can call nothing, and closes", async () => {
    const d = device("Gone", "owner");
    const s = new WS(url(), { headers: d.headers });
    await new Promise((r) => s.on("open", r));
    const answers = new Map<number, { error?: { message: string } | string }>();
    s.on("message", (m) => {
      const a = JSON.parse(String(m)) as { id?: number };
      if (a.id !== undefined) answers.set(a.id, a as never);
    });
    s.send(JSON.stringify({ id: 1, method: "hello", params: { protocol: "zhinu/v5", actor: human("Gone") } }));
    while (!answers.has(1)) await new Promise((r) => setTimeout(r, 5));
    const closed = new Promise((r) => s.on("close", r));
    store.removeDevice(d.id);
    await closed;
    expect(answers.size).toBe(1);
  });

  it("a viewer and an editor get exactly their methods; the rest is refused before the handler", async () => {
    const viewer = await join_(device("Vic", "viewer").headers, human("Vic"));
    const editor = await join_(device("Eve", "editor").headers, human("Eve"));
    for (const [m, level] of all) {
      if (m === "hello" || m === "access.signOut") continue;
      if (level !== "viewer") expect(await why(viewer.call(m, {} as never)), `viewer ${m}`).toMatch(REFUSED);
      if (level === "owner") expect(await why(editor.call(m, {} as never)), `editor ${m}`).toMatch(REFUSED);
    }
    // Let through: whatever a handler says about empty parameters, it isn't a refusal by level.
    for (const [m, level] of all) {
      if (level !== "viewer" || GUARDS[m] || m === "hello" || m === "access.signOut") continue;
      expect(await why(viewer.call(m, {} as never)), `viewer ${m}`).not.toMatch(REFUSED);
    }
  }, 60_000);

  it("a refusal says so to the page, without codes, and isn't a fault to report; a failure is", async () => {
    const editor = await join_(device("Eli", "editor").headers, human("Eli"));
    const heard: [string, string, boolean][] = [];
    onCallError((...x) => void heard.push(x));
    await why(editor.call("voice.configure", { settings: { engine: "off" } }));
    await why(editor.call("dispatch", { commands: { type: "sim.file.approve", args: {} } } as never));
    await why(editor.call("cell.open", { id: "no/such cell" } as never));
    onCallError(() => undefined);
    expect(heard.map((x) => [x[0], x[2]])).toEqual([["voice.configure", true], ["dispatch", true], ["cell.open", false]]);
    expect(heard[0]![1]).toBe("Only the server admin can do that. You have the permission Editor: you can edit designs and run simulations.");
    expect(heard[1]![1]).toBe("Approving a simulation's script is for the server admin only");
  });

  it("an owner removes somebody, not themselves", async () => {
    const olaf = await join_(device("Olaf", "owner").headers, human("Olaf")), d = device("Rue", "editor");
    const rue = await join_(d.headers, human("Rue"));
    expect(await why(rue.call("access.removePerson", { person: "Olaf" }))).toMatch(REFUSED);
    expect(await why(olaf.call("access.removePerson", { person: "olaf" }))).toMatch(/can't remove yourself/);
    const recent = { zhinu: [{ id: "my/rues", label: "Rue's", at: "2026-12-26T00:00:00.000Z" }] };
    await rue.call("prefs.set", { prefs: { recent, toolbar: true } } as never);
    await olaf.call("access.removePerson", { person: "rue" });
    await rue.closed;
    expect((await olaf.call("access.list", {})).people.map((p) => p.name)).not.toContain("Rue");
    expect(await why(olaf.call("access.removePerson", { person: "Rue" }))).toMatch(/Nobody called Rue/);
    // The next one of that name doesn't start on their cells; harmless settings may stay.
    const next = await join_(device("Rue", "editor").headers, human("Rue")), kept = (await next.call("prefs.get", {})) as { recent?: unknown; toolbar?: boolean };
    expect(kept.recent).toBeUndefined();
    expect(kept.toolbar).toBe(true);
    // Removed in the terminal, by a program of its own, and invited again before this server looked: the same.
    await next.call("prefs.set", { prefs: { recent } } as never);
    expect(new AccessStore().removePerson("Rue")).toBe(true);
    const third = await join_(device("Rue", "editor").headers, human("Rue"));
    expect((await third.call("prefs.get", {}) as { recent?: unknown }).recent).toBeUndefined();
    // Hers now, and nobody drops them again.
    await third.call("prefs.set", { prefs: { recent } } as never);
    await join_(device("Rue", "editor").headers, human("Rue"));
    expect((await third.call("prefs.get", {}) as { recent?: unknown }).recent).toMatchObject({ zhinu: [{ id: "my/rues" }] });
  });

  it("a method nobody listed is the owner's", async () => {
    const editor = await join_(device("Eva", "editor").headers, human("Eva"));
    expect(await why(editor.call("no.such.method" as never, {} as never))).toMatch(/Unknown method/);
  });

  it("an editor edits, a viewer doesn't; both see the change; the owner's events stay with the owner", async () => {
    const editor = await join_(device("Ed", "editor").headers, human("Ed"));
    const viewer = await join_(device("Vera", "viewer").headers, human("Vera"));
    const { cells } = { cells: (await editor.call("cells.list", {})) as { id: string }[] };
    expect(cells.length).toBeGreaterThan(0);
    const made = (await editor.call("cell.create", { name: "Shared one" } as never)) as { id?: string };
    const id = made.id ?? ((await editor.call("state.get", {})) as unknown as { designId: string }).designId;
    await viewer.call("cell.open", { id } as never);
    const heard: string[] = [];
    viewer.on("txn", () => heard.push("txn"));
    viewer.on("sessionMap", () => heard.push("sessionMap"));
    await editor.call("dispatch", { command: { type: "sheet.addText", args: {} } } as never).catch(() => undefined);
    expect(await why(viewer.call("dispatch", { command: { type: "x", args: {} } } as never))).toMatch(REFUSED);
    expect(heard).not.toContain("sessionMap");
    // The server's disk isn't listed to them.
    const files = await viewer.call("files.list", {});
    expect(files.source).toBeUndefined();
    expect((files.kb?.files ?? []).filter((f) => f.path.startsWith("_kb/"))).toEqual([]);
  });

  it("a changed level counts at the next call; removing the device closes the connection", async () => {
    const d = device("Kim", "viewer");
    const kim = await join_(d.headers, human("Kim"));
    expect(await why(kim.call("access.list", {}))).toMatch(REFUSED);
    store.setLevel("Kim", "owner");
    expect((await kim.call("access.list", {})).people.map((p) => p.name)).toContain("Kim");
    for (const person of ["Kim", "KIM", " kim "]) expect(await why(kim.call("access.setLevel", { person, level: "viewer" })), person).toMatch(/your own rights/);
    await kim.call("access.signOut", {});
    await kim.closed;
    expect(store.byDevice(d.id)).toBeUndefined();
  });
});

it("the owner's uncontained Python doesn't hold once an editor can write scripts here (batch 43 rs)", async () => {
  const ben = await join_(device("Ben", "owner").headers, human("Ben"));
  await ben.call("prefs.set", { prefs: { python: { allowUncontained: true } } });
  const kept = (await ben.call("prefs.get", {})).python?.allowUncontained;
  device("Edi", "editor");
  expect(kept).toBe(true);
  expect((await ben.call("python.status", {})).prefs.allowUncontained).toBe(false);
  for (const p of store.list().people) if (p.level === "editor") store.setLevel(p.name, "viewer");
  expect((await ben.call("python.status", {})).prefs.allowUncontained).toBe(true);
});

it("an editor can't write outside the cell or in someone else's name (batch 43 rs)", async () => {
  const eve = await join_(device("Mallory", "editor").headers, human("Mallory"));
  await eve.call("cell.create", { name: "Attack" } as never);
  const p = (await eve.call("state.get", {}))!.project, parent = p.rootFile;
  const out = mkdtempSync(join(tmpdir(), "zhinu-out-"));
  const dispatch = (type: string, args: unknown) => why(eve.call("dispatch", { commands: { type, args } } as never));
  // An export writes each sheet by its file name.
  for (const file of [`${"../".repeat(12)}${out.slice(1)}/x.kicad_sch`, `${out}/x.kicad_sch`, "../x.kicad_sch", "a//x.kicad_sch", "a\\..\\x.kicad_sch"]) {
    expect(await dispatch("sheet.add", { parent, name: "s", file, at: { x: 0, y: 0 } }), file).toMatch(/can't be a sheet file/);
    expect(await dispatch("page.add", { cell: parent, file }), file).toMatch(/can't be a sheet file/);
  }
  // A name that came with a project, further out than beside its folder: nothing is written.
  const p2 = structuredClone(p);
  p2.sheets["../../far.kicad_sch"] = { ...p2.sheets[parent]!, file: "../../far.kicad_sch" };
  expect(() => exportDesign(p2, join(out, "a"))).toThrow(/lies outside/);
  rmSync(join(out, "a"), { recursive: true });
  expect(await dispatch("sheet.add", { parent, name: "s", file: "power/x.kicad_sch", at: { x: 0, y: 0 } })).toBe("");
  // A unit's serial isn't a path.
  expect(await why(eve.call("knowledge.record", { kind: "note-x", level: "unit", unit: `${"../".repeat(12)}${out.slice(1)}`, about: [], text: "x" } as never))).not.toBe("");
  expect(readdirSync(out)).toEqual([]);
  // A verdict is by whoever makes it.
  expect(await dispatch("knowledge.faultNote", { row: "R1.open", check: { basis: "b", verification: { level: "verified", by: "Ben" } } })).toBe("");
  expect(await dispatch("knowledge.node.add", { kind: "observation", text: "x", fields: { provenance: { by: "Ben" } } })).toMatch(/can't set provenance/);
  const nodes = JSON.stringify((await eve.call("state.get", {}))!.project.knowledgeNodes);
  expect(nodes).toContain(`"by":"Mallory"`);
  expect(nodes).not.toContain("Ben");
});

it("a viewer may prepare a problem report, cleaned of the names they may see, without confirming others; only the owner asks GitHub (batch 43 a3, a4)", async () => {
  device("Zebulon", "editor"); // invited, not connected
  const v = await join_(device("Vera", "viewer").headers, human("Vera"));
  const r = await v.call("about.report", { error: { text: "Vera and Zebulon can't open it", during: "cell.open" } });
  // Zebulon isn't on Vera's cell: taking the name out would tell her that this Qixi knows it. The computer's names likewise.
  expect(r.error).toBe("cell.open: [person] and Zebulon can't open it");
  const account = userInfo().username;
  expect((await v.call("about.report", { error: { text: `is it ${account} on ${hostname()}?` } })).error).not.toContain("[person]");
  expect(await why(v.call("about.newer", {}))).toMatch(/server admin/);
});

describe("accounts people sign in with (Q0106)", () => {
  it("one sees and ends one's own; an owner everybody's; an agent nobody's", async () => {
    const linked = (person: string, level: AccessLevel, sub: string) => {
      const { token } = store.redeem(store.invite({ person, level, by: "test" }).code, "", { service: "github", sub, name: `hub-${sub}` })!;
      return { cookie: `qixi_device_${port}=${token}`, origin: `http://127.0.0.1:${port}` };
    };
    const una = await join_(linked("Una", "viewer", "1"), human("Una")), udo = await join_(linked("Udo", "editor", "2"), human("Udo")), own = await join_(device("Olga", "owner").headers, human("Olga"));
    const mine = (await una.call("access.me", {})).accounts!;
    expect(mine).toMatchObject([{ person: "Una", service: "github", name: "hub-1" }]);
    expect(JSON.stringify(una.hello)).not.toContain("hub-1");
    // The service's number for the account stays on the server.
    expect(Object.keys(mine[0]!).sort()).toEqual(["at", "id", "name", "person", "service"]);
    const udos = (await udo.call("access.me", {})).accounts![0]!.id;
    expect(await why(una.call("access.unlink", { id: udos }))).toMatch(/Only the server admin/);
    expect(await why(una.call("access.unlink", { id: "x" }))).toMatch(/isn't used here/);
    const bot = await join_({ authorization: `Bearer ${gate.programToken}` }, agent("bot"));
    expect(await why(bot.call("access.unlink", { id: udos }))).toMatch(/for a person to decide/);
    expect((await bot.call("access.me", {})).accounts).toBeUndefined();
    // Her own: ended, and she stays signed in here.
    await una.call("access.unlink", { id: mine[0]!.id });
    expect((await una.call("access.me", {})).accounts).toBeUndefined();
    // By the owner: the browser it signed in is out at once.
    expect((await own.call("access.list", {})).accounts!.map((a) => a.person)).toEqual(["Udo"]);
    await own.call("access.unlink", { id: udos });
    await udo.closed;
    expect((await own.call("access.list", {})).accounts).toBeUndefined();
    // Out everywhere: an owner's to do, for somebody else, and the open connection ends.
    const ute = await join_(linked("Ute", "editor", "3"), human("Ute"));
    expect(await why(una.call("access.signOutPerson", { person: "Ute" }))).toMatch(/server admin/);
    expect(await why(bot.call("access.signOutPerson", { person: "Ute" }))).not.toBe("");
    expect(await why(own.call("access.signOutPerson", { person: "olga" }))).toMatch(/can't sign yourself out/);
    expect(await why(own.call("access.signOutPerson", { person: "Nobody" }))).toMatch(/Nobody called/);
    await own.call("access.signOutPerson", { person: "Ute" });
    await ute.closed;
    const l = await own.call("access.list", {});
    expect([l.accounts, l.devices.some((d) => d.person === "Ute"), l.people.some((p) => p.name === "Ute")]).toEqual([undefined, false, true]);
  });
});

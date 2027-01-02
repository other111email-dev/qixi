/** Rooms linked with Discord (Q0340) on a server with several knowledge bases: the bridge in the front, the rooms in processes of their own, a stand-in Discord. */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectSession, type SessionClient } from "@zhinu/core";
import { AccessStore } from "@zhinu/server/access";
import type { KbMember } from "@zhinu/server/behind-front";
import { startDiscord } from "@zhinu/server/discord";
import { Gate } from "@zhinu/server/gate";
import { DEFAULT_LIMITS, type ServerMode } from "@zhinu/server/server-mode";
import { afterAll, beforeAll, expect, it } from "vitest";
import { STAND_IN_APP, STAND_IN_TOKEN, type StandInDiscord, standInDiscord } from "../../../../packages/server/src/discord/stand-in-discord.ts";
import { saidOk } from "../../../../packages/server/src/safety/says-ok.fixture.ts";
import { REPO } from "../built-files.ts";
import { type Front, peopleIn, startFront } from "./front.ts";
import { type KbEntry, KbList } from "./kbs.ts";
import { type KbProcess, startProcess } from "./spawn.ts";

const NAME = "qixi.example.com", ORIGIN = `https://${NAME}`, server: ServerMode = { origin: ORIGIN, host: NAME, limits: DEFAULT_LIMITS, rulesLater: true };
const top = mkdtempSync(join(tmpdir(), "qixi-discord-")), o = { config: join(top, "config"), shared: join(top, "kb"), dir: join(top, "kbs") };
const dist = { zhinu: join(top, "dist-z"), niulang: join(top, "dist-n") }, tokenFile = join(top, "token"), log: string[] = [];
const belongs: Record<string, KbMember[]> = {}, id: Record<string, string> = {}, cookie: Record<string, string> = {};
let d: StandInDiscord, f: Front, kbs: KbList, bao: KbEntry;

beforeAll(async () => {
  d = await standInDiscord();
  writeFileSync(tokenFile, `${STAND_IN_TOKEN}\n`, { mode: 0o600 });
  for (const p of [o.config, o.dir, join(top, "home"), dist.zhinu, dist.niulang]) mkdirSync(p, { recursive: true });
  for (const p of Object.values(dist)) writeFileSync(join(p, "index.html"), "<title>x</title>");
  cpSync(join(REPO, "fixtures/cards/kb"), o.shared, { recursive: true });
  const discordEnv = { DISCORD_BOT_TOKEN_FILE: tokenFile, DISCORD_APP_ID: STAND_IN_APP, QIXI_DISCORD_STAND_IN: d.base };
  const env = { ...process.env, ...discordEnv, QIXI_NODE: "source", QIXI_SERVER: "1", QIXI_PUBLIC_URL: ORIGIN, QIXI_SIGN_IN: "1", ZHINU_CACHE_DIR: join(top, "cache"), HOME: join(top, "home"), ZHINU_KB: o.shared, ZHINU_CONFIG_DIR: o.config, QIXI_DIST_ZHINU: dist.zhinu, QIXI_DIST_NIULANG: dist.niulang };
  const store = new AccessStore(o.config);
  for (const [person, level] of [["Mei", "owner"], ["Bao", "editor"], ["Lan", "editor"]] as const) {
    cookie[person] = `__Host-qixi_device=${store.redeem(store.invite({ person, level, by: "test" }).code, "test")!.token}`;
    id[person] = store.personId(person)!;
  }
  kbs = new KbList(o);
  bao = kbs.add({ name: "Bao's", by: id["Bao"]! });
  belongs["shared"] = [{ id: id["Mei"]!, level: "owner" }, { id: id["Bao"]!, level: "editor" }];
  belongs[bao.id] = [{ id: id["Bao"]!, level: "editor", keeps: true }, { id: id["Lan"]!, level: "editor" }];
  const who = (kb: KbEntry) => belongs[kb.id] ?? [], gate = new Gate({ server, store: new AccessStore(o.config) });
  saidOk(gate);
  const discord = startDiscord({ dir: o.config, origin: ORIGIN, several: true, env: discordEnv, log: (l) => void log.push(l), faster: 20 });
  f = await startFront({ server, who, kbs, dist, port: 0, sleepMs: 60_000, max: 10, lookMs: 100_000, log: (l) => void log.push(l), gate, discord, start: startProcess({ program: join(REPO, "apps/qixi/src/main.ts"), people: (kb) => peopleIn(gate, kb, who(kb)), env }) });
}, 120_000);
afterAll(async () => {
  await f?.close();
  await d?.close();
  rmSync(top, { recursive: true, force: true });
});
const WS = createRequire(join(REPO, "packages/server/package.json"))("ws") as new (url: string, o: object) => object;
const page = (kb: string, person: string): Promise<SessionClient> => {
  const headers = { host: NAME, "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https", origin: ORIGIN, cookie: cookie[person]! };
  const Socket = class extends WS { constructor(url: string) { super(url, { headers }); } } as never;
  return connectSession(`ws://127.0.0.1:${f.port}/k/${kb}/rpc`, { kind: "human", id: person }, Socket, 60_000);
};
const proc = (kb: string) => f.processes.awake().find((a) => a.kb.id === kb)!.running as KbProcess;
const said = async (c: SessionClient, room: string) => (await c.call("rooms.read", { room, limit: 100 })).messages.filter((m) => !m.note);

it("both ways through the front; the process never has the token; what came while it slept is there when it wakes; a deleted one ends its link", async () => {
  let b = await page(bao.id, "Bao");
  const m = await page("shared", "Mei"), kai = d.user("Kai"), g = d.guild("Robotics Club"), c = d.channel(g, "motor");
  // Whether the server is connected is its owner's to see, in the shared one.
  await expect.poll(async () => (await m.call("rooms.discord.state", {})).state).toBe("on");
  await expect(b.call("rooms.discord.state", {})).rejects.toThrow("server admin");
  await expect((await page("shared", "Bao")).call("rooms.discord.state", {})).rejects.toThrow();

  // Somebody else started it: whoever owns the knowledge base may link it.
  const lan = await page(bao.id, "Lan"), { id: room } = await lan.call("rooms.start", { title: "Motor board" });
  lan.close();
  const { code } = await b.call("rooms.discord.code", { room });
  expect(await d.type(c, kai, "link", { code })).toBe("Linked with the Qixi room “Motor board”.");
  const big = Buffer.alloc(1_900_000, "0123456789\n");
  await b.call("rooms.write", { room, text: "from Qixi", files: [{ name: "log.txt", data: big.toString("base64") }] });
  await expect.poll(() => d.messages(c).at(-1)!.files?.[0]?.bytes.equals(big), { timeout: 10_000 }).toBe(true);
  d.write(c, kai, "from Discord", { files: [{ name: "back.txt", bytes: big }] });
  await expect.poll(async () => (await said(b, room)).map((x) => [x.by, x.text, x.discord, x.files?.[0]?.size]), { timeout: 10_000 }).toEqual([["Bao", "from Qixi", undefined, big.length], ["Kai", "from Discord", true, big.length]]);
  expect((await b.call("rooms.list", {})).rooms.find((r) => r.id === room)).toMatchObject({ discord: { server: "Robotics Club", channel: "motor" }, mayLink: true });

  const env = process.platform === "linux" ? readFileSync(`/proc/${proc(bao.id).pid}/environ`, "utf8") : "";
  expect(env).not.toMatch(/DISCORD|made-up-token/);
  expect(log.join("\n")).not.toMatch(/made-up/);

  // Over the line too (Q0460): an agent that is opened there has its role, and a mention of it is a call.
  await b.call("rooms.mine", { fromDiscord: "itself" });
  await expect.poll(() => d.roles(g).map((r) => r.name)).toEqual(["Bao's agent"]);
  d.write(c, kai, `<@&${d.roles(g)[0]!.id}> look`);
  await expect.poll(async () => (await said(b, room)).at(-1)).toMatchObject({ text: "@Bao's agent look", calls: [{ name: "Bao", agent: true }] });

  // It sleeps: nobody wakes it from Discord.
  b.close();
  await f.processes.end(bao.id);
  d.write(c, kai, "while it slept");
  await new Promise((ok) => setTimeout(ok, 300));
  expect(f.processes.awake().map((a) => a.kb.id)).toEqual(["shared"]);
  b = await page(bao.id, "Bao");
  await expect.poll(async () => (await said(b, room)).at(-1)!.text, { timeout: 10_000 }).toBe("while it slept");
  expect((await said(b, room)).length).toBe(4);
  expect(d.roles(g).map((r) => r.name)).toEqual(["Bao's agent"]);

  b.close();
  await f.processes.end(bao.id);
  kbs.change(bao.id, (k) => void (k.deleted = { at: new Date().toISOString(), by: id["Bao"]! }));
  await f.look();
  await expect.poll(() => d.hooks().length).toBe(0);
  await expect.poll(() => d.roles(g)).toEqual([]);
  expect(d.messages(c).at(-1)!.content).toContain("The room was deleted in Qixi");
}, 120_000);

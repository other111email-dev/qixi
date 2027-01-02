/** Rules, OKs, reports and blocks (Q0420) on a server with several knowledge bases: the front keeps them, and a real process hears at once what it needs. */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { askedOf, connectSession, type ReportList, RULES_VERSION, type SafetyMine, type SessionClient } from "@zhinu/core";
import { AccessStore } from "@zhinu/server/access";
import type { KbMember } from "@zhinu/server/behind-front";
import { Gate } from "@zhinu/server/gate";
import { DEFAULT_LIMITS, type ServerMode } from "@zhinu/server/server-mode";
import { afterAll, beforeAll, expect, it } from "vitest";
import { REPO } from "../built-files.ts";
import { type Front, peopleIn, startFront } from "./front.ts";
import { type KbEntry, KbList } from "./kbs.ts";
import { startProcess } from "./spawn.ts";

const NAME = "qixi.example.com", ORIGIN = `https://${NAME}`, server: ServerMode = { origin: ORIGIN, host: NAME, limits: DEFAULT_LIMITS };
const top = mkdtempSync(join(tmpdir(), "qixi-safety-")), o = { config: join(top, "config"), shared: join(top, "kb"), dir: join(top, "kbs") }, dist = { zhinu: join(top, "dist-z"), niulang: join(top, "dist-n") };
const belongs: Record<string, KbMember[]> = {}, cookie: Record<string, string> = {}, id: Record<string, string> = {};
let f: Front, bao: KbEntry, gate: Gate;

beforeAll(async () => {
  for (const d of [o.config, o.dir, join(top, "home")]) mkdirSync(d, { recursive: true });
  for (const d of Object.values(dist)) (mkdirSync(d, { recursive: true }), writeFileSync(join(d, "index.html"), "<title>x</title>"));
  cpSync(join(REPO, "fixtures/cards/kb"), o.shared, { recursive: true });
  const env = { ...process.env, QIXI_NODE: "source", QIXI_SERVER: "1", QIXI_PUBLIC_URL: ORIGIN, QIXI_SIGN_IN: "1", ZHINU_CACHE_DIR: join(top, "cache"), HOME: join(top, "home"), ZHINU_KB: o.shared, ZHINU_CONFIG_DIR: o.config, QIXI_DIST_ZHINU: dist.zhinu, QIXI_DIST_NIULANG: dist.niulang };
  const store = new AccessStore(o.config);
  for (const [person, level] of [["Mei", "owner"], ["Bao", "editor"], ["Lan", "editor"]] as const) {
    cookie[person] = `__Host-qixi_device=${store.redeem(store.invite({ person, level, by: "test" }).code, "test")!.token}`;
    id[person] = store.personId(person)!;
  }
  const kbs = new KbList(o);
  bao = kbs.add({ name: "Bao's secret plan", by: id["Bao"]!, own: true } as never);
  belongs["shared"] = [{ id: id["Mei"]!, level: "owner" }];
  belongs[bao.id] = [{ id: id["Bao"]!, level: "editor", keeps: true }, { id: id["Lan"]!, level: "editor" }];
  const who = (kb: KbEntry) => belongs[kb.id] ?? [];
  gate = new Gate({ server, store: new AccessStore(o.config) });
  f = await startFront({ server, who, kbs, dist, port: 0, sleepMs: 60_000, max: 10, lookMs: 100_000, log: () => undefined, gate, start: startProcess({ program: join(REPO, "apps/qixi/src/main.ts"), people: (kb) => peopleIn(gate, kb, who(kb)), env }) });
}, 120_000);
afterAll(async () => {
  await f?.close();
  rmSync(top, { recursive: true, force: true });
});

const PROXY = { host: NAME, "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https", origin: ORIGIN };
const WS = createRequire(join(REPO, "packages/server/package.json"))("ws") as new (url: string, o: object) => object;
const page = (kb: string, person: string): Promise<SessionClient> => connectSession(`ws://127.0.0.1:${f.port}/k/${kb}/rpc`, { kind: "human", id: person }, class extends WS { constructor(url: string) { super(url, { headers: { ...PROXY, cookie: cookie[person]! } }); } } as never, 60_000);
/** What the page asks of the front. */
const front = <T>(person: string, kb: string, method: string, params: object = {}): Promise<T> => new Promise((ok, no) => {
  const r = request({ host: "127.0.0.1", port: f.port, path: "/api/access", method: "POST", headers: { ...PROXY, cookie: cookie[person]!, "content-type": "application/json" }, agent: false }, (res) => {
    let b = "";
    res.on("data", (d) => (b += d)).on("end", () => { const a = JSON.parse(b) as { result?: T; error?: string }; "error" in a && a.error ? no(new Error(a.error)) : ok(a.result as T); });
  });
  r.on("error", no).end(JSON.stringify({ method, params, kb }));
});
const why = (p: Promise<unknown>) => p.then(() => "", (e: Error) => e.message);

it("an OK counts at once; a report reaches the admin of the server, who isn't in that knowledge base and sees nothing else of it", async () => {
  const b = await page(bao.id, "Bao"), l = await page(bao.id, "Lan");
  expect(askedOf(await b.call("rooms.start", { title: "Motor" }).then(() => undefined, (e: Error) => e))).toEqual({ rules: RULES_VERSION });
  // Never of the process itself, which may not be trusted.
  expect(await why(b.call("safety.rules", { version: RULES_VERSION }))).not.toBe("");
  for (const p of ["Bao", "Lan"]) await front(p, bao.id, "safety.rules", { version: RULES_VERSION });
  const { id: room } = await b.call("rooms.start", { title: "Motor" });
  const m = await b.call("rooms.write", { room, text: "nasty", files: [{ name: "a.txt", data: Buffer.from("x".repeat(1_900_000)).toString("base64") }] });
  await b.call("rooms.write", { room, text: "something private" });
  const about = { message: { room, id: m.id } };
  expect(await front("Lan", bao.id, "report.preview", { about })).toMatchObject({ admins: 1, message: { by: "Bao", files: ["a.txt"], title: "Motor" } });
  expect(JSON.stringify(await front("Lan", bao.id, "report.preview", { about }))).not.toContain("secret plan"); // nor does the form say that it goes along
  expect(await why(front("Mei", bao.id, "report.preview", { about }))).toMatch(/aren't in that knowledge base/);
  await front("Lan", bao.id, "report.send", { about, reason: "harassment" });
  const { reports } = await front<ReportList>("Mei", "shared", "report.list");
  expect(reports).toMatchObject([{ by: "Lan", about: { by: "Bao", text: "nasty", title: "Motor", files: [{ name: "a.txt", size: 1_900_000, kept: true }] } }]);
  expect(JSON.stringify(reports)).not.toMatch(/something private|secret plan/); // one's own knowledge base isn't named to the admin (Q0141)
  expect(await why(front("Lan", bao.id, "report.list"))).toMatch(/server admin/);
  await front("Mei", "shared", "report.remove", { id: reports[0]!.id });
  expect((await l.call("rooms.read", { room })).messages.map((x) => [!!x.removed, x.text])).toEqual([[true, ""], [false, "something private"]]);

  // A block counts in the process at once, and what is asked of the front goes by it too.
  expect((await front<SafetyMine>("Lan", bao.id, "safety.block", { message: { room, id: m.id } }).catch((e: Error) => e)) instanceof Error).toBe(true); // taken back: nothing there to block by
  await front("Lan", bao.id, "safety.block", { person: "Bao" });
  expect((await l.call("rooms.read", { room })).messages.at(-1)).toMatchObject({ blocked: true, text: "something private" });
  expect((await b.call("rooms.read", { room })).messages.at(-1)!.blocked).toBeUndefined();
  expect(gate.safety.blocked({ name: "", id: id["Lan"]! }, { person: id["Bao"]! })).toBe(true);
  // The knowledge base's own folder has none of it.
  expect(readFileSync(join(o.config, "safety.json"), "utf8")).toContain(id["Bao"]!);
  for (const c of [b, l]) c.close();
}, 60_000);

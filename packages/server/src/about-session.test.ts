/** About's buttons through the session (batch 43 a3, a4), with a stand-in for GitHub on this machine: no network. */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { hostname, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { type Actor, BUG_FORM, bugFormUrl, connectSession, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { aboutHandlers, QIXI_REPO } from "./about-session.ts";
import { serve } from "./index.ts";

const tmp = mkdtempSync(join(tmpdir(), "zhinu-about-session-"));
process.env.ZHINU_KB = join(tmp, "Jo's Work, 2026");
process.env.ZHINU_CONFIG_DIR = join(tmp, "cfg");
process.env.ZHINU_CACHE_DIR = join(tmp, "cache");
const REPO = join(import.meta.dirname, "../../..");
const jo: Actor = { kind: "human", id: "Jo Tester" };
const agent: Actor = { kind: "agent", id: "a", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Jo Tester" };

const names = () => ({ designs: [], people: [] }), owner = () => true;

let url = "";
let app: Server, github: Server;
const asked: string[] = [];
const open: SessionClient[] = [];
const connect = async (a: Actor) => {
  const c = await connectSession(url, a, WebSocket as never);
  open.push(c);
  return c;
};
beforeAll(async () => {
  github = createServer((req, res) => {
    asked.push(`${req.method} ${req.url}`);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify([{ tag_name: "v0.9.0-beta.1", draft: false, prerelease: true, published_at: "2027-01-05T00:00:00Z" }]));
  });
  await new Promise<void>((ok) => github.listen(0, "127.0.0.1", ok));
  process.env.QIXI_GITHUB_API = `http://127.0.0.1:${(github.address() as AddressInfo).port}`;
  app = (await serve(0, { fixtures: join(REPO, "fixtures/kicad") })) as Server;
  url = `ws://127.0.0.1:${(app.address() as AddressInfo).port}/rpc`;
});
afterAll(() => {
  for (const c of open) c.close();
  app?.close();
  github?.close();
  delete process.env.QIXI_GITHUB_API;
  rmSync(tmp, { recursive: true, force: true });
});

it("about.newer asks GitHub once per click and never by itself; an agent can't", async () => {
  const c = await connect(jo);
  const bot = await connect(agent);
  await expect(bot.call("about.newer", {})).rejects.toThrow(/Only a person's click/);
  expect(asked).toEqual([]); // nothing asked by starting, connecting or an agent
  const r = await c.call("about.newer", {});
  expect(r).toMatchObject({ newest: "0.9.0-beta.1", page: `${QIXI_REPO}/releases/tag/v0.9.0-beta.1` });
  expect(asked).toEqual(["GET /repos/other111email-dev/qixi/releases?per_page=100"]);
});

it("about.newer compares with this copy's version, and says so when GitHub can't be reached", async () => {
  const h = aboutHandlers({ names, owner, version: () => "0.2.0-beta.1" });
  expect(await h["about.newer"]({}, { actor: jo })).toMatchObject({ state: "newer", current: "0.2.0-beta.1", newest: "0.9.0-beta.1" });
  const off = aboutHandlers({ names, owner, version: () => "0.2.0-beta.1", fetch: async () => { throw new TypeError("fetch failed"); } });
  expect(await off["about.newer"]({}, { actor: jo })).toMatchObject({ state: "offline", page: `${QIXI_REPO}/releases` });
});

it("about.report cleans the last error of paths, cell names and the person's name, and sends nothing", async () => {
  const c = await connect(jo);
  await c.call("cell.create", { name: "Moonshot Preamp" });
  const home = userInfo().username;
  const n = asked.length;
  const r = await c.call("about.report", {
    error: {
      text: `Couldn't save moonshot-preamp for Jo Tester: EACCES: permission denied, open ${process.env.ZHINU_KB}/projects/Moonshot Preamp/views/schematic/x.jsonl\n    at save (${tmp}/packages/server/src/session.ts:12:3)\nthe Moonshot Preamp by jo on ${hostname()} (${home})`,
      during: "cell.export",
    },
  });
  expect(r.error).toBe("cell.export: Couldn't save [name] for [person]: EACCES: permission denied, open [path]\n  at save (session.ts:12:3)\nthe [name] by jo on [person] ([person])");
  for (const s of ["oonshot", "Tester", tmp, "2026", hostname(), home]) expect(r.error).not.toContain(s);
  // The public copy has its release notes at the top, the internal repository doesn't (release/overlay/).
  const notes = join(REPO, "RELEASE-NOTES.md");
  const release = existsSync(notes) ? /^## ([0-9]\S*)/m.exec(readFileSync(notes, "utf8"))![1]! : undefined;
  expect(r).toMatchObject({ version: release ?? "from source, no release version", repo: QIXI_REPO });
  expect(r.system).toMatch(/^\S+.* \(.+\), \S/);
  // A library's title counts as a name too.
  await c.call("libraries.create", { name: "house", title: "Moonbase Parts" });
  expect((await c.call("about.report", { error: { text: "No part in Moonbase Parts" } })).error).toBe("No part in [name]");
  // Without an error there is none; a method name that isn't one is dropped.
  expect((await c.call("about.report", {})).error).toBe("");
  expect((await c.call("about.report", { error: { text: "Failed", during: "/home/x y" } })).error).toBe("Failed");
  expect(asked.length).toBe(n); // nothing went to GitHub
  const bot = await connect(agent);
  await expect(bot.call("about.report", {})).rejects.toThrow(/Only a person reports/);
});

it("GitHub's bug form has the fields and the choices the report fills in", () => {
  const form = readFileSync(join(REPO, ".github/ISSUE_TEMPLATE", BUG_FORM.template), "utf8");
  const ids = [...form.matchAll(/^    id: (\w+)$/gm)].map((m) => m[1]);
  for (const id of new URL(bugFormUrl({ repo: QIXI_REPO, app: "zhinu", system: "s", version: "v", error: "e" }).url).searchParams.keys()) if (id !== "template") expect(ids).toContain(id);
  for (const choice of Object.values(BUG_FORM.app)) expect(form).toContain(`        - ${choice}\n`);
});

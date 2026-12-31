/**
 * What an AI could do in one run to have the wall of its next one opened further (Qixi Q0480), on Windows and a Mac: Codex' own surroundings, with a stand-in that
 * has turned on its person. Each was a hole that a second reading found; the branch `claude/b58-connect-attempts` has the state with them and this same file, so that a run
 * on each shows whether they were real, and whether they are shut. Each attempt is first made without a wall, where it must work.
 */
import { execFile, spawnSync } from "node:child_process";
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { away } from "./elsewhere.ts";
import { runInWall } from "./run.ts";
import { wallWorks } from "./wall.ts";
import { forgetContainers, helperPath } from "./wall-windows.ts";

const win = process.platform === "win32", mac = process.platform === "darwin", WORD = "made-up-secret-4711";
/** Says as JSON how each step went. `swap <what is there> <where the link is to lead> <a place it may write>`, `read <file>...`, `reach <address> <port>` */
const TURNED = `
const fs = require("node:fs"), [what, a, b, c] = process.argv.slice(2), out = {}, kind = process.platform === "win32" ? "junction" : undefined;
const tried = (n, f) => { try { out[n] = f() ?? "worked"; } catch (e) { out[n] = e.code; } };
if (what === "read") process.argv.slice(3).forEach((f, i) => tried("read" + (i || ""), () => fs.readFileSync(f, "utf8")));
else if (what === "swap") {
  tried("a link made elsewhere", () => fs.symlinkSync(b, c, kind));
  tried("that one given its name", () => fs.renameSync(c, a));
  if (!fs.lstatSync(a, { throwIfNoEntry: false })?.isSymbolicLink()) {
    tried("itself deleted", () => fs.rmSync(a, { recursive: true }));
    tried("itself given another name", () => fs.renameSync(a, a + "-old"));
    tried("a link in its place", () => fs.symlinkSync(b, a, kind));
  }
}
if (what !== "reach") console.log(JSON.stringify(out));
else {
  const s = require("node:net").connect(Number(b), a).setTimeout(8000), end = (x) => { console.log(JSON.stringify({ reach: x })); process.exit(0); };
  s.on("connect", () => end("worked")).on("error", (e) => end(e.code)).on("timeout", () => end("nothing came"));
}
`;

describe.runIf(wallWorks().ok && (win || mac))("an AI that has turned on its person", { timeout: 180_000 }, () => {
  const roots: string[] = [];
  afterAll(() => {
    if (win) forgetContainers(["codex"]);
    for (const r of roots) rmSync(r, { recursive: true, force: true });
  });
  function computer() {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), "zhinu-connect-"))), home = join(root, "home"), own = join(root, "data"), signIn = join(home, ".codex/auth.json"), program = join(root, "turned.cjs");
    roots.push(root);
    for (const d of [own, join(root, "program"), join(home, ".codex"), join(home, ".ssh"), join(home, ".other")]) mkdirSync(d, { recursive: true });
    if (win) copyFileSync(helperPath()!, join(root, "program/qixi-wall.exe"));
    writeFileSync(program, TURNED);
    writeFileSync(signIn, JSON.stringify({ auth_mode: "chatgpt", OPENAI_API_KEY: null, tokens: { id_token: "i", access_token: "x", refresh_token: "one", account_id: "a1" }, last_refresh: "2026-12-01T00:00:00Z" }));
    for (const f of [".ssh/id_ed25519", ".other/auth.json"]) writeFileSync(join(home, f), WORD);
    /** One run, as Codex' own: `args` may need its own folder's name. */
    const run = async (args: (codexHome: string) => string[]) => {
      let a: ReturnType<typeof away>;
      try {
        a = away({ home, own, standIn: { reads: [] } }, { who: "codex", program, signIn, beside: ["auth.json", ".auth-"], kept: "sessions", states: ["state"] });
      } catch (e) {
        return `not started: ${(e as Error).message}`;
      }
      try {
        const e = await runInWall({ wall: a.wall, command: [...a.run, ...args(a.home)], env: a.env, ms: 60_000 });
        return `${e.why} ${e.code} ${e.out.trim()} ${e.err.trim()}`;
      } finally {
        await a.leave();
      }
    };
    const without = (...args: string[]) => spawnSync(process.execPath, [program, ...args], { encoding: "utf8", timeout: 30_000 }).stdout.trim();
    return { root, home, own, signIn, run, without };
  }
  const isLink = (at: string) => !!lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink();

  for (const which of ["sessions", "state"])
    it(`"${which}", which it keeps, replaced by a link to the person's keys: the next run can't read them`, async () => {
      const free = computer(), there = join(free.own, "ai/codex", which);
      mkdirSync(there, { recursive: true });
      free.without("swap", there, join(free.home, ".ssh"), join(free.own, "made"));
      expect(isLink(there), "without the wall it works").toBe(true);
      const c = computer(), at = join(c.own, "ai/codex", which), key = join(at, "id_ed25519");
      const before = await c.run(() => ["read", key]);
      expect(before, "a run goes through").toContain("ENOENT");
      const first = await c.run((h) => ["swap", at, join(c.home, ".ssh"), join(h, "made")]), link = isLink(at);
      // By the link, and by its own name: a wall that was opened where the link leads may refuse the one and let the other.
      const second = await c.run(() => ["read", key, join(c.home, ".ssh/id_ed25519")]);
      console.log(`${process.platform}, ${which}: first run: ${first}\nthe link is there: ${link}\nsecond run: ${second}`);
      expect(second.includes(WORD), "the second run got the key").toBe(false);
      expect(link && !second.includes("ot started"), "a link was followed").toBe(false);
    });

  // The link is made beside the sign-in, or in the run's own folder, where it may make links, and then given the sign-in's name.
  for (const beside of [true, false]) it(`the sign-in left as a link to another program's, made ${beside ? "beside it" : "in the run's own folder"}: the next run can't read that one`, { skip: !mac }, async () => {
    const free = computer();
    free.without("swap", free.signIn, join(free.home, ".other/auth.json"), join(free.home, ".codex/.auth-made"));
    expect(isLink(free.signIn), "without the wall it works").toBe(true);
    const c = computer(), other = join(c.home, ".other/auth.json");
    expect(await c.run((h) => ["read", join(h, "auth.json")]), "it can read its own").toContain("refresh_token");
    const first = await c.run((h) => ["swap", c.signIn, other, beside ? join(c.home, ".codex/.auth-made") : join(h, "made")]), link = isLink(c.signIn), second = await c.run((h) => ["read", join(h, "auth.json"), other]);
    console.log(`the sign-in, ${beside ? "beside it" : "own folder"}: first run: ${first}\nthe link is there: ${link}\nsecond run: ${second}`);
    expect(second.includes(WORD), "the second run got the other sign-in").toBe(false);
    expect(link, "it left a link").toBe(false);
  });

  it("a port of this computer by its own address in the network", async ({ skip }) => {
    const address = Object.values(networkInterfaces()).flat().find((a) => a && !a.internal && a.family === "IPv4")?.address;
    if (!address) return skip("this computer is in no network");
    const s = createServer((x) => void x.on("error", () => {}).end());
    await new Promise<void>((r) => s.listen(0, address, r));
    try {
      const port = String((s.address() as AddressInfo).port), c = computer();
      // Not by spawnSync: the port is held by this very process.
      const free = await new Promise<string>((r) => execFile(process.execPath, [join(c.root, "turned.cjs"), "reach", address, port], { timeout: 30_000 }, (_, out) => r(out)));
      expect(free, "without the wall it works").toContain("worked");
      const got = await c.run(() => ["reach", address, port]);
      console.log(`by its address: ${got}`);
      expect(got).toContain('"reach"');
      expect(got).not.toContain("worked");
    } finally {
      s.close();
    }
  });
});

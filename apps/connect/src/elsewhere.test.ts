/** The surroundings on macOS and Windows (Q0480), as far as they are only files: so this runs on every system. What the walls themselves do is in breakout.test.ts. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { away, clearUpAway, keptFolder, unsettledSays } from "./elsewhere.ts";
import { wallSays } from "./run.ts";
import { macRules, startedBy } from "./wall-mac.ts";

const sign = (refresh: string, more = {}) => JSON.stringify({ auth_mode: "chatgpt", OPENAI_API_KEY: null, tokens: { id_token: "i", access_token: "x", refresh_token: refresh, account_id: "a1" }, last_refresh: "2026-12-01T00:00:00Z", ...more });
const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
function computer() {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "zhinu-connect-"))), own = join(root, "data"), home = join(root, "home"), signIn = join(home, ".codex/auth.json");
  for (const d of [own, join(home, ".codex"), join(home, ".ssh")]) mkdirSync(d, { recursive: true });
  writeFileSync(signIn, sign("one"));
  writeFileSync(join(home, "program"), "");
  const told: string[] = [], host = { home, own, standIn: { reads: [] }, tell: (s: string) => void told.push(s) };
  return { root, own, home, signIn, told, host, go: () => away(host, { who: "codex", program: join(home, "program"), signIn, beside: ["auth.json", ".auth-"], lock: "auth.lock", kept: "sessions", states: ["state"] }) };
}

it("a kept folder that became a link isn't followed, whichever it is and wherever it leads", async () => {
  for (const [which, to] of [["sessions", "home/.ssh"], ["state", "home/.ssh"], ["sessions", "data/ai/wall"], ["sessions", "nowhere"]] as const) {
    const c = computer(), at = join(c.own, "ai/codex", which);
    await c.go().leave();
    mkdirSync(join(c.own, "ai/wall"), { recursive: true });
    rmSync(at, { recursive: true });
    symlinkSync(join(c.root, to), at, "junction");
    expect(() => c.go()).toThrow(/changed into a link/);
    expect(existsSync(join(c.root, "nowhere"))).toBe(false);
    expect(readdirSync(join(c.own, "ai/codex/runs"))).toEqual([]);
    // And one that became a file.
    rmSync(at);
    writeFileSync(at, "");
    expect(() => c.go()).toThrow(/changed into a link/);
  }
  const c = computer();
  symlinkSync(c.own, join(c.root, "other"), "junction");
  expect(() => keptFolder(join(c.root, "other/ai/codex/sessions"))).toThrow(/changed into a link/);
});

// Not on Windows, whose paths a Mac's wall is never told.
it.skipIf(process.platform === "win32")("the wall for a Mac takes only places that are where they are said to be", async () => {
  const c = computer(), r = c.go(), rules = () => macRules(r.wall, [join(c.home, "program")]).rules;
  expect(rules()).toContain("(deny file-write-unlink file-write-create (literal");
  expect(rules()).toContain("(vnode-type SYMLINK)");
  // Between the look and the wall, by another run of the same AI.
  const at = join(c.own, "ai/codex/sessions");
  renameSync(at, `${at}-old`);
  symlinkSync(join(c.home, ".ssh"), at, "junction");
  expect(rules).toThrow(/changed into a link/);
  await r.leave();
});

it.skipIf(process.platform === "win32")("the lock on the sign-in is the person's own", async () => {
  const c = computer(), r = c.go();
  writeFileSync(join(r.home, "auth.lock"), "held");
  expect(readFileSync(join(c.home, ".codex/auth.lock"), "utf8")).toBe("held");
  expect(r.wall.elsewhere!.names!.map((n) => n.begin)).toContain("auth.lock");
  await r.leave();
  expect(existsSync(join(c.home, ".codex/auth.lock"))).toBe(true);
});
it.skipIf(process.platform === "win32")("a sign-in that is a link to another file isn't followed", () => {
  const c = computer();
  renameSync(c.signIn, `${c.signIn}-real`);
  symlinkSync(`${c.signIn}-real`, c.signIn);
  expect(() => c.go()).toThrow(/is a link to another file/);
});

it("a renewed sign-in that can't be put back is kept, said, and holds the AI back until it is settled", () => {
  const c = computer(), run = join(c.own, "ai/codex/runs/run-cut"), copy = join(run, "home/auth.json"), was = readFileSync(c.signIn);
  // As a run on Windows leaves it that was cut off, with a renewed one that isn't of the shape known here.
  mkdirSync(join(run, "home"), { recursive: true });
  writeFileSync(copy, sign("two", { something: { new: 1 } }));
  writeFileSync(join(run, "sign-in.json"), JSON.stringify({ real: c.signIn, copy, was: hash(was) }));
  expect(clearUpAway(c.host, "codex")).toBe(false);
  expect(existsSync(copy)).toBe(true);
  expect(() => c.go()).toThrow(/renewed its sign-in/);
  expect(readFileSync(c.signIn)).toEqual(was);
  // Asked again and again it stays so, "remove" too, and the person is told the one thing that helps.
  expect(clearUpAway(c.host, "codex")).toBe(false);
  expect(unsettledSays("codex")).toContain("sign out and in again there");
  // Signed in again: that one is theirs, and the kept one is of no more use. Had they only signed out, just as well.
  writeFileSync(c.signIn, sign("three", { something: { new: 2 } }));
  c.go();
  expect(existsSync(run)).toBe(false);
  expect(readFileSync(c.signIn, "utf8")).toBe(sign("three", { something: { new: 2 } }));

  mkdirSync(join(run, "home"), { recursive: true });
  writeFileSync(copy, sign("two", { something: { new: 1 }, another: "x" }));
  writeFileSync(join(run, "sign-in.json"), JSON.stringify({ real: c.signIn, copy, was: hash(readFileSync(c.signIn)) }));
  expect(clearUpAway(c.host, "codex")).toBe(false);
  rmSync(c.signIn);
  expect(clearUpAway(c.host, "codex")).toBe(true);
  expect(existsSync(run)).toBe(false);
});
it("what a cut-off run left is brought back and deleted", () => {
  const c = computer(), run = join(c.own, "ai/codex/runs/run-cut"), copy = join(run, "home/auth.json");
  mkdirSync(join(run, "home"), { recursive: true });
  writeFileSync(copy, sign("two"));
  writeFileSync(join(run, "sign-in.json"), JSON.stringify({ real: c.signIn, copy, was: hash(readFileSync(c.signIn)) }));
  expect(clearUpAway(c.host, "codex")).toBe(true);
  expect(readFileSync(c.signIn, "utf8")).toBe(sign("two"));
  expect(existsSync(run)).toBe(false);
});

it("finds what a program started, also in a group of its own, and nothing else", () => {
  const ps = ["    1     0     1 Mon Dec 28 08:00:00 2026", "  100     1   100 Wed Dec 30 10:00:00 2026", "  101   100   100 Wed Dec 30 10:00:01 2026", "  102   101   102 Wed Dec 30 10:00:02 2026 ", "  103   102   102 Wed Dec 30 10:00:03 2026", "  200     1   200 Wed Dec 30 09:00:00 2026", "garbage"].join("\n");
  expect([...startedBy(100, ps)]).toEqual([[102, "Wed Dec 30 10:00:02 2026"], [103, "Wed Dec 30 10:00:03 2026"]]);
  expect([...startedBy(100, "")]).toEqual([]);
});

it("what the wall refused is said as the wall's, and what the AI said isn't", () => {
  const e = { why: "exit" as const, code: null, out: "", err: "Not started: this Windows doesn't keep your files out of the AI's reach (x)." };
  expect(wallSays(e)).toBe(e.err);
  expect(wallSays({ ...e, code: 1 })).toBeUndefined();
  expect(wallSays({ ...e, err: "other" })).toBeUndefined();
});

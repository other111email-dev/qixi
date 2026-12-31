import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";
import { wallWorks } from "./wall.ts";

const MAIN = fileURLToPath(new URL("./main.ts", import.meta.url));
let more: string[] | undefined;
let home: string, server: Server, qixi: string, paths: string[], runs: ChildProcess[];
function go(args: string[], input = "") {
  // PATH: nothing of this computer's own Codex is found or started. No systemctl either: only `run` is used.
  const p = spawn(process.execPath, [MAIN, ...args], { env: { HOME: home, PATH: "/nowhere" }, stdio: ["pipe", "pipe", "pipe"] });
  runs.push(p);
  let out = "";
  p.stdout.on("data", (d) => (out += d));
  p.stderr.on("data", (d) => (out += d));
  p.stdin.end(input);
  return { p, out: () => out, end: new Promise<{ code: number | null; out: string }>((r) => p.on("close", (code) => r({ code, out }))) };
}
beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), "zhinu-connect-"));
  paths = [], runs = [], more = undefined;
  server = createServer((req, res) => {
    paths.push(req.url!);
    req.resume();
    if (req.url === "/computer/next" && paths.filter((p) => p === "/computer/next").length > 1) return;
    res.writeHead(200).end(JSON.stringify(req.url === "/computer/pair" ? { v: 1, link: `qixi-computer-${"a".repeat(43)}`, key: "qixi-key-0123456789abcdef", mcp: `${qixi}/mcp`, person: "Ben", level: "edit", ...(more && { more }) } : { v: 1, jobs: [], stop: [] }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  qixi = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  for (const p of runs) if (p.exitCode === null && p.signalCode === null) p.kill("SIGKILL");
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});
const link = () => join(home, ".config/qixi-connect/link.json");

it("connects only after a yes", { timeout: 30_000 }, async () => {
  const no = await go(["pair", `${qixi}/computer#abcdefghijkl`]).end;
  expect(no).toMatchObject({ code: 1, out: expect.stringContaining("Nothing was connected") });
  // Only whose it is was asked: the code can still be used.
  expect(paths).toEqual(["/computer/who"]);
  paths.length = 0;
  expect((await go(["pair", "https://a.test/"], "yes\n").end).out).toContain("isn't a line from Qixi");
  expect((await go(["pair", "http://a.test/computer#abcdefghijkl"], "yes\n").end).out).toContain("isn't one of a Qixi");
  const odd = (await go(["pair", `${qixi}/\u001b[2K\u001b[99Dhttps:/app.qixi.app/computer#abcdefghijkl`], "yes\n").end).out;
  expect(odd).toContain("isn't one of a Qixi");
  expect(odd).not.toContain("\u001b");
  expect(paths).toEqual([]);
  const yes = await go(["pair", `${qixi}/computer#abcdefghijkl`], "yes\n").end;
  expect(yes).toMatchObject({ code: 0, out: expect.stringContaining("Connected as Ben") });
  expect(yes.out).not.toContain("qixi-key");
  expect(JSON.parse(readFileSync(link(), "utf8")).person).toBe("Ben");
});

it.skipIf(!wallWorks().ok)("doesn't start agy at all without its option", { timeout: 30_000 }, async () => {
  const bin = join(home, ".local/bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "agy"), "#!/bin/sh\n", { mode: 0o755 });
  const { out } = await go(["status"]).end;
  expect(out).toContain("Antigravity: there. Off:");
  expect(out).not.toMatch(/Antigravity[^\n]*(script|start\.)/);
  expect(existsSync(join(home, ".config/qixi-connect/ai"))).toBe(false);
});

it.skipIf(!wallWorks().ok)("runs once at a time, says how it is, and goes with all it kept", { timeout: 60_000 }, async () => {
  expect((await go(["run"]).end).out).toContain("Not connected to a Qixi yet");
  await go(["pair", `${qixi}/computer#abcdefghijkl`], "yes\n").end;
  const run = go(["run"]);
  for (let i = 0; i < 200 && !run.out().includes("Connected to"); i++) await new Promise((r) => setTimeout(r, 50));
  expect(run.out()).toContain(`Connected to ${qixi} as Ben.`);
  expect((await go(["run"]).end).out).toContain("runs already");
  const asked = paths.filter((p) => p === "/computer/pair").length, before = readFileSync(link(), "utf8");
  expect(await go(["pair", `${qixi}/computer#abcdefghijkl`], "yes\n").end).toMatchObject({ code: 1, out: expect.stringContaining("runs now. End it first") });
  expect(paths.filter((p) => p === "/computer/pair")).toHaveLength(asked);
  expect(readFileSync(link(), "utf8")).toBe(before);
  const status = (await go(["status"]).end).out;
  expect(status).toContain("It runs. Connected.");
  expect(status).toContain("Codex: not found");
  run.p.kill("SIGTERM");
  expect((await run.end).code).toBe(0);
  expect((await go(["remove"]).end).out).toContain("Removed.");
  expect(paths).toContain("/computer/end");
  expect(existsSync(join(home, ".config/qixi-connect"))).toBe(false);
});

it("asks for Claude Code by itself, only where it is offered, and doesn't start it without a yes", { timeout: 60_000 }, async () => {
  const bin = join(home, ".local/bin"), began = join(home, "began"), yesses = () => { try { return JSON.parse(readFileSync(join(home, ".config/qixi-connect/yes.json"), "utf8")) as unknown; } catch { return undefined; } };
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "claude"), `#!/bin/sh\ntouch ${began}\n`, { mode: 0o755 });
  const line = `${qixi}/computer#abcdefghijkl`;
  expect((await go(["pair", line], "yes\n").end).out).not.toContain("Claude Code");
  expect((await go(["allow", "claude"], "yes\n").end)).toMatchObject({ code: 1, out: expect.stringContaining("doesn't offer Claude Code") });
  more = ["claude"];
  // The input ends after the first yes: no answer is not a yes.
  const one = await go(["pair", line], "yes\n").end;
  expect(one).toMatchObject({ code: 0, out: expect.stringContaining("Use Claude Code too?") });
  expect(one.out).toMatch(/can also hold your sign-ins to other services.*\n.*Use Claude Code too/);
  expect([yesses(), existsSync(began)]).toEqual([undefined, false]);
  if (wallWorks().ok) expect((await go(["status"]).end).out).toMatch(/Claude Code: .*qixi-connect allow claude/);
  expect((await go(["allow", "claude"], "no\n").end).code).toBe(1);
  expect(yesses()).toBeUndefined();
  expect((await go(["allow", "claude"], "yes\n").end).code).toBe(0);
  expect(yesses()).toEqual({ [qixi]: ["claude"] });
  // Once: not again with a new line for the same Qixi.
  expect((await go(["pair", line], "yes\n").end).out).not.toContain("Use Claude Code too?");
  expect(existsSync(began)).toBe(false);
});

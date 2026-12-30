/** scripts/discord-setup.mjs against a small stand-in for Discord: what it writes, what it never says, and that a wrong token changes nothing. */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PERMISSIONS, inviteAddress } from "./bridge.ts";

const COMMAND = fileURLToPath(new URL("../../../../scripts/discord-setup.mjs", import.meta.url));
const TOKEN = "made-up.token_for-the.test-only", APP = "123456789012345678";
let dir = "", server: Server, asked: { method: string; auth: string; body: string }[] = [], flags = 0, lets = true;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "qixi-discord-setup-"));
  writeFileSync(join(dir, "server.env"), "QIXI_PORT=1\nDISCORD_APP_ID=old\nLAST=x\n");
  asked = [];
  flags = 1 << 15;
  lets = true;
  server = createServer((q, a) => {
    let body = "";
    q.on("data", (d) => (body += d)).on("end", () => {
      asked.push({ method: q.method!, auth: q.headers.authorization ?? "", body });
      if (q.headers.authorization !== `Bot ${TOKEN}`) return void a.writeHead(401).end("{}");
      if (q.method === "PATCH" && !lets) return void a.writeHead(400).end("{}");
      if (q.method === "PATCH") flags = JSON.parse(body).flags;
      a.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: APP, name: "Qixi", flags, bot_public: true }));
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
});
afterEach(async () => {
  await new Promise((ok) => server.close(ok));
  rmSync(dir, { recursive: true, force: true });
});

const run = (typed: string, ...args: string[]) => new Promise<{ code: number | null; out: string }>((ok) => {
  const p = spawn(process.execPath, [COMMAND, ...args], { env: { ...process.env, QIXI_DISCORD_TRY: dir, QIXI_DISCORD_STAND_IN: `http://127.0.0.1:${(server.address() as AddressInfo).port}` } });
  let out = "";
  p.stdout.on("data", (d) => (out += d));
  p.stderr.on("data", (d) => (out += d));
  p.on("close", (code) => ok({ code, out }));
  p.stdin.end(typed);
});
const env = () => readFileSync(join(dir, "server.env"), "utf8");

describe.skipIf(process.platform === "win32")("Discord in one command (Q0340)", () => {
  it("keeps the token in its own file, turns message reading on, and says the address to add the app", async () => {
    const r = await run(`${TOKEN}\n`);
    expect(r).toMatchObject({ code: 0 });
    expect(r.out).not.toContain(TOKEN);
    expect(r.out).toContain(inviteAddress(APP));
    expect(r.out).toContain(`permissions=${PERMISSIONS}`);
    expect(r.out).not.toContain("by hand");
    expect(env()).toBe(`QIXI_PORT=1\nLAST=x\nDISCORD_BOT_TOKEN_FILE=${join(dir, "discord-token")}\nDISCORD_APP_ID=${APP}\n`);
    expect(readFileSync(join(dir, "discord-token"), "utf8").trim()).toBe(TOKEN);
    expect(statSync(join(dir, "discord-token")).mode & 0o777).toBe(0o400);
    // The intents that were on stay on.
    expect(asked.map((x) => x.method)).toEqual(["GET", "PATCH"]);
    expect(flags).toBe((1 << 15) | (1 << 19));
    // Again, with message reading on already: nothing to change at Discord, and no line twice.
    const before = env();
    expect(await run(`${TOKEN}\n`)).toMatchObject({ code: 0 });
    expect(env()).toBe(before);
    expect(asked.map((x) => x.method)).toEqual(["GET", "PATCH", "GET"]);
    // Off: both are gone, the rest stays.
    expect(await run("", "off")).toMatchObject({ code: 0 });
    expect(env()).toBe("QIXI_PORT=1\nLAST=x\n");
    expect(existsSync(join(dir, "discord-token"))).toBe(false);
  });
  it("a token that Discord doesn't know, or no token, changes nothing", async () => {
    const before = env();
    for (const t of [`${TOKEN}x\n`, "\n", "two words here that are long\n"]) expect(await run(t)).toMatchObject({ code: 1, out: expect.stringContaining("Nothing has changed") });
    expect(env()).toBe(before);
    expect(existsSync(join(dir, "discord-token"))).toBe(false);
  });
  it("says what to do by hand when Discord doesn't let it turn message reading on", async () => {
    lets = false;
    const r = await run(`${TOKEN}\n`);
    expect(r).toMatchObject({ code: 0 });
    expect(r.out).toContain("turn on Message Content Intent");
  });
  it("a failure half-way leaves no token behind, and off takes a leftover away", async () => {
    // A folder where the token's file belongs: putting it there fails.
    mkdirSync(join(dir, "discord-token", "x"), { recursive: true });
    const r = await run(`${TOKEN}\n`);
    expect(r).toMatchObject({ code: 1, out: expect.stringContaining("the new token isn't kept") });
    expect(r.out).not.toContain(TOKEN);
    expect(readdirSync(dir).sort()).toEqual(["discord-token", "server.env"]);
    rmSync(join(dir, "discord-token"), { recursive: true });
    writeFileSync(join(dir, "discord-token.new"), TOKEN);
    writeFileSync(join(dir, "server.env"), "DISCORD_BOT_TOKEN_FILE=/elsewhere/token\n");
    expect((await run("", "off")).out).toContain("/elsewhere/token");
    expect(readdirSync(dir)).toEqual(["server.env"]);
  });
});

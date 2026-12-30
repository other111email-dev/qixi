import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupLine } from "../../../packages/core/src/connect-protocol.ts";
import { buildConnect } from "../../qixi/src/build-connect.ts";
import { computer } from "../test/stand-ins.ts";
import { putInCodex, takeOutOfCodex } from "./own-codex.ts";
import { setUp, type Steps } from "./setup.ts";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url)), CODE = "abcd-efgh-jkmn";
const has = (sh: string) => {
  try {
    return execFileSync("which", [sh], { encoding: "utf8" }).trim();
  } catch {
    return undefined;
  }
};

describe("after the line", () => {
  /** Codex is ready after so many looks. */
  function steps(readyAfter: number, answers: boolean[], more: Partial<Steps> = {}) {
    const did: string[] = [];
    let looks = 0;
    const s: Steps = {
      say: (x = "") => void did.push(`say ${x.trim()}`), yes: async (q) => (did.push(`ask ${q.trim()}`), answers.shift() ?? false),
      look: async () => ((r) => ({ ready: r, says: r ? "Codex: ready" : "Codex: not found" }))(looks++ >= readyAfter),
      pause: async () => true, goOn: () => void did.push("goOn"), pair: async () => (did.push("pair"), true),
      start: () => (did.push("start"), true), dont: () => void did.push("dont"), codexToo: async () => (did.push("codex"), "Codex has it."), wait: async () => void did.push("wait"), ...more,
    };
    return { s, did };
  }
  it("asks two things, and does only what was agreed to", async () => {
    const both = steps(0, [true, true]);
    expect(await setUp(both.s)).toBe(true);
    expect(both.did.filter((d) => !d.startsWith("say"))).toEqual(["pair", expect.stringMatching(/^ask Start by itself/), expect.stringMatching(/^ask May Codex also use Qixi/), "codex", "start"]);
    const none = steps(0, [false, false]);
    await setUp(none.s);
    expect(none.did).not.toContain("codex");
    expect(none.did).not.toContain("start");
    expect(none.did).toContain("dont"); // also when an earlier yes made it start by itself
  });
  it("without Codex it connects first, since the code ends, and goes on by itself when Codex is there", async () => {
    const { s, did } = steps(3, [true, false]);
    expect(await setUp(s)).toBe(true);
    expect(did.indexOf("pair")).toBeLessThan(did.indexOf("wait"));
    expect(did.filter((d) => d === "wait")).toHaveLength(3);
    expect(did).toContain("say Codex: ready");
  });
  it("a no to the connection changes nothing, and one that ran goes on", async () => {
    const { s, did } = steps(0, [], { pair: async () => false });
    expect(await setUp(s)).toBe(false);
    expect(did.filter((d) => !d.startsWith("say"))).toEqual(["goOn"]);
  });
});

describe("Qixi in the person's own Codex", { timeout: 30_000 }, () => {
  const COMMAND = ["/home/x/.local/bin/qixi-connect", "mcp"];
  it("is put in by Codex's own command and taken out again, and the rest of its settings stays", async () => {
    const c = computer(), at = join(c.home, ".codex/config.toml");
    mkdirSync(c.own, { recursive: true });
    expect(await putInCodex(c, COMMAND)).toMatchObject({ ok: true });
    expect(await putInCodex(c, COMMAND)).toMatchObject({ ok: true });
    expect(readFileSync(at, "utf8")).toMatch(/^\[mcp_servers.other\]\n#server .*"qixi".*\n$/);
    expect(readFileSync(at, "utf8")).not.toMatch(/key|qixi-computer/i);
    expect(await takeOutOfCodex(c)).toBe(true);
    expect(readFileSync(at, "utf8")).toBe("[mcp_servers.other]\n");
    expect(readdirSync(join(c.home, ".codex")).sort()).toEqual(["AGENTS.md", "auth.json", "config.toml", "sessions", "skills"]);
  });
  it("one that the person made themself is never replaced or taken out", async () => {
    const c = computer(), at = join(c.home, ".codex/config.toml"), theirs = `#server ${JSON.stringify({ name: "qixi", enabled: true, transport: { type: "streamable_http", url: "https://a.test/mcp" } })}\n`;
    mkdirSync(c.own, { recursive: true });
    writeFileSync(at, theirs);
    expect((await putInCodex(c, COMMAND)).says).toContain("already");
    expect(await takeOutOfCodex(c)).toBe(true);
    expect(readFileSync(at, "utf8")).toBe(theirs);
  });
});

it("the line is made only of what a shell reads as it stands", () => {
  const sum = "a".repeat(64);
  expect(setupLine("https://app.test/k/x1", CODE, sum)).toContain("QIXI_CONNECT_LINE='https://app.test/k/x1/computer#abcd-efgh-jkmn' sh ");
  for (const [q, c, h] of [["https://a.test/'; rm x; '", CODE, sum], ["https://a.test/$(x)", CODE, sum], ["https://a.test", "a'b-abcdefghijkl", sum], ["https://a.test", CODE, "zz"]] as const) expect(setupLine(q, c, h)).toBeUndefined();
});

describe.skipIf(process.platform !== "linux" || !has("curl"))("the line in a shell", { timeout: 60_000 }, () => {
  let server: Server, qixi: string, file: Buffer, sum: string, paired: number;
  const out = join(mkdtempSync(join(tmpdir(), "zhinu-connect-")), "setup.sh");
  beforeAll(async () => {
    sum = (await buildConnect(ROOT, out)).sha256;
    file = readFileSync(out);
    server = createServer((req, res) => {
      if (req.url === "/computer/setup") return void res.end(file);
      let body = "";
      req.on("data", (d) => (body += d)).on("end", () => {
        const good = (JSON.parse(body || "{}") as { code?: string }).code === CODE;
        if (req.url === "/computer/who") return void res.writeHead(good ? 200 : 404).end(JSON.stringify(good ? { v: 1, person: "Ben", level: "edit" } : { error: "code", says: "This code doesn't work" }));
        if (req.url === "/computer/pair") paired++;
        res.end(JSON.stringify(req.url === "/computer/pair" ? { v: 1, link: `qixi-computer-${"a".repeat(43)}`, key: "qixi-key-0123456789abcdef", mcp: `${qixi}/mcp`, person: "Ben", level: "edit" } : {}));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    qixi = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    server?.closeAllConnections();
    await new Promise((r) => server?.close(r));
  });
  /** Types each answer when its question stands there. HOME is a new folder, and systemctl has nobody to talk to. */
  async function paste(shell: string, line: string, answers: [string, string][], path = `${dirname(process.execPath)}:/usr/bin:/bin`, home = join(mkdtempSync(join(tmpdir(), "zhinu-connect-")), "a home's")) {
    mkdirSync(home, { recursive: true });
    paired = 0;
    const p = spawn(shell, ["-c", line], { env: { HOME: home, PATH: path }, stdio: ["pipe", "pipe", "pipe"], detached: true });
    let text = "", from = 0;
    const left = [...answers];
    const hear = (d: Buffer) => {
      text += d;
      while (left.length && text.indexOf(left[0]![0], from) >= 0) {
        const [q, a] = left.shift()!;
        from = text.indexOf(q, from) + q.length;
        if (a === "^C") process.kill(-p.pid!, "SIGINT"); // our own group, just made
        else p.stdin.write(`${a}\n`);
      }
    };
    p.stdout.on("data", hear);
    p.stderr.on("data", hear);
    const code = await new Promise((r) => p.on("close", r));
    return { code, text, home };
  }

  for (const sh of ["dash", "bash", "zsh", "fish"].map(has).filter((x) => x !== undefined))
    it(`installs, connects after a yes, and all of it goes again (${sh})`, async () => {
      const r = await paste(sh, setupLine(qixi, CODE, sum)!, [["as Ben? (yes/no)", "yes"], ["when it is ready", "^C"]]);
      expect(r.text).toMatch(/Codex: not found\. Get it from|package manager|sudo/);
      expect(r.text).toContain("Connected.");
      expect(paired).toBe(1);
      const data = join(r.home, ".local/share/qixi-connect"), command = join(r.home, ".local/bin/qixi-connect");
      expect(readdirSync(data).sort()).toEqual(["bwrap.apparmor", "installed", "qixi-connect.mjs"]);
      expect(readFileSync(join(data, "bwrap.apparmor"), "utf8").trimEnd()).toBe(readFileSync(join(ROOT, "scripts/server-bwrap.apparmor"), "utf8").trimEnd());
      expect(statSync(join(r.home, ".config/qixi-connect/link.json")).mode & 0o077).toBe(0);
      expect(existsSync(join(r.home, ".qixi-connect-setup"))).toBe(false);
      const run = (...a: string[]) => execFileSync(command, a, { env: { HOME: r.home, PATH: "/usr/bin:/bin" }, encoding: "utf8" });
      expect(run("--help")).toContain("qixi-connect remove");
      expect(run("remove")).toContain("Removed.");
      expect(existsSync(data) || existsSync(command) || existsSync(join(r.home, ".config/qixi-connect"))).toBe(false);
    });

  it("a no connects nothing, and a file that isn't the one isn't run", async () => {
    const no = await paste("/bin/sh", setupLine(qixi, CODE, sum)!, [["as Ben? (yes/no)", "no"]]);
    expect(no).toMatchObject({ code: 1, text: expect.stringContaining("Nothing was connected") });
    expect(paired).toBe(0);
    const other = await paste("/bin/sh", setupLine(qixi, CODE, "b".repeat(64))!, []);
    expect(other.code).not.toBe(0);
    expect(existsSync(join(other.home, ".local"))).toBe(false);
    const old = await paste("/bin/sh", setupLine(qixi, "used-used-used", sum)!, []);
    expect(old.text).toContain("This code doesn't work");
  });

  it("asks before it fetches Node, and leaves a command of somebody else's alone", async () => {
    const bin = mkdtempSync(join(tmpdir(), "zhinu-connect-"));
    // No node anywhere on the way: this computer's own could be in /usr/bin.
    writeFileSync(join(bin, "node"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    const none = await paste("/bin/sh", setupLine(qixi, CODE, sum)!, [["(yes/no)", "no"]], `${bin}:/usr/bin:/bin`);
    expect(none.text).toContain("Fetch it from nodejs.org");
    expect(none.text).toContain("Nothing was changed.");
    expect(existsSync(join(none.home, ".local"))).toBe(false);
    mkdirSync(join(none.home, ".local/bin"), { recursive: true });
    writeFileSync(join(none.home, ".local/bin/qixi-connect"), "mine");
    const kept = await paste("/bin/sh", setupLine(qixi, CODE, sum)!, [], undefined, none.home);
    expect(kept.text).toContain("isn't from here");
    expect(readFileSync(join(none.home, ".local/bin/qixi-connect"), "utf8")).toBe("mine");
    rmSync(bin, { recursive: true });
  });
});

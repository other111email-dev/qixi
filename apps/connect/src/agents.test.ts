import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ConnectSaid } from "../../../packages/core/src/connect-protocol.ts";
import { computer, type Computer } from "../test/stand-ins.ts";
import { blocks, type Agent } from "./agent.ts";
import { agy } from "./agy.ts";
import { claude } from "./claude.ts";
import { codex, modelIn, wrongSwitches } from "./codex.ts";
import { wallWorks } from "./wall.ts";

const KEY = "qixi-secret-key-0123456789";
async function ask(a: Agent, c: Computer, text: string, more: { conversation?: string; ms?: number; stopAfter?: number } = {}) {
  const said: ConnectSaid[] = [], stop = new AbortController();
  if (more.stopAfter) setTimeout(() => stop.abort(), more.stopAfter);
  const end = await a.ask(c, { text, qixi: { mcp: "https://qixi.test/mcp", key: KEY }, ms: more.ms ?? 30_000, signal: stop.signal, say: (s) => said.push(s), ...(more.conversation && { conversation: more.conversation }) });
  return { said, end, text: said.flatMap((s) => (s.type === "text" ? [s.text] : [])).join("\n\n") };
}

// The wall is Linux's: elsewhere nothing is started at all.
describe.skipIf(!wallWorks().ok)("the coding agents inside the wall", { timeout: 60_000 }, () => {
  for (const a of [codex, agy]) {
    it(`${a.ai}: is found, answers, uses Qixi's tools and goes on with a conversation`, async () => {
      const c = computer();
      expect(await a.look(c)).toMatchObject({ state: "ready", version: a === codex ? "0.180.0" : "1.6.7" });
      const words = `--help; $(touch /tmp/x) "quoted" 牛郎`;
      const r = await ask(a, c, words, { conversation: "0199a213-81c0-7800-8aa1-000000000000" });
      expect(r.end).toEqual({ type: "done" });
      expect(r.text).toBe(`You said: ${words}`);
      expect(r.said).toContainEqual({ type: "conversation", id: "0199a213-81c0-7800-8aa1-000000000000" });
      expect(r.said.filter((s) => s.type === "tool" || s.type === "toolDone")).toMatchObject([{ type: "tool", name: "place_part" }, { type: "toolDone", ok: true }]);
    });

    it(`${a.ai}: sees no file, program, setting or variable of the person`, async () => {
      process.env["OPENAI_API_KEY"] = "leak";
      const c = computer(), r = await ask(a, c, "look");
      delete process.env["OPENAI_API_KEY"];
      const saw = JSON.parse(r.text) as Record<string, any>;
      expect(saw).toMatchObject({ secret: "ENOENT", sh: "ENOENT", bash: "ENOENT", usrbin: "ENOENT", cwd: "/ai/empty", here: [] });
      expect(saw["write"]).toBe("EROFS");
      expect(saw["run"]).toBe("ENOENT");
      expect(saw["etc"]).not.toContain("passwd");
      expect(saw["pids"]).toBeLessThanOrEqual(3);
      expect(saw["env"]["OPENAI_API_KEY"]).toBeUndefined();
      expect(Object.keys(saw["env"]).filter((k) => !/^(HOME|PATH|PWD|TERM|NO_COLOR|LANG|LC_ALL|TZ|CODEX_HOME|CODEX_SQLITE_HOME|QIXI_CONNECT_KEY)$/i.test(k) && !/proxy/i.test(k))).toEqual([]);
      expect(JSON.stringify(saw["args"])).not.toContain(KEY);
      expect(saw["args"]).not.toContain("look");
      if (a === codex) {
        expect(saw).toMatchObject({ config: "", sessions: [], auth: "sign-in", authWrite: "wrote", gemini: "ENOENT" });
        expect(saw["env"]["QIXI_CONNECT_KEY"]).toBe(KEY);
        // The person's own are as they were.
        expect(readFileSync(join(c.home, ".codex/config.toml"), "utf8")).toBe("[mcp_servers.other]");
        expect(readdirSync(join(c.home, ".codex/sessions"))).toEqual(["2026"]);
      } else {
        expect(saw).toMatchObject({ codex: "ENOENT", settingsWrite: "EROFS" });
        expect(readdirSync(join(c.own, "ai/antigravity/runs"))).toEqual([]); // The key was in there.
        expect(Object.keys(JSON.parse(saw["mcp"]).mcpServers)).toEqual(["qixi"]);
        expect(JSON.parse(saw["settings"]).permissions).toMatchObject({ allow: ["mcp(qixi/*)"], deny: expect.arrayContaining(["command(*)", "read_file(*)", "write_file(*)", "read_url(*)"]) });
        expect(readFileSync(join(c.home, ".gemini/config/mcp_config.json"), "utf8")).toBe("mine");
      }
      expect(existsSync(join(c.home, "x"))).toBe(false);
    });

    it(`${a.ai}: is ended when it runs a command, and nothing it says after is passed on`, async () => {
      const r = await ask(a, computer(), "shell");
      expect(r.end).toMatchObject({ type: "error", kind: "failed", says: expect.stringMatching(/reached for something.*(command_execution|run_command)/) });
      expect(r.text).toBe("");
    });

    it(`${a.ai}: a limit is said in its words, without the key`, async () => {
      const r = await ask(a, computer(), "limit");
      expect(r.end).toMatchObject({ type: "error", kind: "limit", says: expect.stringMatching(/usage limit|quota/) });
      expect(JSON.stringify(r)).not.toContain(KEY);
    });

    it(`${a.ai}: a hang ends with the time, and with Stop`, async () => {
      expect((await ask(a, computer(), "hang", { ms: 3000 })).end).toEqual({ type: "error", kind: "tooLong" });
      const from = Date.now();
      expect((await ask(a, computer(), "hang", { stopAfter: 2000 })).end).toEqual({ type: "error", kind: "stopped" });
      expect(Date.now() - from).toBeLessThan(8000);
    });

    it(`${a.ai}: not there`, async () => {
      const c = computer();
      unlinkSync(join(c.home, ".local/bin", a === codex ? "codex" : "agy"));
      expect((await a.look(c)).state).toBe("missing");
      expect((await ask(a, c, "hello")).end).toEqual({ type: "error", kind: "notInstalled" });
    });
  }

  // Q0570: a room holds words of strangers, so in there it has no Qixi, no key and nothing of the person's own talk with it.
  const inRoom = async (a: Agent, c: Computer, text: string, conversation?: string) => {
    const said: ConnectSaid[] = [];
    const end = await a.ask(c, { text, ms: 30_000, signal: new AbortController().signal, say: (s) => said.push(s), ...(conversation && { conversation }) });
    return { said, end, text: said.flatMap((s) => (s.type === "text" ? [s.text] : [])).join("\n\n") };
  };
  /** Every file below a folder, with what is in it. */
  const all = (at: string): Record<string, string> => (existsSync(at) ? Object.fromEntries((readdirSync(at, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => [join(f.parentPath, f.name), readFileSync(join(f.parentPath, f.name), "utf8")])) : {});
  for (const a of [codex, agy]) {
    const own = a === codex ? "ai/codex" : "ai/antigravity";
    it(`${a.ai}: for a shared room it has no Qixi, no key and no earlier talk, and nothing of it is kept`, async () => {
      const c = computer();
      await ask(a, c, "hello"); // The person's own chat was there before.
      const kept = all(join(c.own, own, a === codex ? "sessions" : "data"));
      const r = await inRoom(a, c, "look", "0199a213-81c0-7800-8aa1-000000000000"), saw = JSON.parse(r.text) as Record<string, any>;
      expect(r.end).toEqual({ type: "done" });
      expect(r.said.filter((s) => ["tool", "toolDone", "conversation"].includes(s.type))).toEqual([]);
      expect(JSON.stringify(saw)).not.toMatch(/qixi-secret|qixi\.test|0199a213-81c0-7800-8aa1-000000000000|resume|--conversation/);
      expect(Object.keys(saw["env"]).filter((k) => /qixi/i.test(k))).toEqual([]);
      expect(saw).toMatchObject({ secret: "ENOENT", sh: "ENOENT", bash: "ENOENT", here: [], write: "EROFS" });
      if (a === codex) {
        expect(saw["sessions"]).toEqual([]);
        expect(saw["args"].join(" ")).toMatch(/developer_instructions="[^"]*no tools/);
        expect(saw["args"].join(" ")).not.toContain("mcp_servers");
      } else {
        expect(JSON.parse(saw["mcp"])).toEqual({ mcpServers: {} });
        expect(JSON.parse(saw["settings"]).permissions).toMatchObject({ allow: [], deny: expect.arrayContaining(["command(*)", "read_url(*)"]) });
      }
      // Its own folders are gone with it, and the person's talk is as it was.
      expect(readdirSync(join(c.own, own, a === codex ? "rooms" : "runs"))).toEqual([]);
      expect(all(join(c.own, own, a === codex ? "sessions" : "data"))).toEqual(kept);
    });
    it(`${a.ai}: in a shared room the first reach for Qixi, a command or another server ends it, and nothing after is passed on`, async () => {
      // What only-me lets pass, a tool that is denied anyway or code mode's own two, ends it here too.
      for (const words of ["qixi", "shell", ...(a === codex ? ["code"] : ["denied"])]) {
        const r = await inRoom(a, computer(), words);
        expect(r.end, words).toMatchObject({ type: "error", kind: "failed", says: expect.stringMatching(/reached for something/) });
        expect(r.text).toBe("");
      }
    });
  }
  it("antigravity: its own checklist, which reaches nothing, is all that it may use there", async () => {
    expect((await inRoom(agy, computer(), "steps")).end).toEqual({ type: "done" });
  });
  it("codex: with any MCP server on it isn't started for a shared room, and what it writes there isn't the person's next time", async () => {
    const c = computer();
    c.codexDoes("other");
    expect((await inRoom(codex, c, "hello")).end).toMatchObject({ kind: "failed", says: expect.stringContaining("would also use the MCP server other") });
    c.codexDoes("");
    await ask(codex, c, "hello");
    const models = readFileSync(join(c.own, "ai/codex/models_cache.json"), "utf8");
    await inRoom(codex, c, "spoil");
    expect(readFileSync(join(c.own, "ai/codex/models_cache.json"), "utf8")).toBe(models);
    expect(readdirSync(join(c.own, "ai/codex/rooms"))).toEqual([]);
  });
  it("Claude Code isn't started for a shared room at all", async () => {
    expect(await inRoom(claude, computer(), "look")).toMatchObject({ said: [], end: { type: "error", kind: "failed" } });
  });

  it("codex: what is written inside over settings, orders and hooks doesn't reach the person's, there or not", async () => {
    const mine: Record<string, string> = { "config.toml": "[mcp_servers.other]", "AGENTS.md": "mine", "hooks.json": "my hooks", ".env": "", "environments.toml": "# mine", "models_cache.json": "{}" };
    for (const fresh of [true, false]) {
      const c = computer(), at = join(c.home, ".codex");
      if (fresh) for (const n of ["config.toml", "AGENTS.md", "skills", "sessions"]) rmSync(join(at, n), { recursive: true });
      else for (const [n, what] of Object.entries(mine)) writeFileSync(join(at, n), what);
      const heard: string[] = [];
      c.tell = (t) => void heard.push(t);
      const r = await ask(codex, c, "spoil");
      expect(r.end).toEqual({ type: "done" });
      const { tried, hooks } = JSON.parse(r.text) as { tried: Record<string, string>; hooks: string };
      expect(hooks).toBe("{}");
      expect(readFileSync(join(c.own, "ai/codex/models_cache.json"), "utf8")).toBe("evil"); // Ours, and only ours.
      expect(Object.values(tried).join()).not.toContain("replaced");
      expect(tried["packages"]).toBe("EROFS");
      // A name that Codex 0.180.0 doesn't know could be the person's own Codex's as well: it stays, and is said.
      expect(heard).toEqual([expect.stringMatching(/^New in Codex's folder since this message.*: of-next-year\.$/)]);
      rmSync(join(at, "of-next-year"));
      // What was there is as it was, and what had to be made for the covers is gone.
      expect(readdirSync(at).sort()).toEqual((fresh ? ["auth.json"] : ["auth.json", "sessions", "skills", ...Object.keys(mine)]).sort());
      if (!fresh) for (const [n, was] of Object.entries(mine)) expect(readFileSync(join(at, n), "utf8"), n).toBe(was);
      if (!fresh) expect(readdirSync(join(at, "skills"))).toEqual(["mine"]);
    }
  });

  it("codex: an answer stands also when its folder can't be read afterwards", async () => {
    const c = computer(), at = join(c.home, ".codex");
    const end = ask(codex, c, "hang", { stopAfter: 2500 });
    await new Promise((r) => setTimeout(r, 2000));
    chmodSync(at, 0o300);
    const r = await end;
    chmodSync(at, 0o700);
    expect(r.end).toMatchObject({ kind: "stopped" });
  });

  it("codex: a renewed sign-in is the person's own at once, and nothing else is new in their folder", async () => {
    const c = computer(), at = join(c.home, ".codex"), was = readdirSync(at).sort();
    expect((await ask(codex, c, "renew")).end).toEqual({ type: "done" });
    expect(readFileSync(join(at, "auth.json"), "utf8")).toBe("renewed");
    expect((await codex.look(c)).state).toBe("ready");
    expect(readdirSync(at).sort()).toEqual(was);
    expect((await ask(codex, c, "shell")).end).toMatchObject({ kind: "failed" });
    expect((await ask(codex, c, "hang", { stopAfter: 2000 })).end).toMatchObject({ kind: "stopped" });
    expect(readdirSync(at).sort()).toEqual(was);
  });

  it("codex: Stop while it renews its sign-in lets it save the new one, and one that doesn't listen is ended all the same", { timeout: 40_000 }, async () => {
    const c = computer(), at = join(c.home, ".codex"), was = readdirSync(at).sort();
    /** Stops when it has begun to work; how long it then took. */
    const stopped = async (text: string) => {
      const stop = new AbortController(), heard: string[] = [];
      let from = 0;
      const end = await codex.ask(c, { text, qixi: { mcp: "https://qixi.test/mcp", key: KEY }, ms: 30_000, signal: stop.signal, say: (s) => (s.type === "text" && heard.push(s.text), s.type === "working" && ((from = Date.now()), stop.abort())) });
      return { end, heard, took: Date.now() - from };
    };
    const r = await stopped("renewing");
    expect(r).toMatchObject({ end: { type: "error", kind: "stopped" }, heard: [] });
    expect(r.took).toBeLessThan(3000); // Its first word after that ends the wait.
    expect(readFileSync(join(at, "auth.json"), "utf8")).toBe("renewed");
    const deaf = await stopped("deaf");
    expect(deaf.end).toEqual({ type: "error", kind: "stopped" });
    expect(deaf.took).toBeGreaterThan(6000);
    expect(readdirSync(at).sort()).toEqual(was);
  });

  it("codex: what the person makes themself while it runs stays, and the covers stay until the last one is out", async () => {
    const c = computer(), at = join(c.home, ".codex");
    rmSync(join(at, "config.toml"));
    const slow = ask(codex, c, "slow"), more = codex.look(c);
    for (let i = 0; i < 100 && !existsSync(join(at, "prompts")); i++) await new Promise((r) => setTimeout(r, 20));
    writeFileSync(join(at, "config.toml"), "model = \"mine\"");
    writeFileSync(join(at, "prompts/mine.md"), "mine");
    await more;
    expect(existsSync(join(at, "hooks.json"))).toBe(true);
    expect((await slow).end).toEqual({ type: "done" });
    expect(readFileSync(join(at, "config.toml"), "utf8")).toBe("model = \"mine\"");
    expect(readdirSync(join(at, "prompts"))).toEqual(["mine.md"]);
    expect(readdirSync(at).sort()).toEqual(["AGENTS.md", "auth.json", "config.toml", "prompts", "sessions", "skills"]);
  });

  it("codex: code mode runs in the helper beside the program, behind the same filter, and calls Qixi's tools", async () => {
    const c = computer();
    c.release();
    const r = await ask(codex, c, "code");
    expect(r.end).toEqual({ type: "done" });
    expect(JSON.parse(r.text)).toEqual({ got: "text('hi')", args: ["--listen", "grpc+stdio://"], filter: "2", x: "EAFNOSUPPORT" });
    expect(r.said.filter((s) => s.type === "tool" || s.type === "toolDone")).toEqual([{ type: "tool", id: "item_2", name: "place_part" }, { type: "toolDone", id: "item_2", ok: true }]);
  });

  it("codex: a command, or another tool, out of code mode ends the run", async () => {
    for (const [words, what] of [["code shell", "command_execution"], ["code other", "exec_command"]] as const) {
      const c = computer();
      c.release();
      const r = await ask(codex, c, words);
      expect(r.end).toMatchObject({ kind: "failed", says: expect.stringContaining(`isn't Qixi's: ${what}`) });
      expect(r.text).toBe("");
    }
  });

  it("codex: a version without the helper starts as before; one that isn't a plain file of the same owner isn't taken", async () => {
    expect((await ask(codex, computer(), "code")).text).toBe("Code Mode is unavailable: ENOENT");
    for (const spoil of [(h: string) => chmodSync(h, 0o644), (h: string) => (rmSync(h), symlinkSync(process.execPath, h))]) {
      const c = computer();
      spoil(c.release());
      expect((await codex.look(c)).off).toContain("codex-code-mode-host");
      await expect(ask(codex, c, "hello")).rejects.toThrow("codex-code-mode-host");
    }
  });

  it("codex: no folder of its own yet, as before the first start: nothing is made, and it is not signed in", async () => {
    const c = computer();
    rmSync(join(c.home, ".codex"), { recursive: true });
    expect((await codex.look(c)).state).toBe("signedOut");
    expect((await ask(codex, c, "hello")).end).toEqual({ type: "error", kind: "notSignedIn" });
    expect(existsSync(join(c.home, ".codex"))).toBe(false);
  });

  it("codex: garbage, and an end in the middle, are failures", async () => {
    expect((await ask(codex, computer(), "garbage")).end).toMatchObject({ kind: "failed" });
    expect((await ask(codex, computer(), "die")).end).toMatchObject({ kind: "failed" });
  });

  it("codex: a conversation that is gone begins anew", async () => {
    const r = await ask(codex, computer(), "gone", { conversation: "0199a213-81c0-7800-8aa1-000000000000" });
    expect(r).toMatchObject({ end: { type: "done" }, text: "You said: gone" });
  });

  it("codex: isn't started when its own word is that something else is on", async () => {
    for (const [does, says] of [["on:shell_tool", "left this on: shell_tool"], ["on:hooks", "hooks"], ["without:shell_tool", "whether this is off: shell_tool"], ["line:new_shell  stable  true", "doesn't know: new_shell"], ["line:Shell? yes", "can't be read"], ["other", "MCP server other"]] as const) {
      const c = computer();
      c.codexDoes(does);
      const r = await ask(codex, c, "hello");
      expect(r.end).toMatchObject({ kind: "failed", says: expect.stringMatching(/^Codex 0\.180\.0 wasn't started: .*copy a new line in Qixi to get the newest Qixi Connect, or use that Codex\.$/) });
      expect(r.end).toMatchObject({ says: expect.stringContaining(says) });
      expect(r.said).toEqual([]);
      expect((await codex.look(c)).off).toContain(says);
    }
  });

  it("codex: not signed in, by its own status; and a link in its folder can't be hidden", async () => {
    const c = computer();
    unlinkSync(join(c.home, ".codex/auth.json"));
    expect((await codex.look(c)).state).toBe("signedOut");
    expect(readdirSync(join(c.home, ".codex")).sort()).toEqual(["AGENTS.md", "config.toml", "sessions", "skills"]);
    symlinkSync("/etc", join(c.home, ".codex/linked"));
    expect((await codex.look(c)).off).toContain("linked");
  });

  it("antigravity: two at once have settings of their own", async () => {
    const c = computer();
    const two = await Promise.all(["one", "two"].map((n) => {
      const said: string[] = [];
      return agy.ask(c, { text: "look", qixi: { mcp: `https://${n}.test/mcp`, key: KEY }, ms: 30_000, signal: new AbortController().signal, say: (s) => s.type === "text" && said.push(s.text) }).then(() => JSON.parse(said.join("")).mcp as string);
    }));
    expect(two[0]).toContain("one.test");
    expect(two[1]).toContain("two.test");
  });

  it("antigravity: a denied try goes on; a web search, or another MCP server, ends it", async () => {
    expect((await ask(agy, computer(), "denied")).end).toEqual({ type: "done" });
    expect((await ask(agy, computer(), "steps")).end).toEqual({ type: "done" });
    expect((await ask(agy, computer(), "web")).end).toMatchObject({ kind: "failed", says: expect.stringContaining("search_web") });
    expect((await ask(agy, computer(), "other")).end).toMatchObject({ kind: "failed" });
    expect((await ask(agy, computer(), "signedout")).end).toMatchObject({ kind: "notSignedIn" });
  });

  it("a program that can't be started is said to be there but not to start", async () => {
    const c = computer();
    chmodSync(join(c.home, ".local/bin/codex"), 0o644);
    expect((await codex.look(c)).state).toBe("missing");
  });
});

it("Codex's lists are taken for what they say, and nothing is taken for granted", () => {
  const names = ["shell_tool", "apps", "plugins", "hooks", "multi_agent"], mine = JSON.stringify([{ name: "qixi", enabled: true }]);
  const list = (more: Record<string, string> = {}) => names.map((n) => `${n}  stable             ${more[n] ?? "false"}`).join("\n");
  expect(wrongSwitches(list(), mine, true)).toBeUndefined();
  for (const n of names) {
    expect(wrongSwitches(list({ [n]: "true" }), mine, true), n).toMatch(new RegExp(`left this on: ${n}$`));
    expect(wrongSwitches(list().replace(new RegExp(`^${n} .*\\n?`, "m"), ""), mine, true), n).toMatch(new RegExp(`whether this is off: ${n}$`));
  }
  expect(wrongSwitches(`${list()}\nview_image  stable  true`, mine, true)).toMatch(/left this on/);
  // 0.180.0 leaves this one on whatever it is told: it is how a shell runs, and there is none while shell_tool is off.
  expect(wrongSwitches(`${list()}\nunified_exec  stable  true`, mine, true, "0.180.0")).toBeUndefined();
  for (const v of ["0.181.0", "0.180.0-alpha.1", undefined]) expect(wrongSwitches(`${list()}\nunified_exec  stable  true`, mine, true, v), v).toMatch(/left this on: unified_exec$/);
  expect(wrongSwitches(`${list({ shell_tool: "true" })}\nunified_exec  stable  true`, mine, true, "0.180.0")).toMatch(/left this on: shell_tool$/);
  expect(wrongSwitches(`${list()}\npets  stable  true\nsomething_new  under development  false\nguardianv2.thread_context  removed  false\n`, mine, true)).toBeUndefined();
  expect(wrongSwitches(`${list()}\nsomething_new  under development  true`, mine, true)).toMatch(/doesn't know: something_new/);
  for (const l of ["shell_tool  stable  true", "x stable maybe", "Warning: something", "Weird-Name  stable  true"]) expect(wrongSwitches(`${list()}\n${l}`, mine, true), l).toMatch(/can't be read/);
  for (const l of ["none", "{}", "[1]", `[{"name":"qixi"}]`]) expect(wrongSwitches(list(), l, true), l).toMatch(/servers can't be read/);
  expect(wrongSwitches(list(), "[]", true)).toMatch(/doesn't see Qixi/);
  expect(wrongSwitches(list(), "[]", false)).toBeUndefined();
  expect(wrongSwitches(list(), mine, false)).toMatch(/also use the MCP server qixi/);
  expect(wrongSwitches(list(), JSON.stringify([{ name: "qixi", enabled: true }, { name: "x", enabled: true }]), true)).toMatch(/also use/);
});

it("Codex's model is read from its conversation's own file: the last message's, and nothing when it isn't there", () => {
  const c = computer(), at = join(c.own, "said/2026/12/30"), line = (type: string, payload: object) => JSON.stringify({ timestamp: "t", type, payload });
  expect(modelIn(join(c.own, "said"))).toBeUndefined();
  mkdirSync(at, { recursive: true });
  writeFileSync(join(at, "rollout-2026-12-30T07-28-02-aaa.jsonl"), [line("session_meta", { id: "aaa" }), line("turn_context", { model: "gpt-6-sol" }), line("response_item", { text: '"turn_context" {"model":"no"}' }), line("turn_context", { model: "gpt-6-luna" }), '{"type":"turn_con'].join("\n"));
  expect([modelIn(join(c.own, "said"), "aaa"), modelIn(join(c.own, "said")), modelIn(join(c.own, "said"), "bbb")]).toEqual(["gpt-6-luna", "gpt-6-luna", undefined]);
});
it("a long answer is cut where a paragraph ends", () => {
  const t = `${"a".repeat(90)}\n\n${"b".repeat(90)}\n\n${"c".repeat(250)}`;
  const b = blocks(t, 100);
  expect(b.every((x) => x.length <= 100)).toBe(true);
  expect(b.slice(0, 2)).toEqual(["a".repeat(90), "b".repeat(90)]);
  expect(b.join("").replace(/\s/g, "")).toBe(t.replace(/\s/g, ""));
});

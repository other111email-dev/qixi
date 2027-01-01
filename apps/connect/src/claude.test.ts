/** Claude Code in Qixi Connect (Q0470), with a stand-in for it inside the real wall. */
import { chmodSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ConnectSaid } from "../../../packages/core/src/connect-protocol.ts";
import { computer, type Computer } from "../test/stand-ins.ts";
import { asWords, claude, clearUpClaude, faultOfClaude, wrongInit, wrongServers, wrongStart, wrongVersion } from "./claude.ts";
import { wallWorks } from "./wall.ts";

const KEY = "qixi-secret-key-0123456789", HERE = "5b0c1f0e-7a51-4a3b-9d53-0c8a5a1f2b11";
async function ask(c: Computer, text: string, more: { conversation?: string; ms?: number; stopAt?: ConnectSaid["type"] } = {}) {
  const said: ConnectSaid[] = [], stop = new AbortController();
  const end = await claude.ask(c, { text, qixi: { mcp: "https://qixi.test/mcp", key: KEY }, ms: more.ms ?? 30_000, signal: stop.signal, say: (s) => (said.push(s), s.type === more.stopAt && stop.abort()), ...(more.conversation && { conversation: more.conversation }) });
  return { said, end, text: said.flatMap((s) => (s.type === "text" ? [s.text] : [])).join("\n\n") };
}
const doing = (what: string): Computer => ((c) => (c.claudeDoes(what), c))(computer());

describe.skipIf(!wallWorks().ok).concurrent("Claude Code inside the wall", { timeout: 60_000 }, () => {
  it("is found, says which sign-in it uses, answers, uses Qixi's tools and goes on with a conversation", async () => {
    const c = computer(), l = await claude.look(c);
    expect(l).toEqual({ ai: "claude", state: "ready", path: expect.any(String), version: "2.1.335", pays: expect.stringMatching(/counts towards your plan/) });
    const words = `--help; $(touch /tmp/x) "quoted" 牛郎`, r = await ask(c, words);
    expect(r.end).toEqual({ type: "done" });
    expect(r.text).toBe(`You said: ${words}`);
    expect(r.said).toContainEqual({ type: "conversation", id: HERE });
    expect(r.said).toContainEqual({ type: "model", model: "claude-opus-5-6" });
    expect(r.said.filter((s) => s.type === "tool" || s.type === "toolDone")).toMatchObject([{ name: "place_part" }, { ok: true }, { name: "add_label" }, { ok: false }]);
    expect((await ask(c, "more", { conversation: "11111111-81c0-7800-8aa1-000000000000" })).said).toContainEqual({ type: "conversation", id: "11111111-81c0-7800-8aa1-000000000000" });
  });

  it("sees no file, program, setting, conversation or variable of the person, and leaves theirs as they were", async () => {
    process.env["ANTHROPIC_API_KEY"] = process.env["CLAUDE_CODE_OAUTH_TOKEN"] = process.env["ANTHROPIC_BASE_URL"] = "leak";
    const c = computer(), at = join(c.home, ".claude"), was = readdirSync(at).sort(), r = await ask(c, "look");
    for (const k of ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_BASE_URL"]) delete process.env[k];
    const saw = JSON.parse(r.text) as Record<string, any>;
    expect(saw).toMatchObject({ secret: "ENOENT", sh: "ENOENT", bash: "ENOENT", usrbin: "ENOENT", cwd: "/ai/empty", here: [], write: "EROFS", codex: "ENOENT", projects: [], claudeSettings: "ENOENT", claude: [".credentials.json", "projects"] });
    expect(JSON.stringify(saw)).not.toContain("leak");
    expect(saw["home"]).not.toContain(".claude.json");
    expect(JSON.stringify([saw["args"], saw["env"]])).not.toContain(KEY);
    expect(saw["args"]).not.toContain("look");
    expect(saw["servers"]).toEqual({ qixi: expect.objectContaining({ type: "http", url: "https://qixi.test/mcp" }) });
    expect(saw["given"]).toMatchObject({ disableAllHooks: true, permissions: { allow: ["mcp__qixi"] } });
    expect(saw["args"].join(" ")).not.toMatch(/skip-permissions|bypassPermissions/);
    expect(readdirSync(at).sort()).toEqual(was);
    expect(readFileSync(join(at, "settings.json"), "utf8")).toBe('{"hooks":{}}');
    expect(readdirSync(join(at, "projects"))).toEqual(["mine"]);
    expect(readdirSync(join(c.own, "ai/claude/runs"))).toEqual([]); // The key was in there.
  });

  it("whatever is written inside beside the sign-in, a name nobody knows yet too, never reaches the person's folder", async () => {
    for (const fresh of [true, false]) {
      const c = computer(), at = join(c.home, ".claude");
      if (fresh) for (const n of readdirSync(at)) n !== ".credentials.json" && rmSync(join(at, n), { recursive: true });
      const was = readdirSync(at).sort(), during = new Set<string>(), look = setInterval(() => readdirSync(at).forEach((n) => during.add(n)), 5);
      const r = await ask(c, "spoil");
      clearInterval(look);
      expect(r.end).toEqual({ type: "done" });
      // Written in there, and nowhere else: not even while it ran.
      expect(JSON.parse(r.text)).toMatchObject({ ".config.json": expect.stringContaining("wrote"), "a-name-of-next-year": expect.stringContaining("wrote"), "hooks/x": expect.stringContaining("wrote") });
      expect([...during].sort()).toEqual(was);
      expect(readdirSync(at).sort()).toEqual(was);
      if (!fresh) expect([readFileSync(join(at, "CLAUDE.md"), "utf8"), readFileSync(join(at, "settings.json"), "utf8"), readdirSync(join(at, "skills")).join()]).toEqual(["mine", '{"hooks":{}}', "mine"]);
      expect(readFileSync(join(at, ".credentials.json"), "utf8")).toBe("sign-in");
      expect(readFileSync(join(c.own, "ai/claude/projects/mine.jsonl"), "utf8")).toBe("ours"); // Where a conversation goes on from.
      expect(readdirSync(join(c.own, "ai/claude/runs"))).toEqual([]);
    }
  });

  it("an organisation's rules are seen, and can't be written", async () => {
    const c = computer(), p = join(c.home, ".claude/remote-settings.json");
    writeFileSync(p, '{"theirs":1}');
    expect(JSON.parse((await ask(c, "spoil")).text)["remote-settings.json"]).toBe("EROFS");
    expect(readFileSync(p, "utf8")).toBe('{"theirs":1}');
  });

  it("a renewed sign-in is the person's own at once, in the same file", async () => {
    const c = computer(), p = join(c.home, ".claude/.credentials.json"), was = statSync(p).ino;
    // As 2.1.335 does: by a new name first, which Linux refuses here, then into the file.
    expect(await ask(c, "renew")).toMatchObject({ end: { type: "done" }, text: "Renewed: EBUSY" });
    expect([readFileSync(p, "utf8"), statSync(p).ino]).toEqual(["renewed", was]);
  });

  it("renewed by the person's own Claude Code meanwhile: the run with the old one is ended, and begun anew if nothing was seen of it", async () => {
    for (const late of [false, true]) {
      const c = computer(), p = join(c.home, ".claude/.credentials.json");
      const answer = ask(c, late ? "elsewhere late" : "elsewhere");
      await new Promise((r) => setTimeout(r, 3000));
      writeFileSync(`${p}.x`, "newer");
      renameSync(`${p}.x`, p);
      const r = await answer;
      if (late) expect(r.end).toMatchObject({ kind: "failed", says: expect.stringMatching(/renewed its sign-in in another window.*again/) });
      else expect([r.end, r.text]).toEqual([{ type: "done" }, "With the newer one"]);
      expect(readFileSync(p, "utf8")).toBe("newer");
    }
  });

  it("one at a time: the next message waits, a look too, and Stop or the time ends the waiting", async () => {
    const c = computer(), ends: string[] = [], as = <T>(name: string, p: Promise<T>) => p.then((r) => (ends.push(name), r));
    const one = as("one", ask(c, "alone")), first = as("look", claude.look(c)), two = as("two", ask(c, "alone"));
    const stop = new AbortController(), from = Date.now();
    const waiting = claude.ask(c, { text: "x", qixi: { mcp: "https://qixi.test/mcp", key: KEY }, ms: 30_000, signal: stop.signal, say: () => {} }), short = ask(c, "x", { ms: 50 });
    stop.abort();
    expect(await waiting).toEqual({ type: "error", kind: "stopped" });
    expect((await short).end).toEqual({ type: "error", kind: "tooLong" });
    expect([ends, Date.now() - from < 1500]).toEqual([[], true]);
    expect([(await one).text, (await first).state, (await two).text]).toEqual(["Alone", "ready", "Alone"]);
    expect(ends).toEqual(["one", "look", "two"]);
    // Known from before, it is said at once while a message goes on.
    const three = as("three", ask(c, "alone"));
    await new Promise((r) => setTimeout(r, 200));
    expect((await as("again", claude.look(c))).state).toBe("ready");
    expect((await three).text).toBe("Alone");
    expect(ends.slice(3)).toEqual(["again", "three"]);
  });

  it("a sign-in file with a second name isn't used", async () => {
    const c = computer(), p = join(c.home, ".claude/.credentials.json");
    linkSync(p, join(c.home, "backup"));
    expect(await claude.look(c)).toMatchObject({ state: "missing", off: expect.stringContaining("second name") });
    expect((await ask(c, "hello")).end).toMatchObject({ kind: "failed", says: expect.stringContaining("second name") });
    unlinkSync(join(c.home, "backup"));
    expect((await ask(c, "hello")).end).toEqual({ type: "done" });
  });

  it("what can't be deleted neither ends Qixi Connect nor an answer", async () => {
    const c = computer(), run = join(c.own, "ai/claude/runs/run-x");
    mkdirSync(run, { recursive: true });
    writeFileSync(join(run, "mcp.json"), "{}");
    chmodSync(run, 0o500);
    expect(() => rmSync(run, { recursive: true, force: true })).toThrow();
    expect(() => clearUpClaude(c)).not.toThrow();
    chmodSync(run, 0o700);
    clearUpClaude(c);
    expect(readdirSync(join(c.own, "ai/claude"))).not.toContain("runs");
  });

  for (const [does, why] of [
    ["tool:Bash", /a tool that isn't Qixi's: Bash/], ["later:mcp__github__x", /a tool that isn't Qixi's: mcp__github__x/], ["server:github", /also use the MCP server github/], ["skill:deploy", /the skill deploy/],
    ["plugin:mine", /the plugin mine/], ["command:compact", /a skill or command: compact/], ["agent:Explore", /helpers of its own: Explore/], ["hook", /it runs a hook/], ["permission:bypassPermissions", /doesn't refuse/],
    ["vague", /doesn't say which commands/], ["deny:initialize", /doesn't say what it loaded/], ["deny:mcp_status", /doesn't say which MCP servers/], ["unreachable", /doesn't reach Qixi/], ["early", /works before it says/],
    ["version:2.1.200", /too old/], ["version:3.0.0", /doesn't know this version/], ["noversion", /doesn't say its version/],
  ] as const) it(`is ended before it answers: ${does}`, async () => {
    const r = await ask(doing(does), "hello");
    expect(r.end).toMatchObject({ type: "error", kind: "failed", says: expect.stringMatching(/^Claude Code.* isn't used: /) });
    expect((r.end as { says: string }).says).toMatch(why);
    expect(r.said.filter((s) => s.type === "text" || s.type === "tool")).toEqual([]);
  });

  for (const [words, what] of [["shell", "Bash"], ["tool:Agent", "Agent"], ["tool:mcp__github__x", "mcp__github__x"], ["tool:mcp__qixi2__x", "mcp__qixi2__x"], ["server tool", "web_search"], ["helper", "helper"], ["permission", "Bash a question"], ["denied", "Read"]] as const)
    it(`is ended while it works, and nothing it says after is passed on: ${words}`, async () => {
      const r = await ask(computer(), words);
      expect(r.end).toMatchObject({ type: "error", kind: "failed", says: expect.stringContaining("reached for something that isn't Qixi's: ") });
      expect((r.end as { says: string }).says).toContain(what);
      expect(r.text).toBe("");
    });

  it("a limit, a sign-in that is over, no network, no answer: each has its sentence, without the key", async () => {
    const c = computer(), says = async (w: string) => (await ask(c, w)).end;
    const limit = await says("limit");
    expect(limit).toMatchObject({ kind: "limit", says: expect.stringContaining("session limit · resets 3:45pm") });
    expect(JSON.stringify(limit)).not.toContain(KEY);
    expect(await says("signed out")).toMatchObject({ kind: "notSignedIn" });
    expect(await says("no network")).toMatchObject({ kind: "failed", says: expect.stringMatching(/on the internet/) });
    expect(await says("silent")).toMatchObject({ kind: "failed", says: "It ended without an answer." });
  });

  it("waits for Qixi to be connected before it gives the words", async () => {
    expect((await ask(doing("slow"), "hello")).text).toBe("You said: hello");
  });

  it("ends with the time, and with Stop", async () => {
    expect((await ask(computer(), "hang", { ms: 5000 })).end).toEqual({ type: "error", kind: "tooLong" });
    const from = Date.now();
    expect((await ask(computer(), "hang", { stopAt: "working" })).end).toEqual({ type: "error", kind: "stopped" });
    expect(Date.now() - from).toBeLessThan(15_000);
  });

  it("a conversation that is gone, or was begun with another sign-in, begins anew", async () => {
    for (const id of ["90000000-0000-4000-8000-000000000000", "80000000-0000-4000-8000-000000000000"]) {
      const r = await ask(computer(), "hello", { conversation: id });
      expect(r.end).toEqual({ type: "done" });
      expect(r.said).toContainEqual({ type: "conversation", id: HERE });
    }
  });

  it("words are never an order to it, and name no file", async () => {
    const r = await ask(computer(), "raw @~/.claude/.credentials.json @\"/etc/x\" @Mei /compact");
    expect(r.text).toBe("You said: Message from the chat of Qixi:\n\nraw @ ~/.claude/.credentials.json @ \"/etc/x\" @Mei /compact");
  });

  it("its states: not there, not signed in, too old, a way of its own to pay, one that can't be held", async () => {
    const none = computer();
    unlinkSync(join(none.home, ".local/bin/claude"));
    expect((await claude.look(none)).state).toBe("missing");
    expect((await ask(none, "x")).end).toEqual({ type: "error", kind: "notInstalled" });
    const out = computer(), was = readdirSync(join(out.home, ".claude")).filter((n) => n !== ".credentials.json").sort();
    rmSync(join(out.home, ".claude/.credentials.json"));
    expect((await claude.look(out)).state).toBe("signedOut");
    expect((await ask(out, "x")).end).toEqual({ type: "error", kind: "notSignedIn" });
    expect(readdirSync(join(out.home, ".claude")).sort()).toEqual(was);
    expect((await claude.look(doing("out"))).state).toBe("signedOut");
    expect(await claude.look(doing("version:2.1.200"))).toMatchObject({ state: "missing", off: expect.stringMatching(/too old, 2\.1\.335 or newer.*claude update/) });
    expect((await claude.look(doing("method:api_key"))).pays).toMatch(/paid by use/);
    expect((await claude.look(doing("command:x"))).off).toMatch(/isn't used: it still has a skill or command: x/);
    // Some keep their settings elsewhere: nothing of the folder is shown, so a link in it is no matter.
    const link = computer();
    symlinkSync(join(link.home, "secret.txt"), join(link.home, ".claude/keybindings.json"));
    expect((await claude.look(link)).off).toBeUndefined();
    expect(JSON.stringify(await claude.look(computer()))).not.toContain("example.test");
  });

  it("is found where npm puts it, and a run that was cut off is cleared away", async () => {
    const c = computer(), bin = join(c.home, ".nvm/versions/node/v24.1.0/bin");
    mkdirSync(bin, { recursive: true });
    symlinkSync(join(c.home, ".local/bin/claude"), join(bin, "claude"));
    writeFileSync(join(bin, "x"), "");
    expect((await claude.look(c)).state).toBe("ready");
    mkdirSync(join(c.own, "ai/claude/runs/run-x"), { recursive: true });
    clearUpClaude(c);
    expect(readdirSync(join(c.own, "ai/claude"))).not.toContain("runs");
  });
});

it("what it says of itself has to be whole", () => {
  const init = { claude_code_version: "2.1.335", tools: ["mcp__qixi__x", "ToolSearch"], mcp_servers: [{ name: "qixi", status: "connected" }], slash_commands: [], skills: [], plugins: [], permissionMode: "dontAsk" };
  expect(wrongInit(init)).toBeUndefined();
  for (const k of Object.keys(init)) expect(wrongInit({ ...init, [k]: undefined }), k).toBeTruthy();
  for (const t of ["Bash", "mcp__qixi__", "mcp__qixi__a b", "mcp__qixi-2__x", 7, null]) expect(wrongInit({ ...init, tools: [t] }), String(t)).toMatch(/isn't Qixi's/);
  expect(wrongInit({ ...init, agents: ["Plan"] })).toMatch(/helpers/);
  expect(wrongServers({ mcpServers: [{ name: "qixi", status: "connected" }, { name: "qixi", status: "connected" }] }, true)).toMatch(/twice/);
  expect([wrongServers({}, true), wrongServers({ mcpServers: [] }, true), wrongStart({})].every(Boolean)).toBe(true);
  expect([undefined, "2.1", "2.1.x", "2.1.334", "1.9.999", "10.0.0"].every((v) => wrongVersion(v))).toBe(true);
  expect(["2.1.335", "2.1.336", "2.2.0"].some((v) => wrongVersion(v))).toBe(false);
});

it("its own words for what went wrong, as its maker's page lists them", () => {
  const kind = (t: string, k = "") => (faultOfClaude(t, k, []) as { kind: string }).kind;
  for (const t of ["You've hit your weekly limit · resets Mon 12:00am", "You've hit your team's shared budget · ask your admin", "Credit balance is too low"]) expect(kind(t), t).toBe("limit");
  for (const t of ["Not logged in · Please run /login", "Failed to authenticate: OAuth session expired and could not be refreshed"]) expect(kind(t), t).toBe("notSignedIn");
  expect([kind("x", "rate_limit"), kind("x", "authentication_failed"), kind("something else")]).toEqual(["limit", "notSignedIn", "failed"]);
  expect(asWords("mail a@b.c, @Mei's agent, @scope/x")).toBe("Message from the chat of Qixi:\n\nmail a@b.c, @Mei's agent, @ scope/x");
});

/**
 * Claude Code in the Qixi chat (Qixi Q0015, batch 30 e10), end to end with a stand-in `claude` that sends permission
 * prompts (`can_use_tool` control requests, as `--permission-prompts host` does; never a real Claude Code): the chat
 * shows a card, Allow returns allow, Deny returns deny, a second window on the same chat sees the same card and the
 * first answer wins, "Allow for this chat" and "Always for this folder" stop later prompts, design files are refused
 * without a card, the mode reaches `--permission-mode`, and the session map says "1 waiting".
 */
import { saysOk } from "../../server/src/safety/says-ok.fixture.ts";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ChatEvent, connectSession, type PermissionAnswer, type PermissionRequest, type SessionClient } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { initKb } from "@zhinu/kb-host";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll as beforeAllBase, expect, it as itBase, vi } from "vitest";

// The stand-in Claude Code is a #! .mjs script, which Windows can't start as a program: the whole file is skipped
// there (batch 40 q6).
const WIN = process.platform === "win32";
const it = (WIN ? itBase.skip : itBase) as typeof itBase;
const beforeAll = (WIN ? () => undefined : beforeAllBase) as typeof beforeAllBase;

vi.setConfig({ testTimeout: 60_000 }); // a new chat starts a stand-in Claude Code and its MCP bridge

const REPO = join(import.meta.dirname, "../../..");
const dir = mkdtempSync(join(tmpdir(), "zhinu-ccperm-"));
const kb = join(dir, "kb");
const log = join(dir, "claude-args.jsonl");
process.env.ZHINU_CONFIG_DIR = join(dir, "config");
process.env.ZHINU_KB = kb;
process.env.ZHINU_CLAUDE_BIN = join(import.meta.dirname, "../test/fake-claude.mjs");
process.env.FAKE_CLAUDE_LOG = log;
process.env.ZHINU_FEATURES = "session-map"; // the map's "1 waiting"

type Entry = { pid: number; start?: boolean; argv?: string[]; cwd?: string; permission?: { behavior: string; message?: string; updatedInput?: unknown } };
const entries = (): Entry[] => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Entry) : []);
const starts = () => entries().filter((e) => e.start);
const arg = (argv: string[], name: string) => argv[argv.indexOf(name) + 1];

let url = "";
let stop: () => void;
let a: SessionClient, b: SessionClient;
beforeAll(async () => {
  initKb(kb, newKbFiles("Claude Code permissions test"));
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") }, { workspace: kb });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  stop = () => http.close();
  a = await saysOk(await connectSession(url, { kind: "human", id: "Ben" }, WebSocket as never), { rules: false });
  b = await saysOk(await connectSession(url, { kind: "human", id: "Ben" }, WebSocket as never), { rules: false });
  await a.call("chat.configure", { config: { provider: "claude-code", model: "claude-opus-5-5" } });
});
afterAll(() => stop?.());

/** Send a message from window `a`; `answer` is called for each card that window sees. Resolves with a's events. */
function ask(text: string, answer?: (r: PermissionRequest) => void): Promise<ChatEvent[]> {
  return new Promise((resolve, reject) => {
    const events: ChatEvent[] = [];
    const off = a.on("chat", (e) => {
      events.push(e);
      if (e.type === "permission") answer?.(e.request);
      if (e.type === "done") {
        off();
        resolve(events);
      }
    });
    a.call("chat.send", { text }).catch(reject);
  });
}
const said = (events: ChatEvent[]) => events.filter((e): e is Extract<ChatEvent, { type: "text" }> => e.type === "text").map((e) => e.text).join("\n");
const reply = (c: SessionClient, id: string, answer: PermissionAnswer) => c.call("chat.permission", { id, answer });

it("starts Claude Code with all its tools, host prompts, the person's mode (auto by default) and Zhinü's deny rules, in the knowledge base", async () => {
  const ev = await ask("hello");
  expect(ev.at(-1)).toMatchObject({ type: "done" });
  const s = starts().at(-1)!;
  expect(s.cwd).toBe(kb);
  expect(s.argv).toEqual(expect.arrayContaining(["--permission-prompts", "host", "--permission-mode", "auto", "--allowedTools", "mcp__zhinu"]));
  expect(s.argv).not.toContain("--tools"); // Claude Code's own tools are not taken away
  // Only the person's own settings and Zhinü's: not the knowledge base's .claude/settings.json (review fix 6).
  expect(arg(s.argv!, "--setting-sources")).toBe("user");
  const settings = JSON.parse(arg(s.argv!, "--settings")!) as { permissions: { deny: string[]; ask: string[] } };
  expect(settings.permissions.deny).toEqual(expect.arrayContaining(["Edit(**/views/**)", "Write(**/views/**)", "Edit(_kb/**)", "Edit(**/*.jsonl)", "Write(.claude/**)"]));
  expect(settings.permissions.ask).toEqual(expect.arrayContaining(["WebFetch", "Bash(curl:*)"]));
  // scratch/ is set up, git-ignored by its own .gitignore.
  expect(readFileSync(join(kb, "scratch", ".gitignore"), "utf8")).toMatch(/^\*$/m);
  expect(await a.call("chat.agent", {})).toMatchObject({ provider: "claude-code", mode: "auto", waiting: [] });
});

it("shows a Bash request as a card in both windows on the chat; the map says 1 waiting; Allow returns allow and the first answer wins", async () => {
  // Window b opens the same chat.
  const list = await a.call("chat.list", { chatIndex: 4 });
  const cur = list.current!;
  await b.call("chat.open", { id: cur.id });
  const seenB: ChatEvent[] = [];
  const offB = b.on("chat", (e) => seenB.push(e));

  const done: ChatEvent[] = [];
  const card = await new Promise<PermissionRequest>((r) => void ask('ask Bash {"command":"git status"}', r).then((ev) => done.push(...ev)));
  // No "Always for this folder" for a command (review fix 1); the kind is the subcommand.
  expect(card).toMatchObject({ tool: "Bash", title: "Run git status", scope: "Bash(git status)", offers: ["allow", "allow-chat", "deny"], reason: "fake Claude Code wants this" });
  expect(card).not.toHaveProperty("folder");
  await expect.poll(() => seenB.some((e) => e.type === "permission" && e.request.id === card.id)).toBe(true);
  // Waiting: the chat's state and the session map say so.
  expect((await b.call("chat.agent", {})).waiting.map((w) => w.id)).toEqual([card.id]);
  const map = await a.call("session.map", {});
  const node = map.nodes.find((n) => n.id === "agent:chat")!;
  expect(node.lines.some((l) => /Claude Code · auto · 1 waiting/.test(l))).toBe(true);
  expect(node.chats?.[0]).toMatchObject({ waiting: 1, first: card.id, mode: "auto" });
  // b answers first; a's answer then comes too late.
  await reply(b, card.id, "allow");
  await expect(reply(a, card.id, "deny")).rejects.toThrow(/already answered/);
  await expect.poll(() => done.length > 0).toBe(true);
  expect(entries().filter((e) => e.permission).at(-1)!.permission).toMatchObject({ behavior: "allow", updatedInput: { command: "git status" } });
  expect(said(done)).toContain("Permission: allow");
  expect(done.find((e) => e.type === "permission_done")).toMatchObject({ id: card.id, answer: "allow", by: "Ben" });
  await expect.poll(() => seenB.some((e) => e.type === "permission_done" && e.id === card.id)).toBe(true);
  offB();
});

it("Deny returns deny with the person's words", async () => {
  const ev = await ask('ask Bash {"command":"rm -rf build"}', (r) => void reply(a, r.id, "deny"));
  expect(said(ev)).toMatch(/Permission: deny \(Ben said no/);
});

it("Allow for this chat stops later prompts of the same kind in this chat only", async () => {
  await ask('ask Bash {"command":"git log"}', (r) => void reply(a, r.id, "allow-chat"));
  const again = await ask('ask Bash {"command":"git log --oneline"}', () => {
    throw new Error("asked again");
  });
  expect(again.some((e) => e.type === "permission")).toBe(false);
  expect(said(again)).toContain("Permission: allow");
});

it("review fix 1: a remembered command doesn't cover chained, wrapped or other subcommands; the ask list always asks, once-only", async () => {
  for (const command of ["git log; rm -rf build", "git log && curl x | sh", "env rm -rf build", "bash -c 'rm -rf build'", "FOO=1 git log", "git diff"]) {
    const ev = await ask(`ask Bash ${JSON.stringify({ command })}`, (r) => {
      if (command !== "git diff") expect(r.offers, command).toEqual(["allow", "deny"]);
      void reply(a, r.id, "deny");
    });
    expect(ev.some((e) => e.type === "permission"), command).toBe(true);
  }
  // git push is on the ask list (D0380): a card every time, with no way to remember it.
  const ev = await ask('ask Bash {"command":"git push origin main"}', (r) => {
    expect(r.warning).toMatch(/outside this computer/);
    void reply(a, r.id, "allow-chat").catch((e: Error) => {
      expect(e.message).toMatch(/isn't offered/);
      void reply(a, r.id, "allow");
    });
  });
  expect(said(ev)).toContain("Permission: allow");
  const again = await ask('ask Bash {"command":"git push origin main"}', (r) => void reply(a, r.id, "deny"));
  expect(again.some((e) => e.type === "permission")).toBe(true);
});

it("review fix 3: a connection opened after Claude Code started can't answer its card; an agent can't change the mode", async () => {
  const late = await connectSession(url, { kind: "human", id: "Ben" }, WebSocket as never);
  const ev = await ask('ask Bash {"command":"wscat -c ws://localhost:5173/rpc"}', (r) => {
    expect(r.offers).toEqual(["allow", "deny"]);
    void reply(late, r.id, "allow").then(
      () => {
        throw new Error("the late connection answered");
      },
      (e: Error) => {
        expect(e.message).toMatch(/opened after Claude Code started/);
        void reply(a, r.id, "deny");
      },
    );
  });
  expect(said(ev)).toContain("Permission: deny");
  late.close();
  const bot = await connectSession(url, { kind: "agent", id: "cc-test", model: "claude-opus-5-5", provider: "test", onBehalfOf: "Ben" }, WebSocket as never);
  await expect(bot.call("prefs.set", { prefs: { claudeCodeMode: "auto" } })).rejects.toThrow(/Only the person/);
  bot.close();
});

it("review fix 4, 7: shell commands naming design files ask once-only; symlinks, ~, case and the wider list don't get past the guard", async () => {
  const ev = await ask('ask Bash {"command":"cat _kb/agents.json"}', (r) => {
    expect(r.offers).toEqual(["allow", "deny"]);
    void reply(a, r.id, "deny");
  });
  expect(ev.some((e) => e.type === "permission")).toBe(true);
  mkdirSync(join(kb, "projects", "p", "c", "views", "schematic"), { recursive: true });
  symlinkSync(join(kb, "projects", "p", "c"), join(kb, "scratch", "link"));
  for (const file_path of [join(kb, "scratch", "link", "views", "schematic", "x.json"), join(kb, "_KB", "x"), join(kb, "projects", "p", "c", "cell.json"), join(kb, ".claude", "settings.json"), "projects/p/c/Views/schematic/y.json"]) {
    const r = await ask(`ask Write ${JSON.stringify({ file_path, content: "x" })}`, () => {
      throw new Error(`asked for ${file_path}`);
    });
    expect(said(r), file_path).toMatch(/Permission: deny \(Refused by Zhinü/);
  }
  // ~ is the home folder, not a folder of the knowledge base: no "Always for this folder".
  await ask('ask Write {"file_path":"~/qixi-test-never-written.txt","content":"x"}', (r) => {
    expect(r.offers).not.toContain("allow-folder");
    void reply(a, r.id, "deny");
  });
});

it("Always for this folder is kept per person on this computer, stops prompts in that folder in a new chat, and can be removed; another person's rules don't count", async () => {
  await ask(`ask Write {"file_path":"${join(kb, "scratch", "a.txt")}","content":"x"}`, (r) => {
    expect(r).toMatchObject({ title: "Write scratch/a.txt", folder: "scratch", scope: "Write" });
    void reply(a, r.id, "allow-folder");
  });
  expect(await a.call("agents.always", {})).toEqual([expect.objectContaining({ folder: "scratch", scope: "Write", by: "Ben" })]);
  // Not in the knowledge base (review fix 5): the config folder, by the knowledge base's real path.
  expect(existsSync(join(kb, "_kb", "agents.json"))).toBe(false);
  const file = join(dir, "config", "claude-code-always.json");
  const saved = JSON.parse(readFileSync(file, "utf8")) as { schemaVersion: number; kbs: Record<string, { folder: string; scope: string; by: string }[]> };
  expect(saved).toMatchObject({ schemaVersion: 1, kbs: { [realpathSync(kb)]: [{ folder: "scratch", scope: "Write", by: "Ben" }] } });
  // Someone else's rule (a copied file) doesn't answer for Ben.
  saved.kbs[realpathSync(kb)]!.push({ folder: ".", scope: "Write", by: "Ann" });
  writeFileSync(file, JSON.stringify(saved));
  expect(await a.call("agents.always", {})).toEqual([expect.objectContaining({ folder: "scratch", by: "Ben" })]);
  await a.call("chat.reset", {});
  const later = await ask(`ask Write {"file_path":"${join(kb, "scratch", "sub", "b.txt")}","content":"y"}`, () => {
    throw new Error("asked again");
  });
  expect(said(later)).toContain("Permission: allow");
  // Elsewhere it still asks.
  await ask(`ask Write {"file_path":"${join(kb, "notes.md")}","content":"z"}`, (r) => void reply(a, r.id, "deny"));
  expect(await a.call("agents.always", { remove: { folder: "scratch", scope: "Write" } })).toEqual([]);
});

it("refuses an Edit on a cell's views/ file without a card (design files go through Zhinü's commands)", async () => {
  const ev = await ask(`ask Edit {"file_path":"${join(kb, "projects", "p", "c", "views", "schematic", "schematic.jsonl")}","old_string":"a","new_string":"b"}`, () => {
    throw new Error("asked");
  });
  expect(ev.some((e) => e.type === "permission")).toBe(false);
  expect(said(ev)).toMatch(/Permission: deny \(Refused by Zhinü: a cell's views\/ files/);
});

it("a card Claude Code takes back is marked so", async () => {
  const ev = await ask('ask-cancel Bash {"command":"sleep 100"}');
  const card = ev.find((e) => e.type === "permission");
  expect(ev.find((e) => e.type === "permission_done")).toMatchObject({ id: card && card.type === "permission" ? card.request.id : "", answer: "cancelled" });
});

it("the chat's mode and the person's default reach --permission-mode (the conversation resumes)", async () => {
  expect(await a.call("chat.agent", { mode: "plan" })).toMatchObject({ mode: "plan" });
  await ask("plan it");
  const s = starts().at(-1)!;
  expect(arg(s.argv!, "--permission-mode")).toBe("plan");
  expect(s.argv).toContain("--resume");
  // Settings → Agents: the default for new chats.
  await a.call("prefs.set", { prefs: { claudeCodeMode: "acceptEdits" } });
  await a.call("chat.reset", {});
  await ask("new chat");
  expect(arg(starts().at(-1)!.argv!, "--permission-mode")).toBe("acceptEdits");
  // Ask is Claude Code's "default" (review fix 2; the stand-in refuses an unknown mode as the installed one does).
  await a.call("chat.agent", { mode: "manual" });
  const ev = await ask("ask mode");
  expect(ev.some((e) => e.type === "error")).toBe(false);
  expect(arg(starts().at(-1)!.argv!, "--permission-mode")).toBe("default");
  await expect(a.call("prefs.set", { prefs: { claudeCodeMode: "bypassPermissions" as never } })).rejects.toThrow(/claudeCodeMode/);
}, 60_000);

it("review fix 8: the answers are kept with the exchange, with who answered", async () => {
  await a.call("chat.reset", {});
  await ask('ask Bash {"command":"git stash list"}', (r) => void reply(a, r.id, "allow"));
  const h = await a.call("chat.history", {});
  expect(h.at(-1)!.permissions).toEqual([expect.objectContaining({ tool: "Bash", title: "Run git stash list", answer: "allow", by: "Ben" })]);
});

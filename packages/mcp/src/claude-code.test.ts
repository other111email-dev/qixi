/**
 * Chat through Claude Code (D0027, D0155), end to end: the session server starts a
 * stand-in `claude` program, which runs the real MCP bridge it was handed and
 * calls a Zhinü tool for each stream-json message. Checks the arguments, the
 * agent's identity in the design's history, one process for a whole chat, Stop,
 * restarting on a model change, and resuming after a reconnect or idle stop.
 */
import { saysOk } from "../../server/src/safety/says-ok.fixture.ts";
import { mkdtempSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, type ChatEvent, connectSession, type SessionClient } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, expect, it as itBase } from "vitest";

// The stand-in Claude Code is a #! .mjs script, which Windows can't start as a program: these are skipped there
// (batch 40 q6). The server still starts, so beforeAll / afterAll run as usual.
const it = (process.platform === "win32" ? itBase.skip : itBase) as typeof itBase;
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
const KB = (process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"))); // never save into the real workspace from tests

const REPO = join(import.meta.dirname, "../../..");
const dir = mkdtempSync(join(tmpdir(), "zhinu-cc-"));
const log = join(dir, "claude-args.jsonl");
process.env.ZHINU_CONFIG_DIR = dir;
process.env.ZHINU_CLAUDE_BIN = join(import.meta.dirname, "../test/fake-claude.mjs");
process.env.FAKE_CLAUDE_LOG = log;

type Entry = { pid: number; start?: boolean; argv?: string[]; cwd?: string; msg?: string; tools?: number; interrupt?: boolean };
const entries = (): Entry[] => readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Entry);
const starts = () => entries().filter((e) => e.start);
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const until = async (ok: () => boolean, ms = 10_000) => {
  for (const t0 = Date.now(); !ok(); ) {
    if (Date.now() - t0 > ms) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 50));
  }
};

let url = "";
let stop: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  stop = () => http.close();
});
afterAll(() => stop());

function ask(c: SessionClient, text: string, onEvent?: (e: ChatEvent) => void): Promise<ChatEvent[]> {
  return new Promise((resolve, reject) => {
    const events: ChatEvent[] = [];
    const off = c.on("chat", (e) => {
      events.push(e);
      onEvent?.(e);
      if (e.type === "done") {
        off();
        resolve(events);
      }
    });
    c.call("chat.send", { text }).catch(reject);
  });
}

it("runs one Claude Code process for a whole chat, with Zhinü's tools and its identity; Stop keeps the chat; a model change restarts it", async () => {
  const c = await saysOk(await connectSession(url, { kind: "human", id: "Ben" }, WebSocket as never), { rules: false });
  const st = await c.call("chat.configure", { config: { provider: "claude-code", model: "claude-opus-5-5" } });
  expect(st.claudeCode).toMatchObject({ installed: true, loggedIn: true });
  await c.call("cell.open", { id: "fixture/rc_filter" });

  const txn = new Promise<{ actor: Actor }>((r) => c.on("txn", r));
  const first = await ask(c, "show me R1");
  expect(first.map((e) => e.type)).toEqual(["tool_call", "tool_result", "text", "by", "done"]);
  expect(first[0]).toMatchObject({ name: "highlight" });
  expect(first[1]).toMatchObject({ isError: false });

  // The change came through the MCP bridge, as Claude Code, on Ben's behalf.
  const { actor } = await txn;
  expect(actor).toMatchObject({ kind: "agent", model: "claude-opus-5-5", provider: "anthropic (cloud) via Claude Code, Zhinü chat", onBehalfOf: "Ben" });
  expect(actor.id).toMatch(/^claude-code-/);

  // Five messages, one process (so one bridge start), every tool there each time.
  // The change is saved within a second, and the KiCad file is a cell from then on (Qixi Q0084): waited for, so that what
  // the next messages say doesn't depend on how fast they are sent.
  await expect.poll(async () => (await c.call("window.target", {})) as object, { timeout: 10_000 }).toMatchObject({ designId: "rc_filter" });

  for (const t of ["two", "three", "four", "five"]) expect((await ask(c, t)).findLast((e) => e.type === "text")).toEqual({ type: "text", text: "Done (sess-1)." });
  expect(starts()).toHaveLength(1);
  const [s] = starts();
  const msgs = entries().filter((e) => e.msg !== undefined);
  // The conversation's first message says where the person is (Zhinü D0447), the second the cell's new id; the rest don't,
  // nothing having changed.
  expect(msgs[0]!.msg).toMatch(/^\[Where the person is now: Zhinü; design "[^"]*" \(`fixture\/rc_filter`\)\.\]\n+show me R1$/);
  expect(msgs[1]!.msg).toMatch(/^\[Where the person is now: Zhinü; design "[^"]*" \(`rc_filter`\)\.\]\n+two$/);
  expect(msgs.slice(2).map((m) => m.msg)).toEqual(["three", "four", "five"]);
  expect(msgs.every((m) => m.pid === s!.pid && m.tools === msgs[0]!.tools && m.tools! > 40)).toBe(true);
  expect(s!.argv).toEqual(expect.arrayContaining(["-p", "--input-format", "stream-json", "--strict-mcp-config", "--permission-prompts", "host", "--permission-mode", "auto", "--allowedTools", "mcp__zhinu"]));
  expect(s!.argv).not.toContain("--resume");
  expect(s!.argv).not.toContain("acceptEdits"); // all of Claude Code, its prompts as chat cards, auto by default (Qixi Q0015)
  expect(s!.cwd).toBe(KB); // the knowledge base (Qixi Q0015; the repository before)

  // Stop mid-answer: Claude Code is interrupted, not killed, and the chat goes on in the same process.
  let stopped = false;
  const slow = await ask(c, "a slow one", (e) => {
    if (e.type === "text" && !stopped) {
      stopped = true;
      void c.call("chat.stop", {});
    }
  });
  expect(slow.map((e) => e.type)).toEqual(["tool_call", "tool_result", "text", "by", "done"]); // no error for the interrupted turn
  expect(entries().some((e) => e.interrupt)).toBe(true);
  expect((await ask(c, "after stop")).findLast((e) => e.type === "text")).toEqual({ type: "text", text: "Done (sess-1)." });
  expect(starts()).toHaveLength(1);

  // Another model is another actor: the process is replaced.
  await c.call("chat.configure", { config: { provider: "claude-code", model: "claude-sonnet-5-5" } });
  await until(() => !alive(s!.pid));
  await ask(c, "on sonnet");
  expect(starts()).toHaveLength(2);
  expect(starts()[1]!.argv).toEqual(expect.arrayContaining(["--model", "claude-sonnet-5-5"]));
  c.close();
}, 60_000);

it("picks up the same Claude Code conversation after a reconnect (server restart, page reload) and after an idle stop", async () => {
  const before = starts().length;
  const a = await saysOk(await connectSession(url, { kind: "human", id: "Ben" }, WebSocket as never), { rules: false });
  await a.call("cell.open", { id: "fixture/rc_filter" });
  await ask(a, "hello again");
  const pid = starts().at(-1)!.pid;
  a.close(); // the connection goes: its conversation and process with it
  await until(() => !alive(pid));

  const b = await saysOk(await connectSession(url, { kind: "human", id: "Ben" }, WebSocket as never), { rules: false });
  await b.call("cell.open", { id: "fixture/rc_filter" });
  process.env.ZHINU_CLAUDE_IDLE_MS = "300";
  await ask(b, "still there?");
  const resumed = starts().at(-1)!;
  expect(starts()).toHaveLength(before + 2);
  expect(resumed.argv).toEqual(expect.arrayContaining(["--resume", "sess-1"]));
  // Resumed, so no recap: Claude Code has the whole conversation itself.
  // (A new conversation on this server is told where the person is, Zhinü D0447; that line is not a recap.)
  const said = entries().filter((e) => e.msg !== undefined).at(-1)!.msg!;
  expect(said).toMatch(/(^|\n)still there\?$/);
  expect(said).not.toContain("Earlier conversation");

  // Idle: the process is stopped, the next message resumes it.
  await until(() => !alive(resumed.pid));
  delete process.env.ZHINU_CLAUDE_IDLE_MS;
  await ask(b, "back from lunch");
  expect(starts()).toHaveLength(before + 3);
  expect(starts().at(-1)!.argv).toEqual(expect.arrayContaining(["--resume", "sess-1"]));

  // "New chat" starts a new Claude Code conversation, with no recap and no resume.
  await b.call("chat.reset", {});
  await ask(b, "fresh");
  expect(starts().at(-1)!.argv).not.toContain("--resume");
  b.close();
}, 60_000);

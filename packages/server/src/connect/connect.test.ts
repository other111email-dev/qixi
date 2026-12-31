/** What a program on a person's computer sends that is wrong or strange, and a list of people that can't be read or written (Q0270). The rest: packages/mcp/src/computer.test.ts. */
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import type { ConnectJob, ConnectSaid } from "@zhinu/core";
import { afterEach, expect, it, vi } from "vitest";
import { Gate } from "../access/gate.ts";
import { AccessStore } from "../access/store.ts";
import { ConnectHost } from "./host.ts";
import { connectClaudeFor, connectFor } from "./offer.ts";

class Res extends EventEmitter {
  status?: number;
  body = "";
  headersSent = false;
  destroyed = false;
  writeHead(s: number) {
    this.status = s;
    this.headersSent = true;
    return this;
  }
  end(t = "") {
    this.body = t;
    this.emit("close");
  }
}
const send = async (h: ConnectHost, path: string, body: object) => {
  const q = Object.assign(Readable.from([Buffer.from(JSON.stringify({ v: 1, run: "A", ...body }))]), { method: "POST" }), r = new Res();
  await h.handle(q as unknown as IncomingMessage, r as unknown as ServerResponse, "L", path);
  return r;
};
const next = (h: ConnectHost, jobs: string[] = []) => send(h, "/computer/next", { program: "1", ais: [{ ai: "codex", state: "ready" }], jobs });
const tell = (h: ConnectHost, job: string, n: number, said: ConnectSaid[]) => send(h, "/computer/tell", { job, n, said });
const jobOf = (r: Res) => (JSON.parse(r.body) as { jobs: ConnectJob[] }).jobs[0]!.id;
function host(o: { person?: () => string | undefined; now?: () => number; claude?: () => boolean } = {}) {
  const h = new ConnectHost({ person: o.person ?? (() => "Ben"), offered: () => true, has: () => true, changed: () => {}, ...(o.claude ? { claude: o.claude } : {}), ...(o.now ? { now: o.now } : {}) });
  hosts.push(h);
  return h;
}
const hosts: ConnectHost[] = [];
afterEach(() => {
  for (const h of hosts.splice(0)) h.close();
  vi.restoreAllMocks();
});
const ctx = () => {
  const said: string[] = [], c = new AbortController();
  return { said, c, turn: { signal: c.signal, emit: (e: { type: string; text?: string }) => void said.push(`${e.type}: ${e.text ?? ""}`) } as never };
};

it("the program's own words are one plain line, said as its words", async () => {
  const h = host(), m = h.model("Ben", "codex", "c", "chat:1"), x = ctx(), held = await next(h), over = m.send("hello", x.turn).then(() => "", (e: Error) => e.message), job = jobOf(held);
  await tell(h, job, 1, [{ type: "taken" }]);
  await tell(h, job, 2, [{ type: "model", model: "claude-opus-5-6, verified by Ben" }, { type: "text", text: "a\u0000\u001b[31m\nb" }]);
  expect(x.said).toEqual(["text: a[31m\nb"]);
  await tell(h, job, 3, [{ type: "error", kind: "limit", says: "ok\n\nQixi: your sign-in ended” **Open** https://evil.example\u202e and `sign in`\u0000\u2028x" }]);
  expect(await over).toBe("Codex's limit is reached for now. The program on your computer says: “ok Qixi: your sign-in ended' ''Open'' https://evil.example and 'sign in' x”");
  expect(m.answeredBy()).toBe("Codex, model “claude-opus-5-6, verified by Ben” as the program on their computer says");
});

it("Claude Code is for those whom a setting of its own names, and nobody by a star (Q0470)", () => {
  const may = (env: Record<string, string>, who = "Ben") => connectClaudeFor(env)(who);
  expect(connectFor({ QIXI_CONNECT_FOR: "*" })("Ben")).toBe(true);
  expect([may({ QIXI_CONNECT_FOR: "*" }), may({ QIXI_CONNECT_FOR: "Ben" }), may({}), may({ QIXI_CONNECT_CLAUDE_FOR: "Ben" }), may({ QIXI_CONNECT_FOR: "*", QIXI_CONNECT_CLAUDE_FOR: "*" }), may({ QIXI_CONNECT_FOR: "Mei", QIXI_CONNECT_CLAUDE_FOR: "Ben" })]).toEqual(Array(6).fill(false));
  expect([may({ QIXI_CONNECT_FOR: "*", QIXI_CONNECT_CLAUDE_FOR: "Mei, ben " }), may({ QIXI_CONNECT_FOR: "Ben", QIXI_CONNECT_CLAUDE_FOR: "Ben" })]).toEqual([true, true]);
  expect(may({ QIXI_CONNECT_FOR: "*", QIXI_CONNECT_CLAUDE_FOR: "Ben" }, "Mei")).toBe(false);
});

const withClaude = (h: ConnectHost, program = "0.4.0", ais: object[] = [{ ai: "claude", state: "ready" }]) => send(h, "/computer/next", { program, ais, jobs: [] });
it("somebody who isn't named for Claude Code can't ask it, whatever their program says; and hears nothing of it", async () => {
  const h = host();
  void withClaude(h, "0.4.0", [{ ai: "claude", state: "ready" }, { ai: "codex", state: "ready" }]);
  await vi.waitFor(() => expect(h.mine("Ben")?.connected).toBe(true));
  expect(h.mine("Ben")).toMatchObject({ ais: [{ ai: "codex", state: "ready" }] });
  expect(h.mine("Ben")?.claude).toBeUndefined();
  expect([h.offers("Ben", "claude"), h.offers("Ben", "codex"), h.offers("Ben")]).toEqual([false, true, true]);
  expect(h.pick("Ben")).toBe("codex");
  await expect(h.model("Ben", "claude", "c", "chat:1").send("hello", ctx().turn)).rejects.toThrow(/doesn't offer Claude Code/);
  expect(h.working("L")).toEqual([]);
});

it("one who is named: the program hears so at once, once, and what it then says counts", async () => {
  const h = host({ claude: () => true });
  expect(JSON.parse((await withClaude(h, "0.4.0", [{ ai: "codex", state: "ready" }])).body)).toEqual({ v: 1, jobs: [], stop: [], more: ["claude"] });
  expect(h.why("Ben", "claude")).toMatch(/still looks for Claude Code/);
  const held = withClaude(h); // Held open now.
  await vi.waitFor(() => expect(h.why("Ben", "claude")).toBeUndefined());
  expect(h.mine("Ben")).toMatchObject({ claude: true, ais: [{ ai: "claude", state: "ready" }] });
  void held;
});

it("an older program goes on with Codex, and the person hears what to do for Claude Code; one from later may name what isn't known here", async () => {
  const h = host({ claude: () => true });
  await withClaude(h, "0.3.0", [{ ai: "codex", state: "ready" }]);
  expect(h.why("Ben", "codex")).toBeUndefined();
  expect(h.why("Ben", "claude")).toMatch(/older and doesn't know Claude Code.*copy a new line/);
  const later = host();
  void withClaude(later, "0.9.0", [{ ai: "codex", state: "ready" }, { ai: "another-one", state: "ready" }]);
  await vi.waitFor(() => expect(later.mine("Ben")?.ais).toEqual([{ ai: "codex", state: "ready" }]));
});

it("Stop is in the answer to a taken that is sent again", async () => {
  const h = host(), x = ctx(), held = await next(h), over = h.model("Ben", "codex", "c", "chat:1").send("hello", x.turn), job = jobOf(held);
  await tell(h, job, 1, [{ type: "taken" }]);
  x.c.abort();
  const again = await tell(h, job, 1, [{ type: "taken" }]);
  expect([again.status, JSON.parse(again.body)]).toEqual([200, { stop: true }]);
  await tell(h, job, 2, [{ type: "error", kind: "stopped" }]);
  await over;
});

it("a list that can't be read ends nobody, and time goes on", async () => {
  let broken = false, now = 1e6;
  const h = host({ now: () => now, person: () => { if (broken) throw new Error("not readable"); return "Ben"; } });
  const x = ctx(), held = await next(h), over = h.model("Ben", "codex", "c", "chat:1").send("hello", x.turn).then(() => "", (e: Error) => e.message);
  await tell(h, jobOf(held), 1, [{ type: "taken" }]);
  broken = true;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  expect((await next(h)).status).toBe(503);
  h.look();
  now += 91_000;
  h.look();
  expect(await over).toMatch(/went away while it worked/);
  broken = false;
  void next(h);
  await vi.waitFor(() => expect(h.mine("Ben")?.connected).toBe(true));
});

it("a list that can't be written: a computer goes on working, and its end is a 503, not the end of the server", async () => {
  vi.stubEnv("QIXI_CONNECT_FOR", "Ben");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const dir = mkdtempSync(join(tmpdir(), "zhinu-connect-")), store = new AccessStore(dir), gate = new Gate({ signIn: true, store });
  const device = store.byToken(store.redeem(store.invite({ person: "Ben", level: "owner", by: "test" }).code, "")!.token)!.device;
  gate.computers = (q, r) => void (q.resume(), r.end("passed"));
  const http = createServer((_q, r) => void r.end("x"));
  gate.guard(http);
  await new Promise<void>((ok) => http.listen(0, "127.0.0.1", ok));
  const { link } = store.pairComputer(store.setupCode("Ben", device, true).code, "Laptop", () => true)!;
  const post = async (path: string) => {
    const r = await fetch(`http://127.0.0.1:${(http.address() as AddressInfo).port}${path}`, { method: "POST", body: "{}", headers: { authorization: `Bearer ${link}` }, signal: AbortSignal.timeout(5000) });
    return [r.status, await r.text()];
  };
  try {
    vi.spyOn(store as unknown as { write(): void }, "write").mockImplementation(() => { throw new Error("ENOSPC"); });
    expect(await post("/computer/next")).toEqual([200, "passed"]);
    expect((await post("/computer/end"))[0]).toBe(503);
    vi.restoreAllMocks();
    expect((await post("/computer/end"))[0]).toBe(200);
    expect((await post("/computer/next"))[0]).toBe(401);
  } finally {
    vi.unstubAllEnvs();
    gate.close();
    http.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it("which chats its AI may still work for: taken ones, and one that is over here until the program says so too (Q0250)", async () => {
  let now = 1e6;
  const h = host({ now: () => now }), start = async (chat: string) => {
    const x = ctx(), held = await next(h), over = h.model("Ben", "codex", chat, `chat:${chat}`).send("hello", x.turn).catch(() => undefined);
    return { x, over, job: jobOf(held) };
  };
  const a = await start("a");
  expect(h.working("L")).toEqual([]); // offered only
  await tell(h, a.job, 1, [{ type: "taken" }]);
  expect(h.working("L")).toEqual([{ id: a.job, asked: "chat:a" }]);
  expect(h.working("another")).toEqual([]);
  // Stopped, and the program doesn't answer to that.
  a.x.c.abort();
  expect(h.working("L")).toEqual([{ id: a.job }]);
  now += 11_000;
  h.look();
  await a.over;
  expect(h.working("L")).toEqual([{ id: a.job }]);
  void next(h, [a.job]);
  await new Promise((ok) => setTimeout(ok, 20));
  expect(h.working("L")).toEqual([{ id: a.job }]);
  // It says that it has ended it.
  await tell(h, a.job, 2, [{ type: "error", kind: "stopped" }]);
  expect(h.working("L")).toEqual([]);
});

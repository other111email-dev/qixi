/** The AI on a person's computer asked for a shared room (Q0570): with words alone, apart from their own chat, and never through a program that would give it Qixi's tools. */
import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { type ConnectAi, type ConnectJob, CONNECT_LIMITS, type ConnectSaid } from "@zhinu/core";
import { afterEach, expect, it, vi } from "vitest";
import { ConnectHost } from "./host.ts";

class Res extends EventEmitter {
  status?: number;
  body = "";
  headersSent = false;
  destroyed = false;
  writeHead(s: number) { this.status = s; this.headersSent = true; return this; }
  end(t = "") { this.body = t; this.emit("close"); }
}
const hosts: ConnectHost[] = [];
afterEach(() => { for (const h of hosts.splice(0)) h.close(); });
let now = 1e6;
/** What is turned off in Your account, and whether there are rooms. */
let off: ConnectAi[] = [], rooms = true;
/** A computer of Ben's: "L", or another one. */
class Computer {
  readonly h: ConnectHost;
  readonly jobs: string[] = [];
  readonly got: ConnectJob[] = [];
  stopped: string[] = [];
  run = "A";
  program: string;
  link: string;
  ais: object[] = [{ ai: "codex", state: "ready", model: "gpt-test" }, { ai: "antigravity", state: "ready" }];
  constructor(h: ConnectHost, program = "0.5.0", link = "L") { this.h = h; this.program = program; this.link = link; }
  async send(path: string, body: object) {
    const q = Object.assign(Readable.from([Buffer.from(JSON.stringify({ v: 1, run: this.run, ...body }))]), { method: "POST" }), r = new Res();
    await this.h.handle(q as unknown as IncomingMessage, r as unknown as ServerResponse, this.link, path);
    return r;
  }
  /** Asks for work; what comes later comes too. */
  async next() {
    const r = await this.once();
    // The first is answered at once, to say that it is connected.
    if (!this.known) { this.known = true; return this.once(); }
    return r;
  }
  private known = false;
  private async once() {
    const r = await this.send("/computer/next", { program: this.program, ais: this.ais, jobs: this.jobs }), take = () => { const b = JSON.parse(r.body || "{}") as { jobs?: ConnectJob[]; stop?: string[] }; this.got.push(...(b.jobs ?? [])); this.stopped.push(...(b.stop ?? [])); };
    if (r.body) take(); else r.once("close", take);
    return r;
  }
  tell = (job: string, n: number, said: ConnectSaid[]) => this.send("/computer/tell", { job, n, said });
  async take(i: number) { const { id } = this.got[i]!; this.jobs.push(id); expect((await this.tell(id, 1, [{ type: "taken" }])).status).toBe(200); return id; }
}
const host = () => { now = 1e6; const h = new ConnectHost({ person: () => "Ben", offered: () => true, has: () => true, changed: () => {}, claude: () => true, now: () => now, off: () => off, hands: () => true, rooms: () => rooms }); off = [], rooms = true; hosts.push(h); return h; };
const ask = (h: ConnectHost, ai: "codex" | "antigravity" = "codex", text = "rules\n\n{}") => { const c = new AbortController(); return { c, over: h.words("Ben", ai, text, c.signal).then((x) => x, (e: Error) => e.message) }; };
const own = (h: ConnectHost, chat: string) => h.model("Ben", "codex", chat, `chat:${chat}`).send("hello", { signal: new AbortController().signal, emit: () => {} } as never).then(() => "done", (e: Error) => e.message);
const calm = () => new Promise((ok) => setTimeout(ok, 5));

it("the question says that it is for words alone, names no conversation, and what comes back is the words and the model", async () => {
  const h = host(), c = new Computer(h);
  await c.next();
  const a = ask(h);
  await calm();
  expect(c.got[0]).toEqual({ id: expect.any(String), chat: expect.stringMatching(/^room-/), ai: "codex", text: "rules\n\n{}", minutes: CONNECT_LIMITS.wordsMinutes, words: true });
  const job = await c.take(0);
  expect(h.working("L")).toEqual([]); // It has no key, so nothing that comes with one is its.
  await c.tell(job, 2, [{ type: "conversation", id: "kept-nowhere" }, { type: "model", model: "gpt-9" }, { type: "text", text: "One." }, { type: "text", text: "Two." }, { type: "done" }]);
  expect(await a.over).toEqual({ text: "One.\n\nTwo.", model: "gpt-9" });
  c.jobs.length = 0;
  await c.next();
  const b = ask(h);
  await calm();
  expect(c.got[1]!.chat).not.toBe(c.got[0]!.chat); // A new one each time.
  expect(c.got[1]!.conversation).toBeUndefined();
  b.c.abort();
  await b.over;
});

it("an older program is never asked for a room, also when it takes the newer one's place meanwhile; its person's own chat goes on", async () => {
  const h = host(), old = new Computer(h, "0.4.0");
  await old.next();
  const needs = /^Qixi Connect on Ben's computer has to be updated before Codex can answer in rooms: Ben presses Update Connect/;
  expect(h.notInRoom("Ben", "codex")).toMatch(needs);
  expect(await ask(h).over).toMatch(needs);
  expect(h.why("Ben", "codex")).toBeUndefined();
  expect(old.got).toEqual([]);
  // Asked while a newer one was there, which hadn't come for it yet.
  const c = new Computer(host());
  await c.next();
  c.h.close();
  await c.next();
  const later = new Computer(c.h, "0.4.0");
  later.run = "B";
  const held = ask(c.h);
  await later.next();
  await calm();
  expect(later.got.filter((j) => j.words)).toEqual([]);
  expect(await Promise.race([held.over, calm().then(() => "waits")])).not.toBe("waits");
  // Of two computers the one that can.
  const two = host(), a = new Computer(two, "0.5.0", "L1"), b = new Computer(two, "0.4.0", "L2");
  await a.next();
  now += 1000;
  await b.next();
  const q = ask(two);
  await calm();
  expect([a.got.length, b.got.length]).toEqual([1, 0]);
  q.c.abort();
});

it("a room takes no place of the person's own chat, and a question over its own two waits for one", async () => {
  const h = host(), c = new Computer(h);
  await c.next();
  const [x, y, z] = [ask(h), ask(h, "antigravity"), ask(h)];
  await calm();
  await c.next();
  await calm();
  expect(c.got.map((j) => j.ai)).toEqual(["codex", "antigravity"]);
  const first = await c.take(0);
  await c.take(1);
  void own(h, "a"), void own(h, "b");
  await c.next();
  await calm();
  expect(c.got.slice(2).map((j) => j.words)).toEqual([undefined, undefined]);
  expect(await own(h, "c")).toMatch(/works in 2 chats already/);
  await c.tell(first, 2, [{ type: "text", text: "Yes." }, { type: "done" }]);
  expect(await x.over).toMatchObject({ text: "Yes." });
  await c.next();
  await calm();
  expect(c.got.slice(4)).toMatchObject([{ words: true, ai: "codex" }]);
  // One that waits can be stopped too.
  const w = ask(h);
  w.c.abort();
  expect(await w.over).toBe("It was stopped");
  y.c.abort(), z.c.abort();
});

it("Stop, and whatever goes wrong, ends it with a sentence for everybody that has none of the program's own words", async () => {
  const h = host(), c = new Computer(h);
  await c.next();
  let i = 0;
  const one = async (said: ConnectSaid[]) => { const a = ask(h); await calm(); if (c.got.length <= i) (await c.next(), await calm()); const job = await c.take(i++); await c.tell(job, 2, said); c.jobs.length = 0; const r = await a.over; await c.next(); return r; };
  expect(await one([{ type: "error", kind: "limit", says: "ben@example.test has used it up" }])).toBe("The limit of Ben's plan for Codex is reached for now");
  expect(await one([{ type: "error", kind: "failed", says: "ben@example.test" }])).toBe("Codex on Ben's computer ended without an answer");
  expect(await one([{ type: "error", kind: "tooLong" }])).toBe("Codex took too long, so it was ended");
  // It has no tool. One that names one is ended, and what it says isn't taken.
  expect(await one([{ type: "text", text: "I looked" }, { type: "tool", id: "t", name: "place_part" }, { type: "done" }])).toBe("Codex on Ben's computer ended without an answer");
  const a = ask(h);
  await calm();
  if (c.got.length <= i) (await c.next(), await calm());
  const job = await c.take(i);
  await c.next();
  a.c.abort();
  await calm();
  expect(c.stopped).toContain(job);
});

it("a computer that is off, asleep, or goes away in the middle", async () => {
  const h = host(), c = new Computer(h);
  expect(h.notInRoom("Ben", "codex")).toBe("Ben's computer isn't connected: it may be off or asleep");
  expect(h.named("Ben")).toEqual([]);
  await c.next();
  expect(h.named("Ben")).toEqual(["codex", "antigravity"]);
  const a = ask(h);
  await calm();
  await c.take(0);
  now += CONNECT_LIMITS.lostMs + 45_000;
  h.look();
  expect(await a.over).toBe("Ben's computer went away while Codex answered. Call it again once it is back");
  // Its AIs keep their names, so that a call says why nobody answers.
  h.close();
  now += 2 * 3600_000;
  expect(h.named("Ben")).toEqual(["codex", "antigravity"]);
  expect(await ask(h).over).toBe("Ben's computer isn't connected: it may be off or asleep");
  c.ais = [{ ai: "codex", state: "signedOut" }];
  await c.next();
  expect(await ask(h).over).toBe("Codex on Ben's computer isn't signed in");
  expect(await ask(h, "antigravity").over).toBe("Antigravity isn't on Ben's computer");
  // Offered, and nobody came for it.
  c.ais = [{ ai: "codex", state: "ready" }];
  await c.next();
  await vi.waitFor(() => expect(h.notInRoom("Ben", "codex")).toBeUndefined());
  const b = ask(h);
  await calm();
  now += CONNECT_LIMITS.takeMs + 1000;
  h.look();
  expect(await b.over).toBe("Ben's computer didn't take the question: it may be off or asleep");
});

it("Claude Code isn't among them", async () => {
  const h = host(), c = new Computer(h);
  c.ais = [{ ai: "claude", state: "ready" }];
  await c.next();
  expect(h.notInRoom("Ben", "claude")).toBe("Claude Code on Ben's computer answers only Ben's own chat");
  await expect(h.words("Ben", "claude", "x", new AbortController().signal)).rejects.toThrow("answers only Ben's own chat");
});

it("what the page says of a computer, and what refuses the call in a room, are one and the same (Q0571)", async () => {
  const h = host(), old = new Computer(h, "0.3.0"), mine = () => h.mine("Ben")!.computers![0]!;
  await old.next();
  expect([mine().notInRooms, h.outdated("Ben", "codex")]).toEqual([["codex", "antigravity"], "old"]);
  const why = (await ask(h).over) as string;
  expect([h.outdated("Ben", "codex", why), h.outdated("Ben", "codex", "Codex took too long")]).toEqual(["old", undefined]);
  rooms = false;
  expect(mine().notInRooms).toBeUndefined();
  rooms = true;
  old.program = "0.6.0";
  await old.next();
  expect([mine().notInRooms, mine().newer, h.outdated("Ben", "codex"), h.outdated("Ben", "codex", why)]).toEqual([undefined, undefined, undefined, "updated"]);
});

it("turned off in Your account: what goes on with it ends, the program hears it, and nobody is offered it (Q0571)", async () => {
  const h = host(), c = new Computer(h, "0.6.0");
  await c.next();
  expect(h.mine("Ben")!.computers![0]!.antigravity).toBe("on");
  const a = ask(h, "antigravity"), b = ask(h, "codex");
  await calm();
  await c.next();
  const [x] = c.got.filter((j) => j.ai === "antigravity");
  c.jobs.push(x!.id);
  await c.tell(x!.id, 1, [{ type: "taken" }]);
  off = ["antigravity"];
  const held = c.next();
  h.look();
  expect(await a.over).toMatch(/Antigravity is turned off for Ben's computer/);
  expect(JSON.parse((await held).body)).toMatchObject({ off: ["antigravity"] }); // The request that waited is answered with it.
  expect([h.mine("Ben")!.computers![0]!.antigravity, h.mine("Ben")!.ais.map((x) => x.ai)]).toEqual(["off", ["codex"]]);
  expect(h.notInRoom("Ben", "antigravity")).toMatch(/turned off/);
  expect(h.why("Ben", "antigravity")).toMatch(/turned off for your computer/);
  off = [];
  h.look();
  expect(h.mine("Ben")!.computers![0]!.antigravity).toBe("on"); // Until the program says how it is.
  b.c.abort();
  await b.over;
});

it("without the yes on the computer on is no more than a wish (Q0571)", async () => {
  const h = host(), c = new Computer(h, "0.6.0");
  c.ais = [{ ai: "codex", state: "ready" }];
  const { send } = c;
  c.send = (path, body) => send.call(c, path, path.endsWith("next") ? { ...body, asks: ["antigravity"] } : body);
  await c.next();
  expect(h.mine("Ben")!.computers![0]!.antigravity).toBe("asks");
  expect([h.why("Ben", "antigravity"), h.notInRoom("Ben", "antigravity")]).toEqual([expect.stringMatching(/^Antigravity waits for your yes on that computer.*allow antigravity$/), expect.stringMatching(/^Antigravity waits for Ben's yes on their computer.*allow antigravity$/)]);
  expect(h.mine("Ben")!.computers![0]!.newer).toBeUndefined();
});

it("a program from before the switch is called too old also where this Qixi has no newer one to hand out (Q0571)", async () => {
  const h = new ConnectHost({ person: () => "Ben", offered: () => true, has: () => true, changed: () => {}, now: () => now, hands: () => false }), c = new Computer(h, "0.5.0");
  hosts.push(h);
  c.ais = [{ ai: "codex", state: "ready" }];
  await c.next();
  const [it] = h.mine("Ben")!.computers!;
  expect([it!.before, it!.newer]).toEqual([true, undefined]);
});

it("each AI that waits for a yes is named as itself (Q0571)", async () => {
  const h = host(), c = new Computer(h, "0.6.0"), { send } = c;
  c.ais = [{ ai: "codex", state: "ready" }];
  c.send = (path, body) => send.call(c, path, path.endsWith("next") ? { ...body, asks: ["claude"] } : body);
  await c.next();
  expect(h.why("Ben", "claude")).toMatch(/^Claude Code waits for your yes on that computer.*allow claude$/);
  expect(h.why("Ben", "antigravity")).not.toMatch(/waits|Claude/);
});

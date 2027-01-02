/** Every road by which a chat reaches an AI is closed until its person says OK (Q0420), through the real session, with a made-up service. */
import dns from "node:dns";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AccessLevel, type Actor, askedOf, type AiAsk, connectSession, REPORT_LIMITS, RULES_VERSION, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket as WS } from "ws";

const cfg = (process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-roads-cfg-")));
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-roads-kb-"));
process.env.ZHINU_FEATURES = "all";
delete process.env.ANTHROPIC_API_KEY;
const { Gate } = await import("../access/gate.ts"), { AccessStore } = await import("../access/store.ts"), { serve } = await import("../index.ts"), { STUB_KEY, stubAi } = await import("../ai/stub.ts");
const { goesTo, computerGoesTo } = await import("../ai/goes-to.ts");

/** Names with a domain, which only this test's own lookup knows: to Qixi they are somebody else's computers. */
const AT = "ai.example.test";
const real = dns.lookup;
let http: Server, port = 0, stub: Awaited<ReturnType<typeof stubAi>>, theirs: Awaited<ReturnType<typeof stubAi>>;
const store = new AccessStore(), open: SessionClient[] = [];
const err = (p: Promise<unknown>) => p.then(() => undefined, (e: Error) => e);
const why = (p: Promise<unknown>) => p.then(() => "", (e: Error) => e.message);
const asked = async (p: Promise<unknown>): Promise<AiAsk | undefined> => { const a = askedOf(await err(p)); return a && "ai" in a ? a.ai : undefined; };
async function enter(person: string, level: AccessLevel) {
  const { token } = store.redeem(store.invite({ person, level, by: "test" }).code, "")!, headers = { cookie: `qixi_device_${port}=${token}`, origin: `http://127.0.0.1:${port}` };
  const c = await connectSession(`ws://127.0.0.1:${port}/rpc`, { kind: "human", id: person } as Actor, class extends WS { constructor(url: string) { super(url, { headers }); } } as never, 5000);
  open.push(c);
  return c;
}
async function ask(c: SessionClient, text: string): Promise<{ text: string; error: string }> {
  const got = { text: "", error: "" };
  let off = () => {};
  const done = new Promise<void>((ok) => (off = c.on("chat", (e) => {
    if (e.type === "text" || e.type === "error") got[e.type] += e.text;
    if (e.type === "done") ok();
  }) as never));
  try {
    await c.call("chat.send", { text });
    await done;
  } finally {
    off();
  }
  return got;
}
const ANTHROPIC = { id: AT, name: AT };

let ben: SessionClient, mei: SessionClient, model = "";
beforeAll(async () => {
  vi.spyOn(dns, "lookup").mockImplementation(((host: string, o: never, f: never) => (real as (h: string, o: unknown, f: unknown) => void)(host.endsWith(".example.test") ? "127.0.0.1" : host, o, f)) as never);
  stub = await stubAi();
  theirs = await stubAi();
  process.env.ANTHROPIC_BASE_URL = stub.anthropic.replace("127.0.0.1", AT);
  process.env.QIXI_OWN_AI_ADDRESSES = theirs.url.replace("127.0.0.1", "own.example.test");
  http = await serve(0, { fixtures: join(import.meta.dirname, "../../../../fixtures/kicad") }, { gate: new Gate({ signIn: true, store }) });
  port = (http.address() as AddressInfo).port;
  ben = await enter("Ben", "owner");
  mei = await enter("Mei", "editor");
  const key = (await ben.call("ai.key.save", { name: "k", where: "anthropic", key: STUB_KEY })).id;
  const s = await ben.call("ai.model.save", { name: "Sonnet", where: "anthropic", model: "claude-sonnet-5-6", key });
  model = s.models[0]!.id;
  for (const person of ["Mei", "Ben"]) await ben.call("ai.person", { person, model, may: true, sure: true });
}, 60_000);
afterAll(() => {
  for (const c of open) c.close();
  http.close();
  stub.close();
  theirs.close();
  vi.restoreAllMocks();
});
beforeEach(async () => {
  stub.calls = [];
  theirs.calls = [];
  for (const c of [ben, mei]) for (const a of (await c.call("safety.mine", {})).ais) await c.call("safety.ai.withdraw", { id: a.id });
});

describe("whom a chat goes to", () => {
  it.each([
    ["https://api.anthropic.com", "", "anthropic"], ["https://api.openai.com/v1", "", "openai"], ["https://generativelanguage.googleapis.com/v1beta/openai", "", "google"], ["https://api.anthropic.com.evil.example", "", "api.anthropic.com.evil.example"],
    ["https://openrouter.ai/api/v1", "", "openrouter.ai"], ["https://ai.mine.example/v1", "", "ai.mine.example"], ["https://8.8.8.8/v1", "", "8.8.8.8"], ["not an address", "", "not an address"],
    // Nothing leaves: this computer, its own network.
    ["http://localhost:11434/v1", "qwen3", undefined], ["http://127.0.0.1:1234/v1", "", undefined], ["http://[::1]:1234/v1", "", undefined], ["http://172.20.1.20:11434/v1", "", undefined], ["http://workshop:11434/v1", "", undefined], ["http://workshop.local/v1", "", undefined],
    // IPv6 that carries an IPv4 address: where that one is.
    ["http://[::ffff:8.8.8.8]/v1", "", "[::ffff:808:808]"], ["http://[64:ff9b::8.8.8.8]/v1", "", "[64:ff9b::808:808]"], ["http://[2606:4700::1111]/v1", "", "[2606:4700::1111]"],
    ["http://[::ffff:172.20.1.20]:11434/v1", "", undefined], ["http://[::ffff:127.0.0.1]/v1", "", undefined], ["http://[fd00::5]:11434/v1", "", undefined], ["http://[fe80::1]/v1", "", undefined],
    // …but for a model that Ollama runs on its own servers.
    ["http://localhost:11434/v1", "gpt-oss:120b-cloud", "ollama"], ["http://localhost:11434/v1", "kimi-k2:cloud", "ollama"],
  ])("%s %s: %s", (url, m, id) => expect(goesTo(url, m)?.id).toBe(id));
  it("this computer's own choice", () => {
    vi.stubEnv("ANTHROPIC_BASE_URL", "");
    expect(computerGoesTo({ provider: "claude-code", model: "" })).toEqual({ id: "anthropic", name: "Anthropic", way: "Claude Code" });
    expect(computerGoesTo({ provider: "anthropic", model: "" })).toEqual({ id: "anthropic", name: "Anthropic" });
    expect(computerGoesTo({ provider: "openai-compatible", model: "qwen3", baseUrl: "http://localhost:11434/v1" })).toBeUndefined();
    vi.unstubAllEnvs();
  });
});

describe("closed before the OK, open after it", () => {
  /** Set up, then one try: refused with the question, and nothing reached the service. */
  const roads: { road: string; as: () => SessionClient; to: AiAsk; set(): Promise<unknown>; go(): Promise<unknown> }[] = [
    { road: "the server's AI", as: () => mei, to: ANTHROPIC, set: () => mei.call("ai.choose", { choice: `server:${model}` }), go: () => ask(mei, "hello") },
    { road: "a key of one's own", as: () => mei, to: { id: "own.example.test", name: "own.example.test" }, set: async () => {
      theirs.keys.add("");
      await mei.call("ai.own.set", { kind: "compat", baseUrl: theirs.compat.replace("127.0.0.1", "own.example.test"), model: "big-model", key: STUB_KEY });
      await mei.call("ai.choose", { choice: "own:compat" });
    }, go: () => ask(mei, "hello") },
    { road: "this computer's own choice, for its owner", as: () => ben, to: ANTHROPIC, set: async () => {
      vi.stubEnv("ANTHROPIC_API_KEY", STUB_KEY);
      await ben.call("chat.configure", { config: { provider: "anthropic", model: "claude-sonnet-5-6" } });
      await ben.call("ai.choose", { choice: "computer" });
    }, go: () => ask(ben, "hello") },
    { road: "a second look at knowledge", as: () => ben, to: ANTHROPIC, set: async () => {
      await ben.call("ai.choose", { choice: `server:${model}` });
      await ben.call("cell.open", { id: (await ben.call("cell.create", { name: "look" })).designId });
      await ben.call("knowledge.record", { kind: "observation", about: [], text: "It hums at 100 Hz" } as never);
    }, go: async () => {
      const r = await ben.call("knowledge.verifyWithModel", {});
      // It answers with what failed: words alone.
      const no = r.failed[0]?.why;
      if (no) throw Object.assign(new Error(no), no.startsWith("Nothing was sent") ? { asks: { ai: ANTHROPIC } } : {});
      return r;
    } },
    { road: "a schematic read from a picture", as: () => ben, to: ANTHROPIC, set: () => ben.call("ai.choose", { choice: `server:${model}` }), go: () => ben.call("image.schematic", { image: { mediaType: "image/png", data: "iVBORw0KGgo=" } }) },
    { road: "a drawn block diagram read as a picture", as: () => ben, to: ANTHROPIC, set: async () => {
      await ben.call("ai.choose", { choice: `server:${model}` });
      await ben.call("cell.open", { id: (await ben.call("cell.create", { name: "drawn" })).designId });
    }, go: async () => {
      // Without the AI it is read by plain code, and says why.
      const no = await why(ben.call("sketch.recognize", { path: "/", image: { mediaType: "image/png", data: "iVBORw0KGgo=" }, crop: { x: 0, y: 0, w: 10, h: 10 } }));
      const said = /Vision model not used \((Nothing was sent[^)]*)\)/.exec(no)?.[1];
      if (said) throw Object.assign(new Error(said), { asks: { ai: ANTHROPIC } });
    } },
  ];
  it.each(roads)("$road", async ({ as, to, set, go }) => {
    await set();
    stub.calls = [];
    theirs.calls = [];
    expect((await as().call("chat.status", {})).asks).toEqual([expect.objectContaining(to)]);
    const no = (await err(go()))!;
    expect(askedOf(no), no.message).toEqual({ ai: to });
    // Words alone, also for a page from before this (it shows them as they come).
    expect(no.message).toMatch(new RegExp(`^Nothing was sent: this would go to ${to.name} for the first time[^[]*$`));
    expect([stub.calls, theirs.calls]).toEqual([[], []]);
    // Another person's OK isn't theirs.
    await (as() === mei ? ben : mei).call("safety.ai.ok", to);
    expect(await asked(go())).toEqual(to);
    await as().call("safety.ai.ok", to);
    await go().catch((e: Error) => expect(askedOf(e)).toBeUndefined()); // what the made-up AI says may be no schematic
    expect(stub.calls.length + theirs.calls.length).toBeGreaterThan(0);
    expect((await as().call("chat.status", {})).asks).toBeUndefined();
    vi.unstubAllEnvs();
    process.env.ANTHROPIC_BASE_URL = stub.anthropic.replace("127.0.0.1", AT);
  }, 30_000);

  it("a chat that wasn't sent leaves nothing behind", async () => {
    await mei.call("chat.reset", {});
    await mei.call("ai.choose", { choice: `server:${model}` });
    expect(await asked(mei.call("chat.send", { text: "a secret plan" }))).toEqual(ANTHROPIC);
    expect(JSON.stringify([await mei.call("chat.history", {}), await mei.call("chat.list", { chatIndex: 4 } as never)])).not.toContain("a secret plan");
  });

  it("what is on this computer needs no question", async () => {
    stub.keys.add("");
    const s = await ben.call("ai.model.save", { name: "Local", where: "local", model: "big-model", baseUrl: stub.compat }), local = s.models.find((m) => m.name === "Local")!.id;
    await ben.call("ai.person", { person: "Mei", model: local, may: true });
    await mei.call("ai.choose", { choice: `server:${local}` });
    expect((await mei.call("chat.status", {})).asks).toBeUndefined();
    expect((await ask(mei, "hello")).error).toBe("");
    // Called local by its admin, and somewhere else: the address counts.
    await ben.call("ai.model.save", { id: local, name: "Local", where: "local", model: "big-model", baseUrl: stub.compat.replace("127.0.0.1", AT) } as never);
    expect(await asked(ask(mei, "hello again"))).toEqual({ id: AT, name: AT });
  });

  it("taken back: the next message is asked about, and an answer that goes on ends", async () => {
    await mei.call("ai.choose", { choice: `server:${model}` });
    await mei.call("safety.ai.ok", ANTHROPIC);
    let go = () => {};
    stub.wait = () => new Promise<void>((ok) => (go = ok));
    const over = ask(mei, "a long one");
    await vi.waitFor(() => expect(stub.calls.length).toBe(1), 5000);
    await mei.call("safety.ai.withdraw", { id: AT });
    go();
    stub.wait = async () => undefined;
    expect((await over).text).toBe("");
    expect(stub.calls.length).toBe(1);
    expect(await asked(mei.call("chat.send", { text: "and now?" }))).toEqual(ANTHROPIC);
  }, 20_000);
});

describe("who says it", () => {
  it("no program with a key, no agent, and the file is its owner's alone", async () => {
    const { key } = await mei.call("ai.program.add", { name: "Robot" });
    const c = await connectSession(`ws://127.0.0.1:${port}/rpc`, { kind: "agent", id: "robot", model: "m", provider: "p", onBehalfOf: "Mei" } as Actor, class extends WS { constructor(url: string) { super(url, { headers: { authorization: `Bearer ${key}` } }); } } as never, 5000);
    open.push(c);
    for (const [m, p] of [["safety.ai.ok", ANTHROPIC], ["safety.rules", { version: RULES_VERSION }], ["safety.block", { person: "Ben" }], ["report.send", { about: { person: "Ben" }, reason: "spam" }]] as const) expect(await why(c.call(m, p as never)), m).not.toBe("");
    expect((await mei.call("safety.mine", {})).ais).toEqual([]);
    await mei.call("safety.ai.ok", ANTHROPIC);
    expect(statSync(join(cfg, "safety.json")).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(cfg, "safety.json"), "utf8")).toContain(AT);
    expect(REPORT_LIMITS.doneDays).toBe(30);
  });
});

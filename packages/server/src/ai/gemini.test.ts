/** "Gemini, free with your Google account" (Q0210), through the session's own methods, against a made-up Google (gemini-stub.ts). */
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, type ChatEvent, connectSession, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { WebSocket as WS } from "ws";
import { Gate } from "../access/gate.ts";
import { AccessStore } from "../access/store.ts";
import { serve } from "../index.ts";
import { type AiTarget, guess } from "./calls.ts";
import { checkGemini } from "./gemini-check.ts";
import { GEMINI_MODELS, geminiModels, geminiProblem, untilPacificMidnight } from "./gemini.ts";
import { type GeminiStub, REFUSALS, stubGemini } from "./gemini-stub.ts";
import { AiHost } from "./host.ts";
import { STUB_KEY } from "./stub.ts";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-gemini-kb-"));
const CFG = (process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-gemini-cfg-")));
process.env.ZHINU_FEATURES = "all";
const REPO = join(import.meta.dirname, "../../../..");
let google: GeminiStub, http: Server, port = 0;
const store = new AccessStore(), open: SessionClient[] = [];

const device = (person: string, level: "owner" | "editor") => {
  const { token } = store.redeem(store.invite({ person, level, by: "test" }).code, "")!;
  return { cookie: `qixi_device_${port}=${token}`, origin: `http://127.0.0.1:${port}` };
};
async function enter(person: string, headers: Record<string, string>) {
  const c = await connectSession(`ws://127.0.0.1:${port}/rpc`, { kind: "human", id: person } as Actor, class extends WS { constructor(url: string) { super(url, { headers }); } } as never, 5000);
  open.push(c);
  return c;
}
const why = (p: Promise<unknown>) => p.then(() => "", (e: Error) => e.message);
async function ask(c: SessionClient, text: string, attachments?: unknown[], during?: () => void) {
  const events: ChatEvent[] = [];
  let off: unknown;
  const done = new Promise<void>((ok) => (off = c.on("chat", (e) => (events.push(e), e.type === "done" && ok()))));
  await c.call("chat.send", { text, ...(attachments ? { attachments } : {}) } as never);
  during?.();
  await done;
  (off as (() => void) | undefined)?.();
  const of = (t: ChatEvent["type"]) => events.filter((e) => e.type === t).map((e) => ("text" in e ? e.text : "")).join("");
  return { text: of("text"), error: of("error"), goOn: events.flatMap((e) => (e.type === "error" && e.goOn ? [e.goOn] : []))[0], infos: events.flatMap((e) => (e.type === "info" ? [e.text] : [])), tools: events.flatMap((e) => (e.type === "tool_call" ? [e.name] : [])), results: events.flatMap((e) => (e.type === "tool_result" ? [e] : [])) };
}
const chats = () => google.asked.filter((a) => a.path === "/chat/completions");

let mei: SessionClient, meis: Record<string, string>;
beforeAll(async () => {
  google = await stubGemini();
  process.env.QIXI_GEMINI_URL = google.url;
  http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") }, { gate: new Gate({ signIn: true, store }) });
  port = (http.address() as AddressInfo).port;
  await enter("Ben", device("Ben", "owner"));
  mei = await enter("Mei", (meis = device("Mei", "editor")));
});
afterAll(() => {
  for (const c of open) c.close();
  http.close();
  google.close();
  delete process.env.QIXI_GEMINI_URL;
});
beforeEach(() => {
  google.refuse = [];
  google.asked = [];
  google.say = google.sayAfter = undefined;
  google.ai.times = 1;
});

describe("one key, and the chat is ready", () => {
  it("picking it first keeps the choice, so its page is there again; nothing is asked of Google", async () => {
    expect(await mei.call("ai.choose", { choice: "own:gemini" })).toMatchObject({ choice: "own:gemini", ready: false, own: {} });
    expect(await why(mei.call("chat.send", { text: "hi" }))).toMatch(/Enter your key first/);
    expect(google.asked).toEqual([]);
  });

  it("what isn't a key is said before Google is asked, and a wrong one after", async () => {
    expect(await why(mei.call("ai.own.set", { kind: "gemini", key: "https://aistudio.google.com/apikey" }))).toMatch(/an address, not the key/);
    expect(await why(mei.call("ai.own.set", { kind: "gemini", key: "two words" }))).toMatch(/isn't a key/);
    expect(google.asked).toEqual([]);
    const e = await why(mei.call("ai.own.set", { kind: "gemini", key: "a-wrong-key-of-somebody" }));
    expect(e).toMatch(/^Google doesn't know this key\. Copy it again/);
    expect(e).not.toContain("a-wrong-key");
    expect((await mei.call("ai.mine", {})).own).toEqual({});
  });

  it("the right one: a free model that answers, in one question, kept and never said again", async () => {
    const m = await mei.call("ai.own.set", { kind: "gemini", key: ` ${STUB_KEY}\n`, keep: true });
    expect(m).toMatchObject({ choice: "own:gemini", ready: true, own: { gemini: { model: "gemini-helium", kept: true } } });
    expect(m.own.gemini!.models.map((x) => x.id)).toEqual(["gemini-helium", "gemini-4-hydrogen", "gemini-3.5-flash-lite", "gemini-4-carbon"]);
    expect(google.asked.map((a) => [a.path, a.model])).toEqual([["/models", ""], ["/chat/completions", "gemini-helium"]]);
    // With the tools that go with every message: "ready" means that these are taken too.
    expect(JSON.parse(google.asked[1]!.body).tools.map((t: { function: { name: string } }) => t.function.name)).toEqual(expect.arrayContaining(["list_cells", "find_tools", "call_tool"]));
    expect(JSON.stringify([m, await mei.call("chat.status", {})])).not.toContain(STUB_KEY);
    for (const f of readdirSync(CFG)) if (f !== "ai-own-keys.json" && f.endsWith(".json")) expect(readFileSync(join(CFG, f), "utf8"), f).not.toContain(STUB_KEY);
    expect((await ask(mei, "hello there")).text).toMatch(/^gemini-helium heard:[\s\S]*hello there$/);
  });

  it("a Qixi from before it reads the file: the choice is unknown there, the rest stays", () => {
    const file = JSON.parse(readFileSync(join(CFG, "ai.json"), "utf8"));
    expect(file).toMatchObject({ schemaVersion: 1, gemini: { mei: { model: "gemini-helium" } }, choices: { mei: { choice: "own:gemini" } } });
    expect(Object.values(file.kept).flatMap((k) => Object.keys(k as object))).toEqual([]);
  });

  it("another model by the person's hand; none that the key hasn't", async () => {
    expect((await mei.call("ai.own.set", { kind: "gemini", model: "gemini-4-hydrogen" })).own.gemini).toMatchObject({ model: "gemini-4-hydrogen", kept: true });
    expect((await ask(mei, "again")).text).toContain("gemini-4-hydrogen heard:");
    expect(await why(mei.call("ai.own.set", { kind: "gemini", model: "gemini-4-neon" }))).toMatch(/Pick a model/);
    await mei.call("ai.own.set", { kind: "gemini", model: "gemini-helium" });
  });
});

describe("tools: Google gets back what it sent, or it refuses", () => {
  it("one call, then the next message", async () => {
    const r = await ask(mei, "call list_cells {}");
    expect(r).toMatchObject({ error: "", tools: ["list_cells"] });
    expect(r.text).toMatch(/^The tool said:/);
    expect(chats().at(-1)!.body).toContain('"extra_content":{"google":{"thought_signature":"signature-of-');
    expect((await ask(mei, "and now?")).error).toBe("");
  });

  it("several at once: the signature is on the first only, and every answer has its place", async () => {
    google.ai.times = 3;
    const r = await ask(mei, "call list_cells {}");
    expect(r).toMatchObject({ error: "", tools: ["list_cells", "list_cells", "list_cells"] });
    const sent = JSON.parse(chats().at(-1)!.body) as { messages: { role: string; tool_calls?: { id: string; extra_content?: unknown }[]; tool_call_id?: string }[] };
    const at = sent.messages.findLastIndex((m) => m.tool_calls);
    expect(sent.messages[at]!.tool_calls!.map((c) => !!c.extra_content)).toEqual([true, false, false]);
    expect(sent.messages.slice(at + 1).map((m) => m.tool_call_id)).toEqual(sent.messages[at]!.tool_calls!.map((c) => c.id));
  });

  it("find_tools and call_tool: two steps in one turn, each with its own signature", async () => {
    const r = await ask(mei, "call get_hotkeys {}");
    expect(r).toMatchObject({ error: "", tools: ["find_tools", "get_hotkeys"] });
    // What call_tool carries came as words, and the tool got it as its arguments.
    expect(r.results.at(-1)!.isError).toBe(false);
    const turn = JSON.parse(chats().at(-1)!.body).messages.slice(-4) as { tool_calls?: { extra_content: unknown }[] }[];
    expect(new Set(turn.flatMap((m) => m.tool_calls?.map((c) => JSON.stringify(c.extra_content)) ?? [])).size).toBe(2);
  });

  it("a picture goes along", async () => {
    const data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    await mei.call("cloud.consent", { what: "images", host: new URL(google.url).host });
    const r = await ask(mei, "what is this?", [{ kind: "image", image: { mediaType: "image/png", data }, text: "" }]).catch((e: Error) => ({ error: e.message }));
    expect(r.error).toBe("");
    expect(chats().at(-1)!.body).toContain(`data:image/png;base64,${data}`);
  });

  it("how much one simple request is", async () => {
    await mei.call("chat.reset", {});
    google.asked = [];
    await ask(mei, "call list_cells {}");
    const sizes = chats().map((a) => ({ letters: a.body.length, tokens: guess(a.body), tools: guess(JSON.stringify(JSON.parse(a.body).tools)) }));
    if (process.env.QIXI_MEASURE) writeFileSync(process.env.QIXI_MEASURE, JSON.stringify(sizes));
    expect(sizes.length).toBe(2);
    expect(Math.max(...sizes.map((s) => s.tokens))).toBeLessThan(30_000);
  });
});

/** One made-up answer after another: each the calls of one step. */
const play = async (steps: [string, unknown][][], text = SMALL_LIGHT, on = false) => {
  if (!on) await mei.call("chat.reset", {});
  google.asked = [];
  let step = 0;
  google.say = () => {
    const calls = steps[step++] ?? [];
    return { choices: [{ message: calls.length
      ? { role: "assistant", content: null, tool_calls: calls.map(([name, args], i) => ({ id: `p${step}_${i}`, type: "function", function: { name, arguments: JSON.stringify(args) } })) }
      : { role: "assistant", content: "Done." } }] };
  };
  const r = await ask(mei, text);
  google.say = undefined;
  const sizes = chats().map((a) => guess(a.body));
  if (process.env.QIXI_MEASURE) appendFileSync(process.env.QIXI_MEASURE, `${JSON.stringify({ text, requests: sizes.length, sizes, sum: sizes.reduce((a, b) => a + b, 0), results: r.results })}\n`);
  return { ...r, sizes };
};
const SMALL_LIGHT = "Draw a small light: an LED with its resistor on 5 volts, in a new cell called Gemini test.";

describe("a first drawing", () => {
  it("one call at a time, as Ben's went", async () => {
    const one = (name: string, args: unknown = {}): [string, unknown][] => [[name, args]];
    const r = await play([
      one("list_cells"), one("find_tools", { names: ["schematic_drawing_guide", "layout_info"] }), one("search_parts", { query: "LED" }), one("search_parts", { query: "resistor" }), one("create_cell", { name: "Gemini test A" }),
      one("call_tool", { name: "schematic_drawing_guide", arguments: "{}" }), one("call_tool", { name: "layout_info", arguments: "{}" }), one("search_parts", { query: "LED" }), one("search_parts", { query: "Device:R" }),
      one("place_part", { part: "Device:R", value: "330", at: { x: 101.6, y: 63.5 } }), one("place_part", { part: "Device:LED", value: "LED", at: { x: 101.6, y: 88.9 }, rotation: 90 }),
      one("find_tools", { names: ["move_part"] }), one("call_tool", { name: "move_part", arguments: JSON.stringify({ ref: "D1", at: { x: 101.6, y: 81.28 } }) }),
      one("connect", { from: "R1.2", to: "D1.2" }), one("add_power", { pin: "R1.1", symbol: "+5V" }), one("add_power", { pin: "D1.1", symbol: "GND" }), one("add_label", { pin: "D1.2", name: "led_a" }), one("check_cell"),
    ]);
    // More steps than one message has: said, and it had been left out before (Q0250).
    expect(r.error).toMatch(/Qixi stops the AI after 12 steps/);
  }, 60_000);
  it("in one call: two requests, joined, checked, and it reads well", async () => {
    const r = await play([[["draw_circuit", {
      new_cell: "Gemini test B", parts: [{ ref: "R1", part: "resistor", value: "330", role: "limits the LED's current" }, { ref: "D1", part: "led", value: "red", role: "lights while the supply is there" }],
      nets: [{ name: "+5V", pins: ["R1.1"] }, { name: "led_a", pins: ["R1.2", "D1.A"] }, { name: "GND", pins: ["D1.K"] }], from_outside: ["+5V", "GND"], why: "A small light on 5 V",
    }]]]);
    expect(r.error).toBe("");
    expect(r.sizes).toHaveLength(2);
    expect(r.results.map((x) => x.text).join("\n")).toMatch(/Drew R1 330, D1 red\.[\s\S]*led_a: [\s\S]*NOT checked/);
  }, 60_000);
  it("the calls of one answer all run, one after another", async () => {
    const r = await play([[["create_cell", { name: "Gemini test C" }]], [["place_part", { part: "Device:R", value: "330", reference: "R1", at: { x: 101.6, y: 63.5 }, role: "loads the supply" }], ["add_power", { pin: "R1.1", symbol: "+5V" }], ["get_part", { ref: "R1" }]]]);
    expect(r.sizes).toHaveLength(3);
    expect(r.results.at(-1)!.text).toMatch(/\+5V/);
  }, 60_000);
  it("a box where 3D parts aren't there: said, in one call", async () => {
    // This server is without Niulang; with it: tests/e2e/qixi/b58-box-in-chat.spec.ts.
    const r = await play([[["make_box", { name: "Small box", width: 60, depth: 40, height: 20 }]]], "Make a small box, 60 by 40 by 20 mm, in 3D");
    expect(r.sizes).toHaveLength(2);
    expect(r.results[0]!.text).toMatch(/3D parts are turned off in this Qixi/);
  }, 60_000);
});

describe("a model's day is used up", () => {
  const over = (m: string) => ({ ...REFUSALS.day, times: 99, for: (p: string, model?: string) => p !== "/models" && model === m });
  it("another one is offered, not taken; with it the chat goes on with all that was said", async () => {
    await mei.call("chat.reset", {});
    await ask(mei, "remember the number forty-two");
    google.refuse = [over("gemini-helium") as never];
    const r = await ask(mei, "and now");
    expect(r.error).toMatch(/limit for today is reached.*Gemini 4 Hydrogen can go on now/);
    expect(r.goOn).toEqual({ model: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" });
    expect((await mei.call("ai.mine", {})).own.gemini!.model).toBe("gemini-helium");
    await mei.call("ai.own.set", { kind: "gemini", model: r.goOn!.model });
    google.asked = [];
    expect((await ask(mei, "Go on where you stopped: and now")).error).toBe("");
    expect(chats()).toHaveLength(1);
    expect(chats()[0]!.model).toBe("gemini-4-hydrogen");
    expect(chats()[0]!.body).toContain("forty-two");
    // That one's day over too: the next, and never one whose day is known to be over, nor one that costs.
    google.refuse = [over("gemini-helium") as never, over("gemini-4-hydrogen") as never, over("gemini-3.5-flash-lite") as never];
    const second = await ask(mei, "still there?");
    expect(second.goOn?.model).toBe("gemini-3.5-flash-lite");
    await mei.call("ai.own.set", { kind: "gemini", model: second.goOn!.model });
    const third = await ask(mei, "still there?");
    expect(third.goOn).toBeUndefined();
    expect(third.error).toMatch(/other free models are used up for today too/);
    google.refuse = [];
    await mei.call("ai.own.set", { kind: "gemini", model: "gemini-helium" });
  }, 60_000);
  it("over while the page was away: the next page is offered the other model, and the same conversation goes on with it (Q0250)", async () => {
    const q = "count them\ncall list_cells {}", held: (() => void)[] = [];
    // Of a key of her own: which models' days are over is known for each key.
    google.ai.keys.add("pias-key");
    const pias = device("Pia", "editor"), pia = await enter("Pia", pias);
    await pia.call("ai.own.set", { kind: "gemini", key: "pias-key" });
    await pia.call("ai.own.set", { kind: "gemini", model: "gemini-helium" });
    await ask(pia, "remember the number forty-three");
    const wait = google.ai.wait, first = await enter("Pia", pias);
    google.ai.wait = () => new Promise((ok) => held.push(ok));
    try {
      const chat = (await pia.call("chat.list", { chatIndex: 4 } as never)).chats[0]!;
      await first.call("chat.open", { id: chat.id });
      await first.call("chat.send", { text: q });
      await expect.poll(() => held.length).toBe(1);
      first.close();
      const page = await enter("Pia", pias), events: ChatEvent[] = [];
      page.on("chat", (e) => events.push(e));
      await page.call("chat.history", {});
      await page.call("chat.now", {});
      await expect.poll(() => events[0]).toMatchObject({ type: "resume", question: q, running: true });
      google.refuse = [over("gemini-helium") as never];
      google.ai.wait = wait;
      held.splice(0).forEach((f) => f());
      await expect.poll(() => events.at(-1)?.type).toBe("done");
      const said = events.findLast((e) => e.type === "error");
      expect(said).toMatchObject({ goOn: { model: "gemini-4-hydrogen" } });
      expect((await page.call("chat.history", {})).at(-1)!.ended).toMatch(/^This answer isn't finished: .*limit for today/);
      await page.call("ai.own.set", { kind: "gemini", model: "gemini-4-hydrogen" });
      google.asked = [];
      expect((await ask(page, "Go on where you stopped: count them")).error).toBe("");
      expect(chats()[0]!.model).toBe("gemini-4-hydrogen");
      // With the step that was done, not begun again from the saved words.
      expect(chats()[0]!.body).toMatch(/list_cells.*"role":"tool"/s);
    } finally {
      google.ai.wait = wait;
      google.refuse = [];
    }
  }, 60_000);
  it("whose day is over is the key's, also when somebody else uses the same key", async () => {
    const ola = await enter("Ola", device("Ola", "editor"));
    await ola.call("ai.own.set", { kind: "gemini", key: STUB_KEY });
    google.refuse = [over((await ola.call("ai.mine", {})).own.gemini!.model) as never];
    const r = await ask(ola, "hello");
    expect(r.error).toMatch(/limit for today is reached/);
    expect(r.goOn).toBeUndefined();
    google.refuse = [];
  }, 60_000);
});

it("what the first model drew, the one that goes on can undo, whole", async () => {
  const first = await play([[["draw_circuit", { new_cell: "Gemini test D", parts: [{ ref: "R1", part: "resistor", value: "330" }], nets: [{ name: "a", pins: ["R1.1"] }, { name: "GND", pins: ["R1.2"] }] }]]]);
  expect(first.error).toBe("");
  await mei.call("ai.own.set", { kind: "gemini", model: "gemini-4-hydrogen" });
  const then = await play([[["find_tools", { names: ["undo_my_last"] }]], [["call_tool", { name: "undo_my_last", arguments: {} }]]], "undo that", true);
  expect(then.results.at(-1)!.text).toMatch(/Undone in one go: R1/);
  await mei.call("ai.own.set", { kind: "gemini", model: "gemini-helium" });
}, 60_000);

describe("what goes wrong, in plain words", () => {
  const refused = async (r: (typeof REFUSALS)[keyof typeof REFUSALS], times = 9) => {
    google.refuse = [{ ...r, times }];
    return (await ask(mei, "hello")).error;
  };
  it("each of Google's refusals in the chat", async () => {
    expect(await refused(REFUSALS.day)).toMatch(/^Google's limit for today is reached for this model\. It goes on in .*(hour|hours), at midnight in California/);
    expect(await refused(REFUSALS.wrong)).toMatch(/^Google doesn't know this key/);
    expect(await refused(REFUSALS.project)).toMatch(/its project may not use Gemini.*make a new key/);
    expect(await refused(REFUSALS.check)).toMatch(/check first that you are a person.*Verify project/);
    expect(await refused(REFUSALS.place)).toMatch(/where Qixi's computer is, not where you are/);
    expect(await refused(REFUSALS.none)).toMatch(/isn't free with your key/);
    expect(await refused(REFUSALS.busy)).toMatch(/too busy just now/);
  }, 30_000);

  it("a minute's limit with a time: Qixi waits and asks again by itself", async () => {
    google.refuse = [{ ...REFUSALS.minute, times: 2 }];
    const r = await ask(mei, "patience");
    expect(r).toMatchObject({ error: "", text: "gemini-helium heard: patience" });
    expect(r.infos).toEqual(Array(2).fill(expect.stringMatching(/^Google's limit for this minute is reached\. Qixi goes on by itself in \d+ seconds?\.$/)));
    expect(chats().length).toBe(3);
  });

  it("stopped while it waits: Google isn't asked again, and the next message goes at once", async () => {
    google.refuse = [{ ...REFUSALS.minute, message: "Please retry in 40s.", details: [{ retryDelay: "40s" }] }];
    await ask(mei, "too much", undefined, () => void setTimeout(() => void mei.call("chat.stop", {}), 200));
    const n = chats().length, at = Date.now();
    expect(n).toBe(1);
    expect((await ask(mei, "next")).error).toBe("");
    expect(Date.now() - at).toBeLessThan(5000);
    expect(chats().length).toBe(2);
  });

  it("an answer with nothing in it is said, and doesn't stay in the conversation", async () => {
    for (const say of [{ choices: [{ message: { role: "assistant", content: null }, finish_reason: "stop" }] }, { choices: [{ finish_reason: "content_filter" }] }, { choices: [] }]) {
      google.say = say;
      expect((await ask(mei, "say something")).error).toBe("Gemini gave no answer. Ask again.");
    }
    google.say = undefined;
    expect((await ask(mei, "and now")).error).toBe("");
    const sent = JSON.parse(chats().at(-1)!.body).messages as { role: string; content: unknown; tool_calls?: unknown }[];
    expect(sent.filter((m) => m.role === "assistant" && !m.content && !m.tool_calls)).toEqual([]);
  });

  it("nothing said after its tools did something: that it is done, so nobody asks for it twice", async () => {
    google.sayAfter = { choices: [{ message: { role: "assistant", content: "" } }] };
    const r = await ask(mei, "call list_cells {}");
    google.sayAfter = undefined;
    expect(r.error).toBe("Done, but Gemini said nothing about it. Look at the design before you ask again.");
    expect((await ask(mei, "and now")).error).toBe("");
  });

  it("a model that is gone gives way to the next of the table, and it says so", async () => {
    google.models = google.models.filter((m) => m !== "models/gemini-helium");
    expect((await ask(mei, "hello?")).error).toBe("Google doesn't have this model any more. Qixi uses Gemini 4 Hydrogen from now on: send your message again");
    expect((await ask(mei, "hello?")).text).toContain("gemini-4-hydrogen heard:");
    google.models.push("models/gemini-helium");
  });
});

describe("the check", () => {
  const target = (): AiTarget => ({ where: "compat", baseUrl: google.url, key: STUB_KEY, gemini: true, fetch });
  const wait = async () => undefined;
  it("waits for a key made just now, and ends when another is entered", async () => {
    google.refuse = [{ ...REFUSALS.young, times: 4 }];
    expect(await checkGemini(target(), { wait })).toMatchObject({ model: "gemini-helium", unchecked: false });
    google.refuse = [{ ...REFUSALS.young, times: 99 }];
    expect(await why(checkGemini(target(), { wait }))).toMatch(/can take a minute to work/);
    expect(await why(checkGemini(target(), { wait, stop: () => true }))).toMatch(/wasn't kept/);
  });
  it("a model that isn't free, busy or used up gives way; never to one that costs", async () => {
    google.refuse = [{ ...REFUSALS.none, for: (_p, m) => m === "gemini-helium" }];
    expect((await checkGemini(target(), { wait })).model).toBe("gemini-4-hydrogen");
    google.refuse = [{ ...REFUSALS.day, for: (p) => p !== "/models", times: 99 }];
    expect(await checkGemini(target(), { wait })).toMatchObject({ model: "gemini-helium", unchecked: true });
    expect(google.asked.map((a) => a.model)).not.toContain("gemini-4-carbon");
    google.refuse = [{ ...REFUSALS.none, for: (p) => p !== "/models", times: 99 }];
    expect(await why(checkGemini(target(), { wait }))).toMatch(/none of the free Gemini models/);
  });
  it("a slow Google: an end, and the key is kept as untried", async () => {
    const slow = { ...target(), fetch: ((u: string, i: RequestInit) => (u.endsWith("/models") ? fetch(u, i) : new Promise((_ok, no) => i.signal!.addEventListener("abort", () => no(i.signal!.reason))))) as typeof fetch };
    const at = Date.now();
    expect(await checkGemini(slow, { wait, slowMs: 600 })).toMatchObject({ model: "gemini-helium", unchecked: true });
    expect(Date.now() - at).toBeLessThan(5000);
  });
  it("a model that refuses the tools gives way to the next", async () => {
    google.refuse = [{ status: 400, code: "INVALID_ARGUMENT", message: "function_declarations[3] is no good", for: (_p, m) => m === "gemini-helium" }];
    expect(await checkGemini(target(), { wait })).toMatchObject({ model: "gemini-4-hydrogen", unchecked: false });
  });
  it("tools that every model refuses are said, instead of ready", async () => {
    google.refuse = [{ times: 99, status: 400, code: "INVALID_ARGUMENT", message: "function_declarations[3] is no good", for: (p) => p !== "/models" }];
    expect(await why(checkGemini(target(), { wait }))).toMatch(/^Google knows this key, but doesn't take what Qixi sends.*function_declarations\[3\] is no good/);
  });
  it("a project or a place that Google refuses is said at once", async () => {
    google.refuse = [{ ...REFUSALS.place, for: (p) => p !== "/models" }];
    expect(await why(checkGemini(target(), { wait }))).toMatch(/doesn't offer Gemini where this Qixi runs/);
  });
});

it("the phone's page slept while the key was checked: it is there when they come back", async () => {
  const phone = await enter("Mei", meis);
  await phone.call("ai.own.remove", { kind: "gemini" });
  let go = () => {};
  const held = new Promise<void>((ok) => (go = ok));
  google.ai.wait = () => held;
  const lost = why(phone.call("ai.own.set", { kind: "gemini", key: STUB_KEY, keep: true }));
  while (!chats().length) await new Promise((r) => setTimeout(r, 10));
  phone.close();
  await lost;
  google.ai.wait = async () => undefined;
  go();
  await expect.poll(async () => (await mei.call("ai.mine", {})).own.gemini?.model).toBe("gemini-helium");
  await mei.call("ai.own.remove", { kind: "gemini" });
  expect(await mei.call("ai.mine", {})).toMatchObject({ choice: "own:gemini", ready: false, own: {} });
  expect(readFileSync(join(CFG, "ai-own-keys.json"), "utf8")).not.toContain("mei|gemini");
});

it("removing the key or choosing another AI while Google is asked holds when the answer comes", async () => {
  for (const other of [() => mei.call("ai.own.remove", { kind: "gemini" }), () => mei.call("ai.choose", { choice: "none" })]) {
    let go = () => {};
    const held = new Promise<void>((ok) => (go = ok));
    google.asked = [];
    google.ai.wait = () => held;
    const checked = why(mei.call("ai.own.set", { kind: "gemini", key: STUB_KEY, keep: true }));
    while (!chats().length) await new Promise((r) => setTimeout(r, 10));
    const after = await other();
    google.ai.wait = async () => undefined;
    go();
    expect(await checked).toMatch(/^The key wasn't kept/);
    expect(await mei.call("ai.mine", {})).toEqual(after);
    expect(after.own).toEqual({});
    await mei.call("ai.choose", { choice: "own:gemini" });
  }
});

it("somebody who is removed leaves no key behind", () => {
  const dir = mkdtempSync(join(tmpdir(), "zhinu-gemini-left-"));
  writeFileSync(join(dir, "ai.json"), JSON.stringify({ schemaVersion: 1, off: false, models: [], keys: [], people: {}, who: { mei: "1" }, choices: {}, kept: {}, gemini: { mei: { model: "gemini-helium", models: [] } } }));
  writeFileSync(join(dir, "ai-own-keys.json"), JSON.stringify({ schemaVersion: 1, keys: { "mei|gemini": { addedAt: "", sealed: "plain", data: '{"key":"k"}' } } }));
  new AiHost({ configDir: dir, people: () => [], removed: () => true, window: () => undefined, computer: () => undefined as never, changed: () => undefined }).prune(() => false);
  expect(readFileSync(join(dir, "ai-own-keys.json"), "utf8")).not.toContain("gemini");
  expect(JSON.parse(readFileSync(join(dir, "ai.json"), "utf8")).gemini).toEqual({});
});

it("the table, and what is worked out without Google", () => {
  expect(GEMINI_MODELS[0]!.id).toBe("gemini-helium");
  // Years later: none of the table's is left.
  expect(geminiModels([{ id: "models/gemini-7-iron" }, { id: "gemini-7-live" }, { id: "gemini-embedding-9" }, { id: "gemini-4-carbon" }]).map((m) => m.id)).toEqual(["gemini-7-iron", "gemini-4-carbon"]);
  expect(untilPacificMidnight(Date.parse("2026-12-29T20:00:00Z"))).toBe("in about 12 hours");
  expect(untilPacificMidnight(Date.parse("2026-12-30T07:50:00Z"))).toBe("in less than an hour");
  // Nothing said but the status, as on Google's pages.
  expect(geminiProblem(429, "", "", Date.parse("2026-12-29T20:00:00Z")).words).toMatch(/Wait a minute and send it again.*in about 12 hours/);
});

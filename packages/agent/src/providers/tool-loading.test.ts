/**
 * What goes out to a model service, and what may be called (Qixi Q0091), with both providers through the chat agent:
 * a scripted service in place of the network, the real tool list, a session stand-in that counts what reaches it.
 */
import { ADDON_IDS, type ChatEvent } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { ChatAgent } from "../agent.ts";
import { ALWAYS, CALL_TOOL, FIND_TOOLS } from "../tool-search.ts";
import type { ToolContext } from "../tools.ts";
import { AnthropicModel } from "./anthropic.ts";
import { OpenAICompatModel } from "./openai.ts";
import type { ChatModel } from "./types.ts";

type Kind = "anthropic" | "compat";
type Call = { name: string; args: unknown };
type Block = { type: string; tool_name?: string; text?: string; content?: string | Block[]; is_error?: boolean };
interface Body {
  system?: Block[];
  messages: { role: string; content: string | Block[] | null }[];
  tools: { name?: string; defer_loading?: boolean; function?: { name: string } }[];
}
const HOST = { name: "robot_wave", module: "robot", description: "Waves the robot's arm at people.", inputSchema: { type: "object", properties: { times: { type: "number", description: "How often" } } } };

function chat(kind: Kind, o: { on?: string[]; context?: () => string } = {}) {
  const bodies: Body[] = [], script: (string | Call[])[] = [], reached: string[] = [], state = { on: o.on ?? [...ADDON_IDS], host: true, prompts: [] as { module: string; text: string }[] };
  let n = 0;
  const fetch = (async (_u: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)) as Body);
    const next = script.shift() ?? "done";
    const calls = typeof next === "string" ? [] : next.map((c) => ({ ...c, id: `c${n++}` }));
    return new Response(JSON.stringify(kind === "anthropic"
      ? { id: "m", type: "message", role: "assistant", model: "x", content: calls.length ? calls.map((c) => ({ type: "tool_use", id: c.id, name: c.name, input: c.args })) : [{ type: "text", text: next }], stop_reason: calls.length ? "tool_use" : "end_turn", usage: { input_tokens: 1, output_tokens: 1 } }
      : { choices: [{ message: calls.length ? { content: null, tool_calls: calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : { content: next } }] }), { headers: { "content-type": "application/json" } });
  }) as typeof globalThis.fetch;
  const model: ChatModel = kind === "anthropic" ? new AnthropicModel({ model: "x", access: { fetch } } as never) : new OpenAICompatModel({ baseUrl: "http://x/v1", model: "x", fetch });
  const tools: ToolContext = {
    call: (async (method: string, params: unknown) => {
      if (method === "features.list") return { on: state.on, features: [] };
      if (method === "addons.tools") return { tools: state.host ? [HOST] : [], prompts: state.prompts };
      if (method === "prefs.get") return {};
      reached.push(method);
      if (method === "addons.tool.run") return { text: `waved ${JSON.stringify((params as { args: unknown }).args)}`, isError: false };
      throw new Error(`the session was asked for ${method}`);
    }) as unknown as ToolContext["call"],
    project: async () => undefined,
  };
  const agent = new ChatAgent(model, tools, o.context);
  agent.log = () => undefined;
  const say = async (text: string, ...answers: (string | Call[])[]) => {
    script.push(...answers);
    const events: ChatEvent[] = [];
    await agent.send(text, (e) => events.push(e));
    expect(events.filter((e) => e.type === "error")).toEqual([]);
    return { calls: events.flatMap((e) => (e.type === "tool_call" ? [e.name] : [])), results: events.flatMap((e) => (e.type === "tool_result" ? [e] : [])) };
  };
  return { bodies, reached, state, say, agent };
}
const names = (b: Body) => b.tools.map((t) => t.name ?? t.function!.name);
/** A call to a loaded tool, as each kind of service makes it. */
const use = (kind: Kind, name: string, args: unknown): Call[] => [kind === "anthropic" ? { name, args } : { name: CALL_TOOL, args: { name, arguments: args } }];
const find = (...n: string[]): Call[] => [{ name: FIND_TOOLS, args: { names: n } }];
/** What a service has read before a request's own news: the instructions, the tools it shows the model, the messages. */
const read = (b: Body) => JSON.stringify([b.system, b.tools.filter((t) => !t.defer_loading), b.messages]).slice(0, -2);

describe.each(["anthropic", "compat"] as const)("%s", (kind) => {
  it("a request carries the small set only, with every add-on on, and is the same with none", async () => {
    const a = chat(kind), b = chat(kind, { on: [] });
    await a.say('say "hi"');
    await b.say('say "hi"');
    const small = [...ALWAYS, FIND_TOOLS, ...(kind === "compat" ? [CALL_TOOL] : [])].sort();
    expect(names(a.bodies[0]!).sort()).toEqual(small);
    expect(names(b.bodies[0]!).sort()).toEqual(small);
  });

  it("a tool that was found can be called, stays for later messages, and nothing sent before it changes", async () => {
    const c = chat(kind);
    const r = await c.say("wave", [{ name: FIND_TOOLS, args: { query: "wave the robot arm" } }], use(kind, "robot_wave", { times: 2 }), "waved");
    // The chat shows the tool that is meant.
    expect(r.calls).toEqual([FIND_TOOLS, "robot_wave"]);
    expect(r.results[0]!.text).toMatch(/^Loaded: .*robot_wave/);
    expect(r.results[1]).toMatchObject({ text: 'waved {"times":2}', isError: false });
    await c.say("again", use(kind, "robot_wave", { times: 1 }), "waved");
    expect(c.reached).toEqual(["addons.tool.run", "addons.tool.run"]);
    expect(c.bodies).toHaveLength(5);
    for (let i = 1; i < c.bodies.length; i++) expect(read(c.bodies[i]!).startsWith(read(c.bodies[i - 1]!)), `request ${i + 1} starts as ${i}`).toBe(true);
    const answer = c.bodies[1]!.messages.at(-1)!;
    if (kind === "anthropic") {
      const refs = (answer.content as Block[])[0]!.content as Block[];
      expect(refs.every((x) => x.type === "tool_reference")).toBe(true);
      // Every reference has its definition, which the API shows only where it is referred to; loaded ones come last.
      const deferred = c.bodies[1]!.tools.filter((t) => t.defer_loading).map((t) => t.name);
      expect(deferred).toEqual(refs.map((x) => x.tool_name));
      expect(c.bodies[1]!.tools.findIndex((t) => t.defer_loading)).toBe(ALWAYS.length + 1);
    } else {
      expect(answer.content).toContain("## robot_wave\nWaves the robot's arm at people.\nArguments (JSON Schema): {");
      expect(names(c.bodies.at(-1)!)).toEqual(names(c.bodies[0]!));
    }
  });

  it("one that isn't loaded isn't run, nor in the step that loads it", async () => {
    const c = chat(kind);
    const r = await c.say("wave", use(kind, "robot_wave", {}), [...find("robot_wave"), ...use(kind, "robot_wave", {})], use(kind, "robot_wave", {}), "waved");
    expect(r.results.map((x) => x.isError)).toEqual([true, false, true, false]);
    expect(r.results[0]!.text).toMatch(/robot_wave isn't loaded, so it wasn't run/);
    expect(c.reached).toEqual(["addons.tool.run"]);
  });

  it("a loaded tool is checked like any other: unknown arguments, wrong ones", async () => {
    const c = chat(kind);
    const r = await c.say("delete", find("delete_part"), use(kind, "delete_part", { everything: true }), "no");
    expect(r.results[1]!.isError).toBe(true);
    expect(r.results[1]!.text).toMatch(/^Error: delete_part has no argument everything/);
    expect(c.reached).toEqual([]);
  });

  it("a tool of an add-on that is off isn't found; one loaded before it was turned off isn't run", async () => {
    const off = chat(kind, { on: [] });
    const r = await off.say("scope", [{ name: FIND_TOOLS, args: { query: "capture the oscilloscope screen" } }], find("lab_capture"), use(kind, "lab_capture", {}), "off");
    expect(r.results[0]!.text).not.toMatch(/lab_/);
    expect(r.results[1]!.text).toBe("lab_capture belongs to an add-on that is off (see list_features).");
    expect(r.results[2]).toMatchObject({ isError: true });
    const c = chat(kind);
    await c.say("load", find("robot_wave"), "ok");
    c.state.host = false;
    const later = await c.say("wave", use(kind, "robot_wave", {}), "off");
    expect(later.results[0]).toMatchObject({ isError: true });
    expect(later.results[0]!.text).toMatch(/add-on that is off/);
    expect(c.reached).toEqual([]);
    // The conversation goes on: what it refers to is still defined.
    if (kind === "anthropic") expect(names(c.bodies.at(-1)!)).toContain("robot_wave");
  });

  it("names that don't exist are said, old names load the new tool, loading twice sends nothing twice", async () => {
    const c = chat(kind);
    const r = await c.say("x", find("robot_wave", "no_such_tool"), find("robot_wave"), find(), "ok");
    expect(r.results[0]!.text).toBe("Loaded: robot_wave. There is no tool named no_such_tool.");
    expect(JSON.stringify(c.bodies[1]!.messages.at(-1))).toContain("There is no tool named no_such_tool.");
    expect(r.results[1]!.text).toBe("Already loaded: robot_wave.");
    expect(r.results[2]).toMatchObject({ isError: true });
    expect(names(c.bodies.at(-1)!).filter((n) => n === "robot_wave")).toHaveLength(kind === "anthropic" ? 1 : 0);
  });

  it("what changes between messages goes with the next message; the instructions stay", async () => {
    let now = "Unit 1 is on the bench.";
    const c = chat(kind, { context: () => now });
    c.state.prompts = [{ module: "robot", text: "ROBOT RULES" }];
    await c.say("one");
    await c.say("two");
    now = "Unit 2 is on the bench.";
    c.state.prompts = [];
    await c.say("three");
    for (let i = 1; i < 3; i++) expect(read(c.bodies[i]!).startsWith(read(c.bodies[i - 1]!))).toBe(true);
    const said = c.bodies.map((b) => JSON.stringify(b.messages.at(-1)!.content));
    expect(said[0]).toContain("Unit 1");
    expect(said[1]).not.toContain("Unit");
    expect(said[2]).toMatch(/instructions no longer apply.*Unit 2.*three/s);
    expect(JSON.stringify(c.bodies[2]!.system ?? c.bodies[2]!.messages[0])).toMatch(/ROBOT RULES/);
  });

  it("looking for tools takes nothing from the steps a message may use, up to four times", async () => {
    const c = chat(kind);
    await c.say("go", ...Array.from({ length: 40 }, () => [{ name: FIND_TOOLS, args: { query: "robot" } }]));
    expect(c.bodies).toHaveLength(12 + 4);
  });
});

it("compat: arguments as text, or beside the name, still reach the tool", async () => {
  const c = chat("compat");
  await c.say("wave", find("robot_wave"), [{ name: CALL_TOOL, args: { name: "robot_wave", arguments: '{"times":3}' } }], [{ name: CALL_TOOL, args: { name: "robot_wave", times: 4 } }], "ok");
  expect(c.reached).toHaveLength(2);
  const r = await c.say("bad", [{ name: CALL_TOOL, args: {} }], "ok");
  expect(r.results[0]!.text).toMatch(/needs a tool's name/);
});

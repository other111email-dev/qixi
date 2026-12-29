import { describe, expect, it } from "vitest";
import { ChatAgent } from "./agent.ts";
import { checkAnswer, MAKE_STEPS_ACTION, RETRY_NOTE } from "./answer-check.ts";
import type { ChatEvent, ChatModel, TurnContext } from "./providers/types.ts";
import type { ToolContext } from "./tools.ts";

describe("the answer check (e12, D0494)", () => {
  it("flags probe places in the text with no card", () => {
    const f = checkAnswer("Set the meter to DC volts. Put the red on R1.1, black on R1.2: you should read about 2 V.", []);
    expect(f.fire).toBe(true);
    expect(f.places.join(" ")).toMatch(/R1\.1/);
  });

  it("flags pins with a meter setting even without red / black", () => {
    expect(checkAnswer("Measure DC volts between J1.1 and J1.2; it should read 5 V.", []).fire).toBe(true);
  });

  it("doesn't flag an answer with a step card", () => {
    const text = "Red on R1.1, black on R1.2 (DC volts).";
    expect(checkAnswer(text, ["make_steps"]).fire).toBe(false);
    expect(checkAnswer(text, ["mcp__zhinu__show_probe"]).fire).toBe(false);
  });

  it("doesn't flag an answer with no probe places", () => {
    expect(checkAnswer("R1 is 330 Ω and sets the LED's current to about 9 mA.", []).fire).toBe(false);
    expect(checkAnswer("The LED is LED1; its anode goes to R1.2.", []).fire).toBe(false);
    expect(checkAnswer("I made the steps: the card is under this answer.", ["make_steps"]).fire).toBe(false);
  });

  it("sends the retry note once, then shows Make steps if there is still no card", async () => {
    const sent: string[] = [];
    const model: ChatModel = {
      async send(text: string, ctx: TurnContext) {
        sent.push(text);
        ctx.emit({ type: "text", text: "Red on R1.1, black on R1.2, DC volts." });
      },
      reset() {},
    };
    const tools = { call: async (m: string) => (m === "features.list" ? { on: [] } : m === "prefs.get" ? {} : undefined), project: async () => undefined } as unknown as ToolContext;
    const agent = new ChatAgent(model, tools);
    agent.log = () => {};
    const events: ChatEvent[] = [];
    await agent.send("the LED doesn't light", (e) => events.push(e));
    expect(sent).toEqual(["the LED doesn't light", RETRY_NOTE]);
    expect(events.filter((e) => e.type === "info").map((e) => e.type === "info" && e.text)).toEqual(["Making the steps…", "The steps didn't come as cards."]);
    expect(events.find((e) => e.type === "info" && e.actions)).toMatchObject({ actions: [MAKE_STEPS_ACTION] });
  });

  it("the log says how many places, never the answer's words", async () => {
    const model: ChatModel = {
      async send(_t: string, ctx: TurnContext) {
        ctx.emit({ type: "text", text: "Red on SECRET1.1, black on SECRET1.2, DC volts." });
      },
      reset() {},
    };
    const tools = { call: async (m: string) => (m === "features.list" ? { on: [] } : {}), project: async () => undefined } as unknown as ToolContext;
    const said: string[] = [], info = console.info;
    console.info = (...x: unknown[]) => void said.push(x.join(" "));
    try {
      await new ChatAgent(model, tools).send("it's dark", () => {});
    } finally {
      console.info = info;
    }
    expect(said.join("\n")).toMatch(/\[answer-check\] answer: .*\(\d+ places?\)/);
    expect(said.join("\n")).not.toMatch(/SECRET|volts/i);
  });

  it("no retry when the turn made a card", async () => {
    const sent: string[] = [];
    const model: ChatModel = {
      async send(text: string, ctx: TurnContext) {
        sent.push(text);
        ctx.emit({ type: "tool_call", id: "t1", name: "make_steps", args: {} });
        ctx.emit({ type: "tool_result", id: "t1", text: "ok", isError: false });
        ctx.emit({ type: "text", text: "Red on R1.1, black on R1.2." });
      },
      reset() {},
    };
    const tools = { call: async (m: string) => (m === "features.list" ? { on: [] } : {}), project: async () => undefined } as unknown as ToolContext;
    const agent = new ChatAgent(model, tools);
    agent.log = () => {};
    await agent.send("help", () => {});
    expect(sent).toEqual(["help"]);
  });

  it("no check, retry or button for a model that can't call tools", async () => {
    const sent: string[] = [];
    const model: ChatModel = {
      async send(text: string, ctx: TurnContext) {
        sent.push(text);
        ctx.emit({ type: "text", text: "Red on R1.1, black on R1.2, DC volts." });
      },
      reset() {},
      callsTools: () => false,
    };
    const tools = { call: async (m: string) => (m === "features.list" ? { on: [] } : {}), project: async () => undefined } as unknown as ToolContext;
    const agent = new ChatAgent(model, tools);
    agent.log = () => {};
    const events: ChatEvent[] = [];
    await agent.send("help", (e) => events.push(e));
    expect(sent).toEqual(["help"]);
    expect(events.filter((e) => e.type === "info")).toEqual([]);
  });
});

describe("a local model that can't call tools (D0494)", () => {
  it("is asked again in words only, says so once, and reports callsTools() false", async () => {
    const { createServer } = await import("node:http");
    const bodies: { tools?: unknown }[] = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const b = JSON.parse(body) as { tools?: unknown };
        bodies.push(b);
        if (b.tools) {
          res.statusCode = 400;
          return res.end(JSON.stringify({ error: { message: "registry.ollama.ai/library/gemma:2b does not support tools" } }));
        }
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ choices: [{ message: { content: "Red on R1.1, black on R1.2." } }] }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const { OpenAICompatModel } = await import("./providers/openai.ts");
      const port = (server.address() as { port: number }).port;
      const model = new OpenAICompatModel({ baseUrl: `http://127.0.0.1:${port}/v1`, model: "gemma:2b" });
      expect(model.callsTools()).toBe(true);
      const tools = { call: async (m: string) => (m === "features.list" ? { on: [] } : {}), project: async () => undefined } as unknown as ToolContext;
      const agent = new ChatAgent(model, tools);
      agent.log = () => {};
      const events: ChatEvent[] = [];
      await agent.send("the LED doesn't light", (e) => events.push(e));
      expect(model.callsTools()).toBe(false);
      expect(bodies.map((b) => !!b.tools)).toEqual([true, false]);
      expect(events.filter((e) => e.type === "info").map((e) => e.type === "info" && e.text)).toEqual(["This model can't call tools: it answers in words only (no cards, no edits)."]);
      expect(events).toContainEqual({ type: "text", text: "Red on R1.1, black on R1.2." });
    } finally {
      server.close();
    }
  });
});

it("a long answer made to hold the check up is checked at once", () => {
  const start = performance.now();
  expect(checkAnswer(`red${" ".repeat(1_000_000)}x`, []).fire).toBe(false);
  expect(checkAnswer(`the red probe   on\tR1.1 ${"red ".repeat(250_000)}`, []).fire).toBe(true);
  expect(performance.now() - start).toBeLessThan(5000); // it never ended
});

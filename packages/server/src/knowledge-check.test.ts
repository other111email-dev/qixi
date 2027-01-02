/**
 * Agents write down what they design, without being asked (Qixi Q0592): through the command API, as an agent meets it.
 * QIXI_SHOW=<file> keeps what the tools answered, for a person to read.
 */
import { appendFileSync, mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { answerTool, ChatAgent, SessionLink } from "@zhinu/agent";
import { type Actor, connectSession, settleVerification } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ChatEvent, ChatModel, TurnContext } from "../../agent/src/providers/types.ts";
import { serve } from "./index.ts";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
process.env.ZHINU_FEATURES = "core";

const MISSING = "Not written down yet";
let close = () => {}, url = "";
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(import.meta.dirname, "../../../fixtures/kicad") });
  close = () => void http.close();
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
});
const links: SessionLink[] = [];
afterAll(async () => {
  for (const l of links) (await l.get()).close();
  close();
});
let n = 0;
/** An agent with its tools, each in a session of its own. */
function agent() {
  const me: Actor = { kind: "agent", id: `bot-${++n}`, model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };
  const link = new SessionLink(() => connectSession(url, me, WebSocket as never), { me: () => me });
  links.push(link);
  const run = async (name: string, args: object = {}) => {
    const r = await answerTool(name, args, link);
    if (process.env.QIXI_SHOW) appendFileSync(process.env.QIXI_SHOW, `>>> ${name} ${JSON.stringify(args)}\n${r.text}\n\n`);
    if (r.isError) throw new Error(`${name}: ${r.text}`);
    return r.text;
  };
  const facts = async () => {
    await link.reload();
    const p = (await link.project())!;
    return Object.values(p.knowledge).map((f) => ({ kind: f.kind, text: f.text, by: p.provenance[f.uuid]!.createdBy, seen: settleVerification(p.provenance[f.uuid]!.verification), sources: f.sources }));
  };
  return { me, link, run, facts };
}
const light = (cell: string, roles: boolean) => ({
  new_cell: cell, why: "Shows that the 5 V supply is on.",
  parts: [{ ref: "R1", part: "resistor", value: "330", ...(roles ? { role: "limits the LED's current" } : {}) }, { ref: "D1", part: "led", value: "red", ...(roles ? { role: "lights while the supply is there" } : {}) }],
  nets: [{ name: "+5V", pins: ["R1.1"], ...(roles ? { role: "the supply that is watched, from outside" } : {}) }, { name: "led_a", pins: ["R1.2", "D1.A"], ...(roles ? { role: "the LED's drive after its resistor" } : {}) }, { name: "GND", pins: ["D1.K"] }],
  from_outside: ["+5V", "GND"],
});

describe("an agent that designs", () => {
  it("hears once, under the check's answer, what it hasn't written down, and fills it in with one call", async () => {
    const a = agent();
    await a.run("create_cell", { name: "amplifier" });
    await a.run("place_part", { part: "Device:R", value: "1k", at: { x: 100, y: 80 }, role: "input resistor, sets the gain with the feedback resistor" });
    await a.run("place_part", { part: "Device:R", value: "10k", at: { x: 130, y: 80 }, why: "feedback from the output to the inverting input" });
    await a.run("place_part", { part: "Device:C", value: "100n", at: { x: 160, y: 80 }, role: "100n capacitor" }).then((t) => expect(t).toMatch(/wasn't kept: C1: that only says what it is/));
    await a.run("add_label", { pin: "R1.2", name: "inv" });
    await a.run("add_label", { pin: "R2.1", name: "inv" });
    const first = await a.run("check_cell");
    expect(first).toContain(MISSING);
    expect(first).toMatch(/what the cell is for/);
    expect(first).toMatch(/what it is for: C1 100n/);
    expect(first).toMatch(/R2 10k \("feedback from the output to the inverting input"\)/);
    expect(first).not.toMatch(/R1 1k/);
    expect(first).toMatch(/what the net carries: inv/);
    expect(await a.run("check_cell")).not.toContain(MISSING); // said once

    const done = await a.run("document_cell", {
      roles: [{ of: "R2", is: "feedback: with R1 it sets the gain" }, { of: "C1", is: "Not known: it is joined to nothing yet" }, { of: "inv", is: "summing point of the input and the feedback" }, { of: "R7", is: "nothing like it here" }, { of: "R1", is: "1k resistor" }],
      overview: { purpose: "Inverts and amplifies a small signal." },
    });
    expect(done).toMatch(/Written down: 3 roles, the overview/);
    expect(done).toMatch(/Not written: R7: .*; R1: that only says what it is/);
    expect(done).toContain("Nothing is missing.");
    const facts = await a.facts();
    expect(facts.map((f) => f.kind)).toEqual(["role", "role", "role", "role"]);
    for (const f of facts) expect(f).toMatchObject({ by: { kind: "agent", model: "test-model", onBehalfOf: "Ben" }, seen: { level: "unverified" } });
    for (const t of ["check_cell", "check_readability"]) expect(await a.run(t)).not.toContain(MISSING);
  }, 30_000);

  it("gives the purpose of every part in the call that draws it, and nothing is left to ask", async () => {
    const a = agent(), said = await a.run("draw_circuit", light("light", true));
    expect(said).not.toContain(MISSING);
    expect((await a.facts()).length).toBe(4);
    expect(Object.values((await a.link.project())!.knowledgeNodes ?? {})).toMatchObject([{ kind: "overview", text: "Shows that the 5 V supply is on." }]);
    // "Undo that" is the drawing with what was said of it.
    await a.run("document_cell", { decisions: [{ of: "D1", choice: "a red LED", why: "the person asked for it", source: "Ben" }] });
    expect(await a.run("undo_my_last")).toMatch(/Undone in one go: R1, D1/);
    expect(await a.facts()).toEqual([]);
    expect(Object.values((await a.link.project())!.sheets).flatMap((d) => d.symbols)).toEqual([]);
    // And "no, put it back" brings both.
    expect(await a.run("undo_my_last", { redo: true })).toMatch(/Back in one go: R1, D1/);
    expect((await a.facts()).map((f) => f.kind).sort()).toEqual(["decision", "role", "role", "role", "role"]);
  }, 30_000);

  it("one undo takes a part and its purpose", async () => {
    const a = agent();
    await a.run("create_cell", { name: "one part" });
    await a.run("place_part", { part: "Device:R", value: "1k", at: { x: 100, y: 80 } });
    await a.run("place_part", { part: "Device:R", value: "2k", at: { x: 130, y: 80 }, role: "loads the output" });
    expect(await a.run("undo_my_last")).toMatch(/^Undid: placed .* 2k/);
    expect(await a.facts()).toEqual([]);
    expect(Object.values((await a.link.project())!.sheets).flatMap((d) => d.symbols).length).toBe(1);
  }, 30_000);

  it("is asked nothing about a cell it only looks at, nor when its person wants no documentation", async () => {
    const a = agent(), b = agent();
    await a.run("draw_circuit", light("looked at", false)).then((t) => expect(t).toContain(MISSING));
    await b.run("open_cell", { id: (await b.link.call("cells.list", {})).find((c) => c.label === "looked at")!.id });
    expect(await b.run("check_cell")).not.toContain(MISSING);
    await b.run("document_cell", { leave_out: "no docs please" });
    expect(await b.run("draw_circuit", light("no words", false))).not.toContain(MISSING);
    expect(await b.run("check_cell")).not.toContain(MISSING);
  }, 30_000);

  it("never replaces what a person wrote or settled", async () => {
    const a = agent();
    await a.run("draw_circuit", light("settled", true));
    const ben = await connectSession(url, { kind: "human", id: "Ben" }, WebSocket as never);
    await ben.call("cell.open", { id: a.link.designId! });
    const r1 = Object.values((await a.link.project())!.knowledge).find((f) => f.text.startsWith("limits"))!;
    await ben.call("dispatch", { commands: [{ type: "provenance.verify", args: { target: r1.uuid, note: "checked" } }] as never });
    await a.run("document_cell", { roles: [{ of: "R1", is: "protects the LED" }, { of: "D1", is: "tells a person that the supply is there" }] });
    const texts = (await a.facts()).map((f) => f.text);
    expect(texts).toContain("limits the LED's current");
    expect(texts).toContain("protects the LED");
    expect(texts).not.toContain("lights while the supply is there");
    ben.close();
  }, 30_000);
});

describe("Qixi's own chat", () => {
  /** A model that plays what it is given, one function for each time it is asked. */
  const plays = (...turns: ((ctx: TurnContext) => Promise<void>)[]) => {
    const asked: string[] = [];
    const model: ChatModel = {
      async send(text, ctx) {
        asked.push(text);
        await turns[asked.length - 1]?.(ctx);
      },
      reset() {},
    };
    return { asked, model };
  };
  const call = async (ctx: TurnContext, name: string, args: object) => {
    ctx.emit({ type: "tool_call", id: name, name, args });
    const r = await ctx.runTool(name, args);
    ctx.emit({ type: "tool_result", id: name, text: r.text, isError: r.isError });
  };
  const talk = async (...turns: Parameters<typeof plays>) => {
    const a = agent(), { asked, model } = plays(...turns), chat = new ChatAgent(model, a.link), events: ChatEvent[] = [];
    await chat.send("a light, please", (e) => events.push(e));
    await chat.settled();
    return { a, asked, events, chat };
  };

  it("goes on once, without a word to the person, when its message left its work unexplained", async () => {
    const { a, asked, events } = await talk(
      async (ctx) => {
        await call(ctx, "draw_circuit", light("chat light", false));
        ctx.emit({ type: "text", text: "Here is your light." });
      },
      async (ctx) => {
        ctx.emit({ type: "text", text: "I documented everything!" });
        await call(ctx, "document_cell", { roles: [{ of: "R1", is: "limits the LED's current" }] }); // D1 still open
      },
    );
    expect(asked.length).toBe(2); // and not a third time
    expect(asked[1]).toMatch(/^\[From Qixi, not from the person/);
    expect(asked[1]).toMatch(/what it is for: R1 330, D1 red/);
    expect(events.flatMap((e) => (e.type === "text" ? [e.text] : []))).toEqual(["Here is your light."]);
    // Nothing of it in the chat: not the calls, and not what the tool's answer asked of the agent.
    expect(events.flatMap((e) => (e.type === "tool_call" ? [e.name] : []))).toEqual(["draw_circuit"]);
    expect(JSON.stringify(events)).not.toContain(MISSING);
    expect(events.at(-1)).toMatchObject({ type: "done" });
    expect((await a.facts()).map((f) => f.text)).toEqual(["limits the LED's current"]);
  }, 30_000);

  it("doesn't when all is explained, nothing was drawn, the person said no, or it was cut short", async () => {
    expect((await talk((ctx) => call(ctx, "draw_circuit", light("chat explained", true)))).asked.length).toBe(1);
    expect((await talk((ctx) => call(ctx, "list_cells", {}))).asked.length).toBe(1);
    expect((await talk(async (ctx) => {
      await call(ctx, "document_cell", { leave_out: "just draw it" });
      await call(ctx, "draw_circuit", light("chat bare", false));
    })).asked.length).toBe(1);
    for (const end of [{ type: "error", text: "no connection" }, { type: "info", text: "cut", short: "steps" }] as ChatEvent[]) {
      const t = await talk(async (ctx) => {
        await call(ctx, "draw_circuit", light(`chat cut ${end.type}`, false));
        ctx.emit(end);
      });
      expect(t.asked.length).toBe(1);
      expect(t.events.find((e) => e.type === "tool_result")).toMatchObject({ isError: false }); // it was drawn
    }
  }, 30_000);

  it("gives way to the person's next message, and the answer is over before it starts", async () => {
    const a = agent();
    let stopped = false, began = () => {};
    const starts = new Promise<void>((r) => (began = r));
    const { asked, model } = plays(
      (ctx) => call(ctx, "draw_circuit", light("chat busy", false)),
      (ctx) => new Promise<void>((r) => {
        ctx.signal.addEventListener("abort", () => ((stopped = true), r()));
        began();
      }),
      async (ctx) => ctx.emit({ type: "text", text: "Yes?" }),
    );
    const chat = new ChatAgent(model, a.link), events: ChatEvent[] = [];
    await chat.send("a light", () => {});
    await starts;
    expect(chat.running).toBe(false);
    await chat.send("and now?", (e) => events.push(e));
    expect(stopped).toBe(true);
    expect(asked[2]).toBe("and now?");
    expect(events).toMatchObject([{ type: "text", text: "Yes?" }, { type: "done" }]);
  }, 30_000);

  it("can be turned off by one setting", async () => {
    const a = agent();
    await a.link.call("prefs.set", { prefs: { documentTurn: false } });
    try {
      expect((await talk((ctx) => call(ctx, "draw_circuit", light("chat off", false)))).asked.length).toBe(1);
    } finally {
      await a.link.call("prefs.set", { prefs: { documentTurn: true } });
    }
  }, 30_000);

  it("no second AI reads it unless the person chose one", async () => {
    const a = agent();
    expect((await a.link.call("prefs.get", {})).secondReader).toBeUndefined();
    expect(await a.run("draw_circuit", light("unread", true))).not.toContain("verify_with_model");
    await a.link.call("prefs.set", { prefs: { secondReader: "reader-model" } });
    const told = await a.run("check_cell");
    expect(told).toMatch(/verify_with_model \{"model": "reader-model", "items": \[/);
    expect(await a.run("check_cell")).not.toContain("verify_with_model"); // once
    await a.link.call("prefs.set", { prefs: { secondReader: "" } });
  }, 30_000);
});

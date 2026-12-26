/**
 * A walkthrough an agent makes starts by itself (D0193, batch 4 item 2): view.play goes to one window of the
 * person, the one the agent follows (the chat's own) or else their window used last on the design, never every
 * window; create_walkthrough plays it unless told not to; play_walkthrough replays one.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { TOOLS, type ToolContext } from "@zhinu/agent";
import { type Actor, connectSession, type Events, type JoinOptions, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-")); // never save into the real workspace from tests
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const ada: Actor = { kind: "human", id: "Ada" };
const agent: Actor = { kind: "agent", id: "walk-agent", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };
const A = "fixture/rc_filter", B = "fixture/reused_sheet";

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

const connect = (a: Actor, join?: JoinOptions) => connectSession(url, a, WebSocket as never, 5000, undefined, join);
const record = <E extends keyof Events>(c: SessionClient, e: E) => {
  const got: Events[E][] = [];
  c.on(e, (d) => got.push(d));
  return got;
};
const settle = () => new Promise((r) => setTimeout(r, 150));
const ctxOf = (c: SessionClient): ToolContext => ({ call: (m, p) => c.call(m, p), project: async () => (await c.call("state.get", {}))?.project });
const run = (name: string, args: unknown, c: SessionClient) => {
  const t = TOOLS.find((x) => x.name === name)!;
  return t.run(t.input.parse(args) as never, ctxOf(c)); // as the chat and the MCP bridge call it: defaults filled in
};

describe("walkthroughs start by themselves in the person's window (D0193)", () => {
  it("create_walkthrough plays it in the window the agent follows only; play_walkthrough replays it", async () => {
    const w1 = await connect(ben), w2 = await connect(ben), other = await connect(ada);
    await w1.call("cell.open", { id: A });
    await w2.call("cell.open", { id: A });
    await other.call("cell.open", { id: A });
    const p1 = record(w1, "play"), p2 = record(w2, "play"), p3 = record(other, "play");
    // w2 was used last, but the chat's agent follows w1, where it was asked.
    const bot = await connect(agent, { follow: w1.hello.connection });

    const made = await run("create_walkthrough", { title: "Filter tour", steps: [{ target: "R1", text: "The resistor" }, { target: "C1", text: "The capacitor" }] }, bot);
    expect(made).toContain("playing in the person's window");
    await settle();
    const uuid = Object.values((await w1.call("state.get", {}))!.project.walkthroughs).find((w) => w.title === "Filter tour")!.uuid;
    expect(p1).toEqual([{ walkthrough: uuid, step: 0, cell: "fixture/rc_filter", by: expect.objectContaining({ id: "walk-agent" }) }]);
    expect(p2).toEqual([]);
    expect(p3).toEqual([]);

    // Replay by title, from step 2.
    expect(await run("play_walkthrough", { walkthrough: "filter", step: 2 }, bot)).toContain("playing");
    await settle();
    expect(p1.map((p) => p.step)).toEqual([0, 1]);
    expect(p2).toEqual([]);

    // play: false only saves it.
    await run("create_walkthrough", { title: "Later", steps: [{ target: "R1", text: "Later" }], play: false }, bot);
    await settle();
    expect(p1).toHaveLength(2);
    expect(await run("play_walkthrough", { walkthrough: "nope" }, bot)).toMatch(/No walkthrough "nope". There are: .*"Filter tour"/);
    bot.close(); w1.close(); w2.close(); other.close();
    await settle();
  });

  it("an agent with no window to follow plays it in its person's window used last on the design, and nowhere off it", async () => {
    const w1 = await connect(ben), w2 = await connect(ben), w3 = await connect(ben);
    await w1.call("cell.open", { id: A });
    await w3.call("cell.open", { id: B }); // on another design
    await w2.call("cell.open", { id: A }); // used last on A
    const p1 = record(w1, "play"), p2 = record(w2, "play"), p3 = record(w3, "play");
    const bot = await connect(agent, { design: A });
    const { anchors } = await bot.call("query.resolve", { target: "R1" });
    const r = await bot.call("dispatch", { commands: { type: "walkthrough.create", args: { title: "T", steps: [{ anchor: anchors[0]!, text: "x", highlight: [] }] } } });
    expect(await bot.call("view.play", { walkthrough: r.created[0]!, step: 99 })).toEqual({ delivered: 1 });
    await settle();
    expect(p2.map((p) => p.step)).toEqual([0]); // clamped to the last (only) step
    expect(p1).toEqual([]);
    expect(p3).toEqual([]);
    await expect(bot.call("view.play", { walkthrough: "no-such-walkthrough" })).rejects.toThrow(/No walkthrough/);
    bot.close(); w1.close(); w2.close(); w3.close();
    await settle();
  });

  it("delivers to nobody when none of the person's windows is on the design", async () => {
    const theirs = await connect(ada);
    await theirs.call("cell.open", { id: B });
    const p = record(theirs, "play");
    const bot = await connect(agent, { design: B });
    const { anchors } = await bot.call("query.resolve", { target: "R1" });
    const r = await bot.call("dispatch", { commands: { type: "walkthrough.create", args: { title: "T", steps: [{ anchor: anchors[0]!, text: "x", highlight: [] }] } } });
    expect(await bot.call("view.play", { walkthrough: r.created[0]! })).toEqual({ delivered: 0 });
    expect(await run("play_walkthrough", { walkthrough: "T" }, bot)).toContain("isn't playing");
    await settle();
    expect(p).toEqual([]); // Ada's window: not the person the agent acts for
    bot.close(); theirs.close();
    await settle();
  });
});

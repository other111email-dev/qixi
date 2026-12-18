/**
 * Overlays owned per chat (D0491, batch 28 e10). Ben, 2026-12-07: "i asked agent to clear the probes and it said it
 * did but i still see it". Each chat turn may be its own agent process (Claude Code), so an agent in a later turn of
 * the same chat clears and replaces what earlier turns showed; the person's own probes stay unless they asked; another
 * chat's stay; and clear_probes says what it removed and what is still up.
 */
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TOOLS, type ToolContext } from "@zhinu/agent";
import { type Actor, connectSession, type JoinOptions, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";

const KB = mkdtempSync(join(tmpdir(), "zhinu-ws-")), CFG = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_KB = KB; // never save into the real workspace from tests
process.env.ZHINU_CONFIG_DIR = CFG;

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
/** One agent process per chat turn, as Claude Code's are: a new id each time, the same person. */
let turns = 0;
const turn = (): Actor => ({ kind: "agent", id: `claude-code-turn${++turns}`, model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" });
const A = "fixture/rc_filter";

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => {
  close();
  rmSync(KB, { recursive: true, force: true });
  rmSync(CFG, { recursive: true, force: true });
});

const connect = (a: Actor, join?: JoinOptions) => connectSession(url, a, WebSocket as never, 5000, undefined, join);
const ctxOf = (c: SessionClient): ToolContext => ({ call: (m, p) => c.call(m, p), project: async () => (await c.call("state.get", {}))?.project });
const run = async (name: string, args: unknown, c: SessionClient) => {
  const t = TOOLS.find((x) => x.name === name)!;
  const out = await t.run(t.input.parse(args) as never, ctxOf(c));
  return typeof out === "string" ? out : out.text;
};
const probes = async (c: SessionClient) => Object.values((await c.call("state.get", {}))!.project.overlays).filter((o) => o.kind === "probe");
const byWhom = async (c: SessionClient) => {
  const p = (await c.call("state.get", {}))!.project;
  return Object.values(p.overlays).filter((o) => o.kind === "probe").map((o) => p.provenance[o.uuid]!.createdBy.id).sort();
};

describe("overlays owned per chat (D0491)", () => {
  it("a later turn of the same chat clears an earlier turn's probes; the person's stay unless asked; the answer is truthful", async () => {
    const w1 = await connect(ben), w2 = await connect(ben);
    await w1.call("cell.open", { id: A });
    await w2.call("cell.open", { id: A });
    // Ben's own probe on C1 (as a find pill's would be, made by him).
    await w1.call("dispatch", { commands: [{ type: "probe.show", args: { red: { anchor: (await w1.call("query.resolve", { target: "C1.1" })).anchors[0] }, instrument: "dc_volts", replace: false } }] as never, why: "mine" });

    // Turn 1 of the chat in window 1 shows R1's pair.
    const t1 = await connect(turn(), { follow: w1.hello.connection });
    await run("show_probe", { red: "R1.1", black: "R1.2", instrument: "dc_volts" }, t1);
    t1.close();
    expect(await byWhom(w1)).toEqual(["Ben", "claude-code-turn1", "claude-code-turn1"]);

    // Turn 2 shows step 1's pair: it replaces turn 1's (no pile-up), not Ben's.
    const t2 = await connect(turn(), { follow: w1.hello.connection });
    await run("show_probe", { red: "R1.2", black: "C1.2", instrument: "dc_volts" }, t2);
    t2.close();
    expect(await byWhom(w1)).toEqual(["Ben", "claude-code-turn2", "claude-code-turn2"]);

    // Another chat (Ben's second window) shows a probe of its own.
    const other = await connect(turn(), { follow: w2.hello.connection });
    await run("show_probe", { red: "R1.1", instrument: "dc_volts" }, other);
    other.close();
    expect((await probes(w1)).length).toBe(4);

    // Turn 4 in window 1: "can you please unshow the probes".
    const t4 = await connect(turn(), { follow: w1.hello.connection });
    const said = await run("clear_probes", {}, t4);
    expect(said).toMatch(/^Removed 2 probes\./);
    expect(said).toMatch(/Still showing: 1 probe Ben put up \(C1\.1\)/);
    expect(said).toMatch(/1 probe from another chat's agent for Ben \(R1\.1\)/);
    expect(await byWhom(w1)).toEqual(["Ben", "claude-code-turn3"]);

    // Nothing more of this chat's: it says so instead of "cleared".
    expect(await run("clear_probes", {}, t4)).toMatch(/^Removed nothing/);

    // "clear everything": only with Ben's words, and then his too (another chat's still stays).
    expect(await run("clear_probes", { person: true }, t4)).toMatch(/needs their words/);
    const all = await run("clear_probes", { person: true, quote: "clear everything" }, t4);
    expect(all).toMatch(/^Removed 1 probe\./);
    expect(await byWhom(w1)).toEqual(["claude-code-turn3"]);
    t4.close();
    w1.close(); w2.close();
  });

  it("an agent can't restyle or remove another chat's overlay, a later turn of its own chat can", async () => {
    const w1 = await connect(ben), w2 = await connect(ben);
    await w1.call("cell.open", { id: A });
    await w2.call("cell.open", { id: A });
    const first = turn();
    const a = await connect(first, { follow: w1.hello.connection });
    await run("show_probe", { red: "R1.1", instrument: "dc_volts" }, a);
    a.close();
    // The cell is shared with the test above: take this turn's probe.
    const state = (await w1.call("state.get", {}))!.project;
    const o = Object.values(state.overlays).find((x) => x.kind === "probe" && state.provenance[x.uuid]?.createdBy.id === first.id);
    const b = await connect(turn(), { follow: w2.hello.connection });
    await expect(b.call("dispatch", { commands: [{ type: "overlay.update", args: { uuid: o!.uuid, color: "good" } }] as never })).rejects.toThrow(/overlays they or their chat's agents made/);
    b.close();
    const c = await connect(turn(), { follow: w1.hello.connection });
    await c.call("dispatch", { commands: [{ type: "overlay.update", args: { uuid: o!.uuid, color: "good" } }] as never });
    await c.call("dispatch", { commands: [{ type: "overlay.remove", args: { uuid: o!.uuid } }] as never });
    expect((await w1.call("state.get", {}))!.project.overlays[o!.uuid]).toBeUndefined();
    c.close();
    w1.close(); w2.close();
  });
});

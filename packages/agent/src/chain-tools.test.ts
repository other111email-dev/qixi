import { type Actor, type ChainNode, Engine, isChainNode } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { chainsProject } from "../../core/src/chains.fixture.ts";
import { runTool, type ToolContext } from "./tools.ts";

const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" };
let n = 0;

/** A session with the chains fixture open, as the tools see it (dispatch and view.play only). */
function session() {
  const e = new Engine(chainsProject(), { now: () => "2026-12-15T01:00:00Z", newId: () => `id-${++n}` });
  const played: string[] = [];
  const ctx: ToolContext = {
    call: (async (method: string, params: Record<string, unknown>) => {
      if (method === "view.play") {
        played.push(String(params.walkthrough));
        return { delivered: true };
      }
      if (method !== "dispatch") throw new Error(`not in this test: ${method}`);
      const r = e.dispatch(agent, params.commands as never, params.why ? { why: String(params.why) } : {});
      return { created: r.created, seq: r.txn.seq };
    }) as ToolContext["call"],
    project: async () => e.state,
  };
  return { e, ctx, played };
}

const ok = async (name: string, args: unknown, ctx: ToolContext) => {
  const r = await runTool(name, args, ctx);
  expect(r.isError, r.text).toBe(false);
  return r.text;
};
const chains = (e: Engine) => Object.values(e.state.knowledgeNodes ?? {}).filter(isChainNode) as ChainNode[];

describe("chain tools (Q0038)", () => {
  it("writes a chain straight into the knowledge, unverified, and lists it", async () => {
    const { e, ctx } = session();
    const out = await ok("chain_write", { from: "R1.1", to: "R3.2", title: "Main signal", stages: [{ name: "input", from: "R1", to: "A" }, { name: "rest", from: "R2", to: "R3.2" }] }, ctx);
    expect(out).toMatch(/Wrote the chain into the cell's knowledge \(unverified\)/);
    expect(out).toMatch(/1\. input: R1, C1; nets \/IN, \/A; probe \/A/);
    expect(chains(e)).toHaveLength(1);
    const list = await ok("chain_list", {}, ctx);
    expect(list).toMatch(/"Main signal" \[[^\]]+\], signal chain, written by claude-opus-5-5 \(AI\); not verified by anyone yet/);
    expect(await ok("chain_list", { part: "C1" }, ctx)).toMatch(/C1 is on "Main signal" .* \(a side part\), stage "input"/);
    expect(await ok("chain_list", { part: "R9" }, ctx)).toMatch(/on none of the cell's chains/);
  });

  it("refuses a stage that isn't on the path", async () => {
    const { ctx } = session();
    const r = await runTool("chain_write", { from: "R1.1", to: "R3.2", title: "x", stages: [{ name: "bad", from: "R4", to: "R3" }] }, ctx);
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/R4 isn't on the chain's path/);
  });

  it("edits stages, shows a chain, plays it forward and walks it back", async () => {
    const { e, ctx, played } = session();
    await ok("chain_write", { from: "R1.1", to: "R3.2", title: "Main signal", stages: [{ name: "input", from: "R1", to: "A" }, { name: "rest", from: "R2", to: "R3.2" }] }, ctx);
    expect(await ok("chain_edit", { chain: "main signal", stages: [{ name: "input", from: "R1", to: "A" }, { name: "middle", from: "R2", to: "B" }, { name: "output", from: "R3", to: "R3.2" }] }, ctx)).toMatch(/3\. output: R3/);
    expect(chains(e)).toHaveLength(1);
    expect(await ok("chain_show", { chain: "Main signal" }, ctx)).toMatch(/Shown on the schematic: 1\. input, 2\. middle, 3\. output/);
    const overlays = Object.values(e.state.overlays);
    expect(overlays.filter((o) => o.kind === "step").map((o) => o.label)).toEqual(["1 input", "2 middle", "3 output"]);
    expect(await ok("chain_walkthrough", { chain: "Main signal" }, ctx)).toMatch(/is playing/);
    expect(played).toHaveLength(1);
    expect(e.state.walkthroughs[played[0]!]!.steps).toHaveLength(3);
    // A second time reuses the walkthrough.
    await ok("chain_walkthrough", { chain: "Main signal" }, ctx);
    expect(Object.keys(e.state.walkthroughs)).toHaveLength(1);
    const back = await ok("chain_walk_back", { chain: "Main signal", stage: "output", show: true }, ctx);
    expect(back).toMatch(/1\. middle: probe \/B; no expected reading recorded\n2\. input: probe \/A; no expected reading recorded/);
    expect(Object.values(e.state.overlays).filter((o) => o.kind === "probe").map((o) => o.anchor)).toEqual([{ type: "net", name: "/B" }, { type: "net", name: "/A" }]);
  });

  it("a name shared by two chains is refused, and rewriting takes the full id (fixE)", async () => {
    const { e, ctx } = session();
    const st = [{ name: "all", from: "R1", to: "R3.2" }];
    await ok("chain_write", { from: "R1.1", to: "R3.2", title: "Main signal", stages: st }, ctx);
    await ok("chain_write", { from: "R1.1", to: "R3.2", title: "Main signal copy", stages: st }, ctx);
    const r = await runTool("chain_edit", { chain: "main", text: "x" }, ctx);
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/names 2 chains/);
    const [first] = chains(e);
    const w = await runTool("chain_write", { id: first!.id.slice(0, 4), from: "R1.1", to: "R3.2", title: "Main signal", stages: st }, ctx);
    expect(w.isError).toBe(true);
    expect(w.text).toMatch(/full id|names 2 chains/);
    expect(chains(e)).toHaveLength(2);
  });
});

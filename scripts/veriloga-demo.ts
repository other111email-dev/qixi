/**
 * Demo of agent-written Verilog-A models (D0122, D0132) against a running
 * Zhinü session: as an agent would, through the agent tools only. Opens the
 * test design sim_veriloga (U1 AMS1117-3.3, D1 1N4148, crystal Y1 16 MHz),
 * writes the three Verilog-A models with sim_model_write (the person's
 * OpenVAF compiles them, the datasheet checks run in ngspice), then
 * simulates the operating point and the crystal's AC sweep, which opens in
 * the Plot tab.
 *
 *   node scripts/veriloga-demo.ts [ws://localhost:5330/rpc]
 *
 * Use a throwaway server (it writes into its workspace's model library):
 *   ZHINU_KB=$(mktemp -d) ZHINU_CONFIG_DIR=$(mktemp -d) ZHINU_FEATURES=all pnpm --filter @zhinu/web dev --port 5330
 *
 * Written by claude-opus-5-5 for Ben, 2026-11-20.
 */
import { type Actor, connectSession } from "../packages/core/src/index.ts";
import { runTool, type ToolContext } from "../packages/agent/src/index.ts";
import { all } from "../fixtures/sim-models/veriloga.ts";

const url = process.argv[2] ?? "ws://localhost:5330/rpc";
const agent: Actor = { kind: "agent", id: "veriloga-demo", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" };
const c = await connectSession(url, agent, WebSocket as never);
const ctx: ToolContext = { call: ((m: never, p: never) => c.call(m, p)) as ToolContext["call"], project: async () => (await c.call("state.get", {}))?.project };
const tool = async (name: string, args: unknown) => {
  const r = await runTool(name, args, ctx);
  console.log(`\n▶ ${name}${r.isError ? " (error)" : ""}\n${r.text}`);
  if (r.isError) process.exitCode = 1;
  return r;
};

await c.call("cell.open", { id: "fixture/sim_veriloga" });
await tool("sim_model_list", {});
for (const m of all) await tool("sim_model_write", m);
await tool("simulate", { sim: "op", analysis: { kind: "op" }, why: "operating point with the three Verilog-A models", show_plot: false });
await tool("simulate", { sim: "xtal", analysis: { kind: "ac", sweep: "lin", points: 2001, start: "15.993Meg", stop: "16.003Meg" }, why: "Y1's series resonance through R3 (50 Ω)" });
c.close();

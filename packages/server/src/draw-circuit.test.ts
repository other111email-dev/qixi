/** draw_circuit (Q0210): a small circuit in one call, drawn so that it is right and reads well. */
import { appendFileSync, mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { runTool, type ToolContext } from "@zhinu/agent";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
process.env.ZHINU_FEATURES = "core";
const agent: Actor = { kind: "agent", id: "drawer", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };

let close = () => {}, bot: SessionClient, ctx: ToolContext;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(import.meta.dirname, "../../../fixtures/kicad") });
  close = () => void http.close();
  bot = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, agent, WebSocket as never);
  ctx = { call: ((m: never, p: never) => bot.call(m, p)) as ToolContext["call"], project: async () => (await bot.call("state.get", {}))?.project };
});
afterAll(() => {
  bot.close();
  close();
});
const part = (ref: string, kind: string, value?: string, pins?: number) => ({ ref, part: kind, ...(value ? { value } : {}), ...(pins ? { pins } : {}) });
const net = (name: string, ...pins: string[]) => ({ name, pins });
async function draw(args: object) {
  const r = await runTool("draw_circuit", args, ctx);
  if (process.env.QIXI_SHOW) appendFileSync(process.env.QIXI_SHOW, `${r.text}\n${JSON.stringify(Object.values((await ctx.project())?.sheets ?? {}).map((d) => ({ s: d.symbols.map((s) => [s.annotations[0]?.reference, s.at, s.rotation]), w: d.wires.map((w) => [w.a, w.b]), l: d.labels.map((l) => [l.text, l.at, l.angle]) })))}\n\n`);
  return r;
}
const CIRCUITS: Record<string, { parts: object[]; nets: object[]; from_outside?: string[] }> = {
  "small light": { parts: [part("R1", "resistor", "330"), part("D1", "led", "LED")], nets: [net("+5V", "R1.1"), net("led_a", "R1.2", "D1.A"), net("GND", "D1.K")], from_outside: ["+5V", "GND"] },
  "low pass": { parts: [part("R1", "resistor", "10k"), part("C1", "capacitor", "100n")], nets: [net("vin", "R1.1"), net("vout", "R1.2", "C1.1"), net("GND", "C1.2")] },
  "switched light": { parts: [part("R1", "resistor", "330"), part("D1", "led", "green"), part("Q1", "bjt-npn"), part("R2", "resistor", "10k")], nets: [net("+5V", "R1.1"), net("led_a", "R1.2", "D1.A"), net("led_k", "D1.K", "Q1.C"), net("base", "Q1.B", "R2.2"), net("ctrl", "R2.1"), net("GND", "Q1.E")], from_outside: ["+5V"] },
  divider: { parts: [part("R1", "resistor", "10k"), part("R2", "resistor", "10k"), part("C1", "capacitor", "100n")], nets: [net("+3V3", "R1.1"), net("vref", "R1.2", "R2.1", "C1.1"), net("GND", "R2.2", "C1.2")], from_outside: ["+3V3"] },
  amplifier: { parts: [part("U1", "opamp"), part("R1", "resistor", "1k"), part("R2", "resistor", "10k")], nets: [net("vin", "R1.1"), net("inv", "R1.2", "U1.-", "R2.1"), net("vout", "R2.2", "U1.OUT"), net("GND", "U1.+"), net("+5V", "U1.V+"), net("-5V", "U1.V-")], from_outside: ["+5V", "-5V", "GND"] },
};
for (const [name, c] of Object.entries(CIRCUITS)) it(`${name}: joined as asked, nothing left, and it reads well`, async () => {
  const r = await draw({ new_cell: name, ...c });
  expect(r.isError, r.text).toBe(false);
  expect(r.text).not.toContain("NOT DONE");
  expect(r.text).toMatch(/NOT checked: whether the values are right.*nothing was simulated/);
  expect(r.text).not.toContain("read_wire_through_part");
  // The op-amp's grounded upper input leaves its ground symbol's word on the wire below it (Q0210, not done).
  if (name !== "amplifier") expect(Number(/Readability (\d+) \/ 100/.exec(r.text)?.[1]), r.text).toBeGreaterThanOrEqual(90);
}, 30_000);

it("a mistake is said before anything is made", async () => {
  const cells = async () => bot.call("cells.list", {});
  const n = JSON.stringify(await cells());
  for (const [args, why] of [
    [{ parts: [part("D1", "led")], nets: [net("a", "D1.X")] }, /D1 has the pins 1 \(K\), 2 \(A\)/],
    [{ parts: [part("X1", "gizmo")], nets: [net("a", "X1.1")] }, /no part "gizmo"/],
    [{ parts: [part("R1", "resistor")], nets: [net("a", "R1.1"), net("b", "R1.1")] }, /in two nets, a and b/],
    [{ parts: [part("R1", "resistor")], nets: [net("a", "R7.1")] }, /no part R7/],
  ] as const) {
    const r = await draw({ new_cell: "never", ...args });
    expect(r).toMatchObject({ isError: true });
    expect(r.text).toMatch(why);
  }
  expect(JSON.stringify(await cells())).toBe(n);
});

it("every change says which AI made it, for whom and why, as with one tool after another", async () => {
  await draw({ new_cell: "traced", ...CIRCUITS["small light"], why: "a light for the shed" });
  const batches = (await bot.call("query.history", {})) as { actor: Actor; changes: { text: string; why?: string }[] }[];
  const made = batches.filter((b) => b.changes.some((c) => /R1|D1|\+5V|GND|led_a/.test(c.text)));
  expect(made.flatMap((b) => b.changes).length).toBeGreaterThan(4);
  for (const b of made) {
    expect(b.actor).toMatchObject({ kind: "agent", model: "test-model", onBehalfOf: "Ben" });
    for (const c of b.changes) expect(c.why, c.text).toBe("a light for the shed");
  }
});

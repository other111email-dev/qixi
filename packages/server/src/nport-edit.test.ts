/**
 * People and agents configure n-port blocks (batch 10 item 7, D0232). Ben, 2026-11-26: "i tried
 * placing generic nblock but wasn't able to config, though the agent was able to". A person places
 * "buck 12→5 V" with its own pins through libraries.place (what the Library view's Place sends now),
 * wires two of them, then renames EN and adds PG with libraries.reconfigure: the wires on the kept
 * pins follow them, one undo step puts it back. The agent does the same with edit_nport.
 */
import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, computeNetlist, connectSession, pinLocation, type Project, type SessionClient } from "@zhinu/core";
import { runTool, type ToolContext } from "@zhinu/agent";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "core";
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "np-editor", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

const state = async (c: SessionClient): Promise<Project> => (await c.call("state.get", {}))!.project;
const ctxOf = (c: SessionClient): ToolContext => ({ call: ((m: never, p: never) => c.call(m, p)) as ToolContext["call"], project: async () => (await c.call("state.get", {}))?.project });
/** The net names each pin of a part is on, by pin name. */
const netsOf = (p: Project, ref: string) => {
  const out: Record<string, number> = {};
  for (const n of computeNetlist(p).nets) for (const x of n.nodes) if (x.ref === ref) out[x.pinName ?? x.pin] = n.nodes.length;
  return out;
};

it("a person places a configured buck block, renames a pin and adds one; wires on kept pins stay; undo puts it back", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    await s.call("cell.create", { name: "buck-block" });
    const ports = "left: VIN:power_in, EN:input; right: VOUT:power_out; bottom: GND:power_in";
    const u = await s.call("libraries.place", { library: "generic", cell: "NPort", parameters: { ports, value: "buck 12→5 V" }, at: { x: 101.6, y: 76.2 } });
    expect(u.reference).toBe("U1");
    let p = await state(s);
    const lib = Object.values(p.sheets)[0]!.libSymbols[Object.values(p.sheets)[0]!.symbols[0]!.libId]!;
    expect(lib.pins.map((x) => `${x.number}:${x.name}`)).toEqual(["1:VIN", "2:EN", "3:VOUT", "4:GND"]);
    expect(Object.values(p.sheets)[0]!.symbols[0]!.fields["Value"]).toBe("buck 12→5 V");

    // Wires from EN and VOUT out to the right/left, and from GND down.
    const sheet = p.rootFile;
    const wireOut = async (pin: string, dx: number, dy: number) => {
      const at = pinLocation(await state(s), "U1", pin)!.at;
      await s.call("dispatch", { commands: [{ type: "wire.add", args: { sheet, a: at, b: { x: at.x + dx, y: at.y + dy } } }] as never });
    };
    await wireOut("2", -7.62, 0);
    await wireOut("3", 7.62, 0);
    await wireOut("4", 0, 7.62);
    await s.call("libraries.place", { library: "generic", cell: "R", parameters: { value: "10k" }, at: { x: 60, y: 120 } });

    // The editor's rows: EN renamed ENABLE (was pin 2), PG added after VOUT, GND removed (its wire stays).
    const rows = [
      { name: "VIN", side: "left" as const, type: "power_in", was: "1" },
      { name: "ENABLE", side: "left" as const, type: "input", was: "2" },
      { name: "VOUT", side: "right" as const, type: "power_out", was: "3" },
      { name: "PG", side: "right" as const, type: "open_collector" },
    ];
    const dry = await s.call("libraries.reconfigure", { part: "U1", parameters: {}, rows, check: true });
    expect(dry).toMatchObject({ applied: false, pinMap: { "1": "1", "2": "2", "3": "3" }, added: ["PG"], removed: [{ number: "4", name: "GND", wired: true }] });
    expect(dry.warnings.join(" ")).toMatch(/Pin 4 \(GND\) is gone; its wire is left where it was/);
    const before = await state(s);
    const r = await s.call("libraries.reconfigure", { part: "U1", parameters: { value: "buck 12→5 V rev B" }, rows });
    expect(r.applied).toBe(true);
    p = await state(s);
    const sym = Object.values(p.sheets)[0]!.symbols.find((x) => x.uuid === u.uuid)!;
    const now = Object.values(p.sheets)[0]!.libSymbols[sym.libId]!;
    expect(now.pins.map((x) => `${x.number}:${x.name}`)).toEqual(["1:VIN", "2:ENABLE", "3:VOUT", "4:PG"]);
    expect(sym.fields["Value"]).toBe("buck 12→5 V rev B");
    expect(sym.annotations[0]?.reference ?? sym.fields["Reference"]).toBe("U1");
    expect(sym.at).toEqual(Object.values(before.sheets)[0]!.symbols.find((x) => x.uuid === u.uuid)!.at);
    // Wires on ENABLE and VOUT still end on them; the GND wire is still there, on nothing.
    const ends = Object.values(p.sheets)[0]!.wires.flatMap((w) => [w.a, w.b]);
    for (const pin of ["2", "3"]) {
      const at = pinLocation(p, "U1", pin)!.at;
      expect(ends.some((e) => Math.abs(e.x - at.x) < 1e-6 && Math.abs(e.y - at.y) < 1e-6), `wire on U1.${pin}`).toBe(true);
    }
    expect(Object.values(p.sheets)[0]!.wires).toHaveLength(3);
    const nets = netsOf(p, "U1");
    expect(Object.keys(nets).sort()).toEqual(["ENABLE", "PG", "VIN", "VOUT"]);
    expect((await s.call("libraries.stack", {})).bindings[u.uuid!]!.parameters["ports"]).toBe("left: VIN:power_in, ENABLE:input; right: VOUT:power_out, PG:open_collector");

    // One undo step.
    await s.call("undo", {});
    const back = await state(s);
    const symBack = Object.values(back.sheets)[0]!.symbols.find((x) => x.uuid === u.uuid)!;
    expect(Object.values(back.sheets)[0]!.libSymbols[symBack.libId]!.pins.map((x) => x.name)).toEqual(["VIN", "EN", "VOUT", "GND"]);
    expect(symBack.fields["Value"]).toBe("buck 12→5 V");

    // Only n-port blocks.
    await expect(s.call("libraries.reconfigure", { part: "R1", parameters: { ports: "left: A" } })).rejects.toThrow(/R1 isn't an n-port block/);
  } finally {
    s.close();
  }
});

it("the agent edits a block with edit_nport: renames by old name, adds a pin", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  try {
    await s.call("cell.create", { name: "agent-block" });
    const ctx = ctxOf(bot);
    // An agent's edits land at once as a proposal (D0041), so U1 is on the sheet.
    await runTool("place_nport", { name: "sensor", ports: [{ name: "VDD", type: "power_in" }, { name: "SDA", type: "bidirectional" }, { name: "GND", type: "power_in" }], at: { x: 101.6, y: 76.2 } }, ctx);
    const out = await runTool("edit_nport", { ref: "U1", ports: [{ name: "VDD", type: "power_in" }, { name: "DATA", type: "bidirectional", was: "SDA" }, { name: "SCL", type: "input" }, { name: "GND", type: "power_in" }], check: true }, ctx);
    expect(out.isError, out.text).toBe(false);
    expect(out.text).toMatch(/^Would change U1\./);
    expect(out.text).toMatch(/New pins: SCL\./);
    expect(out.text).not.toMatch(/Removed pins/);
  } finally {
    s.close();
    bot.close();
  }
});

/**
 * Agents walk the library stack and never block on a missing part (D0206 rule 6, D0212, D0213):
 * with only the generic library, an agent draws a small circuit through the command API,
 * including a part no library has, which becomes an n-port block with the pins it needs and a
 * recorded reason; list_fallbacks lists it at the end. No model: the agent's steps are scripted.
 */
import { existsSync, mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, computeNetlist, connectSession, type SessionClient } from "@zhinu/core";
import { runTool, type ToolContext } from "@zhinu/agent";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
import { SymbolLibraries } from "./library.ts";
const KICAD_SYMBOLS = new SymbolLibraries().available; // needs KiCad's symbol libraries on purpose: skipped without them (batch 38 b1, Q0041)
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "core";
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "lib-walker", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

const ctxOf = (c: SessionClient): ToolContext => ({ call: ((m: never, p: never) => c.call(m, p)) as ToolContext["call"], project: async () => (await c.call("state.get", {}))?.project });
const ok = async (name: string, args: unknown, ctx: ToolContext) => {
  const r = await runTool(name, args, ctx);
  expect(r.isError, r.text).toBe(false);
  return r.text;
};

it("an agent draws a small circuit from the generic library only, a missing part becoming an n-port block, without asking", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  try {
    await s.call("cell.create", { name: "hub-led" });
    const ctx = ctxOf(bot);
    expect(await ok("find_library_part", { kind: "resistor", value: "330", package: "0603" }, ctx)).toMatch(/generic:R \(resistor\).*package 0603/);
    // What a parameter with a fixed list may be is said with the part, not only by the refusal (batch 55 item 10).
    const led = (await ok("find_library_part", { text: "LED" }, ctx)).split("\n").find((l) => l.includes("generic:LED "))!;
    expect(led).toContain("value: red | green | blue | yellow | orange | white (default red)");
    const many = (await ok("find_library_part", { kind: "connector" }, ctx)).split("\n");
    for (const l of many) expect(l.length, l).toBeLessThan(700);
    // G38 (D0409): KiCad's installed symbols are found by name (the hub below is a made-up chip: KiCad has the real USB2514B).
    if (KICAD_SYMBOLS) {
      expect(await ok("find_library_part", { text: "USB_C_Receptacle_USB2.0" }, ctx)).toMatch(/kicad9:Connector:USB_C_Receptacle_USB2\.0_14P \(connector\)/);
      expect(await ok("find_library_part", { kind: "ic", text: "USB2514B" }, ctx)).toMatch(/kicad9:Interface_USB:USB2514B_Bi/);
    }
    expect(await ok("find_library_part", { kind: "ic", text: "XQ2514Z" }, ctx)).toMatch(/Nothing in the stack \(generic \(prefer\)( → kicad9 \(fallback\))?\) matches ic, "XQ2514Z"/);

    // A USB hub chip no library has: an n-port block with the pins the agent needs, and why.
    const hub = await ok("place_library_part", {
      kind: "ic", text: "XQ2514Z", name: "XQ2514Z hub",
      ports: [{ name: "VDD33", type: "power_in" }, { name: "USBDP_UP", type: "bidirectional" }, { name: "USBDM_UP", type: "bidirectional" }, { name: "PRTPWR1", type: "output" }, { name: "GND", type: "power_in" }],
      at: { x: 101.6, y: 76.2 }, why: "the hub controller",
    }, ctx);
    expect(hub).toMatch(/^Placed U1 \(generic:NPort\)/);
    expect(hub).toMatch(/FALLBACK: Fallback \(D0206\): nothing in the library stack \(generic \(prefer\)( → kicad9 \(fallback\))?\) matched ic, "XQ2514Z"; placed an n-port block "XQ2514Z hub" with 5 pins/);
    expect(hub).toMatch(/U1\.4 \(PRTPWR1\) at/);
    // Generic parts that are in the library: placed straight away.
    expect(await ok("place_library_part", { kind: "resistor", value: "330", package: "0603", at: { x: 139.7, y: 76.2 } }, ctx)).toMatch(/^Placed R1 \(generic:R 330\)/);
    // G39 (dry run 2, D0407): a parameter the LED doesn't have is an error naming it, not a generic LED without its package.
    const colour = await runTool("place_library_part", { kind: "led", package: "0603", parameters: { colour: "red" }, at: { x: 139.7, y: 101.6 } }, ctx);
    expect(colour.isError).toBe(true);
    expect(colour.text).toMatch(/generic:LED matches led, package 0603 but has no parameter colour/);
    expect(await ok("place_library_part", { kind: "led", package: "0603", at: { x: 139.7, y: 101.6 } }, ctx)).toMatch(/^Placed D1 \(generic:LED\)/);
    // A package the generic library doesn't have: the generic part anyway, and why.
    const big = await ok("place_library_part", { kind: "capacitor", value: "100u", package: "2917", at: { x: 76.2, y: 101.6 } }, ctx);
    expect(big).toMatch(/^Placed C1 \(generic:C 100u\)/);
    expect(big).toMatch(/FALLBACK: .*without package 2917/);

    // Wire it: the hub's port power → R1 → LED → the hub's GND.
    await ok("connect", { from: "U1.4", to: "R1.1" }, ctx);
    await ok("connect", { from: "R1.2", to: "D1.2" }, ctx);
    await ok("add_label", { pin: "D1.1", name: "GND" }, ctx);
    const st = (await s.call("state.get", {}))!.project;
    const nets = computeNetlist(st).nets;
    expect(nets.some((n) => n.nodes.some((x) => x.ref === "U1" && x.pin === "4") && n.nodes.some((x) => x.ref === "R1" && x.pin === "1"))).toBe(true);

    // The n-port block is a real part of the design: its binding keeps the layout and the reason.
    const { bindings } = await s.call("libraries.stack", {});
    const u1 = Object.values(st.sheets).flatMap((d) => d.symbols).find((x) => x.annotations[0]?.reference === "U1")!;
    expect(bindings[u1.uuid]).toMatchObject({ library: "generic", cell: "NPort", by: "test-model via vitest (not an AI) (lib-walker)" });
    expect(bindings[u1.uuid]!.parameters["ports"]).toBe("top: VDD33:power_in; left: USBDP_UP:bidirectional, USBDM_UP:bidirectional; right: PRTPWR1:output; bottom: GND:power_in");
    expect(bindings[u1.uuid]!.why).toMatch(/^Fallback \(D0206\)/);
    expect(u1.fields["Value"]).toBe("XQ2514Z hub");
    // The pins are numbered in the order the agent gave them.
    expect(st.sheets[st.rootFile]!.libSymbols[u1.libId]!.pins.map((p) => `${p.number}:${p.name}`)).toEqual(["1:VDD33", "2:USBDP_UP", "3:USBDM_UP", "4:PRTPWR1", "5:GND"]);

    // At the end: what was filled in from fallbacks.
    const list = await ok("list_fallbacks", {}, ctx);
    expect(list).toMatch(/N-port blocks \(1\):\n {2}U1 XQ2514Z hub: Fallback/);
    expect(list).toMatch(/Generic parts \(3\):/);
    expect(list).toMatch(/C1 100u: Fallback .*package 2917/);

    // place_nport directly, with a subcircuit; and it exports to KiCad.
    expect(await ok("place_nport", { name: "divider", ports: [{ name: "IN" }, { name: "OUT", type: "output" }, { name: "GND" }], subckt: ".subckt div in out gnd\nR1 in out 1k\nR2 out gnd 1k\n.ends", at: { x: 50.8, y: 50.8 } }, ctx)).toMatch(/^Placed U2 \(generic:NPort\).*Model: the subcircuit/s);
    const exported = await ok("export_kicad", {}, ctx);
    // Where kicad-cli is installed, its netlist of the export matches Zhinü's (the n-port symbols are ones KiCad reads).
    if (/kicad-cli/i.test(exported)) expect(exported).not.toMatch(/differ|mismatch|failed/i);
  } finally {
    s.close();
    bot.close();
  }
});

it.skipIf(!KICAD_SYMBOLS)("a sketch block with no template expands into an n-port block with the block's links as pins (the whiteboard's Make block…, D0212)", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    await s.call("cell.create", { name: "blocks" });
    const p0 = (await s.call("state.get", {}))!.project;
    await s.call("dispatch", { commands: [
      { type: "sketch.create", args: { id: "sk", name: "hub idea", kind: "schematic", sheet: `/${p0.sheets[p0.rootFile]!.uuid}` } },
      { type: "sketch.shapes.put", args: { sketch: "sk", shapes: [
        { id: "b-hub", kind: "block", box: { x: 40, y: 60, w: 50, h: 40 }, label: "USB hub" },
        { id: "b-dev", kind: "block", box: { x: 150, y: 60, w: 50, h: 40 }, label: "sensor" },
        { id: "l-1", kind: "link", from: "b-hub", to: "b-dev", label: "USB_DP" },
        { id: "l-2", kind: "link", from: "b-hub", to: "b-dev", label: "+5V" },
      ] } },
    ] as never });
    const r = await s.call("sketch.expand", { sketch: "sk" });
    expect(r.blocks.map((b) => b.template)).toEqual(["generic", "generic"]);
    expect(r.blocks[0]!.summary).toMatch(/an n-port block "USB hub" with 3 pins/);
    const st = (await s.call("state.get", {}))!.project;
    const { bindings } = await s.call("libraries.stack", {});
    const blocks = Object.values(st.sheets).flatMap((d) => d.symbols).filter((x) => bindings[x.uuid]?.cell === "NPort");
    expect(blocks.map((x) => x.fields["Value"]).sort()).toEqual(["USB hub", "sensor"]);
    const hub = blocks.find((x) => x.fields["Value"] === "USB hub")!;
    expect(bindings[hub.uuid]!.parameters["ports"]).toBe("right: USB_DP; top: +5V:power_in; bottom: GND:power_in");
    const dev = blocks.find((x) => x.fields["Value"] === "sensor")!;
    expect(bindings[dev.uuid]!.parameters["ports"]).toMatch(/^left: USB_DP/);
    // The link is a net between the two blocks' pins.
    const nets = computeNetlist(st).nets;
    const ref = (u: typeof hub) => u.annotations[0]?.reference ?? u.fields["Reference"]!;
    expect(nets.find((n) => n.name.includes("USB_DP"))?.nodes.map((x) => x.ref).sort()).toEqual([ref(hub), ref(dev)].sort());

    // "Make n-port block" on a block whose role has a template: an n-port block anyway.
    await s.call("dispatch", { commands: [{ type: "sketch.shapes.put", args: { sketch: "sk", shapes: [{ id: "b-buck", kind: "block", box: { x: 40, y: 140, w: 50, h: 40 }, label: "buck 12→5 V", role: "buck" }, { id: "l-3", kind: "link", from: "b-buck", to: "b-hub", label: "+5V" }] } }] as never });
    const forced = await s.call("sketch.expand", { sketch: "sk", blocks: ["b-buck"], nport: true });
    expect(forced.blocks.map((b) => [b.label, b.template])).toEqual([["buck 12→5 V", "generic"]]);
    const st2 = (await s.call("state.get", {}))!.project;
    const buck = Object.values(st2.sheets).flatMap((d) => d.symbols).find((x) => x.fields["Value"] === "buck 12→5 V")!;
    expect((await s.call("libraries.stack", {})).bindings[buck.uuid]).toMatchObject({ cell: "NPort", parameters: { ports: "top: +5V:power_in; bottom: GND:power_in" } });
  } finally {
    s.close();
  }
});


/**
 * Schematic sketch → schematic (D0075), end to end through a live session
 * with a scripted agent (no model): the person's sketch "USB-C → buck → MCU
 * → CAN transceiver" is recognised by plain code, labelled, and expanded
 * block by block into a proposal whose parts name the block they came from.
 */
import { existsSync, mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTool, SessionLink } from "@zhinu/agent";
import { connectSession } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, expect, it } from "vitest";
import { strokes, typed } from "../../../fixtures/sketch/usb-buck-mcu-can.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-")); // never save into the real workspace from tests
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-")); // nor into the real preferences

const REPO = join(import.meta.dirname, "../../..");
const LIBS = process.env.KICAD_SYMBOL_DIR ?? "/usr/share/kicad/symbols";
let url = "";
let stop: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  stop = () => http.close();
});
afterAll(() => stop());

it.skipIf(!existsSync(LIBS))("a scripted agent expands the USB-C → buck → MCU → CAN sketch into a proposal, block by block", async () => {
  const ben = await connectSession(url, { kind: "human", id: "Ben" }, WebSocket as never);
  const link = new SessionLink(() => connectSession(url, { kind: "agent", id: "sketcher", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" }, WebSocket as never));
  const run = async (name: string, args: unknown) => {
    const r = await runTool(name, args, link);
    if (r.isError) throw new Error(`${name}: ${r.text}`);
    return r.text;
  };
  await run("create_cell", { name: "CAN node" });

  // The person draws; the panel recognises as they go (plain code), and they type labels, roles and signal names.
  const k = (await ben.call("dispatch", { commands: [{ type: "sketch.create", args: { name: "CAN node", kind: "schematic" } }] as never })).created[0]!;
  await ben.call("dispatch", { commands: [{ type: "sketch.strokes.add", args: { sketch: k, strokes } }] as never });
  await expect.poll(async () => (await link.project())?.sketches[k]?.strokes.length).toBe(strokes.length); // the agent's copy has caught up
  expect(await run("recognize_sketch", {})).toMatch(/Recognised/);
  const shapes = (await link.project())!.sketches[k]!.shapes.map((s) =>
    s.kind === "block" ? { ...s, ...typed.blocks[s.id as keyof typeof typed.blocks] } : s.kind === "link" ? { ...s, label: typed.links[s.id as keyof typeof typed.links] } : s,
  );
  await ben.call("dispatch", { commands: [{ type: "sketch.shapes.put", args: { sketch: k, shapes } }] as never });
  await expect.poll(async () => (await link.project())?.sketches[k]?.shapes.flatMap((s) => (s.kind === "block" && s.id === "b-s-usb" ? [s.label] : []))[0]).toBe("USB-C");
  // Sketch edits aren't circuit edits: no proposal yet.
  expect(Object.keys((await link.project())!.proposals)).toHaveLength(0);

  const plan = await run("expand_sketch", {});
  expect(plan).toMatch(/4 blocks, 3 links/);
  const steps = [...plan.matchAll(/^\d+\. Block (\S+) "([^"]+)", role (\S+)/gm)].map((m) => ({ id: m[1]!, label: m[2]!, role: m[3]! }));
  expect(steps.map((s) => s.role)).toEqual(["usb-c", "buck", "mcu", "can-transceiver"]);

  // The scripted agent: one main part per block (a real model adds support parts), left to right; nets from the link labels.
  const part: Record<string, string> = { "usb-c": "Connector:USB_C_Receptacle_USB2.0_16P", buck: "Regulator_Switching:AP63203WU", mcu: "MCU_ST_STM32G0:STM32G031K_4-6-8_Tx", "can-transceiver": "Interface_CAN_LIN:MCP2562-E-SN" };
  const refs: Record<string, string> = {};
  const pins: Record<string, Map<string, string>> = {};
  for (const [i, s] of steps.entries()) {
    const out = await run("place_part", { part: part[s.role], at: { x: 40 + i * 60, y: 80 }, why: `sketch CAN node: ${s.label}` });
    const ref = out.match(/^Placed (\S+)/)![1]!;
    refs[s.role] = ref;
    pins[s.role] = new Map([...out.matchAll(/(\S+\.\S+) \(([^)]+)\) at/g)].map((m) => [m[2]!, m[1]!]));
    expect(await run("tag_block", { block: s.id, parts: [ref] })).toContain(`Block = ${s.id}`);
  }
  const pin = (role: string, name: RegExp) => [...pins[role]!].find(([n]) => name.test(n))![1];
  await run("add_label", { pin: pin("usb-c", /^VBUS$/), name: "VBUS" });
  await run("add_label", { pin: pin("buck", /^IN$/), name: "VBUS" });
  await run("add_power", { pin: pin("buck", /^FB$/), symbol: "+3V3" });
  await run("add_power", { pin: pin("mcu", /^VDD/), symbol: "+3V3" });
  await run("add_label", { pin: pin("mcu", /^PB6$/), name: "CAN_TX" });
  await run("add_label", { pin: pin("can-transceiver", /^TXD$/), name: "CAN_TX" });

  // One proposal for the person, every part tagged with its block, nets named like the sketch's links.
  const p = (await link.project())!;
  const proposals = Object.values(p.proposals);
  expect(proposals).toHaveLength(1);
  expect(proposals[0]!.title).toBe("sketch CAN node: USB-C");
  expect(proposals[0]!.changes.every((c) => c.decision.status === "pending")).toBe(true);
  const symbols = Object.values(p.sheets).flatMap((d) => d.symbols);
  const tagged = Object.fromEntries(symbols.filter((s) => s.fields["Block"]).map((s) => [s.annotations[0]!.reference, s.fields["Block"]]));
  expect(tagged).toEqual(Object.fromEntries(steps.map((s) => [refs[s.role], s.id])));
  const nets = (await link.call("query.netlist", {})).nets;
  const netOf = (node: string) => nets.find((n) => n.nodes.includes(node))?.name;
  expect(netOf(pin("usb-c", /^VBUS$/))).toMatch(/VBUS$/);
  expect(netOf(pin("buck", /^IN$/))).toBe(netOf(pin("usb-c", /^VBUS$/)));
  expect(netOf(pin("mcu", /^VDD/))).toBe("+3V3");
  expect(netOf(pin("can-transceiver", /^TXD$/))).toBe(netOf(pin("mcu", /^PB6$/)));
  // A second expand knows which blocks already have parts.
  expect(await run("expand_sketch", { blocks: [steps[0]!.id] })).toMatch(new RegExp(`already has parts ${refs["usb-c"]}`));
  ben.close();
  link.close();
}, 60_000);

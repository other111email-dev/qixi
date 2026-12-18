/**
 * The Phase 6 demo without AI (PLAN §6, D0133): the person draws "USB-C → buck → MCU → CAN
 * transceiver" on a sheet, plain code recognises it, and sketch.expand builds it block by block
 * from templates, as one proposal with a change per block. The nets follow the drawn links,
 * the parts sit where the blocks were drawn, and the KiCad export passes kicad-cli's check.
 */
import { existsSync, mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentStrokes, blockView, computeNetlist, connectSession, inkAnchor, type Project, recognizeSketch, type Stroke } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, expect, it } from "vitest";
import { strokes, typed } from "../../../fixtures/sketch/usb-buck-mcu-can.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));

const REPO = join(import.meta.dirname, "../../..");
const LIBS = process.env.KICAD_SYMBOL_DIR ?? "/usr/share/kicad/symbols";
const KICAD_CLI = (process.env.PATH ?? "").split(":").some((d) => existsSync(join(d, "kicad-cli")));
let url = "";
let stop: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  stop = () => http.close();
});
afterAll(() => stop());

/** The fixture's strokes moved onto an A4 sheet, blocks 80 mm apart so each has room. */
const onSheet = (s: Stroke): Stroke => ({ ...s, points: s.points.map((p) => ({ ...p, x: 30 + p.x * 1.6, y: 70 + p.y })) });

it.skipIf(!existsSync(LIBS))("sketch on a sheet → plain-code expansion, block by block, as a proposal; nets as drawn; kicad-cli agrees", async () => {
  const ben = await connectSession(url, { kind: "human", id: "Ben" }, WebSocket as never);
  const { designId } = await ben.call("cell.create", { name: "CAN node blocks" });
  await expect.poll(async () => (await ben.call("state.get", {}))?.designId).toBe(designId);
  const state = async () => (await ben.call("state.get", {}))!.project as Project;
  const p0 = await state();
  const path = `/${p0.sheets[p0.rootFile]!.uuid}`;
  const drawn = strokes.map(onSheet);
  const shapes = recognizeSketch({ strokes: drawn, shapes: [] }).shapes.map((s) =>
    s.kind === "block" ? { ...s, ...typed.blocks[s.id as keyof typeof typed.blocks] } : s.kind === "link" ? { ...s, label: typed.links[s.id as keyof typeof typed.links] } : s,
  );
  await ben.call("dispatch", { commands: [
    { type: "sketch.create", args: { id: "sk", name: "CAN node", kind: "schematic", sheet: path } },
    { type: "sketch.strokes.add", args: { sketch: "sk", strokes: drawn } },
    { type: "sketch.shapes.put", args: { sketch: "sk", shapes } },
  ] as never });

  // Before: the block view shows four sketched blocks and the drawn links.
  let view = blockView(await state(), computeNetlist(await state()));
  expect(view.blocks.map((b) => [b.label, b.status])).toEqual([["USB-C", "sketch"], ["buck 5→3.3 V", "sketch"], ["MCU", "sketch"], ["CAN transceiver", "sketch"]]);
  expect(view.links.filter((l) => l.drawn)).toHaveLength(3);

  const r = await ben.call("sketch.expand", { sketch: "sk" });
  expect(r.blocks.map((b) => b.template)).toEqual(["usb-c", "buck", "mcu", "can-transceiver"]);
  for (const b of r.blocks) expect(b.warnings, `${b.label}: ${b.warnings.join("; ")}`).toEqual([]);
  const p = await state();
  // One proposal by Zhinü's plain-code builder for Ben, a change per block.
  const proposal = p.proposals[r.proposal!]!;
  expect(proposal.agent).toBe("zhinu-blocks:Ben");
  expect(proposal.changes).toHaveLength(4);
  expect(proposal.changes.map((c) => c.why)).toEqual(["sketch CAN node: USB-C", "sketch CAN node: buck 5→3.3 V", "sketch CAN node: MCU", "sketch CAN node: CAN transceiver"]);
  const someone = Object.values(p.provenance).find((x) => x.createdBy.kind === "agent" && x.createdBy.id === "zhinu-blocks:Ben")!;
  expect(someone.createdBy).toMatchObject({ model: "plain code (block templates, D0133)", provider: "zhinu (local, no AI)", onBehalfOf: "Ben" });

  // Nets as the sketch's links say.
  const n = computeNetlist(p);
  const net = (name: string) => n.nets.find((x) => x.name === name || x.name === `/${name}`)?.nodes.map((x) => `${x.ref}.${x.pinName || x.pin}`).sort() ?? [];
  const doc = p.sheets[p.rootFile]!;
  const ref = (block: string, lib: string) => doc.symbols.find((s) => s.fields["Block"] === block && s.libId === lib)!.annotations[0]!.reference;
  const J = ref("b-s-usb", "Connector:USB_C_Receptacle_USB2.0_16P"), BUCK = ref("b-s-buck", "Regulator_Switching:AP63203WU"), MCU = ref("b-s-mcu", "MCU_ST_STM32F1:STM32F103C8Tx"), CAN = ref("b-s-can", "Interface_CAN_LIN:SN65HVD230");
  expect(net("VBUS")).toEqual(expect.arrayContaining([`${J}.VBUS`, `${BUCK}.IN`, `${BUCK}.EN`]));
  expect(net("+3V3")).toEqual(expect.arrayContaining([`${BUCK}.FB`, `${MCU}.VDD`, `${MCU}.VDDA`, `${CAN}.VCC`]));
  expect(net("CAN_TX")).toEqual([`${CAN}.D`, `${MCU}.PA12`].sort());
  expect(net("CAN_RX")).toEqual([`${CAN}.R`, `${MCU}.PA11`].sort());
  expect(net("GND")).toEqual(expect.arrayContaining([`${J}.GND`, `${BUCK}.GND`, `${MCU}.VSS`, `${CAN}.GND`, `${CAN}.Rs`]));
  // Inside a block, routed: the buck's SW node joins the IC, the inductor and the bootstrap cap, and nothing else.
  const sw = n.nets.find((x) => x.nodes.some((y) => y.ref === BUCK && y.pinName === "SW"))!;
  expect(sw.nodes.map((x) => x.ref).sort()).toHaveLength(3);
  expect(sw.nodes.some((x) => x.ref.startsWith("L"))).toBe(true);
  // No accidental joins: every net has at most one block's local signals, and no pin of a block is on another block's local net.
  for (const x of n.nets) {
    const blocks = new Set(x.nodes.map((y) => doc.symbols.find((s) => s.annotations[0]?.reference === y.ref)?.fields["Block"]).filter(Boolean));
    if (blocks.size > 1) expect(["VBUS", "+3V3", "GND", "CAN_TX", "CAN_RX"], `net ${x.name} joins ${[...blocks].join(", ")}`).toContain(x.name.replace(/^\//, ""));
  }
  // Parts sit near where each block was drawn (its box's middle, give or take the circuit's size).
  for (const b of shapes.filter((s) => s.kind === "block")) {
    const main = doc.symbols.find((s) => s.fields["Block"] === b.id)!;
    expect(Math.abs(main.at.x - (b.box.x + b.box.w / 2)), b.id).toBeLessThan(40);
  }

  // After: the block view shows them proposed, linked by the real nets.
  view = blockView(p, n);
  expect(view.blocks.map((b) => b.status)).toEqual(["proposed", "proposed", "proposed", "proposed"]);
  expect(view.links.find((l) => l.label === "CAN_TX")?.nets).toEqual(["+3V3", "CAN_RX", "CAN_TX"]); // the transceiver runs from the MCU's rail too
  // Running it again builds nothing twice.
  expect((await ben.call("sketch.expand", { sketch: "sk" })).skipped).toBe(4);

  // The KiCad export: kicad-cli's netlist matches Zhinü's (when KiCad is installed).
  const ex = await ben.call("cell.export", {});
  if (KICAD_CLI) expect(ex.check, "kicad-cli is installed, so the export must be checked").toBeDefined();
  if (ex.check) expect(ex.check, ex.check.message).toMatchObject({ ok: true });
  // Kept as a whole: Ben keeps the proposal; the blocks are built.
  await ben.call("dispatch", { commands: [{ type: "proposal.decide", args: { proposal: r.proposal!, changes: "all", decision: "accepted" } }] as never });
  expect(blockView(await state(), n).blocks.map((b) => b.status)).toEqual(["built", "built", "built", "built"]);
  ben.close();
}, 60_000);

it("recognising a drawn diagram: with no vision model set up, plain code reads it and says why (D0134)", async () => {
  const ben = await connectSession(url, { kind: "human", id: "Ben" }, WebSocket as never);
  const { designId } = await ben.call("cell.create", { name: "vision fallback" });
  await expect.poll(async () => (await ben.call("state.get", {}))?.designId).toBe(designId);
  const p0 = (await ben.call("state.get", {}))!.project as Project;
  const path = `/${p0.sheets[p0.rootFile]!.uuid}`;
  const space = { type: "sheet" as const, path };
  const strokes = agentStrokes([{ kind: "box", at: { x: 40, y: 40 }, w: 40, h: 20, label: "USB-C" }, { kind: "box", at: { x: 120, y: 40 }, w: 40, h: 20, label: "LDO" }, { kind: "arrow", from: { x: 80, y: 50 }, to: { x: 120, y: 50 }, label: "VBUS" }], { width: 0.4, textSize: 3, idPrefix: "v" }).map((s) => ({ ...s, color: "ink" }));
  await ben.call("dispatch", { commands: [{ type: "overlay.add", args: { kind: "ink", anchor: inkAnchor(space, { points: strokes.flatMap((s) => s.points) }), lifetime: "persisted", ink: { space, strokes } } }] as never });
  const r = await ben.call("sketch.recognize", { path, image: { mediaType: "image/png", data: "iVBORw0KGgo=" }, crop: { x: 30, y: 30, w: 140, h: 40 } });
  expect(r).toMatchObject({ via: "code", blocks: 2, links: 1 });
  expect(r.message).toMatch(/Vision model not used \(.+\); read by plain code/);
  const k = ((await ben.call("state.get", {}))!.project as Project).sketches[r.sketch]!;
  expect(k.shapes.filter((s) => s.kind === "block").map((s) => s.kind === "block" && [s.label, s.role])).toEqual([["USB-C", "usb-c"], ["LDO", "ldo"]]);
  ben.close();
});

/**
 * Agents can build circuits through the shared tools: a 5-resistor divider,
 * placed, wired and powered, checked through the netlist.
 */
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTool, SessionLink } from "@zhinu/agent";
import { connectSession } from "@zhinu/core";
import { findItemDir } from "@zhinu/kb-host";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, expect, it } from "vitest";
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

it.skipIf(!existsSync(LIBS))("an agent builds a 5-resistor divider from +5V to GND", async () => {
  const link = new SessionLink(() => connectSession(url, { kind: "agent", id: "t", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" }, WebSocket as never));
  const run = async (name: string, args: unknown) => {
    const r = await runTool(name, args, link);
    if (r.isError) throw new Error(`${name}: ${r.text}`);
    return r.text;
  };
  await run("open_cell", { id: "fixture/rc_filter" });
  const refs: string[] = [];
  for (let i = 0; i < 5; i++) {
    const out = await run("place_part", { part: "Device:R", value: "10k", at: { x: 160, y: 50 + i * 10.16 } });
    refs.push(out.match(/^Placed (\S+)/)![1]!);
  }
  expect(refs).toEqual(["R2", "R3", "R4", "R5", "R6"]);
  for (let i = 0; i < 4; i++) await run("connect", { from: `${refs[i]}.2`, to: `${refs[i + 1]}.1` });
  await run("add_power", { pin: `${refs[0]}.1`, symbol: "+5V" });
  await run("add_power", { pin: `${refs[4]}.2`, symbol: "GND" });
  await run("add_label", { pin: `${refs[2]}.2`, name: "VMID" });

  const nets = (await link.call("query.netlist", {})).nets;
  const netOf = (node: string) => nets.find((n) => n.nodes.includes(node))!;
  expect(netOf("R2.1").name).toBe("+5V");
  expect(netOf("R6.2").name).toBe("GND");
  expect(netOf("R6.2").nodes).toContain("C1.2"); // same GND as the existing circuit
  for (let i = 0; i < 4; i++) expect(netOf(`${refs[i]}.2`).nodes.sort()).toEqual([`${refs[i]}.2`, `${refs[i + 1]}.1`].sort());
  expect(netOf("R4.2").name).toBe("/VMID");

  // A route that would run through another pin is refused rather than shorting it.
  const r = await runTool("connect", { from: "R2.1", to: "R6.2" }, link);
  expect(r.isError).toBe(true);
  expect(r.text).toMatch(/would run through/);

  // KiCad's electrical rules (D0046): +5V and GND have no power output (no PWR_FLAG) driving them.
  const erc = await run("check_cell", { show: true });
  expect(erc).toMatch(/error: Input Power pin not driven by any Output Power pins/);
  const ercNotes = Object.values((await link.project())!.overlays).filter((o) => o.group === "erc");
  expect(ercNotes.length).toBeGreaterThan(0);
  // Each note points at the pin, label or wire it is about, so it goes away with the part (D0083).
  expect(ercNotes.filter((o) => o.anchor.type === "point")).toEqual([]);
  expect(ercNotes.find((o) => o.text?.includes("(label IN)"))?.anchor.type).toBe("label");
  // The bill of materials (D0047): the five new 10k resistors are the generic resistor (0603, D0331: the
  // agent places from the library stack), one row of their own beside R1 (KiCad's Device:R, no footprint).
  expect(await run("get_bom", {})).toMatch(/R2-R6 \| 10k \| Resistor_SMD:R_0603_1608Metric \| 5/);
  link.close();
}, 60_000);

it.skipIf(!existsSync(LIBS))("15 capacitors in parallel stay tidy, and a bounded page refuses what doesn't fit (D0037)", async () => {
  const link = new SessionLink(() => connectSession(url, { kind: "agent", id: "t2", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" }, WebSocket as never));
  const run = async (name: string, args: unknown) => {
    const r = await runTool(name, args, link);
    if (r.isError) throw new Error(`${name}: ${r.text}`);
    return r.text;
  };
  await run("open_cell", { id: "fixture/label_on_wire" });
  await run("set_preference", { page: "bounded" });
  const out = await run("place_array", { part: "Device:C", value: "100n", count: 15, arrangement: "row" });
  const refs = out.match(/^Placed (.+?) \(/)![1]!.split(", ");
  expect(refs).toHaveLength(15);
  await run("connect_chain", { pins: refs.map((r) => `${r}.1`) });
  await run("connect_chain", { pins: refs.map((r) => `${r}.2`) });
  const nets = (await link.call("query.netlist", {})).nets;
  const top = nets.find((n) => n.nodes.includes(`${refs[0]}.1`))!;
  const bottom = nets.find((n) => n.nodes.includes(`${refs[0]}.2`))!;
  expect(top.nodes.filter((x) => x.endsWith(".1")).length).toBe(15);
  expect(bottom.nodes.filter((x) => x.endsWith(".2")).length).toBe(15);
  // Everything on the paper.
  const st = await link.call("state.get", {});
  const doc = Object.values(st!.project.sheets)[0]!;
  for (const s of doc.symbols) expect(s.at.x).toBeLessThanOrEqual(doc.paper.x);
  // Off the paper: refused, with a reason.
  const r = await runTool("place_part", { part: "Device:R", at: { x: doc.paper.x + 50, y: 20 } }, link);
  expect(r.isError).toBe(true);
  expect(r.text).toMatch(/off the page/);
  await run("set_preference", { page: "infinite" });
  expect((await runTool("place_part", { part: "Device:R", at: { x: doc.paper.x + 50, y: 20 } }, link)).isError).toBe(false);
  link.close();
}, 90_000);

it.skipIf(!existsSync(LIBS))("a new design, built by an agent and exported, opens in KiCad with the same nets (D0039)", async () => {
  const link = new SessionLink(() => connectSession(url, { kind: "agent", id: "t3", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" }, WebSocket as never));
  const run = async (name: string, args: unknown) => {
    const r = await runTool(name, args, link);
    if (r.isError) throw new Error(`${name}: ${r.text}`);
    return r.text;
  };
  expect(await run("create_cell", { name: "My Divider" })).toMatch(/\(my-divider\)/); // a slug folder, the typed name its title (D0471)
  expect(await run("list_cells", {})).toMatch(/^Open now: my-divider/);
  const out = await run("place_array", { part: "Device:R", value: "10k", count: 3, arrangement: "column", spacing: 10.16 });
  const refs = out.match(/^Placed (.+?) \(/)![1]!.split(", ");
  expect(refs).toEqual(["R1", "R2", "R3"]);
  await run("connect_chain", { pins: ["R1.2", "R2.1"] });
  await run("connect_chain", { pins: ["R2.2", "R3.1"] });
  await run("add_power", { pin: "R1.1", symbol: "+5V" });
  await run("add_power", { pin: "R3.2", symbol: "GND" });
  const exported = await run("export_kicad", {});
  if (existsSync("/usr/bin/kicad-cli")) expect(exported).toMatch(/✓ KiCad reads the same \d+ nets as Zhinü/);
  expect(exported).toMatch(/my-divider\.kicad_pro/);
  // Changed in KiCad (one resistor becomes 47k), then brought back (D0052).
  // The design is a project of its own (D0364): projects/<project>/my-divider.
  const sch = join(findItemDir(process.env.ZHINU_KB!, "my-divider")!, "views", "schematic", "derived", "exports", "kicad", "my-divider.kicad_sch");
  // The last "10k" is a placed resistor's (the generic resistor's library symbol, in lib_symbols, says 10k too).
  const text = readFileSync(sch, "utf8"), at = text.lastIndexOf('(property "Value" "10k"');
  writeFileSync(sch, `${text.slice(0, at)}(property "Value" "47k"${text.slice(at + '(property "Value" "10k"'.length)}`);
  expect(await run("reimport_kicad", {})).toMatch(/changed R\d/);
  const values = Object.values((await link.project())!.sheets).flatMap((d) => d.symbols.map((x) => x.fields["Value"]));
  expect(values.filter((v) => v === "47k")).toHaveLength(1);
  // A second one of the name in another project gets an id of its own, and the answer names the first (Qixi Q0101).
  expect(await run("create_cell", { name: "My Divider", project: "Another task" })).toMatch(/\(my-divider-2\).*has a cell "My Divider" too: my-divider\./);
  link.close();
}, 90_000);

it.skipIf(!existsSync(LIBS))("an agent's edits become a proposal: the person keeps one change and drops another (D0041)", async () => {
  const link = new SessionLink(() => connectSession(url, { kind: "agent", id: "t4", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" }, WebSocket as never));
  const run = async (name: string, args: unknown) => {
    const r = await runTool(name, args, link);
    if (r.isError) throw new Error(`${name}: ${r.text}`);
    return r.text;
  };
  await run("create_cell", { name: "Proposal test" });
  await run("set_preference", { agentEdits: "propose" });
  await run("place_part", { part: "Device:R", value: "1k", at: { x: 50.8, y: 50.8 } });
  await run("place_part", { part: "Device:R", value: "2k", at: { x: 76.2, y: 50.8 } });
  const listing = await run("get_proposals", {});
  expect(listing).toMatch(/#1 \[pending\].*R1/);
  expect(listing).toMatch(/#2 \[pending\].*R2/);

  await run("decide_proposal", { changes: [2], decision: "rejected", quote: "drop the 2k" });
  await run("decide_proposal", { changes: [1], decision: "accepted", quote: "keep the 1k" });
  const st = await link.call("state.get", {});
  const syms = Object.values(st!.project.sheets)[0]!.symbols;
  expect(syms.map((s) => s.fields.Value)).toEqual(["1k"]);
  expect(st!.project.provenance[syms[0]!.uuid]!.verification).toMatchObject({ level: "verified", history: [{ by: "Ben", quote: "keep the 1k" }] });
  expect(await run("get_proposals", {})).toBe("No pending proposals.");

  // Direct mode: no review.
  await run("set_preference", { agentEdits: "direct" });
  await run("place_part", { part: "Device:R", value: "3k", at: { x: 101.6, y: 50.8 } });
  expect(await run("get_proposals", {})).toBe("No pending proposals.");
  await run("set_preference", { agentEdits: "propose" });
  link.close();
}, 90_000);


it("an agent imports a netlist from Altium and exports it for Virtuoso (D0054)", async () => {
  const link = new SessionLink(() => connectSession(url, { kind: "agent", id: "t5", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" }, WebSocket as never));
  const run = async (name: string, args: unknown) => {
    const r = await runTool(name, args, link);
    if (r.isError) throw new Error(`${name}: ${r.text}`);
    return r.text;
  };
  const protel = "[\nR1\nRES0805\n10k\n\n\n\n]\n[\nC1\nCAP0805\n100n\n\n\n\n]\n(\nVOUT\nR1-2\nC1-1\n)\n(\nGND\nC1-2\nR1-1\n)\n";
  expect(await run("import_netlist", { text: protel, name: "From Altium" })).toMatch(/^Made from-altium: 2 parts, 2 nets from a protel netlist\..*the person doesn't see it yet/);
  const nets = (await link.call("query.netlist", {})).nets;
  expect(nets.find((n) => n.name === "VOUT")!.nodes.sort()).toEqual(["C1.1", "R1.2"]);
  const out = await run("export_netlist", { format: "cdl" });
  const file = out.match(/^Wrote (.+) \(/)![1]!;
  expect(readFileSync(file, "utf8")).toMatch(/\.SUBCKT From_Altium\nC1 VOUT GND 100n\nR1 GND VOUT 10k\n\.ENDS/);
  link.close();
}, 60_000);

it.skipIf(!existsSync(LIBS))("labels point away from the part, and the agent can move, turn and delete them", async () => {
  const link = new SessionLink(() => connectSession(url, { kind: "agent", id: "t", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" }, WebSocket as never));
  const run = async (name: string, args: unknown) => {
    const r = await runTool(name, args, link);
    if (r.isError) throw new Error(`${name}: ${r.text}`);
    return r.text;
  };
  await run("open_cell", { id: "fixture/rc_filter" });
  const ref = (await run("place_part", { part: "Device:R", value: "470", at: { x: 160, y: 50.8 } })).match(/^Placed (\S+)/)![1]!;
  await run("move_part", { ref, turn: "rotateCCW" }); // lying down, like R4 in the filter
  const sheetOf = async () => {
    const p = (await link.project()) as unknown as { sheets: Record<string, { labels: { uuid: string; text: string; at: { x: number; y: number }; angle: number }[]; symbols: { uuid: string; at: { x: number; y: number }; annotations: { reference: string }[] }[] }> };
    return Object.values(p.sheets).find((d) => d.symbols.some((s) => s.annotations.some((a) => a.reference === ref)))!;
  };
  const dir = (a: number) => (a === 0 ? { x: 1, y: 0 } : a === 180 ? { x: -1, y: 0 } : a === 90 ? { x: 0, y: -1 } : { x: 0, y: 1 });
  for (const pin of ["1", "2"]) {
    await run("add_label", { pin: `${ref}.${pin}`, name: `L${pin}`, hierarchical: true });
    const doc = await sheetOf();
    const l = doc.labels.find((x) => x.text === `L${pin}`)!, s = doc.symbols.find((x) => x.annotations.some((a) => a.reference === ref))!;
    const d = dir(l.angle);
    // Running from the pin away from the part's centre, not over its body.
    expect(d.x * (l.at.x - s.at.x) + d.y * (l.at.y - s.at.y)).toBeGreaterThan(0);
  }
  expect(await run("get_part", { ref })).toMatch(/hierarchical label L1 pointing (left|right)/);

  const before = (await sheetOf()).labels.find((l) => l.text === "L1")!;
  expect(await run("edit_label", { name: "L1", turn: "mirrorY" })).toMatch(/pointing (left|right)/);
  const flipped = (await sheetOf()).labels.find((l) => l.text === "L1")!;
  expect(flipped.at).toEqual(before.at);
  expect(flipped.angle).toBe((before.angle + 180) % 360);
  await run("edit_label", { name: "L1", point: "up" });
  expect((await sheetOf()).labels.find((l) => l.text === "L1")!.angle).toBe(90);
  // Back on its pin: it faces away from the part again.
  await run("edit_label", { name: "L1", onPin: `${ref}.1` });
  expect((await sheetOf()).labels.find((l) => l.text === "L1")!.angle).toBe(before.angle);
  await run("edit_label", { name: "L2", delete: true });
  expect((await sheetOf()).labels.some((l) => l.text === "L2")).toBe(false);
  expect((await runTool("edit_label", { name: "NOPE" }, link)).isError).toBe(true);
  link.close();
}, 60_000);

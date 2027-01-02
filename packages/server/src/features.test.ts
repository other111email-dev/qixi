/**
 * Modules in a session (D0127): with only the core on, add-on methods are
 * absent and the core works; turning an add-on off and on keeps its data;
 * dependency rules; an agent's request waits for its person.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join, relative, sep } from "node:path";
import { type Actor, ADDON_IDS, connectSession, INNER_ADDONS } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
import { FeaturesHost, INSTALLED_FEATURES, resolveFeatures, setInstalledDefaultFeatures, storeFeature } from "./features.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
const WS = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
delete process.env.ZHINU_FEATURES; // the bare default

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "features-agent", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

const part = (ref: string, value: string) => `[\n${ref}\nFP\n${value}\n\n\n\n]\n`;
const net = (name: string, ...pins: string[]) => `(\n${name}\n${pins.join("\n")}\n)\n`;

it("starts bare: add-on methods are absent and the core works", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const f = await s.call("features.list", {});
  expect(f.source).toBe("default");
  expect(f.on).toEqual([]);
  expect(f.modules.filter((m) => m.core).every((m) => m.on)).toBe(true);
  expect(f.modules.filter((m) => !m.core).map((m) => m.id)).toEqual(ADDON_IDS);
  // Core: import, ERC/release, BOM, netlist, export, simulation status, knowledge base.
  await s.call("cell.importNetlist", { name: "divider", text: part("R1", "10k") + part("R2", "10k") + net("VIN", "R1-1") + net("MID", "R1-2", "R2-1") + net("GND", "R2-2") });
  expect((await s.call("query.netlist", {})).nets.length).toBeGreaterThan(0);
  expect((await s.call("cell.export", {})).files.length).toBeGreaterThan(0);
  await s.call("sim.status", {});
  await s.call("sim.model.list", {});
  // Add-ons: refused with a way to turn them on.
  for (const [m, id] of [["faults.generate", "faults"], ["units.list", "units"], ["lab.instruments", "lab"], ["bringup.plan", "bringup"], ["diagnosis.list", "bringup"], ["system.items", "system"], ["interconnect.get", "system"], ["layout.review", "layout"], ["sim.model.write", "sim-models"], ["cell.importAltium", "interop"], ["session.map", "session-map"]] as const) {
    await expect(s.call(m as never, {} as never), m).rejects.toThrow(new RegExp(`features on ${id}`));
  }
  s.close();
});

it("turning an add-on off and on again keeps its data", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  await s.call("cell.open", { id: "fixture/rc_filter" }); // files.list lists the open design's folders (D0189: each connection opens its own)
  const on = await s.call("features.set", { id: "units", on: true });
  expect(on.changed).toEqual(["units"]);
  expect(on.source).toBe("kb");
  expect(JSON.parse(readFileSync(join(WS, "_kb", "features.json"), "utf8"))).toMatchObject({ schemaVersion: 3, on: ["units"], updatedBy: "Ben" });
  // Only looked at, the cell has no folder (Q0062); a unit made of it gets one, so it is filed with its cell.
  expect((await s.call("files.list", {})).design!.exists).toBe(false);
  await s.call("units.create", { serial: "MB-1", type: "board" });
  const cell = relative(WS, (await s.call("files.list", {})).design!.dir).split(sep).slice(0, 2).join("/"); // projects/rc_filter.cell (Qixi Q0577)
  const home = `${cell}/production/units/MB-1`;
  expect((await s.call("units.get", { serial: "MB-1" })).record.item?.startsWith(`${cell}/`)).toBe(true);
  expect((await s.call("units.list", {})).map((u) => u.serial)).toEqual(["MB-1"]);

  const off = await s.call("features.set", { id: "units", on: false });
  expect(off.message).toMatch(/data stays/);
  await expect(s.call("units.list", {})).rejects.toThrow(/Units and travelers add-on, which is off/);
  expect(existsSync(join(WS, home))).toBe(true);
  // The files are listed as belonging to an add-on that is off.
  const kb = (await s.call("files.list", {})).kb!.files.filter((x) => x.path.startsWith(`${home}/`));
  expect(kb.length).toBeGreaterThan(0);
  expect(kb.every((x) => x.addon?.id === "units" && x.addon.on === false)).toBe(true);
  expect((await s.call("features.list", {})).modules.find((m) => m.id === "units")!.files).toBeGreaterThan(0);

  await s.call("features.set", { id: "units", on: true });
  expect((await s.call("units.list", {})).map((u) => u.serial)).toEqual(["MB-1"]);
  s.close();
});

it("holds the dependency rules through the session", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  await s.call("cell.open", { id: "fixture/rc_filter" }); // bringup.plan plans the open design
  const r = await s.call("features.set", { id: "bringup", on: true });
  expect(r.changed.sort()).toEqual(["bringup", "faults"]); // units is on already
  await expect(s.call("features.set", { id: "faults", on: false })).rejects.toThrow(/needed by Bring-up/);
  // Measuring needs the lab too; recording by hand doesn't.
  await expect(s.call("diagnosis.measure", { serial: "MB-1", id: "x", instrument: "dmm" } as never)).rejects.toThrow(/Lab bench add-on/);
  await s.call("bringup.plan", {});
  await s.call("features.set", { id: "bringup", on: false });
  await s.call("features.set", { id: "faults", on: false });
  expect((await s.call("features.list", {})).on).toEqual(["units"]);
  s.close();
});

it("an agent's request waits for its person; only people decide", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  await s.call("cell.open", { id: "fixture/rc_filter" }); // the agent works with Ben's window (D0190)
  const bot = await connectSession(url, agent, WebSocket as never);
  const pending = new Promise<{ id: string }[]>((res) => s.on("featuresPending", (list) => list.length && res(list)));
  const asked = bot.call("features.set", { id: "faults", on: true, why: "to make an FMEA" });
  const [p] = await pending;
  await expect(bot.call("features.decide", { id: p!.id, allow: true })).rejects.toThrow(/Only a person/);
  expect((await s.call("features.list", {})).pending[0]).toMatchObject({ feature: "faults", on: true, why: "to make an FMEA" });
  await s.call("features.decide", { id: p!.id, allow: true });
  expect((await asked).changed).toEqual(["faults"]);
  await bot.call("faults.stale", {});

  const refused = new Promise<{ id: string }[]>((res) => s.on("featuresPending", (list) => list.length && res(list)));
  // Listened to before the person answers: the refusal can reach the agent before the person's own answer does, and
  // until someone listened it counted as an error nobody caught (batch 46 item 1).
  const refusal = expect(bot.call("features.set", { id: "faults", on: false })).rejects.toThrow(/nobody allowed/);
  await s.call("features.decide", { id: (await refused)[0]!.id, allow: false });
  await refusal;
  expect((await s.call("features.list", {})).on).toContain("faults");
  s.close();
  bot.close();
});

it("the installed program's default (batch 40 c2): on when nothing is stored; anything stored still wins", () => {
  // The installed Qixi sets "niulang", a host add-on registered by its session; here a core add-on shows the rule.
  const ws = mkdtempSync(join(tmpdir(), "zhinu-ws-")), cfg = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
  setInstalledDefaultFeatures(["lab"]);
  try {
    expect(resolveFeatures(ws, cfg, false)).toMatchObject({ on: ["lab"], source: "default" });
    storeFeature({ workspace: ws, configDir: cfg }, "lab", false, "Ben");
    expect(resolveFeatures(ws, cfg, false).on).not.toContain("lab");
  } finally {
    setInstalledDefaultFeatures([]);
  }
  // What is inside an add-on comes with it, as from a stored list: Niulang's moving examples need Motion (Q0083).
  INNER_ADDONS.set("faults", "lab");
  setInstalledDefaultFeatures(["lab"]);
  try {
    expect(resolveFeatures(mkdtempSync(join(tmpdir(), "zhinu-ws-")), cfg, false).on).toContain("faults");
  } finally {
    INNER_ADDONS.delete("faults");
    setInstalledDefaultFeatures([]);
  }
  expect(resolveFeatures(mkdtempSync(join(tmpdir(), "zhinu-ws-")), cfg, false)).toMatchObject({ on: [], source: "default" });
});

it("an installed Qixi and a server start with Niulang, Layout, Lab and the shared rooms; a stored list stays as it is (Q0098, Q0122)", () => {
  const ws = mkdtempSync(join(tmpdir(), "zhinu-ws-")), cfg = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
  setInstalledDefaultFeatures(INSTALLED_FEATURES);
  try {
    // Niulang is a host's add-on, which this session doesn't have.
    expect(resolveFeatures(ws, cfg, false)).toMatchObject({ on: ["lab", "layout", "rooms"], source: "default" });
    // Turned off: one stays off, the other stays on.
    storeFeature({ workspace: ws, configDir: cfg }, "lab", false, "Ben");
    expect(resolveFeatures(ws, cfg, false)).toMatchObject({ on: ["layout", "rooms"], source: "kb" });
    // A knowledge base whose list is from before these were on by default.
    storeFeature({ workspace: ws, configDir: cfg }, "faults", true, "Ben");
    for (const id of ["layout", "rooms"]) storeFeature({ workspace: ws, configDir: cfg }, id, false, "Ben");
    expect(resolveFeatures(ws, cfg, false)).toMatchObject({ on: ["faults"], source: "kb" });
  } finally {
    setInstalledDefaultFeatures([]);
  }
});

it("settings: workspace file first, then $ZHINU_FEATURES, the person's default, data found, bare", () => {
  const ws = mkdtempSync(join(tmpdir(), "zhinu-ws-")), cfg = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
  expect(resolveFeatures(ws, cfg)).toMatchObject({ on: [], source: "default" });
  storeFeature({ configDir: cfg, scope: "user" }, "lab", true, "Ben");
  expect(resolveFeatures(ws, cfg)).toMatchObject({ on: ["lab"], source: "user" });
  process.env.ZHINU_FEATURES = "system";
  try {
    expect(resolveFeatures(ws, cfg)).toMatchObject({ on: ["system"], source: "env" });
    storeFeature({ workspace: ws, configDir: cfg }, "faults", true, "Ben");
    expect(resolveFeatures(ws, cfg)).toMatchObject({ source: "kb" });
  } finally {
    delete process.env.ZHINU_FEATURES;
  }
  // A workspace with an add-on's data and no setting (made before Zhinü shipped bare): that add-on is on.
  const old = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
  mkdirSync(join(old, "production", "units", "MB-9", "bringup"), { recursive: true });
  writeFileSync(join(old, "production", "units", "MB-9", "record.md"), "---\nid: unit:MB-9\n---\n");
  writeFileSync(join(old, "production", "units", "MB-9", "bringup", "r1.json"), "{}");
  expect(resolveFeatures(old, mkdtempSync(join(tmpdir(), "zhinu-cfg-")))).toMatchObject({ on: ["units", "faults", "bringup"], source: "detected" });
});

it("from a source checkout every add-on is on by default; a stored setting or $ZHINU_FEATURES still wins (D0138)", () => {
  const ws = mkdtempSync(join(tmpdir(), "zhinu-ws-")), cfg = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
  expect(resolveFeatures(ws, cfg, true)).toEqual({ on: ADDON_IDS, source: "checkout" });
  expect(resolveFeatures(ws, cfg, false)).toMatchObject({ on: [], source: "default" });
  process.env.ZHINU_FEATURES = "core";
  try {
    expect(resolveFeatures(ws, cfg, true)).toMatchObject({ on: [], source: "env" });
  } finally {
    delete process.env.ZHINU_FEATURES;
  }
  storeFeature({ workspace: ws, configDir: cfg }, "lab", false, "Ben"); // nothing on to turn off: no file written
  expect(existsSync(join(ws, "_kb", "features.json"))).toBe(false);
  storeFeature({ workspace: ws, configDir: cfg }, "lab", true, "Ben");
  expect(resolveFeatures(ws, cfg, true)).toMatchObject({ on: ["lab"], source: "kb" });
});

it("`all`: every add-on, including later ones; turning one off keeps the rest but drops `all` (D0138)", () => {
  const ws = mkdtempSync(join(tmpdir(), "zhinu-ws-")), cfg = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
  const file = join(ws, "_kb", "features.json");
  expect(storeFeature({ workspace: ws, configDir: cfg }, "all", true, "Ben")).toMatchObject({ on: ADDON_IDS, all: true });
  expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ schemaVersion: 3, all: true, updatedBy: "Ben" });
  // An add-on this file never listed (a later Zhinü's) is on too.
  const saved = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...saved, on: ["lab"] }));
  expect(resolveFeatures(ws, cfg, false)).toMatchObject({ on: ADDON_IDS, source: "kb" });
  const r = storeFeature({ workspace: ws, configDir: cfg }, "companion", false, "Ben");
  expect(r.all).toBe(false);
  expect(r.on).toEqual(ADDON_IDS.filter((x) => x !== "companion"));
  expect(JSON.parse(readFileSync(file, "utf8")).all).toBeUndefined();
  expect(storeFeature({ workspace: ws, configDir: cfg }, "all", false, "Ben")).toMatchObject({ on: [], all: false });
  expect(resolveFeatures(ws, cfg, true)).toMatchObject({ on: [], source: "kb" });
});

it("features.set with `all` through the session (D0138)", async () => {
  const ws = mkdtempSync(join(tmpdir(), "zhinu-ws-")), cfg = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
  const seen: string[][] = [];
  const host = new FeaturesHost({ workspace: ws, configDir: cfg, changed: (_s, on) => seen.push(on), pendingChanged: () => {} });
  const r = await host.set(ben, "all", true);
  expect(r).toMatchObject({ all: true, on: ADDON_IDS, source: "kb" });
  expect(r.message).toMatch(/Every add-on on, including ones added later/);
  expect(seen[0]).toEqual(ADDON_IDS);
  expect((await host.set(ben, "all", true)).message).toMatch(/already on/);
  expect((await host.set(ben, "all", false)).on).toEqual([]);
  await expect(host.set(ben, "everything", true)).rejects.toThrow(/or all/);
});

it("a running session follows the workspace file (zhinu features on|off from the CLI)", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const told = new Promise<string[]>((res) => s.on("features", (f) => res(f.on)));
  storeFeature({ workspace: WS }, "lab", true, "Ben");
  await s.call("lab.instruments", {});
  expect(await told).toContain("lab");
  // Straight away: the session must notice a second change within the file clock's tick (it used to need 20 ms here).
  storeFeature({ workspace: WS }, "lab", false, "Ben");
  await expect(s.call("lab.instruments", {})).rejects.toThrow(/Lab bench add-on/);
  s.close();
});

it("notices an add-on going on and off again within the file clock's tick", () => {
  const ws = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
  const seen: string[][] = [];
  const host = new FeaturesHost({ workspace: ws, configDir: mkdtempSync(join(tmpdir(), "zhinu-cfg-")), changed: (st) => seen.push(st.on), pendingChanged: () => {} });
  for (let i = 0; i < 20; i++) {
    storeFeature({ workspace: ws }, "lab", true, "Ben");
    expect(host.on().has("lab"), `round ${i}: on`).toBe(true);
    storeFeature({ workspace: ws }, "lab", false, "Ben");
    expect(host.on().has("lab"), `round ${i}: off`).toBe(false);
  }
  expect(seen.length).toBe(40);
});

/**
 * Masks on the host (Zhinü D0389): the files (built-in until changed, a hand-written v0 drawer list migrated, the
 * design's choice over the workspace's), evaluation through the session (generic R under "JLC basic only" from a
 * small JLC list fixture; the screws' matrix under "In my drawer"), the release check's masked parts, a generic part
 * bound to the best unmasked point, and Refresh: refused for agents and without keys, then with a Digi-Key key on
 * the local mock (./parts/mock-distributors.ts) filling the cache an availability mask reads. No network otherwise.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, genericLibrary, MASKS_DIR, releaseCheck } from "@zhinu/core";
import { runTool, SessionLink } from "@zhinu/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { inventoryFromCsv } from "./masks.ts";
import { MOCK_KEYS, mockEndpoints, startMockDistributors } from "./parts/mock-distributors.ts";

const WS = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "core";
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "a1", model: "claude-opus-5-5", provider: "test", onBehalfOf: "Ben" };
const R = genericLibrary().cells["R"]!;
const JLC = readFileSync(join(REPO, "fixtures/parts/jlc-small.csv"), "utf8");

/** A family implementing generic R (test data, as library-output.test.ts's), its 0603 row C000001 in the JLC fixture. */
const family = {
  ...R, name: "TEST-RC", role: "family", implements: [{ library: "generic", cell: "R" }], description: "Made-up thick film family (test data)", symbol: { ...R.symbol, libId: "Families:TEST-RC" },
  source: { kind: "datasheet", ref: "made-up datasheet" },
  parameters: { value: { type: "range", min: "1", max: "10M", unit: "Ω", default: "10k", field: "Value", description: "Resistance" }, size: { type: "table", description: "Size code" }, package: { type: "choice", choices: ["0402", "0603"], default: "0603" } },
  table: { columns: ["size", "power"], rows: [{ values: { size: "0402", power: "0.0625" }, identity: { mpn: "TRC0402", manufacturer: "Made-up" } }, { values: { size: "0603", power: "0.1" }, identity: { mpn: "TRC0603", manufacturer: "Made-up", lcsc: "C000001" } }] },
  constraints: [{ expr: "size == 603 or package == 402", message: "size matches the package" }],
  views: { footprint: { byPackage: { "0402": { footprint: "Resistor_SMD:R_0402_1005Metric" }, "0603": { footprint: "Resistor_SMD:R_0603_1608Metric" } } } },
  revision: 1, revisions: [],
};
/** An op-amp cell with an MPN the mock distributors know (for Refresh). */
const opamp = { ...R, name: "LM358DR", kind: "opamp", role: "family", implements: [], description: "Dual op-amp (test data)", symbol: { ...R.symbol, libId: "Families:LM358DR" }, parameters: {}, constraints: [], table: undefined, views: {}, sourcing: { manufacturer: "Texas Instruments", mpn: "LM358DR", alternates: [], distributors: {} }, revision: 1, revisions: [] };

describe("masks (D0389)", () => {
  let url = "";
  let close: () => void;
  let mock: Awaited<ReturnType<typeof startMockDistributors>>;
  beforeAll(async () => {
    mock = await startMockDistributors();
    process.env.ZHINU_PART_ENDPOINTS = JSON.stringify(mockEndpoints(mock.url));
    const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
    close = () => http.close();
  });
  afterAll(async () => (close(), await mock.close()));

  it("built-in masks until changed; a v0 drawer file migrates; the design's choice wins over the workspace's", async () => {
    const s = await connectSession(url, ben, WebSocket as never);
    try {
      const first = await s.call("masks.list", {});
      expect(first.masks.map((m) => [m.id, m.on, m.builtin])).toEqual([["jlc-basic", false, true], ["jlc-preferred", false, true], ["drawer", false, true], ["lcsc-stock", false, true]]);
      expect(first.data[0]).toMatch(/No JLC parts list imported/);
      // A drawer list written by hand, no version (v0): read as an inventory mask.
      mkdirSync(join(WS, MASKS_DIR), { recursive: true });
      writeFileSync(join(WS, MASKS_DIR, "drawer.json"), JSON.stringify([{ cell: "ISO4762", inputs: { size: "M3", length: "10" }, count: 100 }]));
      const drawer = (await s.call("masks.list", {})).masks.find((m) => m.id === "drawer")!;
      expect(drawer).toMatchObject({ kind: "inventory", schemaVersion: 1, items: [{ match: { cell: "ISO4762", inputs: { size: "M3", length: "10" } }, count: 100 }] });
      expect(drawer.builtin).toBeUndefined();
      // Workspace on, design off: the design wins.
      await s.call("masks.set", { id: "drawer", on: true, scope: "workspace" });
      await s.call("cell.create", { name: "masks" });
      expect((await s.call("masks.list", {})).masks.find((m) => m.id === "drawer")).toMatchObject({ on: true, choice: "kb" });
      await s.call("masks.set", { id: "drawer", on: false });
      expect((await s.call("masks.list", {})).masks.find((m) => m.id === "drawer")).toMatchObject({ on: false, choice: "design" });
      const on = JSON.parse(readFileSync(join(WS, MASKS_DIR, "on.json"), "utf8"));
      expect(on).toMatchObject({ schemaVersion: 1, on: ["drawer"], by: "Ben" });
      // A newer file is named as unreadable, not guessed.
      writeFileSync(join(WS, MASKS_DIR, "future.json"), JSON.stringify({ schemaVersion: 7, id: "future" }));
      expect((await s.call("masks.list", {})).data.some((d) => /future\.json: .*newer/.test(d))).toBe(true);
    } finally {
      s.close();
    }
  });

  it("generic R under JLC basic only: extended values greyed with the setup fee; placing one works; the release check flags it", async () => {
    const s = await connectSession(url, ben, WebSocket as never);
    try {
      await s.call("parts.jlcList.import", { name: "jlc-small.csv", text: JLC });
      await s.call("cell.create", { name: "jlc" });
      await s.call("masks.none", {});
      // No masks on: nothing greyed.
      expect((await s.call("masks.evaluate", { library: "generic", cell: "R", inputs: { value: "49.9k", package: "0603" } })).point.masked).toBe(false);
      await s.call("masks.set", { id: "jlc-basic", on: true });
      const ext = await s.call("masks.evaluate", { library: "generic", cell: "R", inputs: { value: "49.9k", package: "0603" } });
      expect(ext.point).toMatchObject({ masked: true, hits: [{ mask: "jlc-basic", reason: "extended: setup fee" }] });
      expect(ext.data[0]).toMatch(/^JLC parts list jlc-small\.csv from \d{4}-\d\d-\d\d \(9 parts: 6 basic, 0 preferred, 3 extended\)$/);
      // The values the list has in 0603, each marked; 33k (extended, 0 in stock) and 49.9k greyed.
      const vals = Object.fromEntries(ext.values!.map((v) => [v.value, v.mark]));
      expect(Object.keys(vals)).toEqual(["100", "4.7k", "10k", "33k", "49.9k"]);
      expect(vals["10k"]!.masked).toBe(false);
      expect(vals["49.9k"]).toMatchObject({ masked: true, text: "masked: extended: setup fee (JLC assembly · basic only)" });
      expect(vals["33k"]!.masked).toBe(true);
      // Package chips with 49.9k: none has a basic part; with 10k, 0402 and 0603 do, 0805 has no JLC part.
      const ten = await s.call("masks.evaluate", { library: "generic", cell: "R", inputs: { value: "10k", package: "0603" } });
      expect(ten.point.masked).toBe(false);
      expect(ten.point.best?.lcsc).toBe("C000001"); // cheapest basic (YAGEO's C98220 is cheaper, but extended)
      expect(ten.point.decided).toEqual(["JLC assembly · basic only"]);
      expect(ten.options["package"]!["0402"]!.masked).toBe(false);
      expect(ten.options["package"]!["0805"]).toMatchObject({ masked: true, text: "masked: no JLC part known for this point (JLC assembly · basic only)" });

      // Placing a masked point still works (masks grey, they don't forbid).
      const placed = await s.call("libraries.place", { library: "generic", cell: "R", package: "0603", parameters: { value: "49.9k" }, at: { x: 50.8, y: 50.8 } });
      expect(placed.reference).toBeTruthy();
      const check = await s.call("masks.check", {});
      expect(check.parts).toHaveLength(1);
      expect(check.parts[0]).toMatchObject({ reference: placed.reference, hits: [{ reason: "extended: setup fee" }] });
      expect(check.parts[0]!.text).toMatch(/is on a masked point: extended: setup fee \(JLC assembly · basic only\)/);
      // The release check (as the web's /check and the agent's release_check run it) has it as a warning.
      const project = (await s.call("state.get", {}))!.project;
      const rc = releaseCheck(project, undefined, [], undefined, check.parts);
      expect(rc.warnings.find((w) => w.kind === "masked-part")?.where).toEqual([placed.reference]);

      // The unmasked points of generic R: basic values only, best first.
      const free = await s.call("masks.unmasked", { library: "generic", cell: "R" });
      expect(free.points.map((p) => `${p.inputs["value"]} ${p.inputs["package"]}`).sort()).toEqual(["10k 0402", "100 0603", "10k 0603", "4.7k 0603"].sort());
      expect(free.masked).toBe(2);
    } finally {
      s.close();
    }
  });

  it("a generic part binds to the best unmasked point and says which mask decided", async () => {
    const s = await connectSession(url, ben, WebSocket as never);
    try {
      await s.call("cell.create", { name: "bind" });
      await s.call("masks.none", {});
      await s.call("masks.set", { id: "jlc-basic", on: true });
      const placed = await s.call("libraries.place", { library: "generic", cell: "R", package: "0603", parameters: { value: "10k" }, at: { x: 50.8, y: 50.8 } });
      // No family yet: the JLC row (cheapest basic is C000001; without TEST-RC it is a list row), fields set.
      const look = await s.call("masks.bindBest", { part: placed.reference!, check: true });
      expect(look.choice).toMatchObject({ source: "jlc-list", lcsc: "C000001" });
      // With the family in a library, its 0603 point (the same LCSC, basic) is the one bound.
      await s.call("libraries.create", { name: "families" });
      await s.call("libraries.putCell", { library: "families", cell: family });
      const r = await s.call("masks.bindBest", { part: placed.reference! });
      expect(r.applied).toBe(true);
      expect(r.choice).toMatchObject({ source: "family", library: "families", cell: "TEST-RC", mpn: "TRC0603" });
      expect(r.text).toMatch(/decided by JLC assembly · basic only/);
      const stack = await s.call("libraries.stack", {});
      expect(Object.values(stack.bindings).some((b) => b.library === "families" && b.cell === "TEST-RC")).toBe(true);
      // The drawer on too (it has no resistors): every part is masked, nothing is bound, said why.
      await s.call("masks.set", { id: "drawer", on: true });
      const ext = await s.call("libraries.place", { library: "generic", cell: "R", package: "0603", parameters: { value: "49.9k" }, at: { x: 76.2, y: 50.8 } });
      const no = await s.call("masks.bindBest", { part: ext.reference! });
      expect(no.applied).toBe(false);
      expect(no.text).toMatch(/every part for it is masked \(.*not in your drawer, In my drawer/);
    } finally {
      s.close();
    }
  });

  it("the drawer: counts on the screws' matrix, edited on the card and by CSV; agents can't change policy", async () => {
    const s = await connectSession(url, ben, WebSocket as never);
    const a = await connectSession(url, agent, WebSocket as never);
    try {
      await s.call("masks.none", {});
      await s.call("masks.set", { id: "drawer", on: true });
      const ev = await s.call("masks.evaluate", { library: "standard-hardware", cell: "ISO4762", inputs: { size: "M3", length: "10" } });
      expect(ev.point).toMatchObject({ masked: false, counts: [{ text: "100 in drawer" }] });
      expect(ev.matrix!["M3\u000010"]).toMatchObject({ masked: false, count: 100, text: "100 in drawer" });
      expect(ev.matrix!["M3\u000012"]).toMatchObject({ masked: true, text: "masked: not in your drawer (In my drawer)" });
      // "Used up" on the card, then a CSV with M4 × 12.
      await s.call("masks.inventory.set", { match: { cell: "ISO4762", inputs: { size: "M3", length: "10" } }, count: 0 });
      expect((await s.call("masks.evaluate", { library: "standard-hardware", cell: "ISO4762", inputs: { size: "M3", length: "10" } })).point.hits[0]!.reason).toBe("used up (0 in your drawer)");
      const imp = await s.call("masks.inventory.import", { text: "Cell,Size,Length,Qty,Where\nISO4762,M4,12,25,box 3\nISO4762,M3,10,100,\n,,,x,\n" });
      expect(imp).toMatchObject({ added: 1, updated: 1 });
      expect(imp.warnings).toEqual(["row 4: count \"x\" isn't a whole number; skipped"]);
      const after = await s.call("masks.evaluate", { library: "standard-hardware", cell: "ISO4762", inputs: { size: "M4", length: "12" } });
      expect(after.point.counts[0]!.text).toBe("25 in drawer");
      const file = JSON.parse(readFileSync(join(WS, MASKS_DIR, "drawer.json"), "utf8"));
      expect(file).toMatchObject({ schemaVersion: 1, kind: "inventory", by: "Ben" });
      // Agents: they may count the drawer, not change a policy mask.
      await a.call("masks.inventory.set", { match: { cell: "ISO7089", inputs: { size: "M3" } }, count: 200 });
      await expect(a.call("masks.put", { mask: { schemaVersion: 1, id: "jlc-basic", name: "loose", kind: "policy", rules: [] } })).rejects.toThrow(/Only a person can change a policy mask/);
      // Unmasked screws: the drawer's.
      const free = await a.call("masks.unmasked", { library: "standard-hardware", cell: "ISO4762" });
      expect(free.points.map((p) => `${p.inputs["size"]}×${p.inputs["length"]}`).sort()).toEqual(["M3×10", "M4×12"]);
    } finally {
      s.close();
      a.close();
    }
  });

  it("Refresh: people only, nothing without keys; with a key, the cache an availability mask reads", async () => {
    const s = await connectSession(url, ben, WebSocket as never);
    const a = await connectSession(url, agent, WebSocket as never);
    try {
      await s.call("libraries.putCell", { library: "families", cell: opamp });
      await s.call("masks.put", { mask: { schemaVersion: 1, id: "stocked", name: "Stocked anywhere", kind: "availability", rules: [{ stock: { min: 1, at: "any" } }] } });
      await s.call("masks.none", {});
      await s.call("masks.set", { id: "stocked", on: true });
      const before = await s.call("masks.evaluate", { library: "families", cell: "LM358DR" });
      expect(before.point.hits[0]!.reason).toBe("not stocked at any distributor (nothing on this computer says so)");
      await expect(a.call("masks.refresh", { library: "families", cell: "LM358DR" })).rejects.toThrow(/Only a person can refresh/);
      expect((await s.call("masks.refresh", { library: "families", cell: "LM358DR" })).message).toMatch(/No distributor keys/);
      const n = mock.requests.length;
      await s.call("parts.setKey", { provider: "digikey", credentials: MOCK_KEYS.digikey });
      const r = await s.call("masks.refresh", { library: "families", cell: "LM358DR" });
      expect(r).toMatchObject({ searched: 1 });
      expect(r.found).toBeGreaterThan(0);
      expect(mock.requests.length).toBeGreaterThan(n);
      const after = await s.call("masks.evaluate", { library: "families", cell: "LM358DR" });
      expect(after.point.masked).toBe(false);
      // Evaluating never searches: no new requests.
      const m = mock.requests.length;
      await s.call("masks.evaluate", { library: "families", cell: "LM358DR" });
      expect(mock.requests.length).toBe(m);
    } finally {
      s.close();
      a.close();
    }
  });
});

describe("agent tools (D0389)", () => {
  let url = "";
  let close: () => void;
  beforeAll(async () => {
    const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
    close = () => http.close();
  });
  afterAll(() => close());

  it("list, turn on for the project, count the drawer, ask what's unmasked, bind the best", async () => {
    const s = await connectSession(url, ben, WebSocket as never);
    const link = new SessionLink(() => connectSession(url, agent, WebSocket as never));
    try {
      await s.call("cell.create", { name: "tools" });
      await runTool("masks_set", { id: "none", on: false }, link);
      expect((await runTool("masks_list", {}, link)).text).toMatch(/- off jlc-basic: JLC assembly · basic only \(policy/);
      expect((await runTool("masks_set", { id: "drawer", on: true }, link)).text).toMatch(/drawer is on for the design\. On now: In my drawer/);
      expect((await runTool("masks_drawer", { cell: "ISO4762", inputs: { size: "M5", length: "20" }, count: 40 }, link)).text).toMatch(/In my drawer: ISO4762 size M5, length 20 = 40/);
      expect((await runTool("masks_unmasked", { library: "standard-hardware", cell: "ISO4762" }, link)).text).toMatch(/size M5, length 20.*40 in drawer/);
      await runTool("masks_set", { id: "none", on: false }, link);
      await runTool("masks_set", { id: "jlc-basic", on: true }, link);
      const placed = await s.call("libraries.place", { library: "generic", cell: "R", package: "0402", parameters: { value: "10k" }, at: { x: 50.8, y: 50.8 } });
      expect((await runTool("masks_bind_best", { part: placed.reference!, check: true }, link)).text).toMatch(/→ .*· basic .*decided by JLC assembly · basic only \(not applied: check only\)/);
    } finally {
      s.close();
      link.close();
    }
  });
});

describe("inventory CSV", () => {
  it("columns by name, others as inputs", () => {
    const r = inventoryFromCsv("MPN,Manufacturer,Count\nRC0603FR-0710KL,YAGEO,100\n");
    expect(r.items).toEqual([{ match: { mpn: "RC0603FR-0710KL", maker: "YAGEO" }, count: 100 }]);
    expect(() => inventoryFromCsv("MPN,Maker\nX,Y\n")).toThrow(/No count column/);
  });
});

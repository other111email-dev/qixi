/** The module registry (D0127): ownership, dependency rules and the settings file. */
import { describe, expect, it } from "vitest";
import {
  ADDON_IDS, ADDON_MODULES, CORE_MODULES, effectiveFeatures, INNER_ADDONS, methodAllowed, moduleById, moduleOfCli, moduleOfMethod, moduleOfPanel, moduleOfPath, MODULES, parseFeatureList, parseFeatureSettings, settingsOn, toggleFeature, withDependencies,
} from "./modules.ts";

describe("registry", () => {
  it("has unique ids, known dependencies and no cycles", () => {
    const ids = MODULES.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const m of ADDON_MODULES) for (const d of m.depends) expect(ADDON_IDS, `${m.id} depends on ${d}`).toContain(d);
    // A cycle would make withDependencies include the module itself through another: check each closes.
    for (const m of ADDON_MODULES) expect(withDependencies([m.id])[0] !== undefined).toBe(true);
  });

  it("gives every add-on method, CLI command, panel and data path exactly one owner", () => {
    const seen = new Map<string, string>();
    for (const m of ADDON_MODULES) {
      for (const k of [...m.methods.map((x) => `m:${x}`), ...m.cli.map((x) => `c:${x}`), ...m.panels.map((x) => `p:${x}`), ...m.knowledge.paths.map((x) => `k:${x}`)]) {
        expect(seen.get(k), `${k} claimed by ${seen.get(k)} and ${m.id}`).toBeUndefined();
        seen.set(k, m.id);
      }
    }
  });

  it("finds owners of methods, commands, panels and paths; the core owns the rest", () => {
    expect(moduleOfMethod("faults.generate")?.id).toBe("faults");
    expect(moduleOfMethod("interconnect.csv")?.id).toBe("system");
    expect(moduleOfMethod("sim.model.write")?.id).toBe("sim-models");
    expect(moduleOfMethod("sim.model.list")).toBeUndefined(); // reading the library stays in core
    expect(moduleOfMethod("sim.run")).toBeUndefined();
    expect(moduleOfMethod("cell.open")).toBeUndefined();
    expect(moduleOfMethod("unit.scan")).toBeUndefined(); // D0070 unit context is core; units.* is the add-on
    expect(moduleOfCli("diagnose")?.id).toBe("bringup");
    expect(moduleOfCli("kb")).toBeUndefined();
    expect(moduleOfPanel("faults")?.id).toBe("faults");
    expect(moduleOfPath("production/units/MB-7/record.md")?.id).toBe("units");
    expect(moduleOfPath("production/units/MB-7/captures/a.csv")?.id).toBe("lab"); // the more specific pattern wins
    expect(moduleOfPath("production/units/MB-7/bringup/r1.json")?.id).toBe("bringup");
    expect(moduleOfPath("production/units/MB-7/console.json")?.id).toBe("lab");
    expect(moduleOfPath("projects/amp/amp/knowledge/faults/library.json")?.id).toBe("faults");
    expect(moduleOfPath("projects/amp/amp/views/schematic/derived/faults/library.json")?.id).toBe("faults"); // e19
    expect(moduleOfPath("projects/amp/amp/knowledge/facts.json")).toBeUndefined();
    expect(moduleOfPath("unitsx/a")).toBeUndefined();
    // kbSchemaVersion 6: units live in their cell (batch 27 e10).
    expect(moduleOfPath("projects/amp/amp/production/units/MB-7/record.md")?.id).toBe("units");
    expect(moduleOfPath("projects/amp/amp/production/units/MB-7/captures/a.csv")?.id).toBe("lab");
    expect(moduleOfPath("projects/amp/amp/production/units/MB-7/bringup/r1.json")?.id).toBe("bringup");
    expect(moduleOfPath("projects/amp/amp/production/README.md")).toBeUndefined();
  });
});

describe("dependency rules", () => {
  it("turning one on brings what it needs", () => {
    const r = toggleFeature([], "bringup", true);
    expect(r.on.sort()).toEqual(["bringup", "faults", "units"]);
    expect(r.changed.sort()).toEqual(["bringup", "faults", "units"]);
  });

  it("refuses turning off what another add-on that is on needs, and allows it once that is off", () => {
    const on = toggleFeature([], "bringup", true).on;
    expect(() => toggleFeature(on, "units", false)).toThrow(/needed by Bring-up/);
    const without = toggleFeature(on, "bringup", false).on;
    expect(toggleFeature(without, "units", false).on).toEqual(["faults"]);
  });

  it("turns what is inside an add-on off with it, and still refuses what others need", () => {
    INNER_ADDONS.set("bringup", "units");
    try {
      expect(toggleFeature(["units", "faults", "bringup"], "units", false)).toEqual({ on: ["faults"], changed: expect.arrayContaining(["units", "bringup"]) });
      expect(() => toggleFeature(["units", "faults", "bringup"], "faults", false)).toThrow(/needed by Bring-up/);
    } finally {
      INNER_ADDONS.delete("bringup");
    }
  });

  it("refuses unknown ids and the core", () => {
    expect(() => toggleFeature([], "nope", true)).toThrow(/No feature/);
    expect(() => toggleFeature([], "schematic", false)).toThrow(/always on/);
  });

  it("refuses methods of add-ons that are off, and methods that also need another add-on", () => {
    expect(methodAllowed("faults.generate", new Set()).ok).toBe(false);
    expect(methodAllowed("cell.open", new Set()).ok).toBe(true);
    const on = new Set(withDependencies(["bringup"]));
    expect(methodAllowed("bringup.run.record", on).ok).toBe(true);
    const r = methodAllowed("diagnosis.measure", on);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.module).toBe("lab");
    expect(!r.ok && r.message).toMatch(/Lab bench add-on.*zhinu features on lab/);
    expect(methodAllowed("diagnosis.measure", new Set([...on, "lab"])).ok).toBe(true);
  });
});

describe("settings", () => {
  it("reads v1 and files without a version, keeps ids it doesn't know, refuses newer versions", () => {
    expect(parseFeatureSettings({ on: ["faults", "faults"] }).on).toEqual(["faults"]);
    const s = parseFeatureSettings({ schemaVersion: 1, on: ["lab", "from-the-future"], updatedBy: "Ben" });
    expect(s.on).toEqual(["lab", "from-the-future"]);
    expect(effectiveFeatures(s.on)).toEqual(["lab"]);
    expect(() => parseFeatureSettings({ schemaVersion: 99, on: [] })).toThrow(/newer/);
  });

  it("v2 (D0138): reads v1 as v2 without `all`; `all` turns on every add-on, including ids listed or not", () => {
    const v1 = parseFeatureSettings({ schemaVersion: 1, on: ["lab"] });
    expect(v1).toMatchObject({ schemaVersion: 3, on: ["lab"] });
    expect(v1.all).toBeUndefined();
    expect(settingsOn(v1)).toEqual(["lab"]);
    const all = parseFeatureSettings({ schemaVersion: 2, on: ["lab"], all: true });
    expect(all.all).toBe(true);
    expect(settingsOn(all)).toEqual(ADDON_IDS);
    expect(parseFeatureSettings({ schemaVersion: 2, on: [], all: "yes" }).all).toBeUndefined();
  });

  it("parses $ZHINU_FEATURES", () => {
    expect(parseFeatureList("all")).toEqual(ADDON_IDS);
    expect(parseFeatureList("core")).toEqual([]);
    expect(parseFeatureList("bringup").sort()).toEqual(["bringup", "faults", "units"]);
    expect(() => parseFeatureList("faults,bogus")).toThrow(/Unknown feature bogus/);
  });

  it("lists the proposed core", () => {
    expect(CORE_MODULES.map((m) => m.id)).toEqual(["schematic", "knowledge", "release", "parts", "datasheets", "simulation", "chat", "board", "draw"]);
    expect(moduleById("chat")?.core).toBe(true);
  });
});

// Last in the file: it adds two add-ons to the registry (D0297, Niulang D0048).
describe("add-ons inside a host's add-on", () => {
  it("follow the one they are inside unless turned off, in a stored list and in ZHINU_FEATURES; v2 files read as v3", async () => {
    const { registerAddonModule } = await import("./modules.ts");
    const base = { description: "", decisions: [], why: "", events: [], cli: [], panels: [], knowledge: { kinds: [], paths: [] } };
    registerAddonModule({ ...base, id: "test-host", name: "Host", depends: [], methods: ["testhost.a"] });
    registerAddonModule({ ...base, id: "test-host-inner", name: "Inner", depends: ["test-host"], methods: ["testhost.b"], app: "niulang" }, { inside: "test-host" });
    expect(INNER_ADDONS.get("test-host-inner")).toBe("test-host");
    expect(settingsOn({ on: ["test-host"] })).toEqual(expect.arrayContaining(["test-host", "test-host-inner"]));
    expect(settingsOn({ on: ["test-host"], off: ["test-host-inner"] })).not.toContain("test-host-inner");
    expect(settingsOn({ on: [] })).not.toContain("test-host-inner");
    expect(parseFeatureList("test-host")).toEqual(expect.arrayContaining(["test-host", "test-host-inner"]));
    expect(parseFeatureList("test-host,-test-host-inner")).toEqual(["test-host"]);
    expect(parseFeatureSettings({ schemaVersion: 2, on: ["test-host"] })).toEqual({ schemaVersion: 3, on: ["test-host"] });
    expect(parseFeatureSettings({ schemaVersion: 3, on: [], off: ["test-host-inner", 4] })).toMatchObject({ off: ["test-host-inner"] });
    // A method of the inner one while the host is off names the host: that's what to turn on first.
    expect(methodAllowed("testhost.b", new Set())).toMatchObject({ ok: false, module: "test-host" });
    expect(methodAllowed("testhost.b", new Set(["test-host"]))).toMatchObject({ ok: false, module: "test-host-inner" });
    expect(methodAllowed("testhost.b", new Set(["test-host", "test-host-inner"]))).toEqual({ ok: true });
    expect(moduleById("test-host-inner")?.app).toBe("niulang");
  });
});

/** Agent tools by module (D0127): every add-on tool names a known add-on; the core's tools need none. */
import { ADDON_IDS } from "@zhinu/core";
import { expect, it } from "vitest";
import { TOOLS, toolsFor } from "./tools.ts";

it("tags add-on tools with known add-ons and offers only what is on", () => {
  for (const t of TOOLS) {
    if (t.module) expect(ADDON_IDS, t.name).toContain(t.module);
    for (const n of t.needs ?? []) expect(ADDON_IDS, t.name).toContain(n);
  }
  const names = (on: string[]) => toolsFor(new Set(on)).map((t) => t.name);
  const core = names([]);
  expect(core).toEqual(expect.arrayContaining(["list_features", "request_feature", "simulate", "sim_model_list", "release_check", "get_bom", "import_netlist", "export_kicad"]));
  expect(core).not.toEqual(expect.arrayContaining(["faults_generate"]));
  // Every add-on has tools, and they appear only with it on.
  for (const id of ADDON_IDS) {
    const own = TOOLS.filter((t) => t.module === id).map((t) => t.name);
    expect(own.length, id).toBeGreaterThan(0);
    for (const n of own) expect(core).not.toContain(n);
  }
  // Measuring in a diagnosis needs the lab too.
  expect(names(["bringup", "units", "faults"])).toContain("bringup_record");
  expect(names(["bringup", "units", "faults"])).not.toContain("diagnose_measure");
  expect(names(["bringup", "units", "faults", "lab"])).toContain("diagnose_measure");
  expect(toolsFor(new Set(ADDON_IDS)).length).toBe(TOOLS.length);
});

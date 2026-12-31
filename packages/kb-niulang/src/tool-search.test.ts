/** Niulang's tools beside Zhinü's in the chat's search (Qixi Q0091): plain code, no model, no engine. */
import { ALWAYS, ChatTools, searchTools, toolsFor } from "@zhinu/agent";
import { ADDON_IDS } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { NIULANG_AGENT_TOOLS } from "./session-addon.ts";

const all = [...toolsFor(new Set(ADDON_IDS)), ...NIULANG_AGENT_TOOLS];

describe("ordinary requests in Niulang find their tool", () => {
  it.each([
    ["list the cells niulang has", "niulang_cells"],
    ["does the board fit the enclosure", "niulang_fit"],
    ["add a pocket to the part", "niulang_feature_add"],
    ["change the depth of a feature", "niulang_feature_edit"],
    ["measure between two faces", "niulang_measure"],
    ["how heavy is it, mass of the part", "niulang_mass"],
    ["export a step file of the enclosure", "niulang_export"],
    ["do any parts clash in the assembly", "niulang_clash"],
    ["mate the lid to the box", "niulang_mate_add"],
    ["why is this hole there", "niulang_why"],
    ["is it strong enough under load", "niulang_strength"],
    ["make a drawing of the part with dimensions", "niulang_drawing"],
    ["import a step file", "niulang_import_step"],
    ["edit the sketch", "niulang_sketch_edit"],
  ])("%s → %s", (ask, tool) => {
    const found = searchTools(ask, all).map((t) => t.name);
    expect(found, `found ${found.join(", ")}`).toContain(tool);
  });

  it("Zhinü's own requests still find theirs with Niulang's tools beside them", () => {
    for (const [ask, tool] of [["simulate the circuit", "simulate"], ["export to kicad", "export_kicad"], ["turn on dark mode", "set_preference"], ["import an altium design", "import_altium"]] as const) {
      expect(searchTools(ask, all).map((t) => t.name), ask).toContain(tool);
    }
  });

  it("are named to the model, and a message carries none of them", () => {
    const t = new ChatTools({ byCall: false });
    t.begin(all);
    expect(t.small).toHaveLength(ALWAYS.length + 1);
    const list = t.small.at(-1)!.description;
    for (const n of NIULANG_AGENT_TOOLS) expect(list).toContain(n.name);
  });
});

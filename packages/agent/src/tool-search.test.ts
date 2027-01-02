/** The small set and the search behind `find_tools` (Qixi Q0091): plain code, no model. */
import { readdirSync, readFileSync } from "node:fs";
import { ADDON_IDS } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { ALWAYS, ChatTools, FIND_TOOLS, searchTools } from "./tool-search.ts";
import { TOOLS, toolsFor } from "./tools.ts";

const all = toolsFor(new Set(ADDON_IDS)), core = toolsFor(new Set());

describe("the small set", () => {
  it("is core tools that exist, the same whatever add-ons are on", () => {
    const names = core.map((t) => t.name);
    for (const n of ALWAYS) expect(names).toContain(n);
    const fixed = (tools: typeof all) => {
      const t = new ChatTools({ byCall: false });
      t.begin(tools);
      return t.small;
    };
    expect(fixed(all).map((t) => t.name)).toEqual(fixed(core).map((t) => t.name));
    expect(fixed(all)).toHaveLength(ALWAYS.length + 1);
  });

  it("names every other tool, once, with its add-on", () => {
    for (const byCall of [true, false]) {
      const t = new ChatTools({ byCall });
      t.begin(all);
      const list = byCall ? t.inWords : t.small.find((x) => x.name === FIND_TOOLS)!.description;
      const said = list.split("\n").slice(1).flatMap((l) => l.replace(/^[^:]+: /, "").split(", "));
      expect([...said, ...ALWAYS].sort()).toEqual(all.map((x) => x.name).sort());
    }
  });

  it("for a service like OpenAI's own, no description is over the 1,024 characters it is reported to take", () => {
    const t = new ChatTools({ byCall: true });
    t.begin(all);
    for (const x of t.small) expect(x.description.length, x.name).toBeLessThanOrEqual(1024);
  });

  it("with only a few tools there is nothing to find: all are given", () => {
    const t = new ChatTools({ byCall: true });
    t.begin(TOOLS.slice(0, 5));
    expect(t.small.map((x) => x.name)).toEqual(TOOLS.slice(0, 5).map((x) => x.name));
  });
});

describe("ordinary requests find their tool", () => {
  // What a person asks, or the step a model makes of it; the tool must be always there or among the five found.
  it.each([
    ["add a 10k resistor", "place_part"],
    ["change the language to Chinese", "set_preference"],
    ["把界面换成 简体中文", "set_preference"],
    ["place a new component on the schematic", "place_part"],
    ["wire two pins together", "connect"],
    ["draw a wire between two points", "draw_wire"],
    ["simulate the circuit", "simulate"],
    ["run a spice simulation of the filter", "simulate"],
    ["export to kicad", "export_kicad"],
    ["export a pdf of the schematic", "export_pdf"],
    ["export gerbers for fabrication", "write_fab_files"],
    ["show the bill of materials", "get_bom"],
    ["I am new, what do I have to buy for one of these?", "set_up_bom_window"],
    ["how do the variants differ?", "set_up_bom_window"],
    ["add a battery holder to the BOM by hand", "change_bom_lines"],
    ["turn on dark mode", "set_preference"],
    ["change a setting, the grid", "set_preference"],
    ["change a keyboard shortcut", "set_hotkey"],
    ["delete a part", "delete_part"],
    ["undo what you just did", "undo_my_last"],
    ["who changed this and when", "cell_history"],
    ["create a new board cell", "create_cell"],
    ["route the tracks automatically", "autoroute"],
    ["add teardrops to the board", "teardrops"],
    ["put stitching vias on the ground pour", "stitching_vias"],
    ["run the design rule check on the layout", "run_drc"],
    ["search a distributor for stock and price", "search_distributors"],
    ["find a cheaper regulator", "search_distributors"],
    // Right after sending a picture, or about a place on the screen.
    ["circle the fuse box on this photo", "mark_photo"],
    ["draw on the picture where the bad cap is", "mark_photo"],
    ["put an arrow on the image", "mark_photo"],
    ["show me on the photo which chip that is", "mark_photo"],
    ["put this picture on a whiteboard and circle the fuse", "sketch"],
    ["show the photo bigger", "sketch"],
    ["draw it on the whiteboard", "sketch"],
    ["draw me a block diagram", "sketch"],
    ["draw on the layout", "sketch"],
    ["circle R3 on the schematic", "sketch"],
    ["read what I drew over the schematic", "get_ink"],
    ["save the photo to the unit", "file_photo"],
    ["buying: real parts with stock and prices", "search_distributors"], // the system prompt's words
    ["add a note to the knowledge base about this net", "add_knowledge"],
    ["read the datasheet's pin table", "datasheet_read"],
    ["measure with the oscilloscope", "lab_scope_setup"],
    ["read the scope's waveform", "lab_capture"],
    ["can you turn on grid for both schematic and layout?", "set_preference"], // the eval turn-on-grid (D0498)
    ["set the power supply voltage", "lab_supply_set"],
    ["import an altium design", "import_altium"],
    ["draw a circle on the whiteboard", "sketch"],
    ["undo a deletion, restore from the trash", "restore_from_trash"],
  ])("%s → %s", (ask, tool) => {
    const found = searchTools(ask, all).map((t) => t.name);
    expect([...ALWAYS, ...found], `found ${found.join(", ")}`).toContain(tool);
  });

  it("only among the tools it is given, and nothing for words no tool has", () => {
    expect(searchTools("measure with the oscilloscope", core).map((t) => t.module)).not.toContain("lab");
    expect(searchTools("zzyzx", all)).toEqual([]);
    expect(searchTools("", all)).toEqual([]);
  });

  it("what the evals ask for, and what their recorded replies called, can be reached", () => {
    const dir = new URL("../../../fixtures/agent-evals/", import.meta.url);
    const cases = JSON.parse(readFileSync(new URL("cases.json", dir), "utf8")) as { question: string; expect: { card: boolean; calls?: (string | { name: string })[] } }[];
    for (const c of cases) {
      const have = [...ALWAYS, ...searchTools(c.question, all).map((t) => t.name)];
      for (const call of c.expect.calls ?? []) expect(have, c.question).toContain(typeof call === "string" ? call : call.name);
      if (c.expect.card) expect(have, c.question).toContain("make_steps");
    }
    const names = new Set(all.map((t) => t.name));
    for (const f of readdirSync(new URL("recorded/", dir))) {
      for (const [, name] of readFileSync(new URL(`recorded/${f}`, dir), "utf8").matchAll(/"tool": ?"([^"]+)"/g)) expect(names, f).toContain(name);
    }
  });
});

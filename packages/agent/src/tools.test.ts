import { describe, expect, it } from "vitest";
import { providerLabel } from "./agent.ts";
import { pickLinkNoteNet, runTool, type ToolContext, toolArgNames, toolJsonSchema, TOOLS } from "./tools.ts";

const noSession: ToolContext = {
  call: () => Promise.reject(new Error("no session")),
  project: async () => undefined,
};

describe("agent tools", () => {
  it("all have a JSON schema that model APIs accept", () => {
    for (const t of TOOLS) {
      const s = toolJsonSchema(t);
      expect(s.type, t.name).toBe("object");
      expect(t.description.length).toBeGreaterThan(10);
    }
    expect(new Set(TOOLS.map((t) => t.name)).size).toBe(TOOLS.length);
  });

  it("validates arguments and returns errors as text for the model", async () => {
    expect(await runTool("nope", {}, noSession)).toEqual({ text: "Error: no tool named nope", isError: true });
    expect((await runTool("get_part", {}, noSession)).text).toMatch(/invalid arguments for get_part/);
    expect((await runTool("get_part", { ref: "R1" }, noSession)).text).toMatch(/No cell is open/);
  });

  it("sim_setup and its siblings say no cell is open, as simulate does (batch 39 trial: a TypeError came back)", async () => {
    // A fresh server with no cell open: the call would reach the server and fail on the missing cell; the tool must say what to do instead.
    for (const [name, args] of [["sim_setup", {}], ["sim_setup_edit", { undo: true }], ["sim_setup_run", {}]] as const) {
      const r = await runTool(name, args, noSession);
      expect(r.isError, name).toBe(true);
      expect(r.text, name).toMatch(/No cell is open\. Use list_cells and open_cell first/);
    }
  });

  it("names unknown arguments instead of ignoring them (dry run 2's G37, D0407)", async () => {
    // find_library_part takes kind / value / package / …, not query: an error naming it, not the whole library.
    const r = await runTool("find_library_part", { query: "usb connector" }, noSession);
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/find_library_part has no argument query; it takes kind, value, package, parameters, pins, text/);
    // Several at once, each named; a known argument set to undefined is fine.
    expect((await runTool("get_part", { ref: "R1", colour: "red", size: 2 }, noSession)).text).toMatch(/no arguments colour, size/);
    expect((await runTool("get_part", { ref: "R1", junk: undefined }, noSession)).text).toMatch(/No cell is open/);
    // Checked once in the tool layer for every tool: each one's argument names are readable (or it takes any).
    const unreadable = TOOLS.filter((t) => !toolArgNames(t.input)).map((t) => t.name);
    expect(unreadable.length, unreadable.join(", ")).toBeLessThan(TOOLS.length / 20);
  });

  it("labels local and cloud providers for provenance", () => {
    expect(providerLabel({ provider: "openai-compatible", model: "m", baseUrl: "http://localhost:11434/v1" })).toContain("(local, OpenAI-compatible)");
    expect(providerLabel({ provider: "openai-compatible", model: "m", baseUrl: "https://example.org/v1" })).toContain("(remote,");
    expect(providerLabel({ provider: "anthropic", model: "claude-opus-5-5" })).toContain("anthropic (cloud)");
  });

  it("a link's source note goes on the net holding the link's own contact, not the first with that label (batch 35 fix C)", () => {
    const nets = [
      { name: "/other/A1_J1.P1", nodes: [{ ref: "A7", pin: "J1.1" }] },
      { name: "/A1_J1.P1", nodes: [{ ref: "A1", pin: "J1.1" }, { ref: "W1", pin: "J1.1" }] },
      { name: "/x/A1_J1.P1", nodes: [{ ref: "A1", pin: "J2.1" }] },
    ];
    expect(pickLinkNoteNet(nets, "A1_J1.P1", { ref: "A1", pin: "J1.1" })).toBe("/A1_J1.P1");
    expect(pickLinkNoteNet(nets, "A1_J1.P1", { ref: "A1", pin: "J9.9" })).toBe("/A1_J1.P1");
    expect(pickLinkNoteNet(nets, "A1_J1.P1", { ref: "A1" })).toBe("/A1_J1.P1");
    expect(pickLinkNoteNet(nets, "A1_J1.P1")).toBe("/other/A1_J1.P1");
    expect(pickLinkNoteNet([{ name: "A1_J1.P1", nodes: [] }, ...nets], "A1_J1.P1")).toBe("A1_J1.P1");
    expect(pickLinkNoteNet(nets, "B2_J1.P1", { ref: "B2" })).toBe("B2_J1.P1");
  });
});

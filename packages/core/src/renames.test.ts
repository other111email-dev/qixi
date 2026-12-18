/** The old → new names (D0472): methods, tools, arguments, and the MCP transport that answers old tool names. */
import { describe, expect, it } from "vitest";
import { aliasToolCalls, ARG_ALIASES, canonicalMethod, METHOD_ALIASES, oldKbWords, renameOldArgs, resolveToolName, TOOL_ALIASES } from "./renames.ts";

describe("renames (D0472)", () => {
  it("maps old methods and tools to new ones, and leaves others alone", () => {
    expect(canonicalMethod("design.open")).toBe("cell.open");
    expect(canonicalMethod("board.get")).toBe("layout.file");
    expect(canonicalMethod("layout.get")).toBe("layout.get");
    expect(resolveToolName("open_design")).toEqual({ name: "open_cell", old: "open_design" });
    expect(resolveToolName("place_board")).toEqual({ name: "place_board" }); // a physical board: stays
    // No new name is also an old one (no chains), and old names are unique per new name.
    for (const t of [METHOD_ALIASES, TOOL_ALIASES]) {
      for (const now of Object.values(t)) expect(t[now]).toBeUndefined();
      expect(new Set(Object.values(t)).size).toBe(Object.values(t).length);
    }
  });

  it("renames old arguments only for the tools that took them, the whole table at once", () => {
    expect(renameOldArgs("recent_chats", { design: "a", x: 1 })).toEqual({ args: { cell: "a", x: 1 }, renamed: [["design", "cell"]] });
    expect(renameOldArgs("recent_chats", { item: "cube" }).args).toEqual({ niulangCell: "cube" });
    expect(renameOldArgs("recent_chats", { design: "a", cell: "b" }).args).toEqual({ design: "a", cell: "b" }); // both given: left to the tool's check
    const same = { cell: "a" };
    expect(renameOldArgs("recent_chats", same).args).toBe(same); // new names: untouched
    // A tool that never took the old name keeps its own meaning (bind_part's cell is a library cell).
    expect(renameOldArgs("bind_part", { design: "a" }).args).toEqual({ design: "a" });
    expect(renameOldArgs("niulang_library_place", { item: "a" }).args).toEqual({ item: "a" });
    // niulang_library_add already had cell (the library cell's name): the old shape moves both.
    expect(renameOldArgs("niulang_library_add", { item: "bracket", cell: "Bracket-L" })).toEqual({ args: { cell: "bracket", name: "Bracket-L" }, renamed: [["item", "cell"], ["cell", "name"]] });
    expect(renameOldArgs("niulang_library_add", { cell: "bracket", name: "Bracket-L" }).renamed).toEqual([]);
    expect(renameOldArgs("niulang_library_add", { cell: "bracket" }).args).toEqual({ cell: "bracket" }); // new shape: cell is the part
    // No tool's table maps two old names to one new name.
    for (const [tool, map] of Object.entries(ARG_ALIASES)) expect(new Set(Object.values(map)).size, tool).toBe(Object.values(map).length);
  });

  it("an MCP transport answers an old tool name as the new one, with a note", async () => {
    const sent: unknown[] = [];
    const seen: unknown[] = [];
    const t = { onmessage: undefined as ((m: never) => void) | undefined, send: async (m: never) => void sent.push(m) };
    aliasToolCalls(t);
    t.onmessage = (m) => void seen.push(m); // the server connects after: still wrapped
    t.onmessage!({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "open_design", arguments: { id: "x" } } } as never);
    t.onmessage!({ jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "recent_chats", arguments: { design: "x" } } } as never);
    t.onmessage!({ jsonrpc: "2.0", id: 9, method: "tools/list" } as never);
    expect(seen).toEqual([
      { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "open_cell", arguments: { id: "x" } } },
      { jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "recent_chats", arguments: { cell: "x" } } },
      { jsonrpc: "2.0", id: 9, method: "tools/list" },
    ]);
    await t.send({ jsonrpc: "2.0", id: 7, result: { content: [{ type: "text", text: "Opened x" }] } } as never);
    await t.send({ jsonrpc: "2.0", id: 9, result: { tools: [] } } as never);
    expect(sent[0]).toEqual({ jsonrpc: "2.0", id: 7, result: { content: [{ type: "text", text: expect.stringContaining("open_design is now called open_cell") }, { type: "text", text: "Opened x" }] } });
    expect(sent[1]).toEqual({ jsonrpc: "2.0", id: 9, result: { tools: [] } });
  });
});

describe("oldKbWords (D0472, D0467)", () => {
  it("gives v1–v3 clients \"workspace\" where v4 says \"kb\", and leaves the rest alone", () => {
    expect(oldKbWords("features.list", { source: "kb", on: [] })).toEqual({ source: "workspace", on: [] });
    expect(oldKbWords("event:features", { source: "env" })).toEqual({ source: "env" });
    expect(oldKbWords("masks.list", { masks: [{ id: "a", choice: "kb" }, { id: "b", choice: "design" }] })).toEqual({ masks: [{ id: "a", choice: "workspace" }, { id: "b", choice: "design" }] });
    expect(oldKbWords("layout.technology.list", { technologies: [{ id: "t", where: "kb" }] })).toEqual({ technologies: [{ id: "t", where: "workspace" }] });
    expect(oldKbWords("layout.technology.save", { technology: { id: "t", where: "kb" }, path: "p" })).toEqual({ technology: { id: "t", where: "workspace" }, path: "p" });
    expect(oldKbWords("event:openFile", { file: "x", root: "kb" })).toEqual({ file: "x", root: "workspace" });
    expect(oldKbWords("event:tab", { tab: "settings", section: "kb" })).toEqual({ tab: "settings", section: "workspace" });
    const same = { source: "kb" };
    expect(oldKbWords("cells.list", same)).toBe(same);
  });
});

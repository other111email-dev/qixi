/**
 * Niulang's tools as agents see them (Zhinü D0472): `item` → `cell` through core's ARG_ALIASES, and the old
 * shape still reaches the command right. Goes through the renamed schema and renameOldArgs, as the MCP bridges
 * and the session do, not through run() alone.
 */
import { ARG_ALIASES, renameOldArgs } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { NIULANG_TOOLS, TOOLS_AS_WRITTEN } from "./tools.ts";

/** What an agent's call reaches the command as: old names renamed, the schema checked, the tool run. */
async function asAgent(name: string, given: Record<string, unknown>): Promise<[string, unknown][]> {
  const t = NIULANG_TOOLS.find((x) => x.name === name)!;
  const { args } = renameOldArgs(name, given);
  const parsed = z.object(t.input).parse(args);
  const calls: [string, unknown][] = [];
  try {
    await t.run(parsed, (async (m: string, p: unknown) => (calls.push([m, p]), { text: "ok" })) as never);
  } catch {
    // the fake answer isn't the shape every command answers with; only what was called matters here
  }
  return calls;
}

describe("Niulang tools say cell (Zhinü D0472)", () => {
  it("every tool that took item is in the table, none collide, none still says item", () => {
    for (const t of TOOLS_AS_WRITTEN) {
      if ("item" in t.input || "itemTitle" in t.input) expect(ARG_ALIASES[t.name], t.name).toBeDefined();
    }
    for (const t of NIULANG_TOOLS) {
      expect(Object.keys(t.input), t.name).not.toContain("item");
      expect(Object.keys(t.input), t.name).not.toContain("itemTitle");
      const written = TOOLS_AS_WRITTEN.find((x) => x.name === t.name)!;
      expect(Object.keys(t.input).length, t.name).toBe(Object.keys(written.input).length);
    }
  });

  it("niulang_library_add: cell is the part, name the library cell's name; the old shape still works", async () => {
    const t = NIULANG_TOOLS.find((x) => x.name === "niulang_library_add")!;
    expect(z.object(t.input).safeParse({ name: "Bracket-L" }).success).toBe(false); // the part is required
    const want = [["library.add", { item: "bracket", cell: "Bracket-L" }]];
    expect(await asAgent("niulang_library_add", { cell: "bracket", name: "Bracket-L" })).toEqual(want);
    expect(await asAgent("niulang_library_add", { item: "bracket", cell: "Bracket-L" })).toEqual(want); // old shape
    expect(await asAgent("niulang_library_add", { item: "bracket" })).toEqual([["library.add", { item: "bracket" }]]);
    expect(await asAgent("niulang_library_add", { cell: "bracket" })).toEqual([["library.add", { item: "bracket" }]]);
  });

  it("item and itemTitle reach the command under their own names", async () => {
    expect(await asAgent("niulang_show", { item: "ecc83-pp" })).toEqual(await asAgent("niulang_show", { cell: "ecc83-pp" }));
    expect(await asAgent("niulang_sketch_list", { cell: "cube" })).toEqual([["sketch.list", { item: "cube" }]]);
  });
});

/** What find_library_part says of a part (batch 55 item 10): its allowed values, and never a wall of them. */
import { findParts, genericLibrary, type PartQuery } from "@zhinu/core";
import { expect, it } from "vitest";
import { runTool, type ToolContext } from "./index.ts";

it("no line of find_library_part is 700 characters or longer, whatever a part's parameters allow", async () => {
  const lib = genericLibrary(), stack = [{ library: "generic", policy: "prefer" as const }];
  const ctx = { call: async (_m: string, q: PartQuery) => ({ stack, matches: findParts({ generic: lib }, stack, q) }), project: async () => undefined } as unknown as ToolContext;
  const kinds = [...new Set(findParts({ generic: lib }, stack, {}).map((m) => m.kind))];
  expect(kinds).toContain("connector");
  let cut = 0;
  for (const kind of kinds) {
    const r = await runTool("find_library_part", { kind, limit: 50 }, ctx);
    expect(r.isError, r.text).toBe(false);
    const lines = r.text.split("\n");
    expect(lines.length, kind).toBeGreaterThan(1);
    for (const l of lines) expect(l.length, l).toBeLessThan(700);
    cut += lines.filter((l) => / \| … \(\d+, up to /.test(l)).length;
  }
  expect(cut).toBeGreaterThan(0); // some lists are long enough to be shortened
});

it("a long list of allowed values is shortened: the first twelve, how many there are, and the last", async () => {
  const [led] = findParts({ generic: genericLibrary() }, [], { kind: "led" });
  const values = Array.from({ length: 200 }, (_, i) => `value-${i + 1}`);
  const ctx = { call: async () => ({ stack: [], matches: [{ ...led!, choices: { size: { values, default: "value-3" } } }] }), project: async () => undefined } as unknown as ToolContext;
  const line = (await runTool("find_library_part", { kind: "led" }, ctx)).text.split("\n")[1]!;
  expect(line).toContain("value-12 | … (200, up to value-200) (default value-3)");
  expect(line).not.toContain("value-13");
  expect(line.length).toBeLessThan(700);
});

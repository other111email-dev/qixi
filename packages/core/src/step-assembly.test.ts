/** A board and its parts as one STEP (Q0593), without reading it back (the server's part-shape-board test does that). */
import { describe, expect, it } from "vitest";
import { type StepPart, stepAssembly, writeColouredStep } from "./index.ts";

const at = (x: number, scale = 1) => [scale, 0, 0, 0, 0, scale, 0, 0, 0, 0, scale, 0, x, 0, 0, 1];
const block = writeColouredStep("it's a block", [{ type: "prism", name: "b", colour: [0.5, 0.5, 0.5], points: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], extrude: [0, 0, 1] }]);
const make = (parts: StepPart[], files: Record<string, string>) => {
  const left: string[] = [];
  const text = [...stepAssembly("brd", parts, (k) => files[k]!, { left: (p, why) => left.push(`${p.name}: ${why}`) })].join("");
  const ids = [...text.matchAll(/^\s*#(\d+)\s*=/gm)].map((m) => m[1]!), used = [...text.replace(/'[^']*'/g, "").matchAll(/#(\d+)/g)].map((m) => m[1]!);
  return { left, uses: text.match(/NEXT_ASSEMBLY_USAGE_OCCURRENCE/g)?.length ?? 0, twice: ids.length - new Set(ids).size, dangling: used.filter((u) => !new Set(ids).has(u)).length };
};

describe("a STEP assembly", () => {
  it("places the same file twice, numbers each thing once", () => {
    expect(make([{ name: "A", key: "b", matrix: at(0) }, { name: "B", key: "b", matrix: at(5) }], { b: block })).toEqual({ left: [], uses: 2, twice: 0, dangling: 0 });
  });
  it("leaves out a scaled part and a file that is no STEP, and says so", () => {
    const r = make([{ name: "A", key: "b", matrix: at(0) }, { name: "S", key: "b", matrix: at(5, 2) }, { name: "N", key: "n", matrix: at(0) }], { b: block, n: "hello" });
    expect(r.uses).toBe(1);
    expect(r.left).toEqual([expect.stringMatching(/^S: .*scaled/), expect.stringMatching(/^N: .*no data/)]);
  });
  it("reads a file whose comment has an apostrophe", () => {
    expect(make([{ name: "A", key: "b", matrix: at(0) }], { b: block.replace("DATA;", "/* the maker's export */\nDATA;") })).toMatchObject({ left: [], uses: 1 });
  });
});

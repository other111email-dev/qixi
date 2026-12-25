/** The examples under Zhinü's cell search (Q0062; batch 47 item 10). */
import { describe, expect, it } from "vitest";
import { exampleRows } from "./example-rows.ts";

const list = [
  { id: "knob-dimmer", title: "Knob dimmer", text: "Dims an LED.", from: "fixture/knob_dimmer" },
  { id: "box-with-pins", title: "Box with two pins", text: "A box.", from: "examples/box-with-pins", kind: "assembly" as const },
];

describe("examples in the cell search", () => {
  it("an assembly is offered too, marked as opening in Niulang", () => {
    expect(exampleRows(list, () => {}).map((x) => [x.label, x.note])).toEqual([["Knob dimmer", undefined], ["Box with two pins", "opens in Niulang"]]);
  });
  it("once added, a cell of Zhinü's is listed as a cell; an assembly stays here", () => {
    expect(exampleRows(list.map((x) => ({ ...x, cell: x.id })), () => {}).map((x) => x.label)).toEqual(["Box with two pins"]);
  });
  it("says Loading… until they are read", () => {
    expect(exampleRows(undefined, () => {})).toMatchObject([{ label: "Loading…", waiting: true }]);
    expect(exampleRows([], () => {})).toEqual([]);
  });
});

/** What is said of a placed cell whose pours are older than its corrected parts (`Cell.poursOld`): what to do, and in which cell. */
import { boardWithAmp, boardWithFilter } from "@zhinu/board/testing";
import { expect, it } from "vitest";
import { pourProblems, poursForFab } from "./pour-state.ts";

const old = (db: ReturnType<typeof boardWithAmp>) => {
  const out = structuredClone(db), c = out.cells.find((x) => x.name.startsWith("filter@"))!;
  c.zones = [{ net: "GND", layers: ["F.Cu"], fills: [], outline: [{ x: 0, y: 0 }, { x: 1e6, y: 0 }, { x: 1e6, y: 1e6 }] } as unknown as NonNullable<typeof c.zones>[number]];
  c.poursOld = true;
  return out;
};
it("one level down it comes off this board; two levels down it comes off the board of the cell between", () => {
  const [one] = pourProblems(old(boardWithFilter({ pour: false })), {}).placed;
  expect(one).toMatch(/inside A1 \(filter\).*then update A1 here.*If filter isn't there any more, take A1 off the board\.$/);
  const [two] = pourProblems(old(boardWithAmp({ pour: false })), {}).placed;
  expect(two).toMatch(/inside U1\/A1 \(filter\).*If filter isn't there any more, open amp, take A1 off its board, then update U1 here\.$/);
  expect(() => poursForFab(old(boardWithAmp({ pour: false })))).toThrow(/No fab files written.*U1\/A1/);
});

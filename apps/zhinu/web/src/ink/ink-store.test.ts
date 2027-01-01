/** What is saved, asked for one cell: another may be open by the time it is answered (Qixi Q0575). */
import type { SessionClient } from "@zhinu/core";
import { expect, it } from "vitest";
import { zhinuInkStore } from "./ink-store.ts";

it("says which strokes are saved in this cell, and nothing where another one answers", async () => {
  const hello = { designId: "a" };
  const state = { designId: "a", project: { overlays: { o: { uuid: "o", kind: "ink", ink: { strokes: [{ id: "s" }] } } } } };
  const s = zhinuInkStore({ client: { hello, call: async () => state } as unknown as SessionClient, project: undefined, netlist: undefined, marks: [] });
  expect([...(await s.saved!("a"))!]).toEqual(["s"]);
  expect(await s.saved!("b")).toBeUndefined();
  expect(s.openCell!()).toBe("a");
  hello.designId = "b"; // as soon as another is asked for
  expect(s.openCell!()).toBe("b");
});

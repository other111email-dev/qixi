/** Every way to a cell's assembly opens the 3D window (Qixi Q0099). */
import { beforeEach, expect, test, vi } from "vitest";
import { openAssembly } from "./other-app.ts";

const sent: { type: string; detail: unknown }[] = [], said: string[] = [];
beforeEach(() => {
  sent.length = said.length = 0;
  vi.stubGlobal("window", { dispatchEvent: (e: CustomEvent) => (sent.push({ type: e.type, detail: e.detail }), true) });
});
const items = [
  { id: "knob-arm", dir: "p/knob-arm", folders: ["/kb/p/knob-arm/views/schematic"], views: ["schematic", "assembly", "breadboard"] },
  { id: "blink", dir: "p/blink", folders: ["/kb/p/blink"], views: ["schematic", "breadboard"] },
  { id: "new", dir: "p/new", folders: ["/kb/p/new"], views: ["schematic"] },
];
const session = (answer: () => unknown, cells: unknown[] = []) => ({ call: async (m: string) => (m === "cells.list" ? cells : answer()) }) as never;
const open = (folder: string, answer: () => unknown = () => items) => openAssembly(session(answer), { folders: [folder] }, "Knob arm", (m) => said.push(m));

test("the whole of it where parts were put together by hand, else its breadboard", async () => {
  await open("/kb/p/knob-arm");
  await open("/kb/p/blink");
  // Just made: the list of cells may not have it yet.
  await open("/kb/p/new");
  expect(sent).toEqual([
    { type: "zhinu-3d", detail: { cell: "knob-arm", view: "assembly" } },
    { type: "zhinu-3d", detail: { cell: "blink", view: "breadboard" } },
    { type: "zhinu-3d", detail: { cell: "new", view: "breadboard" } },
  ]);
  expect(said).toEqual([]);
});

test("a cell that got its first folder just now is found by the server's list", async () => {
  const cells = [{ id: "fixture/blink", folders: ["/kb/p/blink"] }];
  await openAssembly(session(() => items, cells), { cell: "fixture/blink", folders: [] }, "Blink", (m) => said.push(m));
  expect(sent).toEqual([{ type: "zhinu-3d", detail: { cell: "blink", view: "breadboard" } }]);
});

test("with the add-on off it says why and opens where it is turned on", async () => {
  await open("/kb/p/knob-arm", () => { throw new Error("niulang.items.list belongs to the Niulang add-on, which is off"); });
  expect(said.join()).toMatch(/3D window, which comes with the Niulang add-on\. It is off/);
  expect(sent).toEqual([{ type: "zhinu-panel", detail: "features" }]);
});

test("another failure is said as it is, and a cell that isn't there too", async () => {
  await open("/kb/p/knob-arm", () => { throw new Error("no answer"); });
  await open("/kb/p/other");
  expect(said).toEqual(["The assembly couldn't be opened: no answer", "Knob arm has nothing in 3D yet."]);
  expect(sent).toEqual([]);
});

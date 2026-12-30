/** What stays of two windows when the page is turned, has less room, or one of them is closed (Qixi Q0281). */
import { beforeEach, expect, it, vi } from "vitest";

let side: typeof import("./phone-side.ts").phoneSide;
beforeEach(async () => {
  vi.resetModules();
  side = (await import("./phone-side.ts")).phoneSide;
  side.fit("beside");
  side.see("schematic-1");
  side.see("library");
});
const now = () => [side.get().room, ...side.get().seen];

it("turned with two windows, they stand the other way; begun small, there is room for two later", () => {
  expect(now()).toEqual(["beside", "schematic-1", "library"]);
  side.fit("above");
  expect(now()).toEqual(["above", "schematic-1", "library"]);
  side.fit("one");
  expect(now()).toEqual(["one", "library"]);
  side.fit("beside");
  expect(now()).toEqual(["beside", "schematic-1", "library"]);
});

it("a window closed while there was room for one doesn't come back as an empty place", () => {
  side.fit("one");
  side.gone("schematic-1");
  side.fit("beside");
  expect(now()).toEqual(["beside", "library"]);
  side.see("lab");
  expect(now()).toEqual(["beside", "library", "lab"]);
});

it("asked for the window that is in use already, the menu still closes", () => {
  side.set({ menu: "windows" });
  side.see("library");
  expect(side.get().menu).toBeUndefined();
});

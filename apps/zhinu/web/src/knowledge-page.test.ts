/** Batch 38 b9 (Qixi Q0047): which wiki page a card's Knowledge link opens, and the card settings' migration. */
import { describe, expect, it } from "vitest";
import { wikiPageOf, wikiPageOfInfo } from "./knowledge-page.ts";
import { migrateSettings } from "./settings.ts";

describe("the card's Knowledge link (Qixi Q0047)", () => {
  it("a part's and a pin's page is the part's; a net's is the net's; a wire or label goes by its net", () => {
    expect(wikiPageOf({ type: "symbol", id: "u1" })).toBe("part:u1");
    expect(wikiPageOf({ type: "pin", id: "u1", pin: "3" })).toBe("part:u1");
    expect(wikiPageOf({ type: "net", name: "/IN" })).toBe("net:/IN");
    expect(wikiPageOf({ type: "wire", id: "w1" }, () => "/OUT")).toBe("net:/OUT");
    expect(wikiPageOf({ type: "label", id: "l1" }, () => undefined)).toBeUndefined();
  });
  it("a card links its part or net; a power symbol, a sheet or several items get none; the layout may name the page", () => {
    expect(wikiPageOfInfo({ kind: "symbol", title: "R3", ids: ["a", "b"] })).toBe("part:a");
    expect(wikiPageOfInfo({ kind: "symbol", title: "#PWR01", ids: ["p"] })).toBeUndefined();
    expect(wikiPageOfInfo({ kind: "net", title: "IN", ids: [], net: "/IN" })).toBe("net:/IN");
    expect(wikiPageOfInfo({ kind: "net", title: "D[0..7]", ids: [] })).toBeUndefined(); // a bus: no page of its own
    expect(wikiPageOfInfo({ kind: "sheet", title: "power", ids: [] })).toBeUndefined();
    expect(wikiPageOfInfo({ kind: "other", title: "3 items selected", ids: [] })).toBeUndefined();
    expect(wikiPageOfInfo({ kind: "other", title: "Track", ids: [], wikiPage: "net:/GND" })).toBe("net:/GND");
  });
});

describe("saved card settings (zhinu/v5 migration)", () => {
  it("drops the old Knowledge, Groups and History sections, keeps Fields, Pins and the fields; twice is the same as once", () => {
    const old = { defaultFields: ["Value", "Footprint"], defaultSections: ["fields", "knowledge", "groups", "history", "pins"] };
    const once = migrateSettings(old);
    expect(once).toEqual({ defaultFields: ["Value", "Footprint"], defaultSections: ["fields", "pins"] });
    expect(migrateSettings(once)).toEqual(once);
  });
  it("anything broken falls back to the defaults", () => {
    expect(migrateSettings(null)).toEqual({ defaultFields: ["Value"], defaultSections: [] });
    expect(migrateSettings({ defaultFields: [1, "Value"], defaultSections: "knowledge" })).toEqual({ defaultFields: ["Value"], defaultSections: [] });
  });
});

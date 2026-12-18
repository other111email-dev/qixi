/**
 * The top bar dropdown's items before projects exist (batch 15 item 1, Niulang D0077): the open item plus the items
 * joined to it through assembly children, both ways and transitively.
 */
import { describe, expect, it } from "vitest";
import { type ItemRow, relatedItems } from "../src/state.tsx";

const row = (id: string, cellKind: ItemRow["cellKind"], children?: string[]): ItemRow => ({ id, title: id, cellKind, dir: `products/${id}`, ...(children ? { children } : {}) });
const ITEMS = [
  row("cube", "mechanical"),
  row("ecc83-enclosure", "mechanical"),
  row("ecc83-enclosure-bad", "mechanical"),
  row("ecc83-in-bad-enclosure", "assembly", ["ecc83-pp", "ecc83-enclosure-bad"]),
  row("ecc83-in-enclosure", "assembly", ["ecc83-pp", "ecc83-enclosure"]),
  row("ecc83-pp", "board"),
];
const ids = (open: string | undefined) => relatedItems(ITEMS, open).map((i) => i.id);

describe("relatedItems", () => {
  it("the cube shows alone", () => expect(ids("cube")).toEqual(["cube"]));
  it("an ECC83 item brings both assemblies, the board and both enclosures, through the shared board", () => {
    const all = ["ecc83-enclosure", "ecc83-enclosure-bad", "ecc83-in-bad-enclosure", "ecc83-in-enclosure", "ecc83-pp"];
    for (const open of all) expect(ids(open)).toEqual(all);
  });
  it("nothing open, or an item that isn't there: every item", () => {
    expect(ids(undefined)).toHaveLength(ITEMS.length);
    expect(ids("no-such-item")).toHaveLength(ITEMS.length);
  });
});

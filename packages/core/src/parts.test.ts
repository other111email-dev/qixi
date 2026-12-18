import { describe, expect, it } from "vitest";
import { Engine } from "./engine.ts";
import { describe as describeTxn } from "./history.ts";
import { type Project, SCHEMA_VERSION, type SymbolInstance } from "./model.ts";
import {
  bestOffer, cacheRemember, cacheSearch, designParts, emptyCache, isPartStale, loadCache, mergeResults, mfrKey, normLifecycle,
  partKey, type PartOffer, partQuery, type PartResult, partSearchTable, parsePrice, parseStock, unitPriceAt, usePartCommand, usePartFields,
} from "./parts.ts";
import { sortRows, tableEditCommands } from "./table.ts";

const T0 = "2026-11-18T12:00:00.000Z";
const offer = (o: Partial<PartOffer> & Pick<PartOffer, "distributor" | "via">): PartOffer => ({ prices: [], fetchedAt: T0, ...o });
const part = (mpn: string, manufacturer: string, via: PartResult["sources"][number], extra: Partial<PartResult> = {}): PartResult => ({
  key: partKey(mpn, manufacturer), mpn, manufacturer, lifecycle: "unknown", parameters: [], offers: [], sources: [via], fetchedAt: T0, ...extra,
});

const sym = (uuid: string, ref: string, fields: Record<string, string> = {}): SymbolInstance => ({
  uuid, libId: "Amplifier_Operational:LM358", at: { x: 0, y: 0 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1,
  fields: { Reference: ref, Value: "LM358", Footprint: "Package_SO:SOIC-8", Datasheet: "~", ...fields }, fieldStyles: {},
  inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: ref, unit: 1 }],
});
const project = (): Project => ({
  schemaVersion: SCHEMA_VERSION, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
  sheets: {
    "r.kicad_sch": {
      file: "r.kicad_sch", uuid: "root", libSymbols: {}, wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
      symbols: [sym("u1", "U1"), sym("u2", "U2", { "Manufacturer Part Number": "NE5532DR", "LCSC Part": "C7426", Manufacturer: "TI" })],
    } as Project["sheets"][string],
  },
});
const ben = { kind: "human", id: "Ben" } as const;

const lm358dk = part("LM358DR", "Texas Instruments", "digikey", {
  description: "IC OPAMP GP 2 CIRCUIT 8SOIC", package: "8-SOIC", datasheet: "https://www.ti.com/lit/ds/symlink/lm358.pdf", lifecycle: "active", lifecycleText: "Active",
  offers: [
    offer({ distributor: "Digi-Key", via: "digikey", sku: "296-1395-1-ND", stock: 15000, moq: 1, currency: "USD", packaging: "Cut Tape (CT)", prices: [{ qty: 1, price: 0.45 }, { qty: 10, price: 0.32 }, { qty: 100, price: 0.2 }], url: "https://www.digikey.com/en/products/detail/texas-instruments/LM358DR/555995" }),
    offer({ distributor: "Digi-Key", via: "digikey", sku: "296-1395-2-ND", stock: 30000, moq: 2500, currency: "USD", packaging: "Tape & Reel (TR)", prices: [{ qty: 2500, price: 0.09 }] }),
  ],
});
const lm358mouser = part("LM358DR", "Texas Instruments Inc.", "mouser", {
  description: "Operational Amplifiers - Op Amps Dual", lifecycle: "unknown",
  offers: [offer({ distributor: "Mouser", via: "mouser", sku: "595-LM358DR", stock: 9000, moq: 1, currency: "USD", prices: [{ qty: 1, price: 0.42 }, { qty: 10, price: 0.3 }], url: "https://www.mouser.com/ProductDetail/595-LM358DR" })],
});
const lm358nexar = part("LM358DR", "TI", "nexar", {
  package: "SOIC-8",
  offers: [
    offer({ distributor: "Digi-Key", via: "nexar", sku: "296-1395-1-ND", stock: 14000, currency: "USD", prices: [{ qty: 1, price: 0.46 }] }),
    offer({ distributor: "LCSC", via: "nexar", sku: "C7950", stock: 120000, moq: 5, currency: "USD", prices: [{ qty: 5, price: 0.07 }] }),
  ],
});

describe("part search results (D0101)", () => {
  it("normalises distributors' words: manufacturers, lifecycle, prices, stock", () => {
    expect(mfrKey("Texas Instruments Inc.")).toBe(mfrKey("TI"));
    expect(mfrKey("onsemi")).toBe(mfrKey("ON Semiconductor"));
    expect(mfrKey("STMicroelectronics")).toBe(mfrKey("ST"));
    expect(normLifecycle("Active")).toBe("active");
    expect(normLifecycle("Not For New Designs")).toBe("nrnd");
    expect(normLifecycle("Obsolete")).toBe("obsolete");
    expect(normLifecycle("Last Time Buy")).toBe("last-buy");
    expect(normLifecycle("End of Life")).toBe("obsolete");
    expect(normLifecycle("New Product")).toBe("new");
    expect(normLifecycle(undefined)).toBe("unknown");
    expect(parsePrice("$0.45")).toBe(0.45);
    expect(parsePrice("0,45 €")).toBe(0.45);
    expect(parsePrice("1.234,50 €")).toBe(1234.5);
    expect(parsePrice("$1,234.50")).toBe(1234.5);
    expect(parseStock("1,234 In Stock")).toBe(1234);
    expect(parseStock("None")).toBeUndefined();
  });

  it("price at a quantity: the highest break at or under it, at least the MOQ; cheapest in-stock offer wins", () => {
    const ct = lm358dk.offers[0]!, reel = lm358dk.offers[1]!;
    expect(unitPriceAt(ct, 1)).toBe(0.45);
    expect(unitPriceAt(ct, 50)).toBe(0.32);
    expect(unitPriceAt(reel, 10)).toBe(0.09); // buying 10 off a reel means buying the MOQ
    const merged = mergeResults([[lm358dk], [lm358mouser]])[0]!;
    // 10 pieces: the reel (MOQ 2500) doesn't count; Mouser is cheapest. At 2500 the reel wins.
    expect(bestOffer(merged, 10)).toMatchObject({ price: 0.3, offer: { distributor: "Mouser" } });
    expect(bestOffer(merged, 2500)!.offer.sku).toBe("296-1395-2-ND");
    // 500 pieces: the reel's MOQ doesn't fit; nobody but Digi-Key cut tape has a 100+ break.
    expect(bestOffer(merged, 500)).toMatchObject({ price: 0.2, offer: { sku: "296-1395-1-ND" } });
  });

  it("merges one part across Digi-Key, Mouser and Nexar; a distributor's own API beats the same offer seen through Nexar", () => {
    const out = mergeResults([[lm358dk], [lm358mouser], [lm358nexar, part("LM358DR", "Some Other Fab", "nexar")]]);
    expect(out).toHaveLength(2); // a different manufacturer with the same MPN is another part
    const r = out[0]!;
    expect(r.key).toBe(lm358dk.key);
    expect(r.sources).toEqual(["digikey", "mouser", "nexar"]);
    expect(r.description).toBe("IC OPAMP GP 2 CIRCUIT 8SOIC");
    expect(r.package).toBe("8-SOIC");
    expect(r.lifecycle).toBe("active");
    expect(r.offers.map((o) => `${o.distributor} ${o.sku} ${o.via}`)).toEqual([
      "Digi-Key 296-1395-1-ND digikey", "Digi-Key 296-1395-2-ND digikey", "Mouser 595-LM358DR mouser", "LCSC C7950 nexar",
    ]);
    // Nexar first: its Digi-Key offer is still replaced by Digi-Key's own.
    expect(mergeResults([[lm358nexar], [lm358dk]])[0]!.offers.find((o) => o.sku === "296-1395-1-ND")!.via).toBe("digikey");
  });

  it("results as a read-only Zhinü table, sortable by stock, price, package and lifecycle", () => {
    const old = part("LM358P", "Texas Instruments", "cache", { lifecycle: "obsolete", package: "8-DIP", fetchedAt: "2026-11-01T00:00:00.000Z", offers: [offer({ distributor: "Mouser", via: "mouser", stock: 5, currency: "USD", prices: [{ qty: 1, price: 0.9 }], fetchedAt: "2026-11-01T00:00:00.000Z" })] });
    const t = partSearchTable([old, ...mergeResults([[lm358dk], [lm358mouser], [lm358nexar]])], 10, T0);
    expect(t.kind).toBe("search");
    const col = (k: string) => t.columns.find((c) => c.key === k)!;
    expect(col("Price").label).toBe("Unit price @ 10 (USD)");
    const dr = t.rows.find((r) => r.cells.MPN === "LM358DR")!.cells;
    expect(dr).toMatchObject({ Manufacturer: "Texas Instruments", Lifecycle: "Active", Stock: String(15000 + 30000 + 9000 + 120000), Price: "0.07", Best: "LCSC", Distributors: "Digi-Key, Mouser, LCSC", Updated: "just now" });
    expect(t.rows[0]!.cells.Updated).toBe("stale · 18 d ago");
    expect(sortRows(t.rows, col("Lifecycle"), "asc").map((r) => r.cells.MPN)).toEqual(["LM358DR", "LM358P"]);
    expect(sortRows(t.rows, col("Stock"), "desc").map((r) => r.cells.MPN)).toEqual(["LM358DR", "LM358P"]);
    expect(sortRows(t.rows, col("Price"), "asc").map((r) => r.cells.MPN)).toEqual(["LM358DR", "LM358P"]);
    expect(() => tableEditCommands(t, t.rows[0]!.id, "MPN", "x")).toThrow(/read-only/);
  });

  it("cache: only parts looked at or used, dated, flagged stale after a week, searchable offline", () => {
    let c = emptyCache();
    c = cacheRemember(c, mergeResults([[lm358dk], [lm358mouser]])[0]!, T0);
    c = cacheRemember(c, part("R1", "", "design"), T0); // already in a design: not cached
    expect(Object.keys(c.entries)).toEqual([lm358dk.key]);
    const hits = cacheSearch(c, "lm358");
    expect(hits).toHaveLength(1);
    expect(hits[0]!.sources).toEqual(["cache"]);
    expect(hits[0]!.fetchedAt).toBe(T0);
    expect(cacheSearch(c, "296-1395")).toHaveLength(1); // by a distributor part number
    expect(cacheSearch(c, "opamp soic")).toHaveLength(1);
    expect(cacheSearch(c, "lm317")).toHaveLength(0);
    expect(isPartStale(hits[0]!, "2026-11-24T12:00:00.000Z")).toBe(false);
    expect(isPartStale(hits[0]!, "2026-11-25T13:00:00.000Z")).toBe(true);
    expect(isPartStale(part("X", "", "design", { fetchedAt: "2020-01-01T00:00:00Z" }), T0)).toBe(false);
    // used later: kept as used; the cache drops the least recently used first when full
    c = cacheRemember(c, lm358dk, "2026-11-19T00:00:00.000Z", true);
    expect(c.entries[lm358dk.key]!.usedAt).toBe("2026-11-19T00:00:00.000Z");
    c = cacheRemember(c, part("NE5532DR", "TI", "mouser"), "2026-11-20T00:00:00.000Z", false, 1);
    expect(Object.keys(c.entries)).toEqual([partKey("NE5532DR", "TI")]);
    // the file: a version it doesn't know starts empty
    expect(loadCache(JSON.parse(JSON.stringify(c)))).toEqual(c);
    expect(loadCache({ schemaVersion: 99, entries: {} })).toEqual(emptyCache());
    expect(loadCache("garbage")).toEqual(emptyCache());
  });

  it("parts already in the design are found offline (with their distributor numbers)", () => {
    const d = designParts(project(), T0);
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ mpn: "NE5532DR", manufacturer: "TI", sources: ["design"], usedBy: ["U2"], offers: [{ distributor: "LCSC", sku: "C7426" }] });
  });
});

describe("searching for a symbol", () => {
  it("its MPN, else value + package + kind", () => {
    expect(partQuery({ Value: "LM358", MPN: "LM358DR" })).toBe("LM358DR");
    expect(partQuery({ Value: "10k", Footprint: "Resistor_SMD:R_0603_1608Metric" }, "Device:R")).toBe("10k 0603 resistor");
    expect(partQuery({ Value: "100n", Footprint: "Capacitor_SMD:C_0402_1005Metric" }, "Device:C_Small")).toBe("100n 0402 capacitor");
    expect(partQuery({ Value: "LM358", Footprint: "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm" }, "Amplifier_Operational:LM358")).toBe("LM358 SOIC-8");
    expect(partQuery({ Value: "LED", Footprint: "" }, "Device:LED")).toBe("LED");
  });
});

describe("Use this part (D0101)", () => {
  const merged = mergeResults([[lm358dk], [lm358mouser], [lm358nexar]])[0]!;

  it("writes MPN, Manufacturer, Datasheet and distributor numbers, into the symbol's own field names when it has them", () => {
    expect(usePartFields(merged, project().sheets["r.kicad_sch"]!.symbols[0]!.fields)).toEqual({
      MPN: "LM358DR", Manufacturer: "Texas Instruments", Datasheet: "https://www.ti.com/lit/ds/symlink/lm358.pdf",
      "Digi-Key_PN": "296-1395-1-ND", "Mouser_PN": "595-LM358DR", LCSC: "C7950",
    });
    // U2 says "Manufacturer Part Number" and "LCSC Part": those are what change.
    const u2 = usePartFields(merged, project().sheets["r.kicad_sch"]!.symbols[1]!.fields);
    expect(u2["Manufacturer Part Number"]).toBe("LM358DR");
    expect(u2["LCSC Part"]).toBe("C7950");
    expect(u2.MPN).toBeUndefined();
    expect(u2.Value).toBeUndefined(); // Value and Footprint are the designer's
  });

  it("is one undoable command, and the history says which distributors and when", () => {
    const e = new Engine(project(), { now: () => "2026-11-18T13:00:00.000Z", newId: () => "x" });
    const cmd = usePartCommand(e.state, "u1", merged)!;
    expect(cmd.type).toBe("symbol.usePart");
    const r = e.dispatch(ben, cmd, { why: "Use this part" });
    const f = e.state.sheets["r.kicad_sch"]!.symbols[0]!.fields;
    expect(f).toMatchObject({ MPN: "LM358DR", Manufacturer: "Texas Instruments", "Digi-Key_PN": "296-1395-1-ND", Value: "LM358" });
    expect(r.txn.actor).toEqual(ben);
    expect((r.txn.commands[0]!.args as { source: unknown }).source).toEqual({ providers: ["digikey", "mouser", "nexar"], fetchedAt: T0, url: lm358dk.offers[0]!.url });
    expect(describeTxn(r.txn, e.state)).toEqual([expect.stringMatching(/^U1 uses LM358DR \(MPN, Manufacturer, Datasheet, Digi-Key_PN, Mouser_PN, LCSC\) from Digi-Key, Mouser, Octopart, fetched 2026-11-18 12:00 UTC$/)]);
    e.undo(ben);
    expect(e.state.sheets["r.kicad_sch"]!.symbols[0]!.fields.MPN).toBeUndefined();
    expect(usePartCommand(project(), "u1", { ...merged, offers: [] , datasheet: undefined, manufacturer: "" } as PartResult)).toMatchObject({ args: { fields: { MPN: "LM358DR" } } });
    expect(() => usePartCommand(project(), "nope", merged)).toThrow(/isn't in the design/);
    expect(() => e.dispatch(ben, { type: "symbol.usePart", args: { uuid: "u1", fields: { Value: "x" }, source: { providers: ["digikey"], fetchedAt: T0 } } } as never)).toThrow(/doesn't set Value/);
  });
});

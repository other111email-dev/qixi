/**
 * Making library cells from what's at hand (batch 10 item 6, D0231): a part found at a
 * distributor (a `parts.search` result), a KiCad symbol and footprint, a pin list, or a part
 * already placed on a sheet ("save R4 as a cell"). The host (`libraries.addPart`,
 * packages/server/src/part-libraries.ts) looks the pieces up and saves the cell with
 * `libraries.putCell`, so a person in the Library view and an agent with `add_library_cell`
 * make the same cell through the same method (hard rule 3).
 *
 * Portable (D0019).
 */
import { type CellDatasheetFile, type CellParameter, type CellSourcing, type LibraryCellInput, type PartKind, SOURCING_FIELDS, withPackages } from "./library.ts";
import type { LibSymbol, Project, SymbolInstance } from "./model.ts";
import { kindOf, type SearchKind } from "./part-kind.ts";
import { jlcOf, type PartResult } from "./parts.ts";
import type { Provenance } from "./provenance.ts";

/** A search kind (part-kind.ts, D0209) as a library kind, where there is one. */
const FROM_SEARCH: Partial<Record<SearchKind, PartKind>> = {
  resistor: "resistor", capacitor: "capacitor", inductor: "inductor", diode: "diode", led: "led", connector: "connector",
  switch: "switch", fuse: "fuse", crystal: "crystal", power: "power", ic: "ic",
};
export const partKindOfSearch = (k: SearchKind | undefined): PartKind | undefined => (k ? FROM_SEARCH[k] : undefined);

/** A library kind for a symbol (and its words): op amps and comparators by their KiCad library, else part-kind.ts's guess, else "ic". */
export function guessPartKind(p: { libId?: string; reference?: string; text?: string }): PartKind {
  const lib = (p.libId ?? "").split(":")[0] ?? "";
  if (/^Amplifier_Operational/i.test(lib) || /\bop[- ]?amp\b/i.test(p.text ?? "")) return "opamp";
  if (/^Comparator/i.test(lib)) return "comparator";
  return partKindOfSearch(kindOf(p)) ?? "ic";
}

/** A cell name from an MPN or a name: letters, digits, `.`, `_`, `-` (cell files and KiCad names keep it). */
export const cellNameFrom = (s: string) => s.trim().replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80);

/** Sourcing from a distributor result: manufacturer, MPN, LCSC / JLC numbers, each distributor's part number. */
export function sourcingOfPart(r: Pick<PartResult, "mpn" | "manufacturer" | "offers">): CellSourcing {
  const distributors: Record<string, string> = {};
  for (const o of r.offers) if (o.sku && (o.via === "digikey" || o.via === "mouser" || o.via === "lcsc" || o.via === "jlc" || o.via === "nexar")) distributors[o.via === "jlc" ? "lcsc" : o.via === "nexar" ? o.distributor.toLowerCase().replace(/[^a-z0-9]+/g, "") : o.via] ??= o.sku;
  const lcsc = r.offers.find((o) => (o.via === "lcsc" || o.via === "jlc" || /^lcsc$/i.test(o.distributor)) && o.sku && /^C\d+$/i.test(o.sku))?.sku;
  const jlc = jlcOf(r as PartResult)?.library;
  return {
    ...(r.manufacturer ? { manufacturer: r.manufacturer } : {}),
    mpn: r.mpn,
    alternates: [],
    distributors,
    ...(lcsc ? { lcsc: lcsc.toUpperCase() } : {}),
    ...(jlc ? { jlc } : {}),
  };
}

export interface CellSources {
  /** Cell name (default: the MPN, else the symbol's name). */
  name?: string;
  kind?: PartKind;
  description?: string;
  keywords?: string[];
  /** The symbol, already read (a KiCad library symbol, a placed part's, a generated box). */
  symbol: LibSymbol;
  /** KiCad library nickname its exported libId gets (default: the library's name). */
  kicadLib: string;
  /** Footprint (KiCad id) and the package name it goes under (default: the part's package, else "default"). */
  footprint?: string;
  package?: string;
  /** A distributor result: sourcing, description, datasheet, package. */
  part?: Pick<PartResult, "mpn" | "manufacturer" | "description" | "datasheet" | "package" | "offers">;
  /** Sourcing given directly (merged over the part's). */
  sourcing?: Partial<CellSourcing>;
  datasheet?: string;
  /** The workspace's copy of its datasheet PDF (D0387; G41, D0409: kept when the maker's link expires, as JLC's does). */
  datasheetFile?: CellDatasheetFile;
  /** Value written on the schematic (default: the MPN, else the symbol's Value). */
  value?: string;
  /** Sim.* fields (a placed part's model) and a subcircuit's text. */
  model?: { fields: Record<string, string>; subckt?: string };
  provenance: Provenance;
}

/** The cell (before its schema's defaults) for what was found: real-part cells have a fixed Value. */
export function cellFromSources(s: CellSources): LibraryCellInput {
  const sourcing: CellSourcing | undefined = s.part || s.sourcing
    ? { alternates: [], distributors: {}, ...(s.part ? sourcingOfPart(s.part) : {}), ...(s.sourcing ?? {}) } as CellSourcing
    : undefined;
  const symName = s.symbol.libId.split(":").pop() ?? "Part";
  const name = cellNameFrom(s.name ?? sourcing?.mpn ?? symName);
  if (!name) throw new Error("Give the cell a name (letters, digits, . _ -)");
  const value = s.value ?? sourcing?.mpn ?? s.symbol.fields["Value"] ?? name;
  const pkgName = s.footprint ? cellNameFrom(s.package ?? s.part?.package ?? "default") || "default" : undefined;
  const kind = s.kind ?? guessPartKind({ libId: s.symbol.libId, reference: s.symbol.fields["Reference"] ?? "", text: `${s.description ?? ""} ${s.part?.description ?? ""}` });
  const description = s.description ?? s.part?.description ?? s.symbol.fields["Description"] ?? `${value}`;
  const datasheet = s.datasheet ?? s.part?.datasheet ?? (s.symbol.fields["Datasheet"] && s.symbol.fields["Datasheet"] !== "~" ? s.symbol.fields["Datasheet"] : undefined);
  const parameters: Record<string, CellParameter> = { value: { default: value, fixed: true, field: "Value", description: "Value on the schematic" } };
  const symbol: LibSymbol = {
    ...s.symbol,
    libId: `${s.kicadLib}:${name}`,
    fields: { ...s.symbol.fields, Value: value, ...(s.footprint ? { Footprint: s.footprint } : {}), ...(datasheet ? { Datasheet: datasheet } : {}), Description: description },
  };
  const words = [kind, sourcing?.mpn, sourcing?.manufacturer, s.part?.package].filter((w): w is string => !!w).map((w) => w.toLowerCase());
  return withPackages({
    name, kind, description, keywords: [...new Set([...(s.keywords ?? []), ...words])], symbol, parameters,
    ...(datasheet ? { source: { kind: "datasheet" as const, ref: datasheet } } : {}),
    ...(s.model && (Object.keys(s.model.fields).length || s.model.subckt) ? { model: { fields: s.model.fields, ...(s.model.subckt ? { subckt: s.model.subckt } : {}) } } : {}),
    ...(datasheet ? { datasheet } : {}),
    ...(s.datasheetFile ? { datasheetFile: s.datasheetFile } : {}),
    ...(sourcing ? { sourcing } : {}),
    provenance: s.provenance,
  }, pkgName ? { [pkgName]: { footprint: s.footprint! } } : {}, pkgName);
}

/** What a placed part gives a cell: its symbol, footprint, value, sourcing fields and Sim.* model. */
export function placedPartSources(project: Project, part: string): { sym: SymbolInstance; lib: LibSymbol; reference: string; footprint?: string; package?: string; value?: string; datasheet?: string; sourcing: Partial<CellSourcing>; model: { fields: Record<string, string> } } {
  for (const sheet of Object.values(project.sheets)) {
    for (const s of sheet.symbols) {
      const reference = s.annotations[0]?.reference ?? s.fields["Reference"] ?? "";
      if (s.uuid !== part && reference !== part && s.fields["Reference"] !== part) continue;
      const lib = sheet.libSymbols[s.libId];
      if (!lib) throw new Error(`${reference || part}: its library symbol ${s.libId} is missing`);
      const f = s.fields;
      const sourcing: Partial<CellSourcing> = {
        ...(f[SOURCING_FIELDS.manufacturer] ? { manufacturer: f[SOURCING_FIELDS.manufacturer] } : {}),
        ...(f[SOURCING_FIELDS.mpn] ? { mpn: f[SOURCING_FIELDS.mpn] } : {}),
        ...(f[SOURCING_FIELDS.lcsc] ? { lcsc: f[SOURCING_FIELDS.lcsc] } : {}),
      };
      const model = { fields: Object.fromEntries(Object.entries(f).filter(([k]) => /^Sim\./.test(k))) };
      return {
        sym: s, lib, reference,
        ...(f["Footprint"] ? { footprint: f["Footprint"] } : {}),
        ...(project.libraries?.bindings[s.uuid]?.package ? { package: project.libraries.bindings[s.uuid]!.package! } : {}),
        ...(f["Value"] ? { value: f["Value"] } : {}),
        ...(f["Datasheet"] && f["Datasheet"] !== "~" ? { datasheet: f["Datasheet"] } : {}),
        sourcing, model,
      };
    }
  }
  throw new Error(`No part ${part} in the open design`);
}

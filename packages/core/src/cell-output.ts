/**
 * A cell's output for a set of inputs (D0347 points 4 and 14, Zhinü D0376): which value each input has
 * (given over default), whether they are a point of the domain (cell-domain.ts), and where each view comes
 * from for them: **stored** (drawn by hand, the footprint stored per package) or **generated** (a built-in
 * generator, D0369). The library view's inputs → output → card reads this; the server runs the generators.
 *
 * Generated footprints: a cell's `views.footprint.generator` names the IPC-7351B generator
 * (`zhinu.ipc7351b`); its inputs for a package are the package drawing's dimensions, given in the
 * generator's settings per package (`settings.packages[<pkg>].dims`, with an optional `layout` there or in
 * `settings.layout`: `{ family: "chip" }` for a size the generator doesn't know by name, D0386) or, with `settings.dims: "eia-chip"`,
 * from the EIA chip sizes below (the generic R, C, L). A package with neither stays stored.
 *
 * Portable (D0019).
 */
import { checkDomain, type DomainCheck } from "./cell-domain.ts";
import { type CellTableRow, type LibraryCell, PACKAGE_PARAM, cellDefaultPackage, cellPackages } from "./library.ts";
import type { LandInput, PackageDim } from "./land-pattern.ts";
import { type PointDatum, cellData, cellMpn } from "./cell-family.ts";

/**
 * EIA chip sizes as a package drawing: L (length), W (width), T (terminal length) in mm, min / nom / max.
 * FITTED: typical thick film chip resistor tolerances (Yageo RC_L, UNI-ROYAL 0603WAF datasheets, as the agent
 * remembered them). Checked on 2026-11-28 against YAGEO RC_L Table 1 (product specification V.14, Nov. 14, 2025,
 * p. 4; bottom terminal I2 as T; batch 18 item 9, D0386): 0402 the same; 0603 T 0.10–0.40 there (0.2–0.5 here);
 * 0805 T 0.15–0.55 (0.25–0.75 here); 1206 L 3.00–3.20 (3.05–3.35 here). Left as they are (the generic R, C, L
 * are a preview for any maker); a family gives its own datasheet's dims in its generator settings. Capacitors and inductors of the same size are close
 * enough for a preview; a family with its own datasheet gives its own dims in the generator settings.
 */
export const EIA_CHIP_DIMS: Record<string, PackageDim[]> = {
  "0402": [{ symbol: "L", min: 0.95, nom: 1.0, max: 1.05 }, { symbol: "W", min: 0.45, nom: 0.5, max: 0.55 }, { symbol: "T", min: 0.15, max: 0.35 }],
  "0603": [{ symbol: "L", min: 1.5, nom: 1.6, max: 1.7 }, { symbol: "W", min: 0.7, nom: 0.8, max: 0.9 }, { symbol: "T", min: 0.2, max: 0.5 }],
  "0805": [{ symbol: "L", min: 1.9, nom: 2.0, max: 2.1 }, { symbol: "W", min: 1.1, nom: 1.25, max: 1.4 }, { symbol: "T", min: 0.25, max: 0.75 }],
  "1206": [{ symbol: "L", min: 3.05, nom: 3.2, max: 3.35 }, { symbol: "W", min: 1.45, nom: 1.6, max: 1.75 }, { symbol: "T", min: 0.25, max: 0.75 }],
};

/** The input values as they'd be placed: each parameter's given value over its default; `package` too. */
export function cellInputs(cell: Pick<LibraryCell, "parameters" | "views">, given: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, def] of Object.entries(cell.parameters)) {
    const v = given[k] ?? (k === PACKAGE_PARAM ? cellDefaultPackage(cell as LibraryCell) : def.default);
    if (v !== undefined) out[k] = v;
  }
  if (given[PACKAGE_PARAM] !== undefined) out[PACKAGE_PARAM] = given[PACKAGE_PARAM]!;
  else if (out[PACKAGE_PARAM] === undefined) {
    const p = cellDefaultPackage(cell as LibraryCell) ?? Object.keys(cellPackages(cell))[0];
    if (p) out[PACKAGE_PARAM] = p;
  }
  return out;
}

/** The IPC generator's inputs for a package of a cell, when its footprint view is generated for it. */
export function footprintLandInput(cell: Pick<LibraryCell, "name" | "views">, pkg: string | undefined): LandInput | undefined {
  const g = cell.views.footprint?.generator;
  if (!g || g.id !== "zhinu.ipc7351b" || !pkg) return undefined;
  const s = (g.settings ?? {}) as { dims?: string; layout?: LandInput["layout"]; packages?: Record<string, { dims?: PackageDim[]; package?: string; density?: LandInput["density"]; layout?: LandInput["layout"] }> };
  const own = s.packages?.[pkg];
  const dims = own?.dims ?? (s.dims === "eia-chip" ? EIA_CHIP_DIMS[pkg] : undefined);
  if (!dims) return undefined;
  // A layout in the settings (v3, D0386; lesson 6): for package names the generator can't place by name.
  const layout = own?.layout ?? s.layout;
  return { package: own?.package ?? pkg, dims, name: `${cell.name}_${pkg}`, ...(own?.density ? { density: own.density } : {}), ...(layout ? { layout } : {}) };
}

export type ViewSource = "generated" | "stored" | "none";

/** Where a cell's footprint comes from for a package: generated (and by what) or stored. */
export function footprintSource(cell: LibraryCell, pkg: string | undefined): { source: ViewSource; generator?: string; stored?: string } {
  const stored = pkg ? cellPackages(cell)[pkg]?.footprint : undefined;
  const g = cell.views.footprint?.generator;
  if (g && footprintLandInput(cell, pkg)) return { source: "generated", generator: `${g.id} v${g.version}`, ...(stored ? { stored } : {}) };
  return stored ? { source: "stored", stored } : { source: "none" };
}

/** Where the symbol comes from: the cell's own (stored), or a generator that makes it from the inputs. */
export function symbolSource(cell: LibraryCell): { source: ViewSource; generator?: string } {
  const g = cell.views.symbol?.generator;
  return g ? { source: "generated", generator: `${g.id} v${g.version}` } : { source: "stored" };
}

export interface CellPoint {
  inputs: Record<string, string>;
  check: DomainCheck;
  /** The table row these inputs pick (with its identity: MPN, maker, LCSC), when one does. */
  row?: CellTableRow;
  /** The MPN for the point from the cell's template (v3, D0386), or why there is none; absent without a template. */
  mpn?: { mpn?: string; why?: string };
  /** The data that holds for the point (v3, D0386): rated power, working voltage, … */
  data?: PointDatum[];
}

/** The inputs (given over defaults), whether they are a point of the domain, and the row they pick. */
export function cellPoint(cell: LibraryCell, given: Record<string, string> = {}): CellPoint {
  const inputs = cellInputs(cell, given);
  const check = checkDomain(cell, inputs);
  const pkg = inputs[PACKAGE_PARAM];
  if (pkg !== undefined && !cell.parameters[PACKAGE_PARAM] && Object.keys(cellPackages(cell)).length && !cellPackages(cell)[pkg]) check.problems.unshift(`package must be one of ${Object.keys(cellPackages(cell)).join(", ")} (not ${pkg})`), (check.ok = false);
  const row = check.row !== undefined ? cell.table?.rows[check.row] : undefined;
  // No MPN for a point that isn't one (the template would happily spell RC0402FR-0747ML).
  const mpn = cell.mpn ? (check.ok ? cellMpn(cell, inputs) : { why: "not a point of the family" }) : undefined;
  const data = cell.data ? cellData(cell, inputs) : undefined;
  return { inputs, check, ...(row ? { row } : {}), ...(mpn ? { mpn } : {}), ...(data?.length ? { data } : {}) };
}

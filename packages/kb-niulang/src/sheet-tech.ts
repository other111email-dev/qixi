/**
 * A sheet metal part's technology from the knowledge base (Qixi Q0010, Niulang D0225): `technologies/<id>/technology.json`
 * (the folder layout, Q0010), else the older single file `technologies/<id>.tech.json`, else the one Niulang ships with
 * that id. A knowledge base's copy wins over the shipped one (as Zhinü's technologies do, D0449).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { baseFlangeRadius, dfmWords, readSheetMetalTechnology, sheetDfmInput, sheetMetalDfm, SHIPPED_SHEET_METAL, type SheetMetalTechnology, type SheetModel } from "@niulang/core";

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** The technology by id, with where it came from; undefined when there is none such. Throws when the file is there but wrong. */
export function loadSheetTechnology(root: string | undefined, id: string): { technology: SheetMetalTechnology; from: string } | undefined {
  if (!SAFE_ID.test(id)) throw new Error(`"${id}" isn't a technology id (letters, digits, ".", "_", "-")`);
  if (root) {
    for (const rel of [`technologies/${id}/technology.json`, `technologies/${id}.tech.json`]) {
      const p = join(root, rel);
      if (existsSync(p)) return { technology: readSheetMetalTechnology(readFileSync(p, "utf8"), rel), from: rel };
    }
  }
  const shipped = SHIPPED_SHEET_METAL.find((t) => t.id === id);
  return shipped ? { technology: shipped, from: "shipped with Niulang" } : undefined;
}

/** The technology for a build: undefined (with why) when it can't be read, so the part still builds on the default radius. */
export function sheetTechnologyOrWhy(root: string | undefined, id: string | undefined): { technology?: SheetMetalTechnology; why?: string } {
  if (!id) return {};
  try {
    const t = loadSheetTechnology(root, id);
    return t ? { technology: t.technology } : { why: `technology ${id} not found (technologies/${id}/ or shipped)` };
  } catch (e) {
    return { why: (e as Error).message };
  }
}

/**
 * A base flange's technology in words (Niulang D0225), for its line in the body's tree: where its radius came from,
 * the K-factor's word, and the DFM findings on the sheet's own description (Qixi Q0010's first check).
 */
export function baseFlangeTechText(root: string | undefined, f: { radius?: number | undefined; thickness: number; technology?: string | undefined; material?: string | undefined }, sheet: SheetModel | undefined): string {
  if (!f.technology) return "";
  const t = sheetTechnologyOrWhy(root, f.technology);
  if (!t.technology) return ` [technology: ${t.why}]`;
  const r = baseFlangeRadius(f, t.technology);
  const findings = sheet ? sheetMetalDfm(t.technology, sheetDfmInput(sheet)) : [];
  return ` [${t.technology.id}: R${r.radius} ${r.radiusFrom === "technology" ? `from ${r.radiusWhy}` : `(${r.radiusWhy})`}${r.kFactorWhy ? `; ${r.kFactorWhy}` : ""}; DFM: ${findings.length ? findings.map(dfmWords).join("; ") : "no findings (holes cut later are checked on the flat pattern, niulang_sheet_flat)"}]`;
}

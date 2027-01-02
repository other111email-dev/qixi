/** A table tab's title, apart from the table viewer's code (which loads when a table opens: batch 41 p2, F20). */
import { TABLE_SOURCES } from "@zhinu/core";
import { fileIdOf, isDesignBom, nameOf, type OpenTab } from "../workbench/tabs.ts";

/** A tab's (and the window's) title. */
export function tableTitleOf(r: OpenTab): string {
  if (r.title) return r.title;
  switch (r.table) {
    case "search":
      return r.part ? `Parts: ${r.part}` : "Parts";
    case "datasheet-pins":
      return `${r.mpn} pins`;
    case "datasheet-chars":
      return `${r.mpn} characteristics`;
    case "readings":
      return r.query ? `Readings: ${r.query}` : "Lab readings";
    case "bom":
      return r.cell ? `BOM & configs: ${r.cell}` : TABLE_SOURCES.bom;
    case undefined:
      return isDesignBom(fileIdOf(r)) ? "BOM & configs" : nameOf(r) || "Table";
    default:
      return TABLE_SOURCES[r.table];
  }
}


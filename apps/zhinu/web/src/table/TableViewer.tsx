/**
 * The table viewer (D0141): every table opens as a tab of one window, the
 * same way files do (D0139): each table is a dock panel "table:<key>" and a new
 * one joins the table window ("within" its group, App.tsx showTab); opening a
 * table that's already open brings its tab forward; a tab drags out, or "Own
 * window" moves it beside, for two tables side by side. Which source draws a
 * tab comes from the request (`table`, or a file); sources are in ./sources/.
 */
import { TABLE_SOURCES } from "@zhinu/core";
import { useZhinu } from "../context.tsx";
import { fileIdOf, isDesignBom, nameOf, type OpenTab } from "../workbench/tabs.ts";
import { DataSource } from "./sources/data.tsx";
import { DatasheetSource } from "./sources/datasheet.tsx";
import { BomConfigsSource } from "./sources/bom-configs.tsx";
import { DesignTableSource } from "./sources/design.tsx";
import { DistributorsSource } from "./sources/distributors.tsx";
import { FmeaSource } from "./sources/fmea.tsx";
import { NetlistSource } from "./sources/netlist.tsx";
import { OpSource } from "./sources/op.tsx";
import { ReadingsSource } from "./sources/readings.tsx";
import "./table.css";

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
    case undefined:
      return isDesignBom(fileIdOf(r)) ? "BOM & configs" : nameOf(r) || "Table";
    default:
      return TABLE_SOURCES[r.table];
  }
}

// The Netlist window (D0517) is core: its connector grouping across the system needs the system add-on, and asks for it there.
const ADDON: Partial<Record<NonNullable<OpenTab["table"]>, string>> = { fmea: "faults", readings: "lab" };

function Source({ req }: { req: OpenTab }) {
  const z = useZhinu();
  const need = req.table && ADDON[req.table];
  if (need && z.features && !z.has(need)) return <div className="wb-message tv-off">This table comes from an add-on that's off in this knowledge base ({need}). Turn it on in Settings → Add-ons.</div>;
  switch (req.table) {
    case "search":
      return <DistributorsSource {...req} />;
    // One Netlist window (batch 35 n2, D0517): "interconnect" opens it grouped by connector, across the system.
    case "nets":
    case "interconnect":
      return <NetlistSource req={req} />;
    case "fmea":
      return <FmeaSource />;
    case "readings":
      return <ReadingsSource {...req} />;
    case "datasheet-pins":
    case "datasheet-chars":
      return <DatasheetSource {...req} />;
    case "op":
      return <OpSource {...req} />;
    case "data":
      return <DataSource {...req} />;
    // The BOM is the BOM & configs window (Qixi Q0022): the design's BOM file (exports/bom.csv) opens it too.
    case "bom":
      return <BomConfigsSource />;
    default:
      if (!req.table && isDesignBom(fileIdOf(req))) return <BomConfigsSource />;
      return <DesignTableSource {...req} />;
  }
}

/** One table tab of the viewer window: the source the request names. Tabs, dragging out and "Own window" are the dock's (App.tsx). */
export function TableViewer({ req }: { req: OpenTab }) {
  return (
    <div className="table-viewer" data-table={req.table ?? "file"}>
      <Source req={req} />
    </div>
  );
}

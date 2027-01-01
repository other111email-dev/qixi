/**
 * Design tables as table sources (D0088, D0141): the BOM (KiCad's grouping),
 * every part's fields, or a CSV file. "Editing a table edits the design": a
 * cell edit in the BOM or parts table becomes symbol.setField commands in one
 * dispatch (one command API, D0004), so it's one undo step with provenance.
 * CSV files are read-only; exports/bom.csv opens as the live BOM.
 *
 * Under the BOM and Parts tables, the selected row's part views (batch 13 item 1, D0300): the same strip
 * as the library view's (PartViews.tsx), read-only, with a divider to drag and a Hide chip, both
 * remembered per person (prefs.partViews). Not for CSV files.
 */
import { useCellRows } from "../../cell-rows.ts";
import { applyRow, bomTable, checksLine, csvTable, datasheetTarget, type DataTable, partsTable, tableEditCommands } from "@zhinu/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { useZhinu } from "../../context.tsx";
import { can } from "../../role.ts";
import { lostWords } from "@qixi/workbench";
import { fileIdOf, isDesignBom, type OpenTab, openDatasheet, readText } from "../../workbench/tabs.ts";
import { type PlacedPart, PlacedPartViews, placedPart } from "../../PartViews.tsx";
import { TableView, toast } from "../TableView.tsx";
import { undoRedo } from "../../undo-note.ts";
import { cellLoaded } from "../../live.ts";

const DEFAULT_HEIGHT = 280;

/** The part views under a design table: a divider (drag; Hide / Show) and the selected row's strip. */
export function PartViewsPane({ parts }: { parts: PlacedPart[] | undefined }) {
  const z = useZhinu();
  const pv = z.prefs.partViews ?? {};
  const [drag, setDrag] = useState<number>();
  const start = useRef<{ y: number; h: number }>(undefined);
  const height = drag ?? pv.height ?? DEFAULT_HEIGHT;
  const down = (e: React.PointerEvent) => {
    if (pv.hidden || (e.target as HTMLElement).closest("button")) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    start.current = { y: e.clientY, h: height };
  };
  const move = (e: React.PointerEvent) => start.current && setDrag(Math.max(120, Math.min(1200, start.current.h - (e.clientY - start.current.y))));
  const up = () => {
    if (!start.current) return;
    start.current = undefined;
    if (drag !== undefined) z.setPrefs({ partViews: { ...pv, height: Math.round(drag) } });
    setDrag(undefined);
  };
  return (
    <>
      <div className={`split-handle${pv.hidden ? " off" : ""}`} role="separator" aria-orientation="horizontal" aria-label="Part views divider" aria-valuenow={Math.round(height)} title={pv.hidden ? undefined : "Drag to change the height of the part views"} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <span className="muted">Part views</span>
        <button className={`chip${pv.hidden ? "" : " on"}`} aria-pressed={!pv.hidden} onClick={() => z.setPrefs({ partViews: { ...pv, hidden: !pv.hidden } })} title="Show or hide the selected row's symbol, footprint and info card (remembered for you)">{pv.hidden ? "Show" : "Hide"}</button>
      </div>
      {!pv.hidden && (
        <div className="part-views-pane" style={{ height }} aria-label="Part views">
          {parts?.length ? <PlacedPartViews parts={parts} /> : <div className="libview-bottom libview-bottom-empty"><div className="muted libview-empty">Pick a row to see its symbol, footprint and info card here.</div></div>}
        </div>
      )}
    </>
  );
}

export function DesignTableSource(p: OpenTab) {
  const z = useZhinu();
  const client = z.src.client;
  const fileId = fileIdOf(p);
  const designKind = p.table === "bom" || p.table === "parts" ? p.table : isDesignBom(fileId) ? "bom" : undefined;
  const [kind, setKind] = useState<"bom" | "parts" | undefined>(designKind);
  useEffect(() => setKind(designKind), [designKind]);
  const [csv, setCsv] = useState<DataTable>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (kind || !fileId) return;
    setError(undefined);
    readText(client, fileId).then((t) => setCsv({ ...csvTable(t), title: fileId.split(/[/:]/).pop() }), (e: Error) => setError(e.message));
  }, [fileId, kind, client]);
  // A configurable cell (Qixi Q0007): the BOM of the row its cell pill shows, unfitted parts left out.
  const cellTable = useCellRows(client, cellLoaded(z.src) ? z.src.designId : "");
  const table = useMemo<(DataTable & { checks?: string[] }) | undefined>(() => {
    if (kind === "bom") {
      if (!z.project) return undefined;
      if (!cellTable.table) return bomTable(z.project);
      const r = applyRow(z.project, cellTable.table, cellTable.row), t = bomTable(r.project, { excludeDnp: true, configs: r.partConfigs });
      return { ...t, checks: r.checks, title: `BOM · ${cellTable.row}` };
    }
    return kind === "parts" ? (z.project ? partsTable(z.project) : undefined) : csv;
  }, [kind, z.project, csv, cellTable.table, cellTable.row]);
  const [picked, setPicked] = useState<string>();
  const parts = useMemo(() => {
    const row = picked ? table?.rows.find((r) => r.id === picked) : undefined;
    return row?.parts?.flatMap((x) => placedPart(z.project, x.uuid) ?? []);
  }, [picked, table, z.project]);
  const editable = !!table && (table.kind === "bom" || table.kind === "parts") && !!client && can(client, "edit_design");

  if (error) return <div className="wb-message error" role="alert">Couldn't open the table: {error}</div>;
  if (!table) return <div className="wb-message">{kind ? "Open a design first." : "Loading…"}</div>;
  const design = table.kind === "bom" || table.kind === "parts";
  const view = (
    <TableView
      table={table}
      prefsKey={table.kind}
      exportName={table.kind === "csv" ? (table.title ?? "table").replace(/\.\w+$/, "") : `${z.project?.name ?? "design"} ${table.kind === "bom" ? "BOM" : "parts"}`}
      canEdit={editable}
      onEdit={(r, c, value) => {
        let commands;
        try {
          commands = tableEditCommands(table, r.id, c.key, value);
        } catch (e) {
          return toast((e as Error).message);
        }
        if (!commands.length || !client) return;
        const who = r.parts?.map((x) => x.ref).join(", ") ?? r.id;
        void client.call("dispatch", { commands: commands as never, why: `table edit: ${who} ${c.key} = ${value}` }).then(() => toast(`${who}: ${c.key} = ${value || "(empty)"}. Undo puts it back.`), (e: Error) => value.trim() ? lostWords(value, `${who} ${c.key}: ${e.message}`) : toast(e.message));
      }}
      cell={(r, c) => {
        const v = r.cells[c.key] ?? "";
        const t = c.key === "Datasheet" ? datasheetTarget(v) : undefined;
        return t ? <button className="link" onClick={() => openDatasheet({ ...t, part: r.id })} title="Open the datasheet">{v}</button> : undefined;
      }}
      note={table.checks?.length ? <span title={table.checks.join("\n")}>{checksLine(table.checks, 1)}</span> : editable ? "Double-click a cell to change the design." : table.kind === "csv" ? "Read-only: a file, not the design." : "Read-only for your role."}
      bar={
        <>
          {kind && (
            <>
              <span className="wb-sep" />
              <button className={`chip${kind === "bom" ? " on" : ""}`} aria-pressed={kind === "bom"} onClick={() => setKind("bom")} title="Bill of materials: one row per value and footprint, like KiCad's">BOM</button>
              <button className={`chip${kind === "parts" ? " on" : ""}`} aria-pressed={kind === "parts"} onClick={() => setKind("parts")} title="One row per part, every field">Parts</button>
            </>
          )}
          {editable && <button className="mini" onClick={() => void undoRedo(client!, "undo")} title="Undo your last change to the cell (Ctrl+Z in the schematic)">Undo</button>}
        </>
      }
      onSelect={(ids) => setPicked(ids[ids.length - 1])}
    />
  );
  if (!design) return view;
  return (
    <div className="part-split">
      <div className="part-split-table">{view}</div>
      <PartViewsPane parts={parts} />
    </div>
  );
}

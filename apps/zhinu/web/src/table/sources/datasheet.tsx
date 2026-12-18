/**
 * A datasheet reading's pin and characteristics tables as table sources
 * (D0135, D0141). Beside the PDF (DatasheetPane) selecting a row shows where
 * it is on the page; as a tab of the table viewer, Show opens the PDF there.
 * Every cell edits the reading (datasheet.edit: who, when, was and now are
 * logged; agents' edits are labelled ai); ✓ marks a row checked (people only).
 */
import { type DatasheetDoc, type DatasheetOp, datasheetCharsTable, datasheetEditOps, datasheetPinsTable, type DsRef, type TableAction } from "@zhinu/core";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useZhinu } from "../../context.tsx";
import { type OpenTab, openTab } from "../../workbench/tabs.ts";
import { TableView, toast } from "../TableView.tsx";

type Which = "datasheet-pins" | "datasheet-chars";
const SHOW: TableAction = { id: "show", label: "Show", title: "Open the PDF where this row is" };

export function DatasheetTableView({ doc, which, edit, show, embedded }: { doc: DatasheetDoc; which: Which; edit(ops: DatasheetOp[]): void; show?(ref: DsRef): void; embedded?: boolean }) {
  const base = useMemo(() => (which === "datasheet-pins" ? datasheetPinsTable(doc) : datasheetCharsTable(doc)), [doc, which]);
  const refs = useMemo(() => new Map([...doc.pins, ...doc.characteristics].map((r) => [r.id, r.ref])), [doc]);
  const pdf = doc.source.file ? { file: doc.source.file } : doc.source.url ? { url: doc.source.url } : undefined;
  const table = useMemo(() => (embedded || !pdf ? base : { ...base, actions: [SHOW, ...(base.actions ?? [])] }), [base, embedded, pdf]);
  return (
    <TableView
      table={table}
      embedded={embedded}
      label={which === "datasheet-pins" ? "Pins" : "Characteristics"}
      prefsKey={which}
      exportName={`${doc.part.mpn} ${which === "datasheet-pins" ? "pins" : "characteristics"}`}
      canEdit
      onEdit={(r, c, value) => {
        try {
          edit(datasheetEditOps(doc, which, r.id, c.key, value));
        } catch (e) {
          toast((e as Error).message);
        }
      }}
      onSelect={(ids) => {
        const ref = ids.length === 1 ? refs.get(ids[0]!) : undefined;
        if (ref && show) show(ref);
      }}
      canAct={(a, r) => (a.id === "show" && !refs.get(r.id) ? "Typed in by hand: not on a page" : true)}
      onAction={(a, r) => {
        if (a.id === "remove") return edit([{ op: which === "datasheet-pins" ? "removePin" : "removeChar", id: r.id }]);
        const ref = refs.get(r.id);
        if (a.id === "show" && ref && pdf) openTab({ tab: "pdf", ...pdf, page: ref.page, title: `${doc.part.mpn} datasheet` });
      }}
      note={embedded ? undefined : "Double-click a cell to fix it; ✓ when you checked a row against the datasheet."}
      bar={
        <>
          <button className="mini" onClick={() => edit([which === "datasheet-pins" ? { op: "addPin", row: { name: "NEW", numbers: {}, type: "", description: "" } } : { op: "addChar", row: { parameter: "New parameter", symbol: "", conditions: "", min: "", typ: "", max: "", unit: "" } }])}>Add row</button>
          {embedded && <button className="mini" onClick={() => openTab({ tab: "table", table: which, mpn: doc.part.mpn })} title="This table in the table viewer, as a tab of its own">Open in table</button>}
        </>
      }
    />
  );
}

/** The viewer's datasheet tab: the reading of `mpn`, kept current. */
export function DatasheetSource(p: OpenTab) {
  const z = useZhinu();
  const client = z.src.client;
  const [doc, setDoc] = useState<DatasheetDoc | null>();
  const [error, setError] = useState<string>();
  const mpn = p.mpn ?? "";
  const load = useCallback(() => {
    if (!client || !mpn) return;
    client.call("datasheet.get", { mpn }).then((r) => setDoc(r.datasheet ?? null), (e: Error) => setError(e.message));
  }, [client, mpn]);
  useEffect(load, [load]);
  useEffect(() => (client ? client.on("datasheets", (e) => (!e.mpn || e.mpn === mpn) && load()) : undefined), [client, mpn, load]);
  const edit = async (ops: DatasheetOp[]) => {
    if (!client) return;
    try {
      setDoc((await client.call("datasheet.edit", { mpn, ops })).datasheet);
    } catch (e) {
      toast((e as Error).message);
    }
  };
  if (!client) return <div className="wb-message">Datasheet readings need the Qixi server.</div>;
  if (error) return <div className="wb-message error" role="alert">{error}</div>;
  if (doc === undefined) return <div className="wb-message">Loading…</div>;
  if (!doc) return <div className="wb-message">No reading of {mpn} yet: open its datasheet (the PDF tab reads it).</div>;
  return <DatasheetTableView doc={doc} which={p.table === "datasheet-chars" ? "datasheet-chars" : "datasheet-pins"} edit={(ops) => void edit(ops)} />;
}

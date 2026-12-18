/** An agent's own table (open_tab "table" with rows; D0141): checked on the server, shown read-only. */
import { agentTable } from "@zhinu/core";
import { useMemo } from "react";
import type { OpenTab } from "../../workbench/tabs.ts";
import { TableView } from "../TableView.tsx";

export function DataSource(p: OpenTab) {
  const table = useMemo(() => (p.rows ? { ...agentTable(p.rows), ...(p.title && !p.rows.title ? { title: p.title } : {}) } : undefined), [p.rows, p.title]);
  if (!table) return <div className="wb-message">This table has no rows.</div>;
  return <TableView table={table} prefsKey={`data-${table.columns.map((c) => c.label).join("|").slice(0, 80)}`} note={p.by ? `From ${p.by}; read-only.` : "Read-only."} />;
}

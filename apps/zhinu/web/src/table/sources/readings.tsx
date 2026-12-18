/**
 * Lab readings as a table source (D0116, D0141): every reading recorded on a
 * unit's log or the bench's own (lab/readings.jsonl), newest first, from
 * lab.readings. Read-only (readings are a record of what was measured);
 * selecting a reading selects the net, pin or part it was taken on.
 */
import { type LabReading, readingsTable, refIndex } from "@zhinu/core";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useZhinu } from "../../context.tsx";
import type { OpenTab } from "../../workbench/tabs.ts";
import { TableView } from "../TableView.tsx";

export function ReadingsSource(p: OpenTab) {
  const z = useZhinu();
  const client = z.src.client;
  const [readings, setReadings] = useState<LabReading[]>();
  const [error, setError] = useState<string>();
  const serial = p.query;
  const load = useCallback(() => {
    if (!client) return;
    client.call("lab.readings", serial ? { serial } : {}).then((r) => (setReadings(r.readings), setError(undefined)), (e: Error) => setError(e.message));
  }, [client, serial]);
  useEffect(load, [load]);
  useEffect(() => {
    if (!client) return;
    const offs = [client.on("lab", load), client.on("units", load)];
    return () => offs.forEach((o) => o());
  }, [client, load]);
  const refs = useMemo(() => (z.project ? refIndex(z.project) : undefined), [z.project]);
  const table = useMemo(() => ({ ...readingsTable(readings ?? [], refs), ...(serial ? { title: `Lab readings: ${serial}` } : {}) }), [readings, refs, serial]);
  if (!client) return <div className="wb-message">Lab readings need the Qixi server.</div>;
  if (error) return <div className="wb-message error" role="alert">{error}</div>;
  if (!readings) return <div className="wb-message">Loading…</div>;
  return (
    <TableView
      table={table}
      prefsKey="readings"
      exportName={serial ? `${serial} readings` : "lab readings"}
      note="Read-only: what was measured, by whom, with which instrument."
      bar={<button className="mini" onClick={load} title="Read them again">Refresh</button>}
      empty={<div className="wb-message">No readings yet. Read a meter or type a reading in on the Lab bench (with a unit, it goes on the unit's log).</div>}
    />
  );
}

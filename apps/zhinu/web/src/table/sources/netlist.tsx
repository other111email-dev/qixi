/**
 * The Netlist window (batch 35 n2, D0517): one viewer over the netlist Zhinü generates, with pivots. Ben, 2026-12-12:
 * "realized that "Interconnect" window is just a pivot table of Netlist "Nets" window", "merging interconnect and
 * netlist, just call it netlist, and give netlist window ability to pivot".
 *  - **Group by:** Net (the old Nets table) · Connector / board · Part.
 *  - **Scope:** This cell · The system (one layer up, D0114), offered when the cell places boards or cables and the
 *    system add-on is on. Connector / board in The system is the old Interconnect table (interconnect.tsx).
 *  - Picking a row highlights its nets on the sheet (the viewer's anchors), as the Nets table did.
 *  - **Verification only on ported cells** (core `portedCell`): the Verified column, "k of n pins verified" and Next
 *    unverified, in whichever grouping. A cell drawn in Zhinü shows none; its stored checks are kept untouched.
 * `table: "interconnect"` (the line card's Interconnect rows, agents' open_tab, saved layouts) opens this window
 * grouped by connector, scope The system. Read only except the cable fields and checks the Interconnect part writes.
 */
import { connectorsTable, isSystem, NETLIST_GROUPS, NETLIST_SCOPES, type NetlistGroup, type NetlistScope, netsTable, partNetsTable, portedCell, type Progress, type RowState, type InterconnectTable, type SystemNetlist, systemNetsTable, systemPartsTable } from "@zhinu/core";
import { useEffect, useMemo, useState } from "react";
import { useZhinu } from "../../context.tsx";
import type { OpenTab } from "../../workbench/tabs.ts";
import { onNetlistFocus, takeNetlistFocus } from "../netlist-focus.ts";
import { TableView } from "../TableView.tsx";
import { InterconnectSource } from "./interconnect.tsx";

type Ic = { table: InterconnectTable; states: Record<string, RowState>; progress: Progress };

export function NetlistSource({ req }: { req: OpenTab }) {
  const z = useZhinu();
  const client = z.src.client;
  const asked = req.table === "interconnect";
  const [group, setGroup] = useState<NetlistGroup>(asked ? "connector" : "net");
  const [scope, setScope] = useState<NetlistScope>(asked ? "system" : "cell");
  // A new ask (the line card's Interconnect rows, an agent's open_tab "interconnect"): the connector grouping, system-wide.
  useEffect(() => {
    if (req.table === "interconnect") (setGroup("connector"), setScope("system"));
  }, [req]);
  const [next, setNext] = useState(0);
  // Right-click a net › Show in Netlist (batch 35 n4): grouped by net in this cell, its row selected.
  const [focus, setFocus] = useState<{ id: string; key: number }>();
  useEffect(() => {
    const take = () => {
      const f = takeNetlistFocus();
      if (f) (setGroup("net"), setScope("cell"), setFocus({ id: f.net, key: f.n }));
    };
    take();
    return onNetlistFocus(take);
  }, []);

  const system = !!z.project && z.has("system") && isSystem(z.project);
  const sc: NetlistScope = system ? scope : "cell";
  const ported = useMemo(() => portedCell(z.project), [z.project]);
  const verify = ported.ported && system;

  // The system netlist (Net / Part in The system) and the interconnect checks (progress in every grouping, ported only).
  const [sn, setSn] = useState<SystemNetlist>();
  const [ic, setIc] = useState<Ic>();
  const [error, setError] = useState<string>();
  const needSn = system && sc === "system" && group !== "connector";
  useEffect(() => {
    if (!client || !needSn) return;
    let live = true;
    const t = setTimeout(() => client.call("system.netlist", {}).then((r) => live && (setSn(r.netlist), setError(undefined)), (e: Error) => live && setError(e.message)), 200);
    return () => ((live = false), clearTimeout(t));
  }, [client, needSn, z.project]);
  useEffect(() => {
    if (!client || !verify) return setIc(undefined);
    let live = true;
    const t = setTimeout(() => client.call("interconnect.get", {}).then((r) => live && setIc(r), () => undefined), 250);
    return () => ((live = false), clearTimeout(t));
  }, [client, verify, z.project]);

  const pivot = (
    <>
      <span className="muted">Group by</span>
      {NETLIST_GROUPS.map((g) => (
        <button key={g.id} type="button" className={`chip${group === g.id ? " on" : ""}`} aria-pressed={group === g.id} data-testid={`netlist-group-${g.id}`} onClick={() => setGroup(g.id)} title={g.title}>{g.label}</button>
      ))}
      <span className="wb-sep" />
      <span className="muted">Scope</span>
      {NETLIST_SCOPES.filter((s) => s.id === "cell" || system).map((s) => (
        <button key={s.id} type="button" className={`chip${sc === s.id ? " on" : ""}`} aria-pressed={sc === s.id} data-testid={`netlist-scope-${s.id}`} onClick={() => setScope(s.id)} title={s.title}>{s.label}</button>
      ))}
      {verify && <span className="badge" data-testid="netlist-ported" title={`Verification shows because this cell is ported: ${ported.why.join("; ")}`}>Ported</span>}
    </>
  );

  const table = useMemo(() => {
    if (!z.project || !z.netlist) return undefined;
    if (sc === "cell") return group === "net" ? netsTable(z.netlist) : group === "part" ? partNetsTable(z.netlist) : connectorsTable(z.project, z.netlist);
    if (!sn) return undefined;
    return group === "net" ? systemNetsTable(sn, verify ? { verify: { ic: ic?.table, states: ic?.states ?? {} } } : {}) : systemPartsTable(sn);
  }, [z.project, z.netlist, sc, group, sn, verify, ic]);

  if (!z.project) return <div className="wb-message">Open a cell first.</div>;
  if (group === "connector" && sc === "system") return <InterconnectSource verify={verify} pivot={pivot} next={next} />;
  if (!table) return <div className="wb-message"><div className="wb-bar">{pivot}</div>{error ?? "Loading…"}</div>;
  const note = sc === "cell" ? "Read-only: the cell's nets as the schematic connects them (the same as KiCad's netlist)." : "Read-only: the system's nets, the boards' own nets joined through their connectors (D0114).";
  return (
    <TableView
      table={table}
      prefsKey={`netlist-${sc}-${group}`}
      exportName={`${z.project.name ?? "cell"} netlist${sc === "system" ? " system" : ""} by ${group}`}
      canEdit={false}
      {...(focus && sc === "cell" && group === "net" ? { focus } : {})}
      note={note}
      top={
        <div className="wb-bar">
          {pivot}
          {verify && ic && (
            <>
              <span className="wb-sep" />
              <span className="muted" role="status">{`${ic.progress.verified} of ${ic.progress.total} pins verified${ic.progress.disputed ? `, ${ic.progress.disputed} disputed` : ""}`}</span>
              <button type="button" className="mini" disabled={!ic.progress.total} onClick={() => (setGroup("connector"), setScope("system"), setNext((n) => n + 1))} title="The next pin row nobody has verified, in the connector grouping (N there)">Next unverified</button>
            </>
          )}
        </div>
      }
      above={error && <div className="wb-message error" role="alert">{error}</div>}
    />
  );
}

/**
 * The interconnect as a table source (D0126, D0141, D0154): one table per
 * board (connection: a cable's ref or "Mated", part number, description, this
 * board's header, target ref, target board, target header) and one per cable (its conductors against the headers at
 * each end); a connection's row opens its pin table below. Derived from the
 * system netlist; the only things written here are the cable's part number
 * and description (interconnect.setCable: the cable's block and its
 * knowledge-base entry) and people's row checks (interconnect.check, D0016).
 * Keys: J/K move, V verify, D dispute, N next unverified. Plain code, no AI.
 *
 * Since batch 35 n2 (D0517) this is the Netlist window grouped by Connector / board, scope The system: `pivot` is the
 * window's Group by / Scope chips, and `verify` is off for a cell drawn in Zhinü (no Verified column, no progress, no
 * Next unverified, no V / D keys); the checks stay stored and show again whenever the cell counts as ported.
 */
import { blockTitle, connectionsOf, type IcPin, interconnectBoardTable, interconnectCableTable, interconnectPinTable, pendingChanges, type RowState, singleCable } from "@zhinu/core";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { useZhinu } from "../../context.tsx";
import { can } from "../../role.ts";
import { download, TableView, toast } from "../TableView.tsx";
import { lostWords } from "@qixi/workbench";
import { type InterconnectFocus, matchConnection, onInterconnectFocus, takeInterconnectFocus } from "../interconnect-focus.ts";

type Data = { table: import("@zhinu/core").InterconnectTable; states: Record<string, RowState>; progress: import("@zhinu/core").Progress };
type View = { kind: "board" | "cable"; ref: string };

export function InterconnectSource({ verify = true, pivot, next }: { verify?: boolean; pivot?: ReactNode; /** Bumped by the Netlist window's Next unverified (another grouping): go to the next unverified row once loaded. */ next?: number } = {}) {
  const z = useZhinu();
  const client = z.src.client;
  const [data, setData] = useState<Data>();
  const [error, setError] = useState<string>();
  const [view, setView] = useState<View>();
  const [open, setOpen] = useState<string>(); // connection key → its pins below
  const [show, setShow] = useState<"all" | "unverified" | "disputed" | "mismatch">("all");
  const [sel, setSel] = useState<string>();
  const canEdit = !!client && can(client, "edit_design");
  const canVerify = !!client && can(client, "review_verify");
  /** A schematic line's ask (b14, D0513): the table shows only that connection, its pins open below, until "All connections". */
  const [only, setOnly] = useState<string>();
  const [ask, setAsk] = useState<InterconnectFocus>();
  useEffect(() => {
    const f = takeInterconnectFocus();
    if (f) setAsk(f);
    return onInterconnectFocus((x) => (takeInterconnectFocus(), setAsk(x)));
  }, []);
  const pending = useMemo(() => Object.values(z.project?.proposals ?? {}).reduce((n, p) => n + pendingChanges(p).length, 0), [z.project?.proposals]);

  const load = useCallback(() => {
    if (!client || !z.project) return;
    client.call("interconnect.get", {}).then((r) => (setData(r), setError(undefined)), (e: Error) => setError(e.message));
  }, [client, z.project]);
  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load, z.project]);

  const t = data?.table;
  const states = data?.states ?? {};
  const firstBoard = t?.boards.find((b) => connectionsOf(t, b.ref).length) ?? t?.boards[0];
  const cur: View | undefined = view && (view.kind === "board" ? t?.boards.some((b) => b.ref === view.ref) : t?.cables.some((c) => c.ref === view.ref)) ? view : firstBoard ? { kind: "board", ref: firstBoard.ref } : undefined;
  useEffect(() => {
    if (!ask || !t) return;
    setAsk(undefined);
    const c = matchConnection(t.connections, ask.ends);
    const text = ask.ends.map((e) => `${e.ref}.${e.pin}`).join(" ↔ ");
    if (!c) return void toast(`No interconnect rows for ${text} yet: the line's ends aren't linked board to board.`);
    setView({ kind: "board", ref: c.near.ref });
    setOnly(c.key);
    setOpen(c.key);
    setSel(c.pins[0]?.key);
  }, [ask, t]);
  const boardConns = useMemo(() => (t && cur?.kind === "board" ? connectionsOf(t, cur.ref) : []), [t, cur?.kind, cur?.ref]);
  const current = boardConns.find((c) => c.key === open);
  const stateOf = (p: IcPin) => states[p.key]?.level ?? "unverified";
  const wanted = (p: IcPin) => (show === "all" ? true : show === "mismatch" ? p.match === "different" || p.match === "unnamed" : !verify || stateOf(p) === show);

  const mainTable = useMemo(() => {
    if (!t || !cur) return undefined;
    if (cur.kind === "cable") {
      const ct = t.cableTables.find((c) => c.cable.ref === cur.ref);
      return ct ? interconnectCableTable(ct) : undefined;
    }
    const tb = interconnectBoardTable(t, boardConns, states, cur.ref, { verify });
    return only && boardConns.some((c) => c.key === only) ? { ...tb, rows: tb.rows.filter((r) => r.id === only) } : tb;
  }, [t, cur?.kind, cur?.ref, boardConns, states, only, verify]); // eslint-disable-line react-hooks/exhaustive-deps
  const pinTable = useMemo(() => {
    if (!current) return undefined;
    const tb = interconnectPinTable(current, states, { verify });
    return { ...tb, rows: tb.rows.filter((r) => wanted(current.pins.find((p) => p.key === r.id)!)) };
  }, [current, states, show, verify]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = (commands: unknown) => client?.call("dispatch", { commands: commands as never }).catch((e: Error) => toast(e.message));
  const pinOf = (key: string) => t?.connections.flatMap((c) => c.pins).find((p) => p.key === key);
  const check = (p: IcPin, level: "verified" | "disputed") => {
    const note = level === "disputed" ? (window.prompt(`Why is ${p.nearNet || p.nearPin} → ${p.farNet || p.farPin} wrong?`) ?? undefined) : undefined;
    if (level === "disputed" && note === undefined) return;
    void run({ type: "interconnect.check", args: { key: p.key, hash: p.hash, level, ...(note ? { note } : {}) } });
  };
  const nextUnverified = (after?: string) => {
    const list = t?.connections.flatMap((c) => c.pins.map((p) => ({ c, p }))) ?? [];
    const start = after ? list.findIndex((r) => r.p.key === after) + 1 : 0;
    const hit = [...list.slice(start), ...list.slice(0, start)].find((r) => stateOf(r.p) === "unverified");
    if (!hit) return toast("Every pin row is verified or disputed.");
    setView({ kind: "board", ref: hit.c.near.ref });
    setOpen(hit.c.key);
    setSel(hit.p.key);
  };
  // The Netlist window's Next unverified, pressed in another grouping: once the table is here.
  const [nextDone, setNextDone] = useState(0);
  useEffect(() => {
    if (!verify || !next || next === nextDone || !t) return;
    setNextDone(next);
    nextUnverified(sel);
  }, [next, t, verify]); // eslint-disable-line react-hooks/exhaustive-deps
  // Quick review: V verify, D dispute, N next unverified (J/K move: the viewer's).
  const onKey = (e: React.KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !verify) return false;
    if (e.key === "n") return nextUnverified(sel), true;
    if (e.key !== "v" && e.key !== "d") return false;
    const p = sel ? pinOf(sel) : undefined;
    if (!p) return false;
    if (e.key === "v" && !canVerify) return toast("Verifying is for people with the right to review."), true;
    check(p, e.key === "v" ? "verified" : "disputed");
    if (e.key === "v" && pinTable) {
      const i = pinTable.rows.findIndex((r) => r.id === sel);
      setSel(pinTable.rows[i + 1]?.id ?? sel);
    }
    return true;
  };

  const exportCsv = async () => {
    if (!client) return;
    const { csv } = await client.call("interconnect.csv", {});
    download(`${z.project?.name ?? "system"}-interconnect.csv`, csv);
  };

  if (!client) return <div className="wb-message">{pivot && <div className="wb-bar">{pivot}</div>}The connector table needs the Qixi server.</div>;
  if (!z.project) return <div className="wb-message">Open a cell first.</div>;
  if (!mainTable) return <div className="wb-message">{pivot && <div className="wb-bar">{pivot}</div>}{error ?? (t ? "No boards on this sheet." : "Loading…")}</div>;

  return (
    <TableView
      table={mainTable}
      prefsKey={`interconnect-${cur!.kind}`}
      className="interconnect"
      heading
      label={mainTable.title}
      link={false}
      selected={open ? [open] : []}
      onSelect={(ids) => {
        if (cur?.kind !== "board") return;
        setOpen(ids[0]);
        setSel(boardConns.find((c) => c.key === ids[0])?.pins[0]?.key);
      }}
      onKeyDown={(e) => onKey(e)}
      canEdit={canEdit}
      canEditCell={(r) => !!(t && cur?.kind === "board" && singleCable(t, boardConns.find((c) => c.key === r.id)!))}
      onEdit={(r, c, value) => {
        const cable = t && singleCable(t, boardConns.find((x) => x.key === r.id)!);
        if (!cable || !client) return;
        void client.call("interconnect.setCable", { uuid: cable.uuid, [c.key === "Part number" ? "partNumber" : "description"]: value }).then((x) => toast(x.node ? `Saved; knowledge entry ${x.node}` : "Saved on the cable"), (e: Error) => (value.trim() ? lostWords(value, `${c.key}: ${e.message}`) : toast(e.message)));
      }}
      onExport={() => void exportCsv()}
      top={
        <div className="wb-bar">
          {pivot}
          {pivot && <span className="wb-sep" />}
          {only && boardConns.some((c) => c.key === only) && <button className="chip on" aria-pressed onClick={() => setOnly(undefined)} title="Showing the connection asked for from the schematic: click to show every connection">This connection only ×</button>}
          {t?.boards.map((b) => <button key={b.ref} className={`chip${cur?.kind === "board" && cur.ref === b.ref ? " on" : ""}`} onClick={() => (setView({ kind: "board", ref: b.ref }), setOpen(undefined), setOnly(undefined))} title={`Table of ${b.ref}'s headers`}>{blockTitle(b.ref, b.name)}</button>)}
          {!!t?.cables.length && <span className="muted">Cables:</span>}
          {t?.cables.map((c) => <button key={c.ref} className={`chip${cur?.kind === "cable" && cur.ref === c.ref ? " on" : ""}`} onClick={() => (setView({ kind: "cable", ref: c.ref }), setOpen(undefined), setOnly(undefined))} title={`Pin table of cable ${c.ref}`}>{c.ref}{c.partNumber ? ` ${c.partNumber}` : ""}</button>)}
          <span className="wb-sep" />
          <select value={show} onChange={(e) => setShow(e.target.value as typeof show)} aria-label="Show pin rows">
            <option value="all">All pins</option>{verify && <><option value="unverified">Unverified</option><option value="disputed">Disputed</option></>}<option value="mismatch">Names differ</option>
          </select>
          {verify && <span className="muted" role="status">{data ? `${data.progress.verified} of ${data.progress.total} pins verified${data.progress.disputed ? `, ${data.progress.disputed} disputed` : ""}` : ""}</span>}
          {verify && <button className="mini" onClick={() => nextUnverified(sel)} disabled={!data?.progress.total} title="Open the next pin row nobody has verified (N)">Next unverified</button>}
        </div>
      }
      above={
        <>
          {error && <div className="wb-message error" role="alert">{error}</div>}
          {pending > 0 && <div className="wb-message" role="status">{pending} pending change{pending === 1 ? "" : "s"} from agents {pending === 1 ? "isn't" : "aren't"} in the cell yet; this table shows the cell as it is. Keep them in Review to see them here.</div>}
          {t && !t.connections.length && pending === 0 && <div className="wb-message">No board is connected to another one here. Place boards and cables as parts (Add part → Cells in this knowledge base) and link their connectors.</div>}
        </>
      }
      empty={cur?.kind === "board" ? <p className="muted">{cur.ref} isn't connected to another board yet.</p> : undefined}
      below={current && pinTable && (
        <>
          <h4 className="ic-group">{blockTitle(current.near.ref, current.near.board)} {current.near.connector} → {blockTitle(current.far.ref, current.far.board)} {current.far.connector} ({current.via.length ? current.via.join(" + ") : "mated"}) <button className="mini" onClick={() => setOpen(undefined)}>Close</button></h4>
          <TableView
            embedded
            table={pinTable}
            label="Pins"
            prefsKey="interconnect-pins"
            className="pin-table"
            selected={sel ? [sel] : []}
            onSelect={(ids) => setSel(ids[0])}
            onKeyDown={(e) => onKey(e)}
            canAct={(a) => (a.id === "verify" && !canVerify ? "Verifying is for people with the right to review" : true)}
            onAction={(a, r) => { const p = pinOf(r.id); if (p && verify) check(p, a.id === "verify" ? "verified" : "disputed"); }}
            exportName={`${current.near.ref} ${current.near.connector} pins`}
          />
          <p className="muted">{verify ? "Keys: J/K move, V verify, D dispute, N next unverified." : "Keys: J/K move."}</p>
        </>
      )}
    />
  );
}

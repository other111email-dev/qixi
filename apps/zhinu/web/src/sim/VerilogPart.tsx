/**
 * A part's Verilog on its card (D0527): the module, its ports on the part's pins to check and correct, what is wrong with
 * file and line, and the person's yes, which is for the files shown here. Changing any of them asks again.
 */
import { clockTime } from "@qixi/workbench";
import type { Methods, SimPartVerilog, VerilogProblem } from "@zhinu/core";
import { isOwner } from "@qixi/workbench";
import { useState } from "react";
import { useZhinu } from "../context.tsx";
import { can } from "../role.ts";

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));
type SetVerilog = (p: Omit<Methods["sim.verilog.set"]["params"], "symbol">) => Promise<unknown>;

export function VerilogPart({ symbol, info, v: given, set, choose }: { symbol: string; info: string; v: SimPartVerilog; set: SetVerilog; choose: () => void }) {
  const client = useZhinu().src.client!;
  const [approved, setApproved] = useState(given.approved);
  const [check, setCheck] = useState<{ ok: boolean; problems: VerilogProblem[] } | "running">();
  const v = { ...given, approved };
  const owner = isOwner(client);
  const canEdit = owner && can(client, "edit_design");
  const say = (e: Error) => toast(e.message);
  const allow = (remove: boolean) =>
    client.call("sim.verilog.approve", { symbol, hash: v.hash!, ...(remove ? { remove } : {}) }).then((r) => (setApproved(r.verilog?.approved), toast(remove ? `${v.file} won't run until you allow it again.` : `${v.file} may run on this computer.`)), say);
  const compile = () => {
    setCheck("running");
    client.call("sim.verilog.check", { symbol }).then(setCheck, (e: Error) => (setCheck(undefined), say(e)));
  };
  const lineOf = (p: VerilogProblem) => (p.file && p.line ? v.sources?.find((s) => s.name === p.file)?.text.split("\n")[p.line - 1]?.trim() : undefined);
  return (
    <div className="sim-verilog" role="group" aria-label={`Verilog of ${info}`}>
      <p>
        <b>Verilog</b>: <span className="mono">{v.file}</span>
        {v.modules && v.modules.length > 1 ? (
          <>
            {", module "}
            <select className="field-input" value={v.module ?? ""} disabled={!canEdit} aria-label={`Module of ${info}`} onChange={(e) => void set({ file: v.file!, module: e.target.value })}>
              {!v.module && <option value="">Choose…</option>}
              {v.modules.map((m) => <option key={m}>{m}</option>)}
            </select>
          </>
        ) : v.module ? <>, module <span className="mono">{v.module}</span></> : null}
      </p>
      {v.error && <p className="sim-error" role="alert">{v.error}</p>}
      {v.ports && v.ports.length > 0 && (
        <>
          <table className="sim-table" aria-label={`Ports of ${info}`}>
            <thead><tr><th>Port</th><th>Pin</th><th>Matched</th></tr></thead>
            <tbody>
              {v.ports.map((p) => (
                <tr key={p.label}>
                  <td><span className="mono">{p.label}</span> <span className="muted">{p.dir}</span></td>
                  <td>
                    <select className="field-input" value={p.pin ?? "-"} disabled={!canEdit} aria-label={`Pin for port ${p.label}`} onChange={(e) => void set({ pins: { [p.label]: e.target.value } })}>
                      <option value="-">no pin</option>
                      {(v.pins ?? []).map((x) => <option key={x.number} value={x.number}>{x.number}{x.name && x.name !== "~" ? ` ${x.name}` : ""}</option>)}
                    </select>
                  </td>
                  <td>{p.how === "by hand" && canEdit ? <button className="mini" title={`Match ${p.label} by name again`} onClick={() => void set({ pins: { [p.label]: "" } })}>by hand ×</button> : p.how ? `by ${p.how}`.replace("by active low", "active low") : <span className="sim-warn">no pin of that name</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted">Check that each port is on the right pin.</p>
        </>
      )}
      {!v.tool.available && <p className="sim-missing" role="note">{v.tool.why}</p>}
      {v.sources && (
        <details open={!v.approved}>
          <summary>{v.sources.length > 1 ? `Its ${v.sources.length} files` : "Its text"}</summary>
          {v.sources.map((s) => (
            <div key={s.name}>
              {v.sources!.length > 1 && <p className="mono">{s.name}</p>}
              <pre className="sim-netlist" tabIndex={0} aria-label={`Text of ${s.name}`}>{s.text}</pre>
            </div>
          ))}
        </details>
      )}
      {v.hash && (v.approved
        ? <p className="muted">{v.approved.by} allowed it to run on this computer, {clockTime(v.approved.at)}.</p>
        : (
          <p role="note">
            Verilog is a program, and it runs on this computer. {owner ? "Read it before you allow it; if any of its files changes, Zhinü asks again." : "Only the server admin can allow it."}
            {v.tool.available && !v.tool.contained ? " On this computer the simulation isn't fenced off from your files: Zhinü refuses Verilog that opens files, and that is all that stops it." : ""}
          </p>
        ))}
      {check && check !== "running" && (check.ok && !check.problems.length ? <p className="sim-ok" role="status">It compiles.</p> : (
        <ul className="sim-lines" role={check.ok ? "status" : "alert"} aria-label={`Problems in ${v.file}`}>
          {check.ok && <li>It compiles, with warnings:</li>}
          {check.problems.map((p, i) => <li key={i} className={p.warning ? "sim-warn" : "sim-error"}>{p.file ? <b>{p.file}, line {p.line}: </b> : null}{p.text}{lineOf(p) ? <><br /><span className="mono muted">{lineOf(p)}</span></> : null}</li>)}
        </ul>
      ))}
      {canEdit && (
        <div className="rv-actions">
          {v.hash && !v.approved && <button className="primary" onClick={() => void allow(false)}>Allow it to run</button>}
          {v.hash && <button className="mini" disabled={check === "running" || !v.tool.available} onClick={compile}>{check === "running" ? "Checking…" : "Check"}</button>}
          <button className="mini" onClick={choose}>Replace…</button>
          {v.approved && <button className="mini" onClick={() => void allow(true)}>Don't allow</button>}
          <button className="mini" onClick={() => void set({ remove: true })}>Remove</button>
        </div>
      )}
      <details>
        <summary>What the Verilog simulation leaves out</summary>
        <ul className="sim-lines">{v.limits.map((l) => <li key={l}>{l}</li>)}</ul>
      </details>
    </div>
  );
}

/**
 * The model library (D0122): models per part number, their datasheet checks and the last validation report. Moved out
 * of the old Simulate panel when the Simulation window replaced its form (batch 31 f12, D0504); shown under the Data View.
 */
import { clockTime } from "@qixi/workbench";
import { formatSi, type SimModelInfo, type SimStatus, type SimValidation, validationSummary } from "@zhinu/core";
import { useState } from "react";
import type { useZhinu } from "../context.tsx";

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));

/** The model library (D0122): models per part number, their datasheet checks and the last validation report. */
export function ModelLibrary({ models, canEdit, human, openvaf, client }: { models: SimModelInfo[]; canEdit: boolean; human: boolean; openvaf: SimStatus["openvaf"]; client: NonNullable<ReturnType<typeof useZhinu>["src"]["client"]> }) {
  const [busy, setBusy] = useState<string>();
  if (!models.length && !openvaf) return null;
  const act = async (id: string, f: () => Promise<unknown>, done: string) => {
    setBusy(id);
    try {
      await f();
      toast(done);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  };
  return (
    <section aria-label="Model library">
      <h3>Model library <span className="muted">({models.length})</span></h3>
      <p className="muted">Models written for part numbers, kept in the knowledge base and reused by every design. A model is used only after its datasheet checks pass, and stays unverified until a person verifies it.{openvaf && !openvaf.available ? " OpenVAF isn't installed, so Verilog-A models can't run (subcircuit and behavioural models can)." : ""}</p>
      {models.map((m) => {
        const d = m.doc;
        const fitted = d.numbers.filter((n) => n.from === "FITTED");
        const by = (d.provenance?.["model"] as string | undefined) ?? (d.provenance?.["by"] as string | undefined);
        return (
          <div key={d.id} className="rv sim-model" aria-label={`Model ${d.part.mpn}`}>
            <div className="rv-head">
              <span className="rv-kind">{d.part.mpn}</span>
              <span>{d.form}</span>
              {d.entry && <span className="muted" title={`Model entry ${d.entry} of the cell ${d.cell ?? "?"} (views/models/${d.entry}/, Qixi Q0020)`}>{d.entry} · {d.cell}{d.level ? ` · ${d.level}` : ""}{d.link ? ` · link to ${d.link.cell}:${d.link.entry}` : ""}</span>}
              <span className={`sim-badge ${m.usable ? "ok" : m.doc.validation && !m.checksPass ? "bad" : ""}`}>{m.status}</span>
            </div>
            <div className="muted">{d.method}{d.limits ? ` Ignores: ${d.limits}` : ""}</div>
            <div className="muted">{d.datasheet ? <>Datasheet: {d.datasheet.source}{d.datasheet.revision ? ` (rev ${d.datasheet.revision})` : ""} · </> : null}written by {by ?? "?"}{d.provenance?.["origin"] === "ai" ? " (AI)" : ""} · {m.file}</div>
            {fitted.length > 0 && <p className="sim-warn">FITTED, not from the datasheet: {fitted.map((n) => `${n.name} = ${n.value}${n.unit ?? ""}`).join(", ")}</p>}
            {d.validation ? <ValidationReport v={d.validation} current={m.checksPass || !d.validation.pass} /> : <p className="muted">{d.checks.length ? "Not validated yet." : "No checks yet: it won't be used until it has some and they pass."}</p>}
            {canEdit && (
              <div className="rv-actions">
                <button className="mini" disabled={busy === d.id || !d.checks.length} onClick={() => void act(d.id, () => client.call("sim.model.validate", { id: d.id }), `${d.part.mpn}: checks run.`)}>{busy === d.id ? "Running…" : "Run checks"}</button>
                {m.checksPass && <button className="mini" onClick={() => void act(d.id, () => client.call("sim.model.default", { id: d.id, on: !d.default }), d.default ? "Not the default any more." : "Now the default.")}>{d.default ? "Stop using" : "Use as default"}</button>}
                {human && m.checksPass && m.verification !== "verified" && <button className="mini" onClick={() => void act(d.id, () => client.call("sim.model.review", { id: d.id, level: "verified" }), `${d.part.mpn} verified by you.`)}>I checked it: verify</button>}
                {m.verification === "verified" && <span className="sim-ok">verified by {d.review?.by}</span>}
              </div>
            )}
            <details>
              <summary>Model text</summary>
              <pre className="sim-netlist">{m.text}</pre>
            </details>
          </div>
        );
      })}
    </section>
  );
}

function ValidationReport({ v, current }: { v: SimValidation; current: boolean }) {
  return (
    <div className="sim-report" aria-label="Validation report">
      <div className={v.pass ? "sim-ok" : "sim-error"}>{validationSummary(v)}{current ? "" : " (for an older version of the model)"}</div>
      <table className="sim-table">
        <thead>
          <tr><th>Check</th><th>At</th><th>Datasheet</th><th>Model</th><th>Error</th><th></th></tr>
        </thead>
        <tbody>
          {v.checks.flatMap((c) => [
            ...c.points.map((p, i) => (
              <tr key={`${c.id}-${i}`} className={p.pass ? "" : "sim-bad"} title={p.where}>
                <th>{i === 0 ? `${c.id}: ${c.quantity}` : ""}</th>
                <td>{p.x !== undefined ? formatSi(p.x, "") : ""}</td>
                <td>{p.bound === "max" ? "≤ " : p.bound === "min" ? "≥ " : ""}{formatSi(p.expect, c.unit ?? "")}{p.from === "FITTED" ? " (FITTED)" : ""}</td>
                <td>{p.got === null ? "—" : formatSi(p.got, c.unit ?? "")}</td>
                <td>{p.relError !== null ? `${(p.relError * 100).toFixed(2)} %` : p.error !== null ? formatSi(p.error, c.unit ?? "") : ""}</td>
                <td>{p.pass ? "✓" : "✗"}</td>
              </tr>
            )),
            ...(c.error ? [<tr key={`${c.id}-err`}><td colSpan={6} className="sim-error">{c.error}</td></tr>] : []),
          ])}
        </tbody>
      </table>
      <div className="muted">{v.simulator} · {clockTime(v.at)} · {v.by}</div>
    </div>
  );
}

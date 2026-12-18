/**
 * A part's simulation model on its info card (D0124; the Inspector until D0137): where it comes from
 * (a stand-in, a library model, KiCad's Sim fields, inferred from the value),
 * the exact SPICE it contributes to circuit.cir, its parameters (editable,
 * through commands) and what else it could use. Plain code, no AI (D0009).
 */
import { type CommandCall, LIBRARY_MODEL_FIELD, type SimPartInfo } from "@zhinu/core";
import { useEffect, useState } from "react";
import { useZhinu } from "../context.tsx";
import { can } from "../role.ts";

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));

const SOURCE: Record<SimPartInfo["source"], string> = {
  "stand-in": "Stand-in model",
  library: "Library model",
  fields: "KiCad simulation fields (Sim.*)",
  inferred: "Inferred from its value (as KiCad does)",
  none: "No model: left out of simulations",
  inert: "No electrical role: left out",
  disabled: "Left out (Sim.Enable is off)",
};

export function SimPartModel({ symbol }: { symbol: string }) {
  const z = useZhinu();
  const client = z.src.client;
  const [info, setInfo] = useState<SimPartInfo>();
  const [error, setError] = useState<string>();
  const sym = z.project && Object.values(z.project.sheets).flatMap((d) => d.symbols).find((s) => s.uuid === symbol);
  const key = JSON.stringify(sym?.fields ?? {});
  useEffect(() => {
    if (!client) return;
    let live = true;
    client.call("sim.part", { symbol }).then((r) => live && (setInfo(r), setError(undefined)), (e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [client, symbol, key]);
  if (!client || error || !info || !sym) return null;
  const canEdit = can(client, "edit_design");
  const dispatch = (c: CommandCall | CommandCall[], done: string) => client.call("dispatch", { commands: c as never }).then(() => toast(done), (e: Error) => toast(e.message));
  const hasStandIn = !!info.standIn;
  const pick = (v: string) => {
    if (!v) return;
    const cmds: CommandCall[] = [];
    const clearLib = sym.fields[LIBRARY_MODEL_FIELD] ? [{ type: "symbol.setField", args: { uuid: symbol, name: LIBRARY_MODEL_FIELD, value: "" } } as CommandCall] : [];
    const enable = sym.fields["Sim.Enable"] && /^[nf0]/i.test(sym.fields["Sim.Enable"]) ? [{ type: "symbol.setField", args: { uuid: symbol, name: "Sim.Enable", value: "" } } as CommandCall] : [];
    if (v.startsWith("standin:")) cmds.push(...clearLib, ...enable, { type: "sim.model.set", args: { symbol, standIn: v.slice(8) } } as CommandCall);
    else if (v.startsWith("lib:")) cmds.push(...(hasStandIn ? [{ type: "sim.model.clear", args: { symbol } } as CommandCall] : []), ...enable, { type: "symbol.setField", args: { uuid: symbol, name: LIBRARY_MODEL_FIELD, value: v.slice(4) } } as CommandCall);
    else if (v === "out") cmds.push({ type: "symbol.setField", args: { uuid: symbol, name: "Sim.Enable", value: "0" } } as CommandCall);
    else if (v === "none") cmds.push(...(hasStandIn ? [{ type: "sim.model.clear", args: { symbol } } as CommandCall] : []), ...clearLib, ...enable);
    if (cmds.length) void dispatch(cmds, `${info.ref}: simulation model changed.`);
  };
  return (
    <section aria-label="Simulation model" className="sim-part">
      <h3>Simulation model</h3>
      <p>
        <b>{SOURCE[info.source]}</b>
        {info.standIn ? `: ${info.standIn.label}` : info.model && info.source !== "stand-in" ? `: ${info.model}` : ""}
        {info.standIn?.auto && <span className="sim-badge"> Zhinü's automatic choice, unverified</span>}
      </p>
      {info.standIn && <p className="muted">{info.standIn.description}{info.standIn.note && !info.standIn.auto ? ` · ${info.standIn.note}` : ""}</p>}
      {info.why && <p className="muted">{info.why}</p>}
      {info.standIn && info.standIn.params.length > 0 && (
        <div className="sim-fields">
          {info.standIn.params.map((p) => (
            <label key={p.name} title={p.description}>
              {p.name}
              <input
                className="field-input"
                key={`${p.name}=${p.value}`}
                defaultValue={p.value}
                aria-label={`${info.ref} ${p.name}`}
                disabled={!canEdit}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (!v || v === p.value) return;
                  const params = Object.fromEntries(info.standIn!.params.map((x) => [x.name, x.name === p.name ? v : x.value]));
                  void dispatch({ type: "sim.model.set", args: { symbol, standIn: info.standIn!.id, params, why: `${p.name} set by hand` } } as CommandCall, `${info.ref}: ${p.name} = ${v}`);
                }}
              />
              {p.unit ?? ""}
            </label>
          ))}
        </div>
      )}
      {Object.keys(info.simFields).length > 0 && <p className="muted">{Object.entries(info.simFields).map(([k, v]) => `${k} = ${v}`).join(" · ")}</p>}
      {(info.lines.length > 0 || info.defs.length > 0) && (
        <details open={info.source === "stand-in" || info.source === "library"}>
          <summary>SPICE it adds to circuit.cir</summary>
          <pre className="sim-netlist" aria-label={`SPICE of ${info.ref}`}>{[...info.lines, ...(info.defs.length ? ["", ...info.defs] : [])].join("\n")}</pre>
        </details>
      )}
      {canEdit && (
        <div className="rv-actions">
          <select value="" onChange={(e) => pick(e.target.value)} aria-label={`Model for ${info.ref}`}>
            <option value="">Use another model…</option>
            {info.options.library.length > 0 && (
              <optgroup label="Model library">
                {info.options.library.map((m) => <option key={m.id} value={`lib:${m.id}`} disabled={!m.usable && !m.picked}>{m.mpn}: {m.status}{m.picked ? " (picked)" : ""}</option>)}
              </optgroup>
            )}
            <optgroup label="Stand-ins">
              {info.options.standIns.map((s) => <option key={s.id} value={`standin:${s.id}`}>{s.label}{s.suggested ? "" : " (not suggested)"}{info.standIn?.id === s.id ? " (in use)" : ""}</option>)}
            </optgroup>
            <option value="out">Leave it out of simulations</option>
            {(hasStandIn || sym.fields[LIBRARY_MODEL_FIELD]) && <option value="none">Remove the stand-in / library choice</option>}
          </select>
        </div>
      )}
    </section>
  );
}

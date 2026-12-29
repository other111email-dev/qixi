/**
 * A part's simulation model on its info card (D0124; the Inspector until D0137): where it comes from
 * (a stand-in, a library model, KiCad's Sim fields, inferred from the value),
 * the exact SPICE it contributes to circuit.cir, its parameters (editable,
 * through commands) and what else it could use. Plain code, no AI (D0009).
 */
import { type CommandCall, HEX_MAX_BYTES, VERILOG_DIR, VERILOG_MAX_BYTES, LIBRARY_MODEL_FIELD, type Methods, type SimPartInfo, verilogMainOk } from "@zhinu/core";
import { useEffect, useRef, useState } from "react";
import { useZhinu } from "../context.tsx";
import { can } from "../role.ts";
import { isOwner } from "@qixi/workbench";
import { VerilogPart } from "./VerilogPart.tsx";
import "./sim.css";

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
  const hexFile = useRef<HTMLInputElement>(null);
  const vFile = useRef<HTMLInputElement>(null);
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
  // Firmware (D0526) and Verilog (D0527) win over a stand-in, which stays on the part for when they are removed: what runs is what is described.
  const program = info.verilog?.file ? "Verilog" : info.firmware?.file ? "firmware" : undefined;
  const standIn = program ? undefined : info.standIn;
  const fw = info.firmware;
  const setFirmware = (p: { file?: string; text?: string; remove?: boolean }) =>
    client.call("sim.firmware.set", { symbol, ...p, why: "Set on the part's card" }).then((r) => toast(r.firmware?.file ? `${r.ref} runs ${r.firmware.file} in simulations.` : `${r.ref} runs no firmware.`), (e: Error) => toast(e.message));
  const chooseFirmware = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > HEX_MAX_BYTES) return toast(`${f.name} is too big to be an ATmega328P's .hex file.`);
    // A name of the cell's own: plain letters, no spaces (the file's own name otherwise).
    const name = `${f.name.replace(/\.[^.]*$/, "").replace(/[^\w.+-]+/g, "-").replace(/^[^A-Za-z0-9]+/, "").slice(0, 70) || "firmware"}.hex`;
    await setFirmware({ file: name, text: await f.text() });
  };
  const vl = info.verilog;
  const setVerilog = (p: Omit<Methods["sim.verilog.set"]["params"], "symbol">) =>
    client.call("sim.verilog.set", { symbol, ...p, why: "Set on the part's card" }).then((r) => (setInfo((i) => i && { ...i, ...(r.verilog ? { verilog: r.verilog } : {}) }), toast(r.verilog?.file ? `${r.ref} is ${r.verilog.file} in simulations.` : `${r.ref} has no Verilog.`)), (e: Error) => toast(e.message));
  /** The chosen files: the first .v or .sv is the part's, the others are what it includes or reads. */
  const chooseVerilog = async (list: File[]) => {
    if (list.reduce((n, f) => n + f.size, 0) > VERILOG_MAX_BYTES) return toast("These files are over 1 MB together.");
    const files = await Promise.all(list.map(async (f) => ({ name: f.name, text: await f.text() })));
    const main = files.find((f) => verilogMainOk(f.name));
    if (main) {
      // One that is in the cell already with other text, perhaps changed here since: only with a yes, over what was read.
      const baseHashes: Record<string, string> = {};
      try {
        for (const f of files) {
          if (!vl?.files.includes(f.name)) continue;
          const is = await client.call("files.text", { root: "design", path: `sims/${VERILOG_DIR}/${f.name}` });
          if (is.text !== f.text) baseHashes[f.name] = is.hash;
        }
      } catch (e) {
        return toast((e as Error).message);
      }
      const names = Object.keys(baseHashes);
      if (names.length && !window.confirm(`${names.join(", ")} ${names.length === 1 ? "is" : "are"} in this cell already, with other text. Replace ${names.length === 1 ? "it" : "them"}?`)) return;
      await setVerilog({ file: main.name, text: main.text, also: files.filter((f) => f !== main), baseHashes, chosen: true });
    }
    else if (files.length) toast(`${files[0]!.name}: choose a .v or .sv file whose name has only letters, digits, "-", "_" and ".".`);
  };
  const pick = (v: string) => {
    if (!v) return;
    if (v === "verilog") return vFile.current?.click();
    if (v.startsWith("verilog:")) return void setVerilog({ file: v.slice(8) });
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
        <b>{vl?.file ? "Runs its Verilog" : info.source === "fields" && info.firmware?.file ? "Runs its firmware" : SOURCE[info.source]}</b>
        {vl?.file ? "" : standIn ? `: ${standIn.label}` : info.model && info.source !== "stand-in" ? `: ${info.model}` : ""}
        {standIn?.auto && <span className="sim-badge"> Zhinü's automatic choice, unverified</span>}
      </p>
      {fw && (
        <div className="sim-firmware" role="group" aria-label={`Firmware of ${info.ref}`}>
          <p><b>Firmware</b>: {fw.file ? <><span className="mono">{fw.file}</span>{fw.bytes ? <span className="muted"> · {fw.bytes} bytes</span> : null}</> : <span className="muted">none. Choose a compiled sketch (.hex) and a transient simulation runs it with the circuit.</span>}</p>
          {fw.error && <p className="sim-missing" role="alert">{fw.error}</p>}
          {canEdit && (
            <div className="rv-actions">
              <button className="mini" onClick={() => hexFile.current?.click()}>{fw.file ? "Replace .hex…" : "Choose .hex…"}</button>
              <input ref={hexFile} type="file" accept=".hex" hidden aria-label={`Firmware file for ${info.ref}`} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void chooseFirmware(f); }} />
              {fw.files.some((f) => f !== fw.file) && (
                <select className="field-input" value="" aria-label={`Firmware in this cell for ${info.ref}`} onChange={(e) => e.target.value && void setFirmware({ file: e.target.value })}>
                  <option value="">Use one in this cell…</option>
                  {fw.files.filter((f) => f !== fw.file).map((f) => <option key={f}>{f}</option>)}
                </select>
              )}
              {fw.file && <button className="mini" onClick={() => void setFirmware({ remove: true })}>Remove</button>}
            </div>
          )}
          <details>
            <summary>What the firmware simulation leaves out</summary>
            <ul className="sim-lines">{fw.limits.map((l) => <li key={l}>{l}</li>)}<li>{`At most ${fw.maxMs} ms in one simulation. It runs far slower than the real board; the result says how much.`}</li></ul>
          </details>
        </div>
      )}
      {vl?.file && <VerilogPart key={`${symbol}/${vl.hash ?? ""}/${vl.approved ? "yes" : ""}`} symbol={symbol} info={info.ref} v={vl} set={setVerilog} choose={() => vFile.current?.click()} />}
      <input ref={vFile} type="file" accept=".v,.sv,.vh,.svh,.hex,.mem" multiple hidden aria-label={`Verilog files for ${info.ref}`} onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; void chooseVerilog(f); }} />
      {standIn && <p className="muted">{standIn.description}{standIn.note && !standIn.auto ? ` · ${standIn.note}` : ""}</p>}
      {program && info.standIn && <p className="muted">{`Its stand-in, ${info.standIn.label}, isn't used while it has ${program}.`}</p>}
      {info.why && <p className="muted">{info.why}</p>}
      {standIn && standIn.params.length > 0 && (
        <div className="sim-fields">
          {standIn.params.map((p) => (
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
                  const params = Object.fromEntries(standIn.params.map((x) => [x.name, x.name === p.name ? v : x.value]));
                  void dispatch({ type: "sim.model.set", args: { symbol, standIn: standIn.id, params, why: `${p.name} set by hand` } } as CommandCall, `${info.ref}: ${p.name} = ${v}`);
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
          <select className="field-input" value="" onChange={(e) => pick(e.target.value)} aria-label={`Model for ${info.ref}`}>
            <option value="">Use another model…</option>
            {info.options.library.length > 0 && (
              <optgroup label="Model library">
                {info.options.library.map((m) => <option key={m.id} value={`lib:${m.id}`} disabled={!m.usable && !m.picked}>{m.mpn}: {m.status}{m.picked ? " (picked)" : ""}</option>)}
              </optgroup>
            )}
            <optgroup label="Stand-ins">
              {info.options.standIns.map((s) => <option key={s.id} value={`standin:${s.id}`}>{s.label}{s.suggested ? "" : " (not suggested)"}{standIn?.id === s.id ? " (in use)" : ""}</option>)}
            </optgroup>
            {isOwner(client) && (
              <optgroup label="Verilog">
                {vl?.files.filter((f) => f !== vl.file).map((f) => <option key={f} value={`verilog:${f}`}>{f}</option>)}
                <option value="verilog">A Verilog file…</option>
              </optgroup>
            )}
            <option value="out">Leave it out of simulations</option>
            {(hasStandIn || sym.fields[LIBRARY_MODEL_FIELD]) && <option value="none">Remove the stand-in / library choice</option>}
          </select>
        </div>
      )}
    </section>
  );
}

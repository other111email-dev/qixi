/**
 * One question for all of a cell's Verilog that may not run yet, asked at Run (D0527, batch 45): files that came with the
 * cell or that an agent wrote. The yes is for the text shown here; files the person chose themselves aren't asked about.
 */
import { isOwner } from "@qixi/workbench";
import { type Project, VERILOG_FIELD } from "@zhinu/core";
import { useState } from "react";
import type { useZhinu } from "../context.tsx";

type Client = NonNullable<ReturnType<typeof useZhinu>["src"]["client"]>;
export interface Unallowed { symbol: string; ref: string; hash: string; file: string; sources: { name: string; text: string }[]; contained: boolean }

/** The cell's Verilog nobody has allowed on this computer; the same files on several parts are asked about once. */
export async function unallowed(client: Client, project: Project): Promise<Unallowed[]> {
  const found = new Map<string, Unallowed>();
  for (const s of Object.values(project.sheets).flatMap((d) => d.symbols)) {
    if (!s.fields[VERILOG_FIELD]?.trim()) continue;
    const r = await client.call("sim.part", { symbol: s.uuid }), v = r.verilog;
    if (!v?.hash || v.approved || !v.tool.available) continue;
    const was = found.get(v.hash);
    if (was) was.ref += `, ${r.ref}`;
    else found.set(v.hash, { symbol: s.uuid, ref: r.ref, hash: v.hash, file: v.file!, sources: v.sources ?? [], contained: !!v.tool.contained });
  }
  return [...found.values()];
}

export function VerilogAsk({ client, list, done }: { client: Client; list: Unallowed[]; done: (run: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const owner = isOwner(client);
  const allow = async () => {
    setBusy(true);
    try {
      for (const u of list) await client.call("sim.verilog.approve", { symbol: u.symbol, hash: u.hash });
      done(true);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <div className="sim-verilog sim-verilog-ask" role="group" aria-label="Verilog to allow">
      <p role="note">
        <b>This cell has Verilog you haven't allowed yet.</b> It is a program and runs on this computer. Look at it first if it came with the cell or an agent wrote it.
        {owner ? "" : " Only the owner of this Qixi can allow it."}
        {list.every((u) => u.contained) ? "" : " On this computer the simulation isn't fenced off from your files: Zhinü refuses Verilog that opens files, and that is all that stops it."}
      </p>
      {list.map((u) => (
        <details key={u.hash}>
          <summary>{u.ref}: <span className="mono">{u.sources.map((s) => s.name).join(", ")}</span></summary>
          {u.sources.map((s) => <pre key={s.name} className="sim-netlist" tabIndex={0} aria-label={`Text of ${s.name}`}>{s.text}</pre>)}
        </details>
      ))}
      {error && <p className="sim-error" role="alert">{error}</p>}
      <div className="rv-actions">
        {owner && <button className="primary" disabled={busy} onClick={() => void allow()}>Allow and run</button>}
        <button className="mini" onClick={() => done(false)}>Cancel</button>
      </div>
    </div>
  );
}

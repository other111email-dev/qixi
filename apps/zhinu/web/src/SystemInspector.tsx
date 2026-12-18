/**
 * The system level in the Inspector (D0125). A system is an ordinary
 * schematic, so there is no panel for it: select a block and the Inspector
 * shows its board's actions (open it, update it) and what each pin reaches on
 * the other boards; select a net and it says where the net goes one layer up.
 * Plain code, no AI (D0009).
 */
import type { CableInfo, Subject, SystemRef, SystemNet } from "@zhinu/core";
import { useEffect, useState } from "react";
import { useZhinu } from "./context.tsx";
import { can } from "./role.ts";
import { openCell, showInSystem, useSystemView } from "./system-nav.ts";

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));

export function SystemInspector({ subject }: { subject: Subject }) {
  const z = useZhinu();
  const client = z.src.client;
  const sv = useSystemView(z.project, client, z.src.designId);
  const block = subject.type === "symbol" || subject.type === "pin" ? sv.blocks.find((b) => b.uuid === subject.id) : undefined;
  const net = subject.type === "net" ? subject.name.replace(/^\//, "") : undefined;
  const [up, setUp] = useState<{ chosen?: SystemRef; systems: SystemRef[]; nets: SystemNet[]; text: string }>();
  useEffect(() => {
    setUp(undefined);
    if (!client || !net || !z.project) return;
    let live = true;
    const t = setTimeout(() => void client.call("system.upstream", { what: net }).then((r) => live && setUp(r), () => undefined), 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [client, net, z.src.designId, z.project?.sheets]);

  const [cable, setCable] = useState<CableInfo>();
  useEffect(() => {
    setCable(undefined);
    if (!client || !block) return;
    let live = true;
    void client.call("interconnect.get", {}).then((r) => live && setCable(r.table.cables.find((c) => c.uuid === block.uuid)), () => undefined);
    return () => {
      live = false;
    };
  }, [client, block?.uuid, z.project?.sheets]);

  if (block) {
    const stale = sv.stale.get(block.uuid);
    const mine = (sv.sn?.nets ?? []).filter((n) => n.members.some((m) => m.path === block.ref));
    return (
      <section aria-label="Board">
        <h3>{block.ref} is {cable ? "a cable" : "a block"}: its own cell</h3>
        <p className="muted">{block.item}</p>
        <div className="rv-actions">
          <button className="mini" onClick={() => void openCell(z, block.uuid, sv.sn)} title={`Open ${block.ref}'s cell (Back returns here)`}>Open cell</button>
          {stale && can(client, "edit_design") && (
            <button
              className="mini"
              onClick={() => void client?.call("system.updateBlocks", { item: block.item }).then((r) => toast(r.updated.length ? `Updated ${r.updated.join(", ")}` : "Already up to date"), (e: Error) => toast(e.message))}
              title="Rebuild the part from its board's current connectors"
            >
              Update part
            </button>
          )}
        </div>
        {cable && (
          <div className="cable-fields" aria-label="Cable">
            <p className="muted">A cable: {cable.conductors} conductor{cable.conductors === 1 ? "" : "s"} in use.</p>
            {([["partNumber", "Cable_PartNumber", "Part number"], ["description", "Cable_Description", "Description"], ["type", "Cable_Type", "Type (ribbon, power, coax…)"], ["source", "Cable_Source", "purchased or in-house"], ["length", "Cable_Length", "Length"], ["gauge", "Cable_Gauge", "Gauge"]] as const).map(([k, field, label]) => (
              <label key={field} className="row">
                <span className="muted">{label}</span>
                <input
                  defaultValue={cable[k]}
                  key={`${cable.uuid}${field}${cable[k]}`}
                  disabled={!can(client, "edit_design")}
                  aria-label={label}
                  onBlur={(e) => e.target.value !== cable[k] && void ((k === "partNumber" || k === "description") ? client?.call("interconnect.setCable", { uuid: cable.uuid, [k]: e.target.value }) : client?.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: cable.uuid, name: field, value: e.target.value } } as never }))?.catch((er: Error) => toast(er.message))}
                />
              </label>
            ))}
          </div>
        )}
        {stale && <div className="ifact-flag ifact-stale"><span className="badge badge-stale">out of date</span> {stale}</div>}
        {mine.length > 0 && (
          <table className="nets" aria-label={`Other ends of ${block.ref}`}>
            <tbody>
              {mine.map((n) => {
                const here = n.members.filter((m) => m.path === block.ref).map((m) => m.net).join(", ");
                const others = n.members.filter((m) => m.path !== block.ref).map((m) => `${m.path || "this cell"}: ${m.net}`);
                return (
                  <tr key={n.name}>
                    <td><strong>{here}</strong></td>
                    <td>→ {others.length ? others.join("; ") : <span className="muted">nothing else</span>}</td>
                    <td className="via">{n.pins.map((p) => `${p.path}:${p.pin}`).join(", ")}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    );
  }
  if (net && up?.chosen && up.nets.length) {
    const sys = up.chosen;
    return (
      <section aria-label="Other end">
        <h3>Other end of {net}</h3>
        <p>{up.text}</p>
        {sys.id && (
          <div className="rv-actions">
            <button
              className="mini"
              onClick={() => {
                const names = new Set<string>(), blocks = new Set<string>();
                for (const n of up.nets) for (const m of n.members) (m.path === "" ? names.add(m.net) : blocks.add(m.path.split("/")[0]!));
                showInSystem(z, sys.id!, [...names], [...blocks], `${net} across boards`);
              }}
            >
              Show in {sys.name}
            </button>
          </div>
        )}
      </section>
    );
  }
  return null;
}

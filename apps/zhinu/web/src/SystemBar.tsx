/**
 * The strip above a schematic when the system level is in play (D0120):
 * where we are in the system (breadcrumb back to the block we came from),
 * blocks whose board changed (one click to update), and where the selected net
 * of a board goes one layer up. Plain code, no AI (D0009).
 */
import type { SystemRef, SystemNet } from "@zhinu/core";
import { useEffect, useState } from "react";
import { useZhinu } from "./context.tsx";
import { can } from "./role.ts";
import { ascendTo, nav, showInSystem, type SystemView, useNav } from "./system-nav.ts";

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));

interface Upstream {
  systems: SystemRef[];
  chosen?: SystemRef;
  nets: SystemNet[];
  text: string;
}

export function SystemBar({ sv, selectedNets }: { sv: SystemView; selectedNets: string[] }) {
  const z = useZhinu();
  const client = z.src.client;
  const { stack, focus } = useNav();
  const designId = z.src.designId;
  const [up, setUp] = useState<Upstream>();
  const [pick, setPick] = useState<string>();
  // Any other way of changing design (the design list, an agent) ends the trail.
  useEffect(() => {
    const top = nav.get().stack.at(-1);
    if (top && top.toId !== designId) nav.reset();
  }, [designId]);
  const net = selectedNets[0];
  useEffect(() => {
    setUp(undefined);
    if (!client || !net || !z.project) return;
    let live = true;
    const t = setTimeout(() => {
      client.call("system.upstream", { what: net.replace(/^\//, ""), ...(pick ? { system: pick } : {}) }).then((r) => live && setUp(r), () => undefined);
    }, 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [client, net, pick, designId, z.project?.sheets]);

  const trail = stack.at(-1)?.toId === designId ? stack : [];
  const canEdit = can(client, "edit_design");
  const staleList = [...sv.stale].flatMap(([uuid, why]) => {
    const b = sv.blocks.find((x) => x.uuid === uuid);
    return b ? [{ b, why }] : [];
  });
  const update = (item: string) => client?.call("system.updateBlocks", { item }).then((r) => toast(r.updated.length ? `Updated ${r.updated.join(", ")}` : "Already up to date"), (e: Error) => toast(e.message));
  const showUp = up && up.nets.length > 0 && up.chosen;
  const chooser = up && !up.chosen && up.systems.length > 1;
  // Collapsed / Expand all are gone (Qixi Q0028, batch 34 t1; Ben: "best to leave user to right click one by one"):
  // a part's right-click Show contacts / Collapse does one part; the agent's tool still does many when asked.
  if (!trail.length && !staleList.length && !showUp && !chooser && !focus?.label) return null;

  return (
    <div className="system-bar" aria-label="System navigation">
      {trail.length > 0 && (
        <nav className="crumbs system-crumbs" aria-label="System path">
          <button onClick={() => ascendTo(z, trail.length - 1)} title="Back to the system, with the part selected">← Back</button>
          {[trail[0]!.fromName, ...trail.map((f) => `${f.ref} ${f.toName}`)].map((name, i) => (
            <span key={i}>
              {i > 0 && " › "}
              <button className="link" onClick={() => ascendTo(z, i)} disabled={i === trail.length}>{name}</button>
            </span>
          ))}
          <span className="muted" title="Instance path in the top system"> ({trail.at(-1)!.path})</span>
        </nav>
      )}
      {staleList.map(({ b, why }) => (
        <span key={b.uuid} className="stale-block" role="status" title={why}>
          ⚠ {b.ref}: its board's connectors changed
          {canEdit && <button onClick={() => update(b.item)}>Update part</button>}
        </span>
      ))}
      {showUp && (
        <span className="upstream" role="status">
          <strong>{net!.replace(/^\//, "")}</strong> → {up.nets.map((n) => n.members.filter((m) => !up.chosen!.paths.includes(m.path)).map((m) => `${m.path || up.chosen!.name}: ${m.net}`).join("; ") || "nothing else named").join(" | ")}
          <span className="muted"> in {up.chosen!.name}</span>
          {up.chosen!.id && (
            <button
              onClick={() => {
                const sys = new Set<string>(), blocks = new Set<string>();
                for (const n of up.nets) for (const m of n.members) (m.path === "" ? sys.add(m.net) : blocks.add(m.path.split("/")[0]!));
                showInSystem(z, up.chosen!.id!, [...sys], [...blocks], `${net!.replace(/^\//, "")} across boards`);
              }}
            >
              Show in system
            </button>
          )}
        </span>
      )}
      {chooser && (
        <span className="upstream">
          In {up!.systems.length} systems:
          <select value={pick ?? ""} onChange={(e) => setPick(e.target.value || undefined)} aria-label="System to look in">
            <option value="">Choose…</option>
            {up!.systems.map((s) => <option key={s.item} value={s.item}>{s.name}</option>)}
          </select>
        </span>
      )}
      {focus?.label && focus.designId === designId && (
        <span className="muted">
          Lit: {focus.label} <button className="link" onClick={() => nav.set({ focus: undefined })}>clear</button>
        </span>
      )}
    </div>
  );
}

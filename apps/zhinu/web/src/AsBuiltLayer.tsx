/**
 * The as-built layer's HTML (D0119): the legend over the schematic (which unit,
 * its rework in effect, a toggle, who logged each and when; a row opens the
 * unit's log entry), and the "which units have this bodge?" menu on a part
 * or net. The drawing itself is asbuilt-draw.ts.
 */
import { type Project, type SessionClient } from "@zhinu/core";
import type { Scene } from "@zhinu/render";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { type objectBoxes } from "./draw.ts";
import { asBuiltStore } from "./unit/asbuilt.ts";

export function useAsBuilt() {
  const s = useSyncExternalStore((f) => asBuiltStore.subscribe(f), () => asBuiltStore.marks);
  const serial = useSyncExternalStore((f) => asBuiltStore.subscribe(f), () => asBuiltStore.serial);
  const show = useSyncExternalStore((f) => asBuiltStore.subscribe(f), () => asBuiltStore.show);
  const focus = useSyncExternalStore((f) => asBuiltStore.subscribe(f), () => asBuiltStore.focus);
  const note = useSyncExternalStore((f) => asBuiltStore.subscribe(f), () => asBuiltStore.note);
  return { serial, show, marks: s, focus, note };
}

const day = (at: string) => at.slice(0, 16).replace("T", " ");

/** Top-right of the schematic: the selected unit and its rework. */
export function AsBuiltLegend({ placed }: { placed: Set<string> }) {
  const ab = useAsBuilt();
  if (!ab.serial) return null;
  return (
    <div className="asbuilt-legend" role="region" aria-label={`As built: ${ab.serial}`}>
      <div className="asbuilt-head">
        <strong>As built: {ab.serial}</strong>
        <span className="muted">{ab.marks.length} rework</span>
        <button className="mini" onClick={() => asBuiltStore.toggle()} aria-pressed={ab.show} title="Show or hide this unit's rework on the schematic and layout">{ab.show ? "Hide" : "Show"}</button>
        <button className="mini" onClick={() => asBuiltStore.select(undefined)} aria-label="Stop showing this unit" title="Show the cell as designed">×</button>
      </div>
      {ab.note && <div className="asbuilt-note">{ab.note}</div>}
      {ab.show && ab.marks.length === 0 && <div className="muted">No rework in effect: this unit is as designed.</div>}
      {ab.show && ab.marks.map((m) => (
        <button key={m.id} className={`asbuilt-row${ab.focus === m.id ? " on" : ""}`} onClick={() => asBuiltStore.pointAt(m.id)} onMouseEnter={() => asBuiltStore.pointAt(m.id, false)} onMouseLeave={() => asBuiltStore.pointAt(undefined, false)} title={`${m.text}\nClick to open this entry in ${ab.serial}'s log`}>
          <span className={`asbuilt-dot ${m.action}`} />
          <span>{m.label}</span>
          <small>{m.model ? `${m.model} for ${m.by}` : m.by} · {day(m.at)}{placed.has(m.id) ? "" : " · not on this sheet"}{m.unplaced.length ? ` · ${m.unplaced.join(", ")} not in the cell` : ""}</small>
        </button>
      ))}
    </div>
  );
}

/** What the right-click landed on: a part (its designator) or a net, on the scene. */
export function reworkTargetAt(at: { x: number; y: number }, scene: Scene, boxes: ReturnType<typeof objectBoxes>, project: Project, itemNets: Map<string, string>): string | undefined {
  const doc = project.sheets[scene.file];
  if (!doc) return undefined;
  const slack = 1.5;
  let best: { id: string; area: number } | undefined;
  for (const [id, b] of boxes) {
    if (at.x < b.min.x - slack || at.x > b.max.x + slack || at.y < b.min.y - slack || at.y > b.max.y + slack) continue;
    const area = (b.max.x - b.min.x + 1) * (b.max.y - b.min.y + 1);
    const sym = doc.symbols.find((s) => s.uuid === id);
    const wire = !sym && doc.wires.some((w) => w.uuid === id);
    if ((sym || wire) && (!best || area < best.area)) best = { id, area };
  }
  if (!best) return undefined;
  const sym = doc.symbols.find((s) => s.uuid === best!.id);
  if (sym) {
    const ref = sym.annotations.find((a) => a.path === scene.path)?.reference;
    return ref && !ref.startsWith("#") ? ref : undefined;
  }
  return itemNets.get(`${scene.path}|${best.id}`);
}

type WithRework = Awaited<ReturnType<SessionClient["call"]>> & { target: string; units: { serial: string; title: string; status?: string; events: { id: string; line: string; text: string }[] }[] };

/** "Which units have this bodge?" for a part or net; click a unit to see its as-built layer. */
export function ReworkMenu({ target, x, y, client, onClose }: { target: string; x: number; y: number; client: SessionClient | undefined; onClose: () => void }) {
  const [r, setR] = useState<WithRework>();
  const [err, setErr] = useState<string>();
  useEffect(() => {
    if (!client) return setErr("Unit records need the Qixi server.");
    client.call("units.withRework", { target }).then((x) => setR(x as WithRework), (e: Error) => setErr(e.message));
  }, [client, target]);
  // Registered once, `onClose` read through a ref (as AskMenu, batch 35 n4): the layout re-renders while it handles
  // Escape itself, and a listener swapped mid-event isn't called for it, so Escape never closed this list over the
  // layout (batch 36 f3). On the window, capturing, so a view's own keys can't stop it first.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const close = (e: Event) => {
      if (!(e.target as Element | null)?.closest?.(".rework-menu")) closeRef.current();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && closeRef.current();
    document.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", key, true);
    return () => (document.removeEventListener("pointerdown", close, true), window.removeEventListener("keydown", key, true));
  }, []);
  return createPortal(
    <div className="ctx-menu rework-menu" role="dialog" aria-label={`Units with rework on ${target}`} style={{ left: Math.max(4, Math.min(x, window.innerWidth - 300)), top: Math.max(4, Math.min(y, window.innerHeight - 220)) }}>
      <div className="menu-label">Units with rework on {target}</div>
      {err && <div className="muted">{err}</div>}
      {!r && !err && <div className="muted">Looking…</div>}
      {r && r.units.length === 0 && <div className="muted">No unit has rework touching {target}.</div>}
      {r?.units.map((u) => (
        <button key={u.serial} onClick={() => (asBuiltStore.select(u.serial, { open: true }), asBuiltStore.toggle(true), onClose())} title={u.events.map((e) => e.line).join("\n")}>
          <strong>{u.serial}</strong> <span className="muted">{u.status ?? u.title}</span> <small>{u.events.length} rework</small>
        </button>
      ))}
    </div>,
    document.body,
  );
}

/**
 * What other windows need of the sketcher (sketcher.tsx, Niulang D0038): opening a sketch's window and the list of an
 * item's sketches. Apart from the window, whose code loads when a sketch first opens.
 */
import { useEffect, useState } from "react";
import type { SketchSupport } from "@niulang/core";
import { useNiulang } from "./state.tsx";

export const SKETCH_PANEL_EVENT = "niulang-panel";
/** Ask the app to put a window beside the 3D view, so both show (detail: the window's id; Niulang D0125). */
export const BESIDE_VIEW_EVENT = "niulang-beside-view";

/** Open the sketch window for a sketch (a new id makes one on `support` when the first thing is drawn). */
export function openSketch(p: { sketch: string; item: string; support?: SketchSupport; title?: string }) {
  window.dispatchEvent(new CustomEvent(SKETCH_PANEL_EVENT, { detail: { id: `sketch:${p.sketch}`, params: p } }));
}

/** An item's sketches with their status in words, and "Sketch on …" (Items window, under the pad form). */
export function SketchList({ filter = "", rows: showRows = true, onRows }: { filter?: string; rows?: boolean; onRows?(rows: { id: string; title: string; text: string; status: string; dof: number }[]): void }) {
  const s = useNiulang();
  const item = s.items.find((i) => i.id === s.selected && i.cellKind === "mechanical");
  const [rows, setRows] = useState<{ id: string; title: string; text: string; status: string; dof: number }[]>([]);
  const [open, setOpen] = useState(false);
  const [newItem, setNewItem] = useState("");
  // A datum plane (Niulang D0151): the chosen plane or face turned and moved; empty = as it is.
  const [angle, setAngle] = useState("");
  const [about, setAbout] = useState<"x" | "y">("x");
  const [offset, setOffset] = useState("");
  useEffect(() => {
    if (!item) { onRows?.([]); return setRows([]); }
    let live = true;
    s.call("sketch.list", { item: item.id }).then((r) => { if (live) { setRows(r); onRows?.(r); } }, () => undefined);
    return () => { live = false; };
    // `s.rev`: an outside change to the item (an agent constraining a sketch, Niulang D0052) reads the badges again.
  }, [item?.id, s.loaded, s.model, s.rev]);
  const face = s.focusRef ? s.refs.find((r) => r.ref.id === s.focusRef && r.ref.geometry.type === "plane")?.ref : undefined;
  const start = (sup0: SketchSupport) => {
    const a = Number(angle), o = Number(offset);
    const sup: SketchSupport = { ...sup0, ...(angle.trim() && a ? { angle: a, about } : {}), ...(offset.trim() && o ? { offset: o } : {}) };
    const target = item?.id ?? (newItem.trim() || "new-part");
    const n = rows.length + 1;
    openSketch({ sketch: `${target}-sketch-${n}${Date.now().toString(36).slice(-3)}`, item: target, support: sup, title: `Sketch ${n}` });
    setOpen(false);
  };
  return (
    <div className="nl-sketches" aria-label="Sketches">
      {showRows && rows.filter((r) => !filter || `${r.title} ${r.id}`.toLowerCase().includes(filter)).map((r) => (
        <button key={r.id} type="button" className="nl-sk-item" onClick={() => openSketch({ sketch: r.id, item: item!.id })} title={r.text}>
          <span className="ic sk">✎</span> {r.title} <span className={`badge ${r.status === "fully" ? "good" : r.status === "under" ? "warn" : "bad"}`}>{r.status === "fully" ? "fully constrained" : r.status === "under" ? `${r.dof} free` : "over"}</span>
        </button>
      ))}
      {!open ? (
        <button type="button" className="mini" onClick={() => setOpen(true)} title="Draw a sketch with constraints on a datum plane or the picked face">New sketch…</button>
      ) : (
        <div className="nl-chips" role="group" aria-label="Sketch on">
          {!item && <input className="field-input" placeholder="Part id (new part)" value={newItem} onChange={(e) => setNewItem(e.target.value)} aria-label="Part for the sketch" />}
          <span className="muted nl-small">Sketch on</span>
          <span className="nl-small" title="A datum plane: the plane or face below turned by an angle about its own x or y axis, then moved along its normal (leave empty for the plane as it is)">
            <input className="field-input nl-num" type="number" placeholder="0" value={angle} onChange={(e) => setAngle(e.target.value)} aria-label="Datum angle (°)" />° about
            <select value={about} onChange={(e) => setAbout(e.target.value as "x" | "y")} aria-label="Turned about">
              <option value="x">x</option>
              <option value="y">y</option>
            </select>
            , out <input className="field-input nl-num" type="number" placeholder="0" value={offset} onChange={(e) => setOffset(e.target.value)} aria-label="Datum offset (mm)" /> mm
          </span>
          {(["XY", "XZ", "YZ"] as const).map((p) => <button key={p} type="button" className="chip" onClick={() => start({ kind: "datum", plane: p })}>{p} plane</button>)}
          {face && <button type="button" className="chip" onClick={() => start({ kind: "face", ref: face.id })}>{face.name}</button>}
          <button type="button" className="mini" onClick={() => setOpen(false)}>×</button>
        </div>
      )}
    </div>
  );
}

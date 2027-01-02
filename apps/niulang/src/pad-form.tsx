/**
 * Pad a sketch from the app (Niulang D0029): a rectangle with optional round holes, or a sketch in format v1
 * pasted as JSON, padded by a length, through `niulang.pad` like every other change (the one command API,
 * Zhinü D0004). The result opens in the 3D view. Shared look from @qixi/ui (.chip, .mini, primary).
 */
import { useEffect, useState } from "react";
import { type PadAnswer, rectangleSketch, type SketchDraft } from "@niulang/core";
import { useNiulang } from "./state.tsx";
import { idFor } from "./id-for.ts";
import { NEW_PART_EVENT } from "./item-sections.ts";

const SIDES = [["one-side", "One side"], ["symmetric", "Symmetric"], ["two-sides", "Two sides"]] as const;
type Side = (typeof SIDES)[number][0];
/** How it ends (Niulang 0240). */
const ENDS = [["length", "Length"], ["to-next", "Next face"], ["up-to-face", "Up to face"]] as const;
type End = (typeof ENDS)[number][0];

let newPartAsked: false | { name: string; project?: string | undefined } = false;
/**
 * The dropdown's New part…: Pad a sketch, open, for a new part. Kept until a form takes it (batch 25 review): the 3D
 * window, whose feature pane holds the form, may be opening.
 */
export function askNewPart(name = "", project?: string): void {
  // Add a cell's New → Part (batch 26 d14): the name it was given, and its project.
  newPartAsked = { name, project };
  window.dispatchEvent(new Event(NEW_PART_EVENT));
}
/** Is a New part… waiting for its form (the feature pane opens for it)? */
export const newPartWaiting = () => !!newPartAsked;

const num = (s: string) => (s.trim() === "" ? Number.NaN : Number(s));

export function PadForm() {
  const s = useNiulang();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"rect" | "json">("rect");
  const [item, setItem] = useState("");
  const [w, setW] = useState("40");
  const [h, setH] = useState("30");
  const [holes, setHoles] = useState("20,15,10");
  const [json, setJson] = useState("");
  const [length, setLength] = useState("10");
  const [length2, setLength2] = useState("5");
  const [side, setSide] = useState<Side>("one-side");
  const [end, setEnd] = useState<End>("length");
  const [taper, setTaper] = useState("0");
  const [reversed, setReversed] = useState(false);
  const [done, setDone] = useState<PadAnswer>();
  const [error, setError] = useState<string>();
  // The project Add a cell chose for a new part (else the open cell's).
  const [project, setProject] = useState<string | undefined>();
  /** The name Add a cell gave: a new part is meant, whatever has the name by now (Qixi Q0101). */
  const [fresh, setFresh] = useState<string>();

  const current = s.items.find((i) => i.id === s.selected && i.cellKind === "mechanical");
  // The Item dropdown's New part… (batch 16 item 12, Niulang D0106): the form, open, for a new item.
  useEffect(() => {
    const start = () => {
      if (!newPartAsked) return;
      const ask = newPartAsked;
      newPartAsked = false;
      setOpen(true); setItem(ask.name); setFresh(ask.name || undefined); setProject(ask.project); setDone(undefined); setError(undefined);
    };
    start();
    window.addEventListener(NEW_PART_EVENT, start);
    return () => window.removeEventListener(NEW_PART_EVENT, start);
  }, []);
  if (!open) {
    return (
      <button type="button" className="mini" onClick={() => { setOpen(true); setItem(current?.id ?? ""); }} title="Make a solid by padding a sketch (like FreeCAD's Pad)">
        Pad a sketch…
      </button>
    );
  }

  const sketch = (): SketchDraft => {
    if (mode === "json") return JSON.parse(json) as SketchDraft;
    const hs = holes.split(";").map((t) => t.trim()).filter(Boolean).map((t) => {
      const [x, y, d] = t.split(",").map(num);
      if (![x, y, d].every(Number.isFinite)) throw new Error(`a hole is x,y,diameter (got "${t}")`);
      return { center: [x!, y!] as [number, number], diameter: d! };
    });
    const { id: _id, ...r } = rectangleSketch({ id: "x", width: num(w), height: num(h), holes: hs });
    return r;
  };

  const submit = async () => {
    setError(undefined);
    let sk: SketchDraft;
    try { sk = sketch(); } catch (e) { setError((e as Error).message); return; }
    const p = s.picked;
    const upTo = end === "up-to-face" && p?.faces.length === 1 ? s.viewer.current?.refOfFace(p.body, p.faces[0]!)?.id : undefined;
    if (end === "up-to-face" && !upTo) { setError("Click the face it should end at in the 3D view (one with a name), then Pad"); return; }
    if (end === "length" && !Number.isFinite(num(taper || "0"))) { setError("Taper is an angle in degrees (0: straight sides)"); return; }
    // A name (Add a cell's "Hat bracket") becomes an id; the name is the new part's title (batch 26 d14).
    const typed = item.trim() || "new-part";
    const target = fresh && typed === fresh ? idFor(typed, new Set(s.items.map((i) => i.id))) : s.items.some((i) => i.id === typed) || /^[a-z0-9][a-z0-9-]*$/.test(typed) ? typed : typed.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "new-part";
    const openProject = project ?? s.items.find((i) => i.id === s.selected)?.project?.folder;
    const r = await s.run("Padding…", () => s.call("pad", {
      item: target, sketch: sk, reversed,
      ...(end === "length" ? { length: num(length), sideType: side, ...(num(taper || "0") ? { taper: num(taper) } : {}), ...(side === "two-sides" ? { length2: num(length2) } : {}) } : { type: end, ...(upTo ? { upTo } : {}) }),
      // A new part goes into the open item's project (Niulang D0115), else straight under projects/ (Qixi Q0577).
      ...(!s.items.some((i) => i.id === target) ? { itemTitle: typed, newPart: true, ...(openProject ? { project: openProject } : {}) } : {}),
    }));
    if (!r) return;
    setDone(r);
    setFresh(undefined); // it is there now: the next pad goes on with it
    await s.loadItems();
    const into = r.tree?.item ?? target; // its id, when a cell elsewhere had the one asked for
    if (into !== target) setItem(into);
    if (s.selected === into) await s.reload(into);
    else s.open(into);
  };

  return (
    <form className="nl-form nl-pad" aria-label="Pad a sketch" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <h3>Pad a sketch</h3>
      <input className="field-input" placeholder="Part id, e.g. bracket (new id: new part)" value={item} onChange={(e) => setItem(e.target.value)} aria-label="Part" />
      <div className="nl-chips">
        <button type="button" className={`chip${mode === "rect" ? " on" : ""}`} onClick={() => setMode("rect")}>Rectangle</button>
        <button type="button" className={`chip${mode === "json" ? " on" : ""}`} onClick={() => setMode("json")}>Sketch JSON</button>
      </div>
      {mode === "rect" ? (
        <>
          <div className="nl-actions">
            <input className="field-input" value={w} onChange={(e) => setW(e.target.value)} aria-label="Width (mm)" title="Width (mm)" size={5} />
            ×
            <input className="field-input" value={h} onChange={(e) => setH(e.target.value)} aria-label="Height (mm)" title="Height (mm)" size={5} />
            mm
          </div>
          <input className="field-input" value={holes} onChange={(e) => setHoles(e.target.value)} placeholder="holes: x,y,diameter; …" aria-label="Holes (x,y,diameter; …)" />
        </>
      ) : (
        <textarea className="field-input" rows={6} value={json} onChange={(e) => setJson(e.target.value)} aria-label="Sketch JSON"
          placeholder={'{ "elements": [ { "id": "a", "type": "line", "from": [0,0], "to": [10,0] }, … ] }'} />
      )}
      <div className="nl-chips">
        {ENDS.map(([id, label]) => <button key={id} type="button" className={`chip${end === id ? " on" : ""}`} aria-pressed={end === id} onClick={() => setEnd(id)}>{label}</button>)}
      </div>
      <div className="nl-chips">
        {end === "length" && SIDES.map(([id, label]) => <button key={id} type="button" className={`chip${side === id ? " on" : ""}`} onClick={() => setSide(id)}>{label}</button>)}
        <button type="button" className={`chip${reversed ? " on" : ""}`} onClick={() => setReversed(!reversed)} aria-pressed={reversed}>Reversed</button>
      </div>
      {end === "up-to-face" && <p className="muted nl-small">Ends at the face picked in the 3D view.</p>}
      {end === "length" && <div className="nl-actions">
        Length <input className="field-input" value={length} onChange={(e) => setLength(e.target.value)} aria-label="Length (mm)" size={5} /> mm
        {side === "two-sides" && <>· other side <input className="field-input" value={length2} onChange={(e) => setLength2(e.target.value)} aria-label="Length 2 (mm)" size={5} /> mm</>}
        {" "}· taper <input className="field-input" value={taper} onChange={(e) => setTaper(e.target.value)} aria-label="Taper (°)" title="Tilts the sides: above 0° the outline grows away from the sketch, below 0° it shrinks" size={4} /> °
      </div>}
      <div className="nl-actions">
        <button type="submit" className="primary" disabled={!!s.busy}>Pad</button>
        <button type="button" className="mini" onClick={() => { setOpen(false); setDone(undefined); }}>Close</button>
      </div>
      {error && <p className="nl-error" role="alert">{error}</p>}
      {done && (
        <p className="muted nl-small" role="status">
          {done.feature.title} → {done.body.title}: {done.props.volume.toFixed(2)} mm³, {done.props.faces} faces, {done.refs.length} refs
          {done.lost.length ? ` (lost: ${done.lost.join(", ")})` : ""}
        </p>
      )}
    </form>
  );
}

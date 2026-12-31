/**
 * Parameters, section view, mass and exports in the 3D view (batch 20 item C, Niulang D0164–D0168). The agent is the
 * main way in (niulang_params, niulang_mass, niulang_export); this is the backup, in the key-strip paradigm (Zhinü
 * D0352, Niulang D0103, D0104): no new panel or toolbar.
 *
 *  - **Parameters (=)**: a small table in place under the view: each parameter's expression (typed, Enter), its
 *    value, what uses it; a row to add one ("name = expression"); the configurations as chips (a click makes one
 *    active); the material. Esc closes it.
 *  - **Section (Shift+S)**: cuts the view with a plane, the cut capped. Along X, Y or Z, or the picked flat face's
 *    plane; drag the slider or type the offset (Enter); Flip keeps the other side. Esc leaves it.
 *  - **Mass** on the part card (a line: volume, mass from the material, centre of mass).
 *  - **Exports** in find a command (?): STL, 3MF, STEP (coloured) and DXF of the picked flat face; the file opens to download.
 *  - **Save as library cell** (batch 24 item 7, Niulang D0216), under the parameters: tick the parameters that are the
 *    cell's inputs, each with its values ("20, 30, 40" choices, "10-50" a range, empty any), a cell and library
 *    name, Save. Again after the tree changed: the next revision, and which placed parts would change (said in a line).
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { openBom } from "./other-app.ts";
import { type CommandDef, downloadFromKb, registerCommands } from "@qixi/workbench";
import type { CellInput, MassAnswer, ParamsView, Vec3 } from "@niulang/core";
import { useKeymap } from "./keys.tsx";
import { useNiulang } from "./state.tsx";

// ── a small store (one per page, like tools.tsx's) ──

interface OutState {
  section?: { axis: "x" | "y" | "z" | "face"; normal: Vec3; offset: number; flip: boolean; faceWords?: string };
  params: boolean;
}
let st: OutState = { params: false };
const subs = new Set<() => void>();
const set = (patch: Partial<OutState>) => {
  st = { ...st, ...patch };
  for (const f of subs) f();
};
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));
export const useOutputs = () => useSyncExternalStore(subscribe, () => st);

const AXIS: Record<"x" | "y" | "z", Vec3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

/** Turn the section on (along Z, or the picked flat face's plane) or off. */
export function toggleSection(s: ReturnType<typeof useNiulang>) {
  if (st.section) return set({ section: undefined });
  const v = s.viewer.current;
  const p = s.picked;
  const fit = p?.faces.length === 1 && v ? v.faceFit(p.body, p.faces[0]!) : undefined;
  if (fit?.surface === "plane" && fit.normal) {
    // The face's plane in the model (the body's placement applied by the viewer's own fit, in body coordinates for a part).
    const n = fit.normal as Vec3;
    const off = n[0] * fit.centroid[0] + n[1] * fit.centroid[1] + n[2] * fit.centroid[2];
    return set({ section: { axis: "face", normal: n, offset: off - 0.001, flip: false, faceWords: v?.refOfFace(p!.body, p!.faces[0]!)?.name ?? `face ${p!.faces[0]}` } });
  }
  const r = v?.sectionRange(AXIS.z);
  set({ section: { axis: "z", normal: AXIS.z, offset: r ? (r[0] + r[1]) / 2 : 0, flip: false } });
}

/** Esc: closes the parameters table, then the section. True when it did something. */
export function cancelOutputs(): boolean {
  if (st.params) { set({ params: false }); return true; }
  if (st.section) { set({ section: undefined }); return true; }
  return false;
}

export function toggleParams(s: ReturnType<typeof useNiulang>) {
  if (s.model?.kind !== "item") return s.setError(s.model ? "Parameters belong to a part: open the part" : "Open a part first");
  set({ params: !st.params });
}

/** The parts list as CSV, with the pieces to saw for its frames (Niulang 0254): written into the knowledge base and downloaded. */
export function savePartsList(x: ReturnType<typeof useNiulang>, item: string): void {
  void x.run("Writing the parts list…", async () => { const a = await x.call("export.parts", { item }); if (a.file) downloadFromKb(a.file); x.setError(undefined); return a; });
}

/** The commands: in the strip (Parameters when idle on a part, Section always), exports in find a command. */
export function useOutputCommands() {
  const s = useNiulang();
  const keys = useKeymap();
  const sNow = useRef(s);
  sNow.current = s;
  const k = (a: string) => (keys as Record<string, string[] | undefined>)[a]?.[0];
  const defs = useMemo<CommandDef[]>(() => {
    const S = () => sNow.current;
    const part = () => (S().model?.kind === "item" ? false : S().model ? "Open a part (not an assembly)" : "Open a part first");
    const any = () => (S().model ? false : "Open a cell first");
    const flatFace = () => {
      const x = S(), p = x.picked, v = x.viewer.current;
      if (!p || p.faces.length !== 1 || !v) return "Click one flat face first";
      const r = v.refOfFace(p.body, p.faces[0]!);
      if (!r) return "Name that face first (it needs a name to stay the same face)";
      return r.geometry.type === "plane" ? false : `${r.name} isn't flat`;
    };
    const exportMesh = (format: "stl" | "3mf" | "step") => {
      const x = S();
      if (!x.model) return;
      void x.run(`Writing ${format.toUpperCase()}…`, async () => { const a = await x.call("export.mesh", { item: x.model!.id, format }); downloadFromKb(a.file); x.setError(undefined); return a; });
    };
    return [
      { id: "view.params", title: "Parameters and equations of the part (wall = 2 mm, boss_d = wall * 3), its configurations and material", short: "Parameters", where: "3D view", kind: "build", words: ["parameters", "equations", "variables", "spreadsheet", "configuration", "variant", "material", "expression"], ...(k("params") ? { key: k("params") } : {}), disabled: part, active: () => st.params, run: () => toggleParams(S()) },
      { id: "view.section", title: "Section view: cut the 3D view with a plane (X, Y, Z or the picked flat face), drag or type where", short: "Section", where: "3D view", kind: "view", words: ["section", "cut", "clip", "cross-section", "slice"], ...(k("section") ? { key: k("section") } : {}), strip: ["niulang.idle", "niulang.assembly", "niulang.picked"], disabled: any, active: () => !!st.section, run: () => toggleSection(S()) },
      { id: "view.exportStl", title: "Export STL of the part or assembly (for printing)", short: "Export STL", where: "3D view", words: ["export", "stl", "print", "3d print", "slicer", "mesh"], disabled: any, run: () => exportMesh("stl") },
      { id: "view.export3mf", title: "Export 3MF of the part or assembly (for printing; each part its own object)", short: "Export 3MF", where: "3D view", words: ["export", "3mf", "print", "3d print", "slicer"], disabled: any, run: () => exportMesh("3mf") },
      { id: "view.exportStep", title: "Export STEP of the part or assembly (each part its own named product, in its colour)", short: "Export STEP", where: "3D view", words: ["export", "step", "stp", "cad", "colour", "color", "assembly"], disabled: any, run: () => exportMesh("step") },
      { id: "view.exportParts", title: "Export the parts list, with the cut list of its frames (CSV)", short: "Export parts list", where: "3D view", words: ["export", "bom", "parts list", "cut list", "csv", "bill of materials", "frame", "spreadsheet"], disabled: any, run: () => { const x = S(); if (x.model) savePartsList(x, x.model.id); } },
      { id: "view.bom", title: "BOM & configs: all this is made of, and what to buy", short: "BOM & configs", where: "3D view", words: ["bom", "bill of materials", "shopping list", "buy", "order", "variants", "configs"], disabled: any, run: () => { const x = S(); if (x.model) openBom(x.model.id); } },
      { id: "view.exportDxf", title: "Export DXF of the picked flat face (for laser cutting)", short: "Export DXF", where: "3D view", words: ["export", "dxf", "laser", "cut", "outline", "profile", "2d"], disabled: flatFace, run: () => {
        const x = S(), p = x.picked, v = x.viewer.current;
        const r = p && v ? v.refOfFace(p.body, p.faces[0]!) : undefined;
        if (!r) return;
        void x.run("Writing DXF…", async () => { const a = await x.call("export.dxf", { ref: r.id }); downloadFromKb(a.file); return a; });
      } },
    ];
  }, [keys]);
  // Only the 3D window in front registers (batch 26 N3): the ids are one per app.
  const front = sNow.current.slot.front;
  useEffect(() => (front ? registerCommands(defs) : undefined), [defs, front]);
}

// ── the section row ──

export function SectionRow() {
  useOutputCommands();
  const s = useNiulang();
  const o = useOutputs();
  const sec = o.section;
  const v = s.viewer.current;
  const normal: Vec3 | undefined = sec ? (sec.flip ? (sec.normal.map((x) => -x) as Vec3) : sec.normal) : undefined;
  const offset = sec ? (sec.flip ? -sec.offset : sec.offset) : 0;
  useEffect(() => { v?.setSection(sec && normal ? { normal, offset } : undefined); }, [v, sec, s.loaded]);
  useEffect(() => () => v?.setSection(undefined), [v]);
  // Off when the item closes.
  useEffect(() => { if (!s.model && st.section) set({ section: undefined }); }, [s.model]);
  const range = sec && v ? v.sectionRange(sec.normal) : undefined;
  const [typed, setTyped] = useState<string>();
  if (!sec) return null;
  const axis = (a: "x" | "y" | "z") => {
    const r = v?.sectionRange(AXIS[a]);
    set({ section: { axis: a, normal: AXIS[a], offset: r ? (r[0] + r[1]) / 2 : 0, flip: false } });
  };
  const apply = () => {
    const n = Number(typed);
    if (typed !== undefined && Number.isFinite(n)) set({ section: { ...sec, offset: n } });
    setTyped(undefined);
  };
  const step = range ? Math.max(0.01, +((range[1] - range[0]) / 200).toPrecision(2)) : 0.1;
  return (
    <div className="nl-tool-row" data-testid="section-row" role="group" aria-label="Section view">
      <span className="nl-small">Section{sec.axis === "face" ? ` on ${sec.faceWords}` : " along"}</span>
      <span className="nl-chips">{(["x", "y", "z"] as const).map((a) => <button key={a} type="button" className={`chip${sec.axis === a ? " on" : ""}`} onClick={() => axis(a)}>{a.toUpperCase()}</button>)}</span>
      {range && <input type="range" aria-label="Where the cut is (drag)" min={range[0]} max={range[1]} step={step} value={sec.offset} onChange={(e) => set({ section: { ...sec, offset: Number(e.target.value) } })} />}
      <input className="field-input nl-num" type="number" step="any" aria-label="Offset (mm)" value={typed ?? +sec.offset.toFixed(3)}
        onChange={(e) => setTyped(e.target.value)} onBlur={apply}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") apply(); if (e.key === "Escape") set({ section: undefined }); }} /> mm
      <button type="button" className={`chip${sec.flip ? " on" : ""}`} onClick={() => set({ section: { ...sec, flip: !sec.flip } })} title="Keep the other side">Flip</button>
      <button type="button" className="mini" onClick={() => set({ section: undefined })}>Done <kbd>Esc</kbd></button>
    </div>
  );
}

// ── the parameters table ──

/**
 * The open part's own table: what is typed and not entered stays with its part (Qixi Q0105). One table for every part
 * showed it in the next part's, and Enter kept it there.
 */
export function ParamsTable() {
  const s = useNiulang();
  const o = useOutputs();
  const item = s.model?.kind === "item" ? s.model.id : undefined;
  useEffect(() => { if (!item && st.params) set({ params: false }); }, [o.params, item]);
  return o.params && item ? <PartParams key={item} item={item} /> : null;
}

function PartParams({ item }: { item: string }) {
  const s = useNiulang();
  const [view, setView] = useState<ParamsView>();
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState("");
  const [err, setErr] = useState<string>();
  useEffect(() => { void s.call("params.get", { item }).then(setView).catch((e) => setErr(String(e?.message ?? e))); }, [item, s.loaded]);
  const change = async (p: Record<string, unknown>) => {
    setErr(undefined);
    try {
      const seq = s.treeSeq();
      const a = await s.call("params.set", { item, ...p });
      setView(a);
      setEdit({});
      for (const r of a.rebuilt) await s.treeChanged(await s.call("body.get", { body: r.body }), seq);
      return true;
    } catch (e) {
      setErr((e as Error).message);
      return false;
    }
  };
  const add = async () => {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/.exec(adding);
    if (!m) return setErr("Type name = expression, e.g. wall = 2 mm");
    if (await change({ set: { [m[1]!]: m[2]!.trim() } })) setAdding("");
  };
  const keys = (e: React.KeyboardEvent, enter: () => void) => { e.stopPropagation(); if (e.key === "Enter") enter(); if (e.key === "Escape") set({ params: false }); };
  return (
    <div className="nl-tool-row nl-params" data-testid="params-table" role="group" aria-label="Parameters">
      <table className="nl-small">
        <tbody>
          {view?.parameters.map((p) => (
            <tr key={p.name} data-testid="param-row" data-name={p.name}>
              <td><code>{p.name}</code></td>
              <td>=</td>
              <td><input className="field-input" aria-label={`${p.name} expression`} value={edit[p.name] ?? p.using} onChange={(e) => setEdit({ ...edit, [p.name]: e.target.value })} onKeyDown={(e) => keys(e, () => void change({ set: { [p.name]: edit[p.name] ?? p.using } }))} /></td>
              <td data-testid="param-value" className={p.error ? "level-fail" : "muted"}>{p.error ? `✕ ${p.error}` : p.text}</td>
              <td className="muted" title={p.usedBy.join(", ")}>{p.usedBy.length ? `used ${p.usedBy.length}×` : ""}</td>
            </tr>
          ))}
          <tr>
            <td colSpan={3}><input className="field-input" data-testid="param-add" aria-label="Add a parameter (name = expression)" placeholder="name = expression, e.g. wall = 2 mm" value={adding} onChange={(e) => setAdding(e.target.value)} onKeyDown={(e) => keys(e, () => void add())} /></td>
            <td colSpan={2} className="muted">Enter adds · in a feature's value or a sketch dimension type a name, e.g. wall * 3</td>
          </tr>
        </tbody>
      </table>
      <div className="nl-chips" data-testid="param-configs">
        {view && view.configurations.length > 0 && (
          <>
            <span className="nl-small muted">Configuration</span>
            <button type="button" className={`chip${!view.active ? " on" : ""}`} onClick={() => void change({ active: null })}>own values</button>
            {view.configurations.map((c) => <button key={c.name} type="button" className={`chip${view.active === c.name ? " on" : ""}`} onClick={() => void change({ active: c.name })} title={Object.entries(c.values).map(([k, v]) => `${k} = ${v}`).join(", ")}>{c.name}</button>)}
          </>
        )}
        <span className="nl-small muted">{view?.material ? `${view.material.words}, ${view.material.density} g/cm³` : "no material"}</span>
      </div>
      {err && <div className="level-fail nl-small" role="alert" data-testid="params-error">{err}</div>}
      {view && <SaveAsCell item={item} title={s.model?.title ?? item} view={view} />}
      <button type="button" className="mini" onClick={() => set({ params: false })}>Done <kbd>Esc</kbd></button>
    </div>
  );
}

/** "20, 30, 40" → choices; "10-50" or "10–50" → a range; empty → any value. */
export function cellInputOf(name: string, values: string): CellInput {
  const v = values.trim();
  const range = /^(-?\d+(?:\.\d+)?)\s*(?:-|–|\.\.)\s*(-?\d+(?:\.\d+)?)$/.exec(v);
  if (range) return { name, type: "range", min: range[1]!, max: range[2]! };
  const choices = v.split(/[,/\s]+/).map((x) => x.trim()).filter(Boolean);
  return choices.length ? { name, type: "choice", choices } : { name, type: "free" };
}

/** Save the part as a library cell (Niulang D0216): which parameters are inputs and their values, the cell's name. */
function SaveAsCell({ item, title, view }: { item: string; title: string; view: ParamsView }) {
  const s = useNiulang();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [name, setName] = useState("");
  const [library, setLibrary] = useState("");
  const [said, setSaid] = useState<string>();
  const [err, setErr] = useState<string>();
  const used = view.parameters.filter((p) => p.usedBy.length);
  const save = () => void (async () => {
    setErr(undefined);
    setSaid(undefined);
    try {
      const inputs = Object.entries(picked).map(([n, v]) => cellInputOf(n, v));
      const a = await s.call("library.add", { item, inputs, ...(name.trim() ? { cell: name.trim() } : {}), ...(library.trim() ? { library: library.trim() } : {}) });
      setSaid(a.text);
    } catch (e) {
      setErr((e as Error).message);
    }
  })();
  const stop = (e: React.KeyboardEvent) => e.stopPropagation();
  if (!open) return <div className="nl-chips"><button type="button" className="chip" data-testid="cell-open" onClick={() => setOpen(true)} title="Save this part as a library cell: its feature tree is the function, the parameters you tick are its inputs (Niulang D0216)">Save as library cell…</button>{said && <span className="nl-small muted" role="status" aria-label="Library cell">{said}</span>}</div>;
  return (
    <div className="nl-cell" role="group" aria-label="Save as library cell" data-testid="cell-form">
      <div className="nl-chips">
        <span className="nl-small muted">Inputs</span>
        {used.length === 0 && <span className="nl-small muted">no parameter is used by a feature yet: the part goes in as it is</span>}
        {used.map((p) => (
          <label key={p.name} className="nl-small" data-testid="cell-input" data-name={p.name}>
            <input type="checkbox" aria-label={`Expose ${p.name}`} checked={picked[p.name] !== undefined} onChange={(e) => { const n = { ...picked }; if (e.target.checked) n[p.name] = ""; else delete n[p.name]; setPicked(n); }} />
            <code>{p.name}</code>
            {picked[p.name] !== undefined && <input className="field-input" aria-label={`${p.name} values`} placeholder={`e.g. 20, 30, 40 or 10-50 (now ${p.text})`} value={picked[p.name]} onKeyDown={stop} onChange={(e) => setPicked({ ...picked, [p.name]: e.target.value })} />}
          </label>
        ))}
      </div>
      <div className="nl-chips">
        <input className="field-input" aria-label="Cell name" placeholder={`Cell name (${title})`} value={name} onKeyDown={stop} onChange={(e) => setName(e.target.value)} />
        <input className="field-input" aria-label="Library" placeholder="Library (my-parts)" value={library} onKeyDown={stop} onChange={(e) => setLibrary(e.target.value)} />
        <button type="button" className="mini primary" onClick={save}>Save cell</button>
        <button type="button" className="mini" onClick={() => setOpen(false)}>Close</button>
      </div>
      {said && <div className="nl-small" role="status" aria-label="Library cell">{said}</div>}
      {err && <div className="level-fail nl-small" role="alert">{err}</div>}
    </div>
  );
}

// ── mass on the part card ──

/** One line: volume, mass, centre of mass (Niulang D0166). Read again when the part is rebuilt. */
export function MassLine() {
  const s = useNiulang();
  const item = s.model?.kind === "item" ? s.model.id : s.model?.kind === "assembly" ? s.model.id : undefined;
  const [m, setM] = useState<MassAnswer>();
  useEffect(() => {
    let live = true;
    setM(undefined);
    if (item) s.call("mass.get", { item }).then((x) => live && setM(x), () => undefined);
    return () => { live = false; };
  }, [item, s.loaded]);
  if (!m) return null;
  const n = (x: number, d = 3) => `${+x.toPrecision(d + 1)}`;
  return (
    <div className="info-line nl-small" data-testid="card-mass" title={m.text}>
      {m.volume !== undefined && m.centre ? <>{n(m.volume / 1000)} cm³{m.mass !== undefined ? ` · ${n(m.mass)} g (${m.material})` : " · no material"} · centre of mass ({m.centre.map((x) => n(x)).join(", ")}) mm</> : "Mass not given"}
      {m.notes && <div className="muted" data-testid="mass-notes">{m.notes.join(". ")}.</div>}
      {m.left && <div className="muted" data-testid="mass-left">{m.left.join(". ")}. The same for exports and drawings.</div>}
    </div>
  );
}

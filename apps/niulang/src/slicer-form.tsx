/**
 * Slicing by hand (Qixi Q0094), from find a command: one row under the 3D view. The printer, material and quality are
 * the slicer's own lists; the answer in words, and its layers in the 3D window with a slider. The agent's way in is niulang_slice.
 */
import { useEffect, useRef, useState } from "react";
import { SLICE_KINDS, type SliceAnswer, type SliceLayers, type SlicerView } from "@niulang/core";
import { cancelSlicer, useSlicer } from "./slicer-open.ts";
import { useNiulang } from "./state.tsx";

/** Each kind's colour (SLICE_KINDS' order), theme variables that differ in both palettes and themes. */
const COLOURS = ["--accent", "--axis-z", "--good", "--warn", "--person-4", "--muted"];

export function SlicerForm() {
  const s = useNiulang(), open = useSlicer(), item = s.model?.kind === "item" ? s.model.id : undefined;
  const [view, setView] = useState<SlicerView>(), [err, setErr] = useState<string>(), [path, setPath] = useState("");
  const [pick, setPick] = useState<{ printer?: string; material?: string; quality?: string }>({});
  const [busy, setBusy] = useState(false), [said, setSaid] = useState<{ item: string; answer: SliceAnswer }>();
  const [top, setTop] = useState(0), [show, setShow] = useState(true), [note, setNote] = useState<string>();
  // What was asked last: an answer for another part, or an older one, isn't shown.
  const asked = useRef(0);
  // The slice this row asked for: of which shape (slicer.now), and whether it still runs.
  const mine = useRef<{ item: string; shape: Promise<string | undefined>; runs: boolean } | undefined>(undefined);
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    if (!open) return;
    if (!item) return void cancelSlicer();
    let live = true;
    setErr(undefined);
    s.call("slicer.get", {}).then((v) => live && setView(v), (e: Error) => live && setErr(e.message));
    return () => { live = false; };
  }, [open, item]);
  const halt = async () => {
    const m = mine.current;
    if (!m) return;
    mine.current = undefined; asked.current++;
    setBusy(false); setSaid(undefined);
    if (m.runs) await s.call("slicer.stop", { item: m.item });
  };
  const fail = (e: Error) => setErr(e.message);
  // The row goes (Done, another part, another 3D window in front): nobody would see its slice, so that ends too.
  useEffect(() => {
    if (!open || !item) return;
    return () => { if (mine.current?.runs) void halt().catch(fail); };
  }, [open, item]);
  useEffect(() => { mine.current = undefined; setSaid(undefined); setNote(undefined); }, [item]);
  // Something in the part's folder changed. A note or a measurement leaves the slice as it is; another shape doesn't.
  useEffect(() => {
    const m = mine.current;
    if (!m) return;
    void Promise.all([m.shape, s.call("slicer.now", { item: m.item, mark: true })]).then(async ([was, now]) => {
      if (mine.current !== m || was === now.shape) return;
      const ran = m.runs;
      await halt();
      setNote(ran ? "The part changed, so its slice was stopped." : "The part changed: slice it again.");
    }).catch(fail);
  }, [s.rev]);
  // Another slice may be running (one at a time): said here, for that can take minutes.
  useEffect(() => {
    setWaiting(false);
    if (!busy || !item) return;
    let live = true;
    const t = setInterval(() => void s.call("slicer.now", { item }).then((n) => live && setWaiting(n.waiting), () => undefined), 1000);
    return () => { live = false; clearInterval(t); };
  }, [busy, item]);
  const paths = open && show && said?.item === item ? said?.answer.paths : undefined;
  useEffect(() => {
    const v = s.viewer.current;
    if (!v || !paths) return;
    v.setSlice(paths, COLOURS);
    return () => v.setSlice(undefined);
  }, [paths, s.loaded, s.dark]);
  useEffect(() => { if (paths) s.viewer.current?.setSliceTop(top); }, [paths, top, s.loaded, s.dark]);
  if (!open || !item) return null;
  const printer = view?.printers.find((p) => p.name === pick.printer) ?? view?.printers.find((p) => p.active) ?? (view?.printers.length === 1 ? view.printers[0] : undefined);
  const material = printer?.materials.find((m) => m.name === (pick.material ?? printer.now.material));
  const quality = material?.qualities.find((q) => q === (pick.quality ?? printer!.now.quality));
  const slice = async () => {
    const n = ++asked.current;
    setBusy(true); setErr(undefined); setSaid(undefined); setNote(undefined);
    const m = { item, shape: s.call("slicer.now", { item, mark: true }).then((x) => x.shape, () => undefined), runs: true };
    mine.current = m;
    try {
      // What is chosen in the slicer is left to it, so its own fine-tuning (an intent, a profile) stays in.
      const a = await s.call("slicer.slice", { item, paths: true, ...(printer ? { printer: printer.name } : {}), ...(material && material.name !== printer?.now.material ? { material: material.name } : {}), ...(quality && (quality !== printer?.now.quality || material?.name !== printer?.now.material) ? { quality } : {}) });
      if (asked.current === n) { setSaid({ item, answer: a }); setTop(a.paths?.layers.length ?? 0); setShow(true); s.setPicked(undefined); }
    } catch (e) { if (asked.current === n) setErr((e as Error).message); } finally { m.runs = false; if (asked.current === n) setBusy(false); }
  };
  // Stopped when the server says so; when it stopped nothing, the slice was done and its answer is on its way.
  const stop = async () => {
    const n = asked.current;
    try {
      const { stopped } = await s.call("slicer.stop", { item });
      if (!stopped || asked.current !== n) return;
      asked.current++; mine.current = undefined;
      setBusy(false); setErr(undefined); setNote("Stopped.");
    } catch (e) { setErr((e as Error).message); }
  };
  const openIt = async () => {
    setErr(undefined); setNote(undefined);
    try { setNote((await s.call("slicer.open", { item })).text); } catch (e) { setErr((e as Error).message); }
  };
  const give = async (p: string | null) => {
    setErr(undefined);
    try { setView(await s.call("slicer.set", { path: p })); setPath(""); } catch (e) { setErr((e as Error).message); }
  };
  const choose = (label: string, value: string | undefined, names: string[], change: (v: string) => void) => (
    <label className="nl-small">{label} <select className="field-input nl-walk-pick" aria-label={label} value={value ?? ""} onChange={(e) => change(e.target.value)}>
      {value === undefined && <option value="" disabled>Choose…</option>}
      {names.map((n) => <option key={n}>{n}</option>)}
    </select></label>
  );
  return (
    <div className="nl-tool-row" data-testid="slicer-row" role="group" aria-label="Slice">
      <span className="nl-small">{view ? view.program ?? "Slice" : err ? "Slice" : "Looking for your slicer…"}</span>
      {printer || view?.printers.length ? <>
        {choose("Printer", printer?.name, view!.printers.map((p) => p.name), (v) => setPick({ printer: v }))}
        {printer && choose("Material", material?.name, printer.materials.map((m) => m.name), (v) => setPick({ ...pick, material: v }))}
        {material && choose("Quality", quality, material.qualities, (v) => setPick({ ...pick, quality: v }))}
        <button type="button" className="mini primary" disabled={busy || !printer || !material || !quality} onClick={() => void slice()}>{waiting ? "Waiting for another slice" : busy ? "Slicing…" : "Slice"}</button>
        {busy && <button type="button" className="mini" onClick={() => void stop()}>Stop</button>}
        <button type="button" className="mini" title="Opens Cura's own window with this part in it, to print it" onClick={() => void openIt()}>Open in Cura</button>
      </> : view && <>
        <span className="nl-small" data-testid="slicer-none">{view.text}</span>
        {!view.notHere && <><input className="field-input nl-walk-text" aria-label="Where Cura is (its AppImage or folder)" placeholder="/path/to/Cura.AppImage" value={path} onChange={(e) => setPath(e.target.value)}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter" && path.trim()) void give(path); if (e.key === "Escape") cancelSlicer(); }} />
        <button type="button" className="mini" disabled={!path.trim()} onClick={() => void give(path)}>Use this</button>
        {view.given && <button type="button" className="mini" onClick={() => void give(null)}>Look for it again</button>}</>}
      </>}
      <button type="button" className="mini" onClick={() => cancelSlicer()}>Done <kbd>Esc</kbd></button>
      {said?.item === item && said?.answer.paths && <div className="nl-strength-lines nl-slice-layers nl-small">
        <button type="button" className={`chip${show ? " on" : ""}`} aria-pressed={show} onClick={() => setShow(!show)}>Layers</button>
        {show && <>
          <input type="range" className="nl-drive-slider" min={1} max={said.answer.paths.layers.length} step={1} value={top} aria-label="Up to layer" aria-valuetext={layerWords(said.answer.paths, top)} data-testid="slicer-layer" onChange={(e) => setTop(Number(e.target.value))} />
          <span className="nl-slice-at" data-testid="slicer-at">{layerWords(said.answer.paths, top)}</span>
          <span className="nl-slice-kinds">{kindsIn(said.answer.paths).map((k) => <span key={k}><i style={{ background: `var(${COLOURS[k]})` }} aria-hidden="true" />{SLICE_KINDS[k]}</span>)}</span>
        </>}
      </div>}
      {note && <div className="nl-strength-lines nl-small" role="status" data-testid="slicer-note">{note}</div>}
      {said?.item === item && <div className="nl-strength-lines nl-small" role="status" data-testid="slicer-answer">{[...said.answer.text.split("\n"), ...(said.answer.why ? [said.answer.why] : [])].map((l) => <p key={l}>{l}</p>)}</div>}
      {err && <div className="level-fail nl-small" role="alert" data-testid="slicer-error">{err}</div>}
    </div>
  );
}

/** Which layer the slider is at, as the slicer counts them: the part's from 1, a raft's before it. */
function layerWords(p: SliceLayers, top: number): string {
  const l = p.layers[top - 1];
  if (!l) return "";
  return `${top <= p.raft ? `Raft ${top} of ${p.raft}` : `Layer ${top - p.raft} of ${p.layers.length - p.raft}`}, ${l.z.toFixed(2)} mm`;
}
const kindsIn = (p: SliceLayers) => { const all = new Set<number>(); for (const l of p.layers) for (let i = 0; i < l.runs.length; i += 3) all.add(l.runs[i]!); return [...all].sort((a, b) => a - b); };

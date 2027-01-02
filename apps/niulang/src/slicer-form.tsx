/**
 * Slicing by hand (Qixi Q0094, Q0103), from find a command, over the 3D view: at the top the printer, material and
 * quality, from the slicer's own lists; at the right a slider through the layers, at the bottom one through the time of
 * the layer; beside it the time, weight and length, and behind one small button everything else. The agent's way in is
 * niulang_slice.
 */
import { useEffect, useRef, useState } from "react";
import { SLICE_KINDS, type SliceAnswer, type SliceLayers, type SliceResult, type SlicerView } from "@niulang/core";
import { downloadFromKb } from "@qixi/workbench";
import { cancelSlicer, useSlicer } from "./slicer-open.ts";
import { useNiulang } from "./state.tsx";

/** Each kind's colour (SLICE_KINDS' order), theme variables that differ in both palettes and themes. */
const COLOURS = ["--accent", "--axis-z", "--good", "--warn", "--person-4", "--muted"];
/** How long Play takes for one layer, ms. */
const LAYER_MS = 4000;
const NOTE_MS = 6000;

export function SlicerForm() {
  const s = useNiulang(), open = useSlicer(), item = s.model?.kind === "item" ? s.model.id : undefined;
  const [view, setView] = useState<SlicerView>(), [err, setErr] = useState<string>(), [path, setPath] = useState("");
  const [pick, setPick] = useState<{ printer?: string; material?: string; quality?: string }>({});
  const [busy, setBusy] = useState(false), [said, setSaid] = useState<{ item: string; answer: SliceAnswer }>();
  const [note, setNote] = useState<string>();
  // What was asked last: an answer for another part, or an older one, isn't shown.
  const asked = useRef(0);
  // The slice asked for here: of which shape (slicer.now), and whether it still runs.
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
  // It goes (Done, another part, another 3D window in front): nobody would see its slice, so that ends too.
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
  // A short line goes away by itself.
  useEffect(() => { if (note) { const t = setTimeout(() => setNote(undefined), NOTE_MS); return () => clearTimeout(t); } return undefined; }, [note]);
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
      if (asked.current !== n) return;
      if (a.ask) setErr(`${a.ask.words} ${a.ask.options.join(", ")}`);
      setSaid({ item, answer: a }); s.setPicked(undefined);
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
    setErr(undefined); setNote("Opening Cura…");
    try { await s.call("slicer.open", { item }); } catch (e) { setNote(undefined); setErr((e as Error).message); }
  };
  const save = async (gcode: string) => {
    setErr(undefined);
    try { const f = await s.call("slicer.save", { item, gcode }); downloadFromKb(f.file); setNote(`${f.name} is in your downloads.`); } catch (e) { setErr((e as Error).message); }
  };
  const give = async (p: string | null) => {
    setErr(undefined);
    try { setView(await s.call("slicer.set", { path: p })); setPath(""); } catch (e) { setErr((e as Error).message); }
  };
  const choose = (label: string, value: string | undefined, names: string[], change: (v: string) => void) => (
    <select className="field-input nl-slice-pick" aria-label={label} title={value ?? label} value={value ?? ""} onChange={(e) => change(e.target.value)}>
      {value === undefined && <option value="" disabled>{label}…</option>}
      {names.map((n) => <option key={n}>{n}</option>)}
    </select>
  );
  const answer = said?.item === item ? said.answer : undefined, r = answer?.result;
  return (
    <div className="nl-slice" data-testid="slicer-row" role="group" aria-label="Slice">
      <div className="nl-slice-top">
        {view?.printers.length ? <>
          {choose("Printer", printer?.name, view.printers.map((p) => p.name), (v) => setPick({ printer: v }))}
          {printer && choose("Material", material?.name, printer.materials.map((m) => m.name), (v) => setPick({ ...pick, material: v }))}
          {material && choose("Quality", quality, material.qualities, (v) => setPick({ ...pick, quality: v }))}
          <button type="button" className="mini primary" disabled={busy || !printer || !material || !quality} onClick={() => void slice()}>{waiting ? "Waiting for another slice" : busy ? "Slicing…" : "Slice"}</button>
          {busy && <button type="button" className="mini" onClick={() => void stop()}>Stop</button>}
        </> : view ? <>
          <span className="nl-small" data-testid="slicer-none">{view.text}</span>
          {!view.notHere && <><input className="field-input nl-walk-text" aria-label="Where Cura is (its AppImage or folder)" placeholder="/path/to/Cura.AppImage" value={path} onChange={(e) => setPath(e.target.value)}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter" && path.trim()) void give(path); if (e.key === "Escape") cancelSlicer(); }} />
          <button type="button" className="mini" disabled={!path.trim()} onClick={() => void give(path)}>Use this</button>
          {view.given && <button type="button" className="mini" onClick={() => void give(null)}>Look for it again</button>}</>}
        </> : !err && <span className="nl-small">Looking for your slicer…</span>}
        <button type="button" className="mini nl-right" onClick={() => cancelSlicer()}>Done <kbd>Esc</kbd></button>
      </div>
      <div className="nl-slice-view">
      {(err || note) && <div className="nl-slice-say">
        {note && <div role="status" data-testid="slicer-note">{note}</div>}
        {err && <div className="level-fail" role="alert" data-testid="slicer-error">{err}</div>}
      </div>}
      {answer?.paths && <Through key={asked.current} paths={answer.paths} />}
      {r && <div className="nl-slice-sum reading-surface" data-testid="slicer-answer">
        <div className="nl-slice-line"><strong>{timeOf(r.seconds)}</strong><More r={r} why={answer.why} /></div>
        <div className="muted">{[r.grams !== undefined ? `${r.grams < 10 ? r.grams.toFixed(1) : Math.round(r.grams)} g` : `${(r.filament / 1000).toFixed(1)} cm³`, ...(r.metres !== undefined ? [`${r.metres.toFixed(2)} m`] : [])].join(" · ")}</div>
        <div className="nl-slice-do">
          <button type="button" className="mini primary" disabled={!answer.gcode} title={answer.gcode ? "The file for the printer, in your downloads; also kept with the part" : answer.noGcode} onClick={() => void save(answer.gcode!)}>Save G-code</button>
          <button type="button" className="mini" title="Opens Cura's own window with this part in it" onClick={() => void openIt()}>Open in Cura</button>
        </div>
      </div>}
      </div>
    </div>
  );
}

/** The layers in the 3D window, and the two sliders through them. */
function Through({ paths }: { paths: SliceLayers }) {
  const s = useNiulang(), last = paths.layers.length;
  const [at, setAt] = useState({ layer: last, f: 1 }), [play, setPlay] = useState(false), first = useRef<HTMLInputElement>(null);
  useEffect(() => { s.viewer.current?.setSlice(paths, COLOURS); }, [paths, s.loaded]);
  useEffect(() => { const v = s.viewer; return () => v.current?.setSlice(undefined); }, []);
  useEffect(() => { s.viewer.current?.setSliceAt(at.layer, at.f); }, [at, paths, s.loaded]);
  // The arrow keys go through the layers at once, when nothing else was being typed in.
  useEffect(() => { const d = first.current?.ownerDocument; if (d && (d.activeElement === d.body || d.activeElement?.closest(".nl-slice"))) first.current!.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    if (!play) return;
    const w = first.current?.ownerDocument.defaultView ?? window;
    let id = 0, was = 0;
    const step = (now: number) => {
      if (s.viewer.current?.seen === false) return (was = now, void (id = w.requestAnimationFrame(step))); // behind another tab it waits
      const by = was ? Math.min(0.1, (now - was) / LAYER_MS) : 0;
      was = now;
      setAt((a) => (a.f + by < 1 ? { ...a, f: a.f + by } : a.layer < last ? { layer: a.layer + 1, f: 0 } : { ...a, f: 1 }));
      id = w.requestAnimationFrame(step);
    };
    id = w.requestAnimationFrame(step);
    return () => w.cancelAnimationFrame(id);
  }, [play, last]);
  useEffect(() => { if (play && at.layer === last && at.f >= 1) setPlay(false); }, [play, at]);
  const l = paths.layers[at.layer - 1]!, from = paths.layers[at.layer - 2]?.until ?? 0;
  const words = at.layer <= paths.raft ? `Raft ${at.layer}` : String(at.layer - paths.raft), time = timeOf(from + (l.until - from) * at.f);
  const toggle = () => { if (!play && at.f >= 1) setAt((a) => (a.layer < last ? { ...a, f: 0 } : { layer: 1, f: 0 })); setPlay(!play); };
  /** Space plays; the app's own keys (A, F, arrows…) stay out of a slider being used; Esc still closes it all. */
  const own = (e: React.KeyboardEvent) => { if (e.key === " ") { e.preventDefault(); toggle(); } if (e.key !== "Escape") e.stopPropagation(); };
  return <>
    <div className="nl-slice-kinds">{kindsIn(paths).map((k) => <span key={k}><i style={{ background: `var(${COLOURS[k]})` }} aria-hidden="true" />{SLICE_KINDS[k]}</span>)}</div>
    <div className="nl-slice-layer">
      <output data-testid="slicer-at" title={`${l.z.toFixed(2)} mm above the bed`}>{words}</output>
      <input ref={first} type="range" min={1} max={last} step={1} value={at.layer} aria-label="Layer" aria-valuetext={`${at.layer <= paths.raft ? `Raft ${at.layer} of ${paths.raft}` : `Layer ${words} of ${last - paths.raft}`}, ${l.z.toFixed(2)} mm`} data-testid="slicer-layer"
        onKeyDown={own} onChange={(e) => { setPlay(false); setAt({ layer: Number(e.target.value), f: 1 }); }} />
    </div>
    <div className="nl-slice-time">
      <button type="button" className="mini" aria-label={play ? "Pause" : "Play"} title={play ? "Pause" : "Play"} onClick={toggle}>{play ? "⏸" : "▶"}</button>
      <input type="range" min={0} max={1000} step={1} value={Math.round(at.f * 1000)} aria-label="Time in this layer" aria-valuetext={`${time} since the start`} data-testid="slicer-time"
        onKeyDown={own} onChange={(e) => { setPlay(false); setAt({ ...at, f: Number(e.target.value) / 1000 }); }} />
      <output data-testid="slicer-clock">{time}</output>
    </div>
  </>;
}

/** Everything a person looks up now and then, behind one small button; "!" when the slicer warned of something. */
function More({ r, why }: { r: SliceResult; why?: string | undefined }) {
  const [open, setOpen] = useState(false), warned = [...r.warnings, ...(r.left ?? []), ...(why ? [why] : [])], n = (x: number) => +x.toFixed(1);
  return <>
    <button type="button" className={`mini nl-slice-more${warned.length ? " warned" : ""}`} aria-expanded={open} aria-label={warned.length ? `Details, ${warned.length} warning${warned.length === 1 ? "" : "s"}` : "Details"} title={warned.length ? "Something to look at" : "Details"} data-testid="slicer-more" onClick={() => setOpen(!open)}>{warned.length ? "!" : "i"}</button>
    {open && <div className="nl-slice-details reading-surface" data-testid="slicer-details">
      {r.warnings.map((w) => <p key={w} className="warned">Cura warns: {w}.</p>)}
      {(r.left ?? []).map((w) => <p key={w} className="warned">{w}.</p>)}
      {why && <p>{why}</p>}
      <p>{r.size.map(n).join(" × ")} mm, {r.layers} layers of {r.used.layerHeight} mm{r.raft ? `, on a raft of ${r.raft}` : ""}.</p>
      <p>Infill {r.used.infill} %, {r.used.supports ? "with supports" : "no supports"}{r.used.bed === "none" || r.raft ? "" : `, ${r.used.bed}`}. Nozzle {r.used.nozzleTemperature} °C, bed {r.used.bedTemperature} °C.</p>
      {r.profile && <p>Your own profile "{r.profile}".</p>}
      {r.changed?.map((c) => <p key={c}>{c}: your change in Cura.</p>)}
      {r.grams === undefined && <p>No weight: the material in Cura has no density.</p>}
      <p>Estimated by {r.program}.</p>
    </div>}
  </>;
}

/** "2 h 23 min", as Cura's window writes it. */
function timeOf(s: number): string {
  const m = Math.round(s / 60), h = Math.floor(m / 60);
  return h ? `${h} h ${String(m % 60).padStart(2, "0")} min` : m || s < 1 ? `${m} min` : `${Math.round(s)} s`;
}
const kindsIn = (p: SliceLayers) => { const all = new Set<number>(); for (const l of p.layers) for (let i = 0; i < l.runs.length; i += 3) all.add(l.runs[i]!); return [...all].sort((a, b) => a - b); };

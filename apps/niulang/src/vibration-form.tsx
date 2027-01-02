/**
 * Natural frequencies by hand (batch 46 item 11, Niulang 0261), from the part's card or find a command: rows under the
 * 3D view, beside the strength simulation's (strength-form.tsx), whose held faces, material and mesh size they share.
 * Run; the first few frequencies as a list, and the shape of each swinging slowly on the part, drawn much larger than
 * it is. Goes through `vibration.*` and `strength.set` / `strength.stop` (the agent's niulang_vibration tools).
 */
import { useEffect, useRef, useState } from "react";
import { gb, hzWords, SHAPE_EXAGGERATED, sig, type VibrationView, vibrationLines } from "@niulang/core";
import { useNiulang } from "./state.tsx";
import { SCALE_CSS } from "@qixi/view3d/strength-colours";
import { cancelStrength, patch, put, strengthNow, useStrength } from "./strength-open.tsx";
import { num, numBox, StudyChips, useMeshSize, ValuesRow } from "./strength-parts.tsx";

/** The largest movement drawn, as a share of the part's size (a choice, to be seen well; the rows say it isn't the real one). */
const SWING = 0.08;

export function VibrationForm() {
  const s = useNiulang(), o = useStrength("vibration");
  const [mode, setMode] = useState<number>();
  // A computer set to less motion shows the shape still; it moves only when asked to.
  const [moving, setMoving] = useState(() => !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [values, setValues] = useState(false);
  const [speed, setSpeed] = useState<{ rpm: string; what: string }>(); // while it is typed
  const mesh = useMeshSize(s.setError);
  const item = s.model?.id, bodies = s.bodies;
  useEffect(() => { const now = strengthNow("vibration"); if (now && (now.item !== item || (bodies.length && !bodies.some((b) => b.key === now.key)))) put(undefined); }, [item, bodies]);

  const who = o && `${o.item}\n${o.body}`, view = o?.vibration;
  const busy = view?.job?.state === "running" || view?.job?.state === "stopping";
  const take = (v: VibrationView, for_: string) => { const now = strengthNow("vibration"); if (now && `${now.item}\n${now.body}` === for_) patch({ vibration: v }); };
  useEffect(() => {
    const now = strengthNow("vibration");
    if (!who || !now) return;
    const { item, body } = now;
    let live = true, timer: number | undefined;
    const read = () => s.call("vibration.get", { item, body }).then((v) => {
      if (!live) return;
      take(v, who);
      if (v.job?.state === "running" || v.job?.state === "stopping") timer = window.setTimeout(read, 1000);
    }, (e: Error) => { if (live) { put(undefined); s.setError(e.message); } });
    void read();
    return () => { live = false; window.clearTimeout(timer); };
  }, [who, s.rev, busy]);

  // The last answer's shapes, once per answer; the first is shown at once when a run this row watched ends.
  const result = view?.result, ran = useRef(false);
  if (busy) ran.current = true;
  useEffect(() => {
    const now = strengthNow("vibration");
    if (!who || !now || !result) return;
    const { item, body } = now, show = ran.current && !busy;
    if (show) ran.current = false;
    if (now.shapes?.name === result.field) return;
    void s.call("vibration.field", { item, body }).then((f) => {
      const then = strengthNow("vibration");
      if (!then || `${then.item}\n${then.body}` !== who) return;
      patch({ shapes: { name: result.field, ...(f.field ? { data: f.field } : { why: f.why ?? "" }) } });
      if (show && f.field) setMode(0);
    }, (e: Error) => s.setError(e.message));
  }, [who, result?.field, busy]);

  const field = o?.shapes?.name === result?.field ? o?.shapes?.data : undefined;
  const at = mode !== undefined && field?.shapes[mode] ? mode : undefined, setting = at === undefined;
  // The held faces are lit only while the part itself shows.
  useEffect(() => { patch({ show: setting ? "part" : "move" }); }, [setting, who]);
  useEffect(() => {
    const v = s.viewer.current;
    if (!v || !o) return;
    if (at === undefined || !field) { v.setStrength(undefined); return; }
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    field.position.forEach((x, i) => { lo[i % 3] = Math.min(lo[i % 3]!, x); hi[i % 3] = Math.max(hi[i % 3]!, x); });
    const size = Math.hypot(...lo.map((x, k) => hi[k]! - x));
    v.setStrength({ body: o.key, field: { position: field.position, index: field.index, move: field.shapes[at]!, stress: new Array<number>(field.position.length / 3).fill(0) }, by: "move", top: 1, larger: SWING * size, mark: result!.shapes[at]!.at });
    v.swingStrength(moving);
    return () => v.setStrength(undefined);
  }, [o?.key, field, at, moving, s.loaded, s.dark]);

  if (!o || !s.model) return null;
  const again = async () => take(await s.call("vibration.get", { item: o.item, body: o.body }), who!);
  /** Through the strength simulation's setup, which the two share. */
  const setShared = (label: string, p: object) => s.run(label, async () => { await s.call("strength.set", { item: o.item, body: o.body, ...p } as never); await again(); setMode(undefined); });
  const set = (label: string, p: object) => s.run(label, async () => take(await s.call("vibration.set", { item: o.item, body: o.body, ...p } as never), who!));
  const start = () => { if (!mesh.flush()) return; s.setCard(undefined); void s.run("Starting…", async () => { await mesh.saving(); take(await s.call("vibration.run", { item: o.item, body: o.body } as never), who!); setMode(undefined); }); };
  const picked = s.picked?.body === o.key ? s.picked.faces : [], v = s.viewer.current;
  const flat = picked.length > 0 && picked.every((f) => v?.faceFit(o.key, f)?.surface === "plane");
  const hold = (how: "fixed" | "slide") => void setShared("Holding the face…", { hold: { faces: picked, how } }).then(() => { s.setPicked(undefined); s.setCard(undefined); });
  const given = view?.setup.speed, m = view?.material;
  const saveSpeed = () => {
    if (!speed) return;
    const rpm = num(speed.rpm);
    if (speed.rpm.trim() ? !(rpm! > 0) : !!speed.what.trim()) return s.setError("Type the speed in turns a minute, larger than 0");
    void set("Comparing…", { speed: rpm ? { rpm, what: speed.what } : null }).then(() => setSpeed(undefined));
  };
  const typed = speed ?? { rpm: given?.rpm.toString() ?? "", what: given?.what ?? "" };
  const lines = result ? vibrationLines(result, view!.stale, given) : [];
  const running = busy ? view?.job : undefined, ended = !busy && view?.job && view.job.state !== "done" ? view.job : undefined;
  return (
    <div className="nl-strength" data-testid="vibration-form" role="group" aria-label="Natural frequencies">
      <div className="nl-tool-row">
        <StudyChips now="vibration" />
        {view?.holds.map((h) => (
          <span key={h.id} className={`badge${view.free ? " muted" : ""}`} data-strength={h.id}>
            <span className={h.lost ? "level-fail" : undefined}>{h.lost ? `✕ ${h.lost}` : h.text}</span>{" "}
            <button type="button" className="link" aria-label={`Remove ${h.text}`} onClick={() => void setShared("Removing…", { remove: [h.id] })}>Remove</button>
          </span>
        ))}
        {view && (view.holds.length
          ? <span className="nl-chips">{([false, true] as const).map((x) => <button key={String(x)} type="button" className={`chip${view.free === x ? " on" : ""}`} aria-pressed={view.free === x} title={x ? "As if floating: nothing holds it" : "Held where the strength simulation holds it"} onClick={() => void set("Setting…", { free: x })}>{x ? "Floating free" : "Held there"}</button>)}</span>
          : <span className="nl-small muted">Nothing holds it, so it is taken as floating free. Click a face and hold it still, as it is fastened.</span>)}
        <button type="button" className="mini nl-strength-close" onClick={() => cancelStrength()}>Close</button>
      </div>
      {view && !running && setting && (
        <div className="nl-tool-row" data-testid="vibration-setup" data-picks>
          <span className="nl-small" role="status">{picked.length ? `${picked.length} face${picked.length === 1 ? "" : "s"} picked:` : "No face picked:"}</span>
          <button type="button" className="mini" disabled={!picked.length} onClick={() => hold("fixed")}>Hold still</button>
          <button type="button" className="mini" disabled={!flat} title={picked.length && !flat ? "Only a flat face can be held so it may slide" : "Held square to the face; free to slide in its plane"} onClick={() => hold("slide")}>Hold, may slide</button>
          <span className="nl-small" data-testid="vibration-material" title={m?.source}>{m?.words ?? (view.material.youngs ? "Given values" : "No material")}{m?.youngs !== undefined ? ` · stiffness ${sig(m.youngs)} MPa` : ""}{m?.density !== undefined ? ` · density ${sig(m.density)} g/cm³` : ""}</span>
          <button type="button" className="mini" aria-expanded={values} onClick={() => setValues(!values)}>Its values…</button>
          {mesh.box(view.size, view.autoSize, (size) => setShared("Setting the mesh size…", { size }))}
          {!view.missing && <button type="button" className="primary" disabled={!!view.blocked.length || !!view.most?.short} onMouseDown={(e) => e.preventDefault() /* as strength-form.tsx: leaving the box would move the rows under the press */} onClick={start}>{result ? "Run again" : "Run"}</button>}
          {view.blocked.length > 0 && !view.missing && <span className="nl-small muted" data-testid="vibration-blocked">Can't run yet: {view.blocked.join("; ")}.</span>}
          {!view.blocked.length && !view.missing && view.most && <span className="nl-small muted">{view.most.short ? `Can't run now: ${view.most.short}.` : `Takes at most ${view.most.memory ? `${gb(view.most.memory)} of memory and ` : ""}${view.most.minutes} min.`}</span>}
        </div>
      )}
      {view && values && !running && setting && <ValuesRow own={view.own} known={m} say={s.setError} save={(material) => void setShared("Setting the material's values…", { material }).then(() => setValues(false))} />}
      {view?.missing && <div className="nl-tool-row"><span className="nl-small" role="status" data-testid="vibration-missing">{view.missing}</span></div>}
      {running && (
        <div className="nl-tool-row" data-testid="vibration-running">
          <span className="nl-small" role="status">{running.text} · {running.seconds} s</span>
          <button type="button" className="mini" disabled={running.state === "stopping"} onClick={() => void s.run("Stopping…", async () => { await s.call("strength.stop", {}); await again(); })}>Stop</button>
          <span className="nl-small muted">You can go on working meanwhile.</span>
        </div>
      )}
      {ended && <div className="nl-tool-row"><span className="nl-small" role="status" data-testid="vibration-ended">{ended.state === "stopped" ? "The last run was stopped." : `✕ No answer: ${ended.error}.`}</span></div>}
      {result && !running && (
        <div className="nl-tool-row" data-testid="vibration-result" data-stale={view!.stale ? "1" : undefined}>
          {field && (
            <span className="nl-chips">
              <button type="button" className={`chip${setting ? " on" : ""}`} aria-pressed={setting} onClick={() => setMode(undefined)}>Part</button>
              {result.shapes.map((x, i) => <button key={i} type="button" className={`chip${at === i ? " on" : ""}`} aria-pressed={at === i} aria-label={`Shape ${i + 1}, ${hzWords(x.hz)}`} onClick={() => setMode(i)}>{i + 1}: {hzWords(x.hz)}</button>)}
            </span>
          )}
          {!setting && <button type="button" className="mini" onClick={() => setMoving(!moving)}>{moving ? "Stop moving" : "Move it"}</button>}
          {!setting && <span className="nl-small nl-strength-scale" data-testid="vibration-scale">stays still <span className="nl-strength-bar" style={{ background: SCALE_CSS }} aria-hidden="true" /> moves most</span>}
          {!setting && <span className="nl-small muted">{SHAPE_EXAGGERATED}</span>}
          {!setting && view!.stale && !view!.blocked.length && !view!.missing && <button type="button" className="primary" onClick={start}>Run again</button>}
          {o.shapes?.why && <span className="nl-small muted">No shapes: {o.shapes.why}.</span>}
          <span className="nl-small">compare with a motor or fan at</span>{numBox(typed.rpm, (rpm) => setSpeed({ ...typed, rpm }), "Speed (turns a minute)", saveSpeed)}<span className="nl-small">turns a minute</span>
          <input className="field-input nl-strength-from" type="text" value={typed.what} aria-label="What turns" placeholder="what turns, such as the fan" onChange={(e) => setSpeed({ ...typed, what: e.target.value })}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); saveSpeed(); } }} />
          <button type="button" className="mini" disabled={!speed} onClick={saveSpeed}>Compare</button>
          <div className="nl-strength-lines">
            {lines.map((l, i) => <p key={i} className={`nl-small${l.startsWith("OUT OF DATE") ? " level-fail" : ""}`}>{l}</p>)}
          </div>
        </div>
      )}
    </div>
  );
}

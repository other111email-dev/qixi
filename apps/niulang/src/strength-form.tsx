/**
 * Strength simulation by hand (batch 44 n2, Niulang 0251), from the part's card or find a command: rows under the 3D
 * view, like the other tools. Pick a face and say it is held, or give it a force or a pressure; Run; the answer in
 * words, with the stress or the movement in colour on the part. What is set is kept with the part; the rows only show it.
 * Goes through `strength.*` (the agent's niulang_strength tools). The colours lie over the part while these rows are open.
 */
import { useEffect, useRef, useState } from "react";
import { ESTIMATE, gb, resultLines, sig, type StrengthView, type Vec3 } from "@niulang/core";
import { useNiulang } from "./state.tsx";
import { drawnLarger, SCALE_CSS } from "./strength-colours.ts";
import { cancelStrength, type Open, patch, put, type Show, strengthNow, useStrength } from "./strength-open.tsx";
import type { Viewer } from "./viewer.ts";

/** An arrow for each loaded face, the way it pushes: at a flat face's middle. A round face's pressure has no one way. */
function arrowsOf(o: Open, v: Viewer): { at: Vec3; dir: Vec3 }[] {
  const out: { at: Vec3; dir: Vec3 }[] = [];
  for (const l of o.view?.setup.loads ?? []) for (const f of l.refs.flatMap((r) => v.facesOfRefOn(o.key, r))) {
    const fit = v.faceFit(o.key, f);
    if (!fit) continue;
    if (l.kind === "force") out.push({ at: fit.centroid, dir: l.force });
    else if (fit.surface === "plane" && fit.normal) out.push({ at: fit.centroid, dir: fit.normal.map((x) => (l.pressure > 0 ? -x : x)) as unknown as Vec3 });
  }
  return out;
}

const WAYS = { into: "into the face", out: "out of the face", "+x": "along X", "-x": "along −X", "+y": "along Y", "-y": "along −Y", "+z": "along Z", "-z": "along −Z" } as const;
type Way = keyof typeof WAYS;
const axis = (w: string): Vec3 => { const x = w[0] === "-" ? -1 : 1; return [w[1] === "x" ? x : 0, w[1] === "y" ? x : 0, w[1] === "z" ? x : 0]; };
const num = (x: string) => (x.trim() && Number.isFinite(Number(x)) ? Number(x) : undefined);

export function StrengthForm() {
  const s = useNiulang(), o = useStrength();
  const [force, setForce] = useState(""), [way, setWay] = useState<Way>("into"), [pressure, setPressure] = useState("");
  const [values, setValues] = useState<{ youngs: string; poisson: string; yield: string; from: string }>();
  const [meshSize, setMeshSize] = useState<string>(); // while it is typed
  const saving = useRef<Promise<unknown>>(Promise.resolve()); // clicking Run saves a size just typed first
  const item = s.model?.id, bodies = s.bodies;
  // Another part opened, or the body gone: the rows close.
  useEffect(() => { const now = strengthNow(); if (now && (now.item !== item || (bodies.length && !bodies.some((b) => b.key === now.key)))) put(undefined); }, [item, bodies]);

  const who = o && `${o.item}\n${o.body}`;
  const busy = o?.view?.job?.state === "running" || o?.view?.job?.state === "stopping";
  const take = (view: StrengthView, for_: string) => { const now = strengthNow(); if (now && `${now.item}\n${now.body}` === for_) patch({ view }); };
  // Read when opened, when the part or what is set changes (anyone's change), and each second while it runs.
  useEffect(() => {
    const now = strengthNow();
    if (!who || !now) return;
    const { item, body } = now;
    let live = true, timer: number | undefined;
    const read = () => s.call("strength.get", { item, body }).then((v) => {
      if (!live) return;
      take(v, who);
      if (v.job?.state === "running" || v.job?.state === "stopping") timer = window.setTimeout(read, 1000);
    }, (e: Error) => { if (live) { put(undefined); s.setError(e.message); } });
    void read();
    return () => { live = false; window.clearTimeout(timer); };
  }, [who, s.rev, busy]);

  // The last answer's colours, once per answer; shown at once when a run this row watched ends.
  const result = o?.view?.result, ran = useRef(false);
  if (busy) ran.current = true;
  useEffect(() => {
    const now = strengthNow();
    if (!who || !now || !result) return;
    const { item, body } = now, show = ran.current && !busy;
    if (show) ran.current = false;
    if (now.field?.name === result.field) return;
    void s.call("strength.field", { item, body }).then((f) => {
      const then = strengthNow();
      if (!then || `${then.item}\n${then.body}` !== who) return;
      patch({ field: { name: result.field, ...(f.field ? { data: f.field } : { why: f.why ?? "" }) }, ...(show && f.field ? { show: "stress" } : {}) });
    }, (e: Error) => s.setError(e.message));
  }, [who, result?.field, busy]);

  const last = result?.passes[result.passes.length - 1];
  const field = o?.field?.name === result?.field ? o?.field?.data : undefined;
  const show: Show = field ? o!.show : "part";
  const fits = field ? field.position : [];
  const size = field ? Math.hypot(...[0, 1, 2].map((k) => { let lo = Infinity, hi = -Infinity; for (let i = k; i < fits.length; i += 3) { lo = Math.min(lo, fits[i]!); hi = Math.max(hi, fits[i]!); } return hi - lo; })) : 0;
  const larger = last ? drawnLarger(last.move.most, size) : 1;
  // The colours' top is the stress to go by; at an endless corner more than that is the top colour too, and said.
  const top = show === "move" ? last?.move.most ?? 0 : result?.verdict.stress ?? last?.peak.stress ?? 0;
  const over = show === "stress" && !!last && last.peak.stress > top * 1.001;
  useEffect(() => {
    const v = s.viewer.current;
    if (!v || !o) return;
    if (show === "part" || !field || !last) v.setStrength(undefined);
    else v.setStrength({ body: o.key, field, by: show, top, larger: show === "move" ? larger : 0, mark: show === "move" ? last.move.at : result!.verdict.at ?? last.peak.at });
    return () => v.setStrength(undefined);
  }, [o?.key, field, show, top, larger, s.loaded, s.dark]);
  useEffect(() => {
    const v = s.viewer.current;
    if (!v || !o) return;
    v.setLoadArrows(show === "part" ? arrowsOf(o, v) : []);
    return () => v.setLoadArrows([]);
  }, [o?.key, o?.view, show, s.loaded, s.dark]);

  if (!o || !s.model) return null;
  const view = o.view;
  const set = (label: string, p: object) => s.run(label, async () => { take(await s.call("strength.set", { item: o.item, body: o.body, ...p } as never), who!); patch({ show: "part" }); });
  // The face is dealt with: its card would lie over the part.
  const done = () => { s.setPicked(undefined); s.setCard(undefined); };
  const start = () => { if (!saveSize()) return; s.setCard(undefined); void s.run("Starting the simulation…", async () => { await saving.current; take(await s.call("strength.run", { item: o.item, body: o.body } as never), who!); patch({ show: "part" }); }); };
  const picked = s.picked?.body === o.key ? s.picked.faces : [];
  const v = s.viewer.current;
  const fit = picked.length ? v?.faceFit(o.key, picked[0]!) : undefined;
  const flat = !!fit && picked.every((f) => { const x = v?.faceFit(o.key, f); return x?.surface === "plane" && !!x.normal && !!fit.normal && x.normal.every((c, k) => Math.abs(c - fit.normal![k]!) < 1e-6); });
  const n = num(force), p = num(pressure);
  const sloped = (way === "into" || way === "out") && picked.length > 0 && !flat;
  const addForce = () => {
    if (!picked.length) return s.setError("Click the face the force is on first");
    if (!n) return s.setError("Type the force first, in newtons");
    if (sloped) return s.setError("This face isn't flat, so “into it” is no one direction: choose one along X, Y or Z, or give a pressure");
    const dir = way === "into" || way === "out" ? (fit!.normal!.map((x) => (way === "into" ? -x : x)) as unknown as Vec3) : axis(way);
    void set("Adding the force…", { load: { faces: picked, force: dir.map((x) => x * n + 0) } }).then(() => { setForce(""); done(); });
  };
  const addPressure = () => {
    if (!picked.length) return s.setError("Click the face the pressure is on first");
    if (!p) return s.setError("Type the pressure first, in MPa");
    void set("Adding the pressure…", { load: { faces: picked, pressure: p } }).then(() => { setPressure(""); done(); });
  };
  const hold = (how: "fixed" | "slide") => {
    if (!picked.length) return s.setError("Click the face that is held first");
    void set("Holding the face…", { hold: { faces: picked, how } }).then(done);
  };
  const box = (value: string, on: (x: string) => void, label: string, enter?: () => void, placeholder = "") => (
    <input className="field-input nl-num" type="text" inputMode="decimal" spellCheck={false} value={value} aria-label={label} placeholder={placeholder} onChange={(e) => on(e.target.value)}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); enter?.(); } else if (e.key === "Escape") { e.preventDefault(); cancelStrength(); } }} />
  );
  const m = view?.material, own = view?.setup.material;
  const down = view?.setup.gravity;
  const downIs = (w: string) => !!down && axis(w).every((x, k) => Math.abs(x - down[k]!) < 1e-9);
  const saveValues = () => {
    const bad = (["youngs", "poisson", "yield"] as const).find((k) => values![k].trim() && num(values![k]) === undefined);
    if (bad) return s.setError("A material value is a number");
    void set("Setting the material's values…", { material: { youngs: num(values!.youngs) ?? null, poisson: num(values!.poisson) ?? null, yield: num(values!.yield) ?? null, from: values!.from.trim() || null } }).then(() => setValues(undefined));
  };
  /** False: what was typed is no size. */
  const saveSize = (): boolean => {
    if (meshSize === undefined) return true;
    const x = num(meshSize);
    if (meshSize.trim() && !(x! > 0)) {
      s.setError("The mesh size is a number of mm, larger than 0; empty is automatic");
      return false;
    }
    setMeshSize(undefined);
    if ((x ?? null) !== (view?.setup.size ?? null)) saving.current = set("Setting the mesh size…", { size: x ?? null });
    return true;
  };
  const auto = view?.autoSize;
  const lines = result ? resultLines(result, view!.stale) : [];
  // Looking at the answer: the rows that set it up make room for the part; Part brings them back.
  const setting = show === "part";
  const running = view?.job && busy ? view.job : undefined;
  const ended = view?.job && !busy && view.job.state !== "done" ? view.job : undefined;
  return (
    <div className="nl-strength" data-testid="strength-form" role="group" aria-label="Strength simulation">
      <div className="nl-tool-row">
        <span className="nl-small"><b>Strength</b></span>
        {view && [...view.setup.holds, ...view.setup.loads].map((x) => (
          <span key={x.id} className="badge" data-strength={x.id}>
            <span className={view.words[x.id]!.lost ? "level-fail" : undefined}>{view.words[x.id]!.lost ? `✕ ${view.words[x.id]!.lost}` : view.words[x.id]!.text}</span>{" "}
            <button type="button" className="link" aria-label={`Remove ${view.words[x.id]!.text}`} onClick={() => void set("Removing…", { remove: [x.id] })}>Remove</button>
          </span>
        ))}
        {view && !view.setup.holds.length && !view.setup.loads.length && <span className="nl-small muted">Click a face of the part, then say here that it is held, or what pushes on it.</span>}
        <button type="button" className="mini nl-strength-close" onClick={() => cancelStrength()}>Close</button>
      </div>
      {!running && setting && (
        <div className="nl-tool-row" data-testid="strength-add" data-picks>
          <span className="nl-small" role="status">{picked.length ? `${picked.length} face${picked.length === 1 ? "" : "s"} picked:` : "No face picked:"}</span>
          <button type="button" className="mini" disabled={!picked.length} onClick={() => hold("fixed")}>Hold still</button>
          <button type="button" className="mini" disabled={!picked.length || !flat} title={picked.length && !flat ? "Only a flat face can be held so it may slide" : "Held square to the face; free to slide in its plane"} onClick={() => hold("slide")}>Hold, may slide</button>
          <span className="nl-small">force</span>{box(force, setForce, "Force (N)", addForce)}<span className="nl-small">N</span>
          <select className="field-input nl-strength-way" aria-label="Which way the force pushes" value={way} onChange={(e) => setWay(e.target.value as Way)}>{(Object.keys(WAYS) as Way[]).map((w) => <option key={w} value={w}>{WAYS[w]}</option>)}</select>
          <button type="button" className="mini" disabled={!picked.length || !n} onClick={addForce}>Add force</button>
          <span className="nl-small">pressure</span>{box(pressure, setPressure, "Pressure (MPa)", addPressure)}<span className="nl-small">MPa</span>
          <button type="button" className="mini" disabled={!picked.length || !p} onClick={addPressure}>Add pressure</button>
        </div>
      )}
      {view && !running && setting && (
        <div className="nl-tool-row">
          <span className="nl-small">own weight</span>
          <select className="field-input nl-strength-way" aria-label="Its own weight" value={down ? (["-z", "+z", "-y", "+y", "-x", "+x"].find(downIs) ?? "other") : ""} onChange={(e) => { if (e.target.value !== "other") void set("Setting its weight…", { gravity: e.target.value ? axis(e.target.value) : null }); }}>
            <option value="">not counted</option>
            {(["-z", "+z", "-y", "+y", "-x", "+x"] as const).map((w) => <option key={w} value={w}>down is {WAYS[w]}</option>)}
            {down && !["-z", "+z", "-y", "+y", "-x", "+x"].some(downIs) && <option value="other">down is ({down.map((x) => sig(x)).join(", ")})</option>}
          </select>
          <span className="nl-small" data-testid="strength-material" title={m?.source}>
            {m?.words ?? (own ? "Given values" : "No material")}{m?.youngs !== undefined ? ` · stiffness ${sig(m.youngs)} MPa` : ""}{m?.poisson !== undefined ? ` · Poisson's ratio ${m.poisson}` : ""}{m?.yield !== undefined ? ` · yield strength ${sig(m.yield)} MPa` : " · no yield strength, so no safety factor"}
          </span>
          <button type="button" className="mini" aria-expanded={!!values} onClick={() => setValues(values ? undefined : { youngs: own?.youngs?.toString() ?? "", poisson: own?.poisson?.toString() ?? "", yield: own?.yield?.toString() ?? "", from: own?.from ?? "" })}>Its values…</button>
          <span className="nl-small" title="The first mesh's size; a second one, 1.6 times finer, checks it. Larger is quicker and takes less memory. Empty: automatic, made larger where the finer mesh wouldn't fit">mesh size</span>
          <span onBlur={saveSize}>{box(meshSize ?? view.setup.size?.toString() ?? "", setMeshSize, "Mesh size (mm)", saveSize, auto !== undefined ? `auto ${sig(auto)}` : "auto")}</span><span className="nl-small">mm</span>
          {!view.missing && <button type="button" className="primary" disabled={!!view.blocked.length || !!view.most?.short} onMouseDown={(e) => e.preventDefault() /* leaving the box would save and move the rows under the press, and the click would be lost; start saves it */} onClick={start}>{result ? "Run again" : "Run"}</button>}
          {view.blocked.length > 0 && !view.missing && <span className="nl-small muted" data-testid="strength-blocked">Can't run yet: {view.blocked.join("; ")}.</span>}
          {!view.blocked.length && !view.missing && view.most && <span className="nl-small muted" data-testid="strength-most">{view.most.short ? `Can't run now: ${view.most.short}.` : `Takes at most ${view.most.memory ? `${gb(view.most.memory)} of memory and ` : ""}${view.most.minutes} min.`}</span>}
        </div>
      )}
      {view && values && !running && setting && (
        <div className="nl-tool-row" data-testid="strength-values">
          <span className="nl-small">For this part, from its data sheet:</span>
          <span className="nl-small">stiffness (Young's modulus)</span>{box(values.youngs, (x) => setValues({ ...values, youngs: x }), "Stiffness, Young's modulus (MPa)", saveValues, view.setup.material?.youngs ? "" : m?.youngs?.toString())}<span className="nl-small">MPa</span>
          <span className="nl-small">Poisson's ratio</span>{box(values.poisson, (x) => setValues({ ...values, poisson: x }), "Poisson's ratio", saveValues, m?.poisson?.toString())}
          <span className="nl-small">yield strength</span>{box(values.yield, (x) => setValues({ ...values, yield: x }), "Yield strength (MPa)", saveValues, m?.yield?.toString())}<span className="nl-small">MPa</span>
          <input className="field-input nl-strength-from" type="text" value={values.from} aria-label="Where the values are from" placeholder="where they are from" onChange={(e) => setValues({ ...values, from: e.target.value })}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); saveValues(); } }} />
          <button type="button" className="mini" onClick={saveValues}>Save</button>
        </div>
      )}
      {view?.missing && <div className="nl-tool-row"><span className="nl-small" role="status" data-testid="strength-missing">{view.missing}</span></div>}
      {running && (
        <div className="nl-tool-row" data-testid="strength-running">
          <span className="nl-small" role="status">{running.text} · {running.seconds} s</span>
          <button type="button" className="mini" disabled={running.state === "stopping"} onClick={() => void s.run("Stopping…", async () => { await s.call("strength.stop", {}); take(await s.call("strength.get", { item: o.item, body: o.body }), who!); })}>Stop</button>
          <span className="nl-small muted">You can go on working meanwhile.</span>
        </div>
      )}
      {ended && <div className="nl-tool-row"><span className="nl-small" role="status" data-testid="strength-ended">{ended.state === "stopped" ? "The last run was stopped." : `✕ No answer: ${ended.error}.`}</span></div>}
      {result && !running && (
        <div className="nl-tool-row" data-testid="strength-result" data-stale={view!.stale ? "1" : undefined}>
          {field && <span className="nl-chips">{(["part", "stress", "move"] as const).map((x) => <button key={x} type="button" className={`chip${show === x ? " on" : ""}`} aria-pressed={show === x} onClick={() => patch({ show: x })}>{x === "part" ? "Part" : x === "stress" ? "Stress" : "Movement"}</button>)}</span>}
          {show !== "part" && (
            <span className="nl-small nl-strength-scale" data-testid="strength-scale">
              0 <span className="nl-strength-bar" style={{ background: SCALE_CSS }} aria-hidden="true" /> {over ? "over " : ""}{sig(top)} {show === "move" ? `mm · drawn ${larger === 1 ? "as large as it is" : `${larger.toLocaleString("en")} times larger`}` : "MPa"}
            </span>
          )}
          {!setting && view!.stale && !view!.blocked.length && !view!.missing && <button type="button" className="primary" onClick={start}>Run again</button>}
          {o.field?.why && <span className="nl-small muted">No colours: {o.field.why}.</span>}
          <div className="nl-strength-lines">
            {lines.map((l, i) => <p key={i} className={`nl-small${l === ESTIMATE ? " muted" : l.startsWith("OUT OF DATE") || l.startsWith("It is past") ? " level-fail" : l.startsWith("Sharp") ? " level-warn" : ""}`}>{l}</p>)}
          </div>
        </div>
      )}
    </div>
  );
}

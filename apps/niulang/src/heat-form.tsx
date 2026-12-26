/**
 * Steady heat by hand (batch 46 item 11, Niulang 0261), from the part's card or find a command: rows under the 3D view,
 * beside the strength simulation's. Pick a face and give it watts, a temperature, or cooling by air; Run; the hottest
 * and coldest places, the heat in beside the heat out, and the temperatures in colour on the part. One box asks for how it
 * warms up as well (batch 49 item 5: a live run needs that for a circuit's own heat). Goes through
 * `heat.*` (the agent's niulang_heat tools), the mesh size through `strength.set`.
 */
import { useEffect, useRef, useState } from "react";
import { AIR_RANGES, celsiusWords, gb, heatLines, type HeatView, sig } from "@niulang/core";
import { useNiulang } from "./state.tsx";
import { SCALE_CSS } from "@qixi/view3d/strength-colours";
import { cancelStrength, patch, put, strengthNow, useStrength } from "./strength-open.tsx";
import { num, numBox, StudyChips, useMeshSize } from "./strength-parts.tsx";

/** The last start temperature each body had, for when its time is ticked again; kept while the page is open, as the form goes with its cell. */
const lastStart = new Map<string, number>();

export function HeatForm() {
  const s = useNiulang(), o = useStrength("heat");
  const [watts, setWatts] = useState(""), [kept, setKept] = useState(""), [h, setH] = useState(""), [air, setAir] = useState("");
  const [conducts, setConducts] = useState<{ value: string; from: string; heats: string; heatsFrom: string }>(); // while its row is open
  const mesh = useMeshSize(s.setError);
  const item = s.model?.id, bodies = s.bodies;
  useEffect(() => { const now = strengthNow("heat"); if (now && (now.item !== item || (bodies.length && !bodies.some((b) => b.key === now.key)))) put(undefined); }, [item, bodies]);

  const who = o && `${o.item}\n${o.body}`, view = o?.heat;
  const busy = view?.job?.state === "running" || view?.job?.state === "stopping";
  /** The start temperature as it is typed. */
  const [typed, setTyped] = useState<{ of: string; text: string }>();
  const begin = typed && typed.of === who ? typed.text : undefined, setBegin = (text: string | undefined) => setTyped(text === undefined ? undefined : { of: who!, text });
  const take = (v: HeatView, for_: string) => { const now = strengthNow("heat"); if (now && `${now.item}\n${now.body}` === for_) patch({ heat: v }); };
  useEffect(() => {
    const now = strengthNow("heat");
    if (!who || !now) return;
    const { item, body } = now;
    let live = true, timer: number | undefined;
    const read = () => s.call("heat.get", { item, body }).then((v) => {
      if (!live) return;
      take(v, who);
      if (v.job?.state === "running" || v.job?.state === "stopping") timer = window.setTimeout(read, 1000);
    }, (e: Error) => { if (live) { put(undefined); s.setError(e.message); } });
    void read();
    return () => { live = false; window.clearTimeout(timer); };
  }, [who, s.rev, busy]);

  // The last answer's colours, once per answer; shown at once when a run this row watched ends.
  const result = view?.result, ran = useRef(false);
  if (busy) ran.current = true;
  useEffect(() => {
    const now = strengthNow("heat");
    if (!who || !now || !result) return;
    const { item, body } = now, show = ran.current && !busy;
    if (show) ran.current = false;
    if (now.warmth?.name === result.field) return;
    void s.call("heat.field", { item, body }).then((f) => {
      const then = strengthNow("heat");
      if (!then || `${then.item}\n${then.body}` !== who) return;
      patch({ warmth: { name: result.field, ...(f.field ? { data: f.field } : { why: f.why ?? "" }) }, ...(show && f.field ? { show: "stress" } : {}) });
    }, (e: Error) => s.setError(e.message));
  }, [who, result?.field, busy]);

  const field = o?.warmth?.name === result?.field ? o?.warmth?.data : undefined;
  const setting = !field || o!.show === "part", last = result?.passes[result.passes.length - 1];
  const low = last?.coldest.celsius ?? 0, high = last?.hottest.celsius ?? 0;
  useEffect(() => {
    const v = s.viewer.current;
    if (!v || !o) return;
    if (setting || !field || !last) v.setStrength(undefined);
    else v.setStrength({ body: o.key, field: { position: field.position, index: field.index, move: new Array<number>(field.position.length).fill(0), stress: field.celsius.map((t) => t - low) }, by: "heat", top: high - low, larger: 0, mark: last.hottest.at });
    return () => v.setStrength(undefined);
  }, [o?.key, field, setting, low, high, s.loaded, s.dark]);

  if (!o || !s.model) return null;
  const set = (label: string, p: object) => s.run(label, async () => { take(await s.call("heat.set", { item: o.item, body: o.body, ...p } as never), who!); patch({ show: "part" }); });
  const again = async () => take(await s.call("heat.get", { item: o.item, body: o.body }), who!);
  /** What `time` becomes with what is typed as the start; none: nothing new is typed; null: it isn't a temperature. */
  const typedStart = () => {
    if (begin === undefined) return undefined;
    if (!begin.trim()) return {};
    const v = num(begin);
    return v === undefined ? null : { start: v };
  };
  const saveBegin = async () => {
    const time = typedStart();
    if (time === undefined) return;
    if (time === null) return s.setError("The temperature it starts at is a number of °C");
    setBegin(undefined);
    if (time.start !== view?.setup.time?.start) await set("Setting…", { time });
  };
  const start = () => { if (!mesh.flush()) return; s.setCard(undefined); void s.run("Starting…", async () => { await mesh.saving(); const time = typedStart(); if (time === null) throw new Error("The temperature it starts at is a number of °C"); if (time) { await s.call("heat.set", { item: o.item, body: o.body, time } as never); setBegin(undefined); } take(await s.call("heat.run", { item: o.item, body: o.body } as never), who!); patch({ show: "part" }); }); };
  const picked = s.picked?.body === o.key ? s.picked.faces : [];
  const done = () => { s.setPicked(undefined); s.setCard(undefined); };
  const w = num(watts), t = num(kept), hh = num(h), ta = num(air), coolable = hh !== undefined && hh > 0 && ta !== undefined;
  const addHeat = (faces?: number[]) => {
    if (!(w! > 0)) return s.setError("Type the heat first, in watts, larger than 0");
    void set("Adding the heat…", { source: { ...(faces ? { faces } : {}), watts: w } }).then(() => { setWatts(""); done(); });
  };
  const addKept = () => {
    if (!picked.length) return s.setError("Click the face that is kept at this temperature first");
    if (t === undefined) return s.setError("Type the temperature first, in °C");
    void set("Setting the temperature…", { temperature: { faces: picked, celsius: t } }).then(() => { setKept(""); done(); });
  };
  const addAir = (faces?: number[]) => {
    if (!coolable) return s.setError("Type both: how well the air cools, in W/(m²·K), and the air's temperature, in °C");
    void set("Adding the cooling…", { air: { ...(faces ? { faces } : {}), h: hh, celsius: ta } }).then(done);
  };
  const airEnter = () => (picked.length ? addAir(picked) : s.setError("Click the face the air cools first, or press Cool every other face"));
  const saveConducts = () => {
    const value = num(conducts!.value);
    if (conducts!.value.trim() && !(value! > 0)) return s.setError("The conductivity is a number of W/(m·K), larger than 0");
    const heats = num(conducts!.heats);
    if (conducts!.heats.trim() && !(heats! > 0)) return s.setError("The specific heat is a number of J/(kg·K), larger than 0");
    void set("Setting the values…", { conductivity: value ? { value, from: conducts!.from } : null, capacity: heats ? { value: heats, from: conducts!.heatsFrom } : null }).then(() => setConducts(undefined));
  };
  const m = view?.material, own = view?.setup.conductivity, ownHeats = view?.setup.capacity, timed = !!view?.setup.time;
  const coolants = [...new Set([...(view?.setup.fixed ?? []), ...(view?.setup.air ?? [])].map((x) => x.celsius))];
  const entries = view ? [...view.setup.sources, ...view.setup.fixed, ...view.setup.air] : [];
  const lines = result ? heatLines(result, view!.stale) : [];
  const running = busy ? view?.job : undefined, ended = !busy && view?.job && view.job.state !== "done" ? view.job : undefined;
  return (
    <div className="nl-strength" data-testid="heat-form" role="group" aria-label="Heat">
      <div className="nl-tool-row">
        <StudyChips now="heat" />
        {view && entries.map((x) => (
          <span key={x.id} className="badge" data-strength={x.id}>
            <span className={view.words[x.id]!.lost ? "level-fail" : undefined}>{view.words[x.id]!.lost ? `✕ ${view.words[x.id]!.lost}` : view.words[x.id]!.text}</span>{" "}
            <button type="button" className="link" aria-label={`Remove ${view.words[x.id]!.text}`} onClick={() => void set("Removing…", { remove: [x.id] })}>Remove</button>
          </span>
        ))}
        {view && !entries.length && <span className="nl-small muted">Click a face of the part, then say here how much heat goes in, or what takes it away.</span>}
        <button type="button" className="mini nl-strength-close" onClick={() => cancelStrength()}>Close</button>
      </div>
      {view && !running && setting && (
        <div className="nl-tool-row" data-testid="heat-add" data-picks>
          <span className="nl-small" role="status">{picked.length ? `${picked.length} face${picked.length === 1 ? "" : "s"} picked:` : "No face picked:"}</span>
          <span className="nl-small">heat</span>{numBox(watts, setWatts, "Heat (W)", () => (picked.length ? addHeat(picked) : s.setError("Click the face the heat goes in at first, or press Heat the whole body")))}<span className="nl-small">W</span>
          <button type="button" className="mini" disabled={!picked.length || !w} onClick={() => addHeat(picked)}>Heat the face</button>
          <button type="button" className="mini" disabled={!w} title="Spread evenly through the whole body, as in a part that carries current" onClick={() => addHeat()}>Heat the whole body</button>
          <span className="nl-small">temperature</span>{numBox(kept, setKept, "Temperature (°C)", addKept)}<span className="nl-small">°C</span>
          <button type="button" className="mini" disabled={!picked.length || t === undefined} title="Whatever heat that takes, as where the part sits on something large and cold" onClick={addKept}>Keep the face at it</button>
        </div>
      )}
      {view && !running && setting && (
        <div className="nl-tool-row" data-testid="heat-air" data-picks>
          <span className="nl-small" title={AIR_RANGES}>cooling by air</span>{numBox(h, setH, "Cooling by air (W/(m²·K))", airEnter)}<span className="nl-small">W/(m²·K), air at</span>
          {numBox(air, setAir, "The air's temperature (°C)", airEnter)}<span className="nl-small">°C</span>
          <button type="button" className="mini" disabled={!picked.length || !coolable} onClick={() => addAir(picked)}>Cool the face</button>
          <button type="button" className="mini" disabled={!coolable} title="Every face that has no heat, temperature or cooling of its own. If air reaches a heated face too, pick it and cool it" onClick={() => addAir()}>Cool every other face</button>
          <span className="nl-small muted" data-testid="heat-air-ranges">{AIR_RANGES}</span>
        </div>
      )}
      {view && !running && setting && (
        <div className="nl-tool-row">
          <span className="nl-small" data-testid="heat-material" title={m?.source}>{m?.words ?? (own ? "Given value" : "No material")}{m?.conductivity !== undefined ? ` · conducts ${sig(m.conductivity)} W/(m·K)` : " · conductivity not known here"}{timed ? (m?.capacity !== undefined ? ` · takes ${sig(m.capacity, 4)} J/(kg·K) to warm` : " · specific heat not known here") : ""}</span>
          <button type="button" className="mini" aria-expanded={!!conducts} onClick={() => setConducts(conducts ? undefined : { value: own?.value.toString() ?? "", from: own?.from ?? "", heats: ownHeats?.value.toString() ?? "", heatsFrom: ownHeats?.from ?? "" })}>Its values…</button>
          <label className="nl-small" title="From the moment the heat goes on until it has settled. A live run of a circuit needs it to warm this part with its own heat. Takes a few minutes more."><input type="checkbox" checked={timed} data-testid="heat-time" onChange={(e) => {
            const had = view.setup.time?.start, last = lastStart.get(who!);
            if (!e.target.checked) { if (had === undefined) lastStart.delete(who!); else lastStart.set(who!, had); }
            setBegin(undefined);
            void set("Setting…", { time: !e.target.checked ? null : last !== undefined ? { start: last } : {} });
          }} /> how it warms up too</label>
          {timed && <label className="nl-small" title="The whole part is at this temperature when the heat goes on. Empty: that of what cools it">from <input className="field-input nl-num" type="text" inputMode="decimal" spellCheck={false} value={begin ?? view.setup.time?.start?.toString() ?? ""} placeholder={coolants.length === 1 ? String(coolants[0]) : ""} aria-label="Temperature it starts at (°C)" onChange={(e) => setBegin(e.target.value)} onBlur={() => void saveBegin()} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); void saveBegin(); } }} /> °C</label>}
          {mesh.box(view.size, view.autoSize, (size) => s.run("Setting the mesh size…", async () => { await s.call("strength.set", { item: o.item, body: o.body, size } as never); await again(); }))}
          {!view.missing && <button type="button" className="primary" disabled={!!view.blocked.length || !!view.most?.short} onMouseDown={(e) => e.preventDefault() /* as strength-form.tsx: leaving the box would move the rows under the press */} onClick={start}>{result ? "Run again" : "Run"}</button>}
          {view.blocked.length > 0 && !view.missing && <span className="nl-small muted" data-testid="heat-blocked">Can't run yet: {view.blocked.join("; ")}.</span>}
          {!view.blocked.length && !view.missing && view.most && <span className="nl-small muted">{view.most.short ? `Can't run now: ${view.most.short}.` : `Takes at most ${view.most.memory ? `${gb(view.most.memory)} of memory and ` : ""}${view.most.minutes} min.`}</span>}
        </div>
      )}
      {view && conducts && !running && setting && (
        <div className="nl-tool-row" data-testid="heat-value">
          <span className="nl-small">For this part, from its data sheet: thermal conductivity</span>{numBox(conducts.value, (value) => setConducts({ ...conducts, value }), "Thermal conductivity (W/(m·K))", saveConducts, own ? "" : m?.conductivity?.toString())}<span className="nl-small">W/(m·K)</span>
          <input className="field-input nl-strength-from" type="text" value={conducts.from} aria-label="Where the value is from" placeholder="where it is from" onChange={(e) => setConducts({ ...conducts, from: e.target.value })}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); saveConducts(); } }} />
          <span className="nl-small">specific heat</span>{numBox(conducts.heats, (heats) => setConducts({ ...conducts, heats }), "Specific heat (J/(kg·K))", saveConducts, ownHeats ? "" : m?.capacity?.toString())}<span className="nl-small">J/(kg·K)</span>
          <input className="field-input nl-strength-from" type="text" value={conducts.heatsFrom} aria-label="Where the specific heat is from" placeholder="where it is from" onChange={(e) => setConducts({ ...conducts, heatsFrom: e.target.value })}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); saveConducts(); } }} />
          <button type="button" className="mini" onClick={saveConducts}>Save</button>
        </div>
      )}
      {view?.missing && <div className="nl-tool-row"><span className="nl-small" role="status" data-testid="heat-missing">{view.missing}</span></div>}
      {running && (
        <div className="nl-tool-row" data-testid="heat-running">
          <span className="nl-small" role="status">{running.text} · {running.seconds} s</span>
          <button type="button" className="mini" disabled={running.state === "stopping"} onClick={() => void s.run("Stopping…", async () => { await s.call("strength.stop", {}); await again(); })}>Stop</button>
          <span className="nl-small muted">You can go on working meanwhile.</span>
        </div>
      )}
      {ended && <div className="nl-tool-row"><span className="nl-small" role="status" data-testid="heat-ended">{ended.state === "stopped" ? "The last run was stopped." : `✕ No answer: ${ended.error}.`}</span></div>}
      {result && !running && (
        <div className="nl-tool-row" data-testid="heat-result" data-stale={view!.stale ? "1" : undefined}>
          {field && <span className="nl-chips">{([true, false] as const).map((x) => <button key={String(x)} type="button" className={`chip${setting === x ? " on" : ""}`} aria-pressed={setting === x} onClick={() => patch({ show: x ? "part" : "stress" })}>{x ? "Part" : "Temperature"}</button>)}</span>}
          {!setting && <span className="nl-small nl-strength-scale" data-testid="heat-scale">{celsiusWords(low)} <span className="nl-strength-bar" style={{ background: SCALE_CSS }} aria-hidden="true" /> {celsiusWords(high)} · the ball is at the hottest place</span>}
          {!setting && view!.stale && !view!.blocked.length && !view!.missing && <button type="button" className="primary" onClick={start}>Run again</button>}
          {o.warmth?.why && <span className="nl-small muted">No colours: {o.warmth.why}.</span>}
          <div className="nl-strength-lines">
            {lines.map((l, i) => <p key={i} className={`nl-small${l.startsWith("OUT OF DATE") ? " level-fail" : ""}`}>{l}</p>)}
          </div>
        </div>
      )}
    </div>
  );
}

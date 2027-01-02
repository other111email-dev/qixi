/**
 * Drive a joint in the app (Niulang D0088, D0089; batch 16 item 2): pick what to drive (an angle or distance
 * mate, or a part's free movement, as the solve names it), then a slider from one limit to the other, Play /
 * Pause (Y), Loop (back and forth, like scissors clipping) and speed. Each frame is solved here, in the browser,
 * with the same portable code as the server's `drive` (@niulang/core drive.ts), starting from the last frame so
 * it never jumps; the frame time is shown. Nothing changes in the design until "Keep this angle", which is the
 * session's `niulang.drive` with `keep` (a mate edit with provenance, Zhinü D0004, D0016).
 *
 * The row sits above the key strip under the 3D view, in the shared look (.chip, .mini, primary, inputs).
 *
 * Batch 17 (Niulang D0119): From / To are the joint's own, stored in the assembly (`drive` with min / max, as the
 * agent's niulang_drive stores them), not per browser; "Clashes?" sweeps From → To on the server (clash.sweep)
 * and says where the parts first touch ("Clash at 14.5°", click: the slider goes there).
 */
import { motionAddon, MotionHere, useMotion } from "./motion-open.tsx";
import { useValue } from "./view-stores.ts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type AssemblyView, type DriveFrame, type DriveTarget, type Driver, makeDriver, type Mate, type MatesAnswer } from "@niulang/core";
import type { NiulangCall } from "@niulang/kb/tools";
import { showCombo } from "@zhinu/core";
import { useKeymap } from "./keys.tsx";
import type { Model } from "./state.tsx";
import { useNiulang } from "./state.tsx";
import type { Viewer } from "@qixi/view3d/viewer";
import { type SweepFound, sweepFound } from "./drive-words.ts";

/** One thing that can be driven, as the picker lists it. */
export interface DriveChoice {
  key: string;
  label: string;
  target: DriveTarget;
}

/** Speeds offered (× the base: 30°/s, or 10 mm/s). */
export const SPEEDS = [0.25, 0.5, 1, 2, 4] as const;
const BASE = { angle: 30, mm: 10 };

/** The drivable values of an assembly: kept angle / distance / coincident / insert mates, then each free movement. */
export function driveChoices(mates: MatesAnswer | undefined): DriveChoice[] {
  if (!mates) return [];
  const out: DriveChoice[] = [];
  for (const m of mates.mates) {
    if (m.state !== "kept" || m.suppressed) continue;
    if (m.mate === "angle") out.push({ key: `mate:${m.id}`, label: `${m.title} (angle)`, target: { mate: m.id } });
    else if (m.mate === "distance" || m.mate === "coincident" || m.mate === "insert") out.push({ key: `mate:${m.id}`, label: `${m.title} (${m.mate === "insert" ? "depth" : "gap"})`, target: { mate: m.id } });
  }
  // Also what moves inside a sub-assembly (Niulang 0243), after the assembly's own.
  for (const f of [...mates.solve.free, ...(mates.solve.inside ?? [])]) (f.motions ?? []).forEach((mo, i) => out.push({ key: `free:${f.instance}:${i}`, label: `${f.alias}: ${mo.words}`, target: { instance: f.instance, motion: i } }));
  return out;
}

const fullName = (all: Model["instances"], i: Model["instances"][number]): string => {
  const up = i.in ? all.find((x) => x.id === i.in) : undefined;
  return up ? `${fullName(all, up)} › ${i.alias}` : i.alias;
};

/** The open model as the solver reads it. */
export function viewOf(model: Model): AssemblyView {
  return {
    assembly: { id: `asm-${model.id}`, kind: "assembly", schemaVersion: 1, instances: [] },
    item: { id: model.id, kind: "cell", schemaVersion: 2, is: { cell: model.id }, title: model.title, cellKind: "assembly", children: [] },
    // A part inside a sub-assembly is named in full, as the server names it ("Gearbox › Gear A").
    instances: model.instances.map((i) => (i.in ? { ...i, alias: fullName(model.instances, i) } : i)),
    interfaces: model.interfaces,
  };
}

type Run = <T>(label: string, f: () => Promise<T>) => Promise<T | undefined>;


export function useDriveState(model: Model | undefined, mates: MatesAnswer | undefined, viewer: React.RefObject<Viewer | undefined>, call: NiulangCall, run: Run, reload: (id: string) => Promise<void>, fail: (e: unknown) => void) {
  const assembly = model?.kind === "assembly" ? model.id : undefined;
  const choices = useMemo(() => driveChoices(mates), [mates]);
  const [choice, setChoice] = useState<string>();
  const [driver, setDriver] = useState<Driver>();
  const [frame, setFrame] = useState<DriveFrame>();
  const [limits, setLimitsState] = useState<{ min: number; max: number }>();
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(true);
  const [speed, setSpeed] = useState<number>(1);
  const [sweep, setSweep] = useState<SweepFound>();
  /** Limits set here since the mates were read (stored on the server too; the mates answer catches up on its next read). */
  const setHere = useRef(new Map<string, { min: number; max: number }>());
  const last = useRef<DriveFrame>(undefined);
  /** Where the joint was put, and from where: the same assembly read again (an answer that comes late, a part changed) leaves it there. */
  const put = useRef<{ key: string; from: string; value: number }>(undefined);
  const dir = useRef(1);

  // A new model or new mates: the old driver is stale; the view goes back to the stored positions, until it is opened again below.
  const stamp = mates ? JSON.stringify(mates.mates.map((m: Mate) => [m.id, m.state, m.angle, m.offset, m.suppressed, m.ratio, m.lead, m.phase, m.flip]).concat((mates.nested ?? []).map((m) => [m.id, m.angle, m.offset, m.ratio, m.lead]))) : "";
  useEffect(() => {
    // Something else has the parts now (the exploded view): the joint doesn't take them back by itself.
    if (last.current && !viewer.current?.isPosed(last.current.transforms)) put.current = undefined;
    setDriver(undefined); setFrame(undefined); setPlaying(false); setSweep(undefined); last.current = undefined;
    viewer.current?.setPose(undefined);
  }, [model, stamp]);
  useEffect(() => { if (!assembly) setChoice(undefined); }, [assembly]);

  const open = useCallback((key: string | undefined, again = false) => {
    setPlaying(false);
    viewer.current?.setPose(undefined);
    setChoice(key);
    setDriver(undefined); setFrame(undefined); last.current = undefined;
    setSweep((s) => (s?.key === key ? s : undefined));
    const c = choices.find((x) => x.key === key);
    if (!c || !model || !mates) return;
    try {
      // The joint's stored limits (D0119), else the drive's defaults.
      const d = makeDriver(viewOf(model), [...mates.mates, ...(mates.nested ?? [])], c.target, setHere.current.get(`${assembly}/${c.key}`) ?? mates.limits?.[c.key] ?? {});
      setDriver(d);
      setLimitsState({ min: d.info.min, max: d.info.max });
      // The value counts from where the part stands, and is of this movement (the same number may be another one after a
      // mate went): kept at this angle, moved by a mate, or free in another way, it starts anew.
      const from = JSON.stringify([assembly, d.info.kind, d.free?.dir, d.start.value, model.instances.find((i) => i.id === d.info.instance)?.transform], (_k, x: unknown) => (typeof x === "number" ? Math.round(x * 1e6) / 1e6 + 0 : x)), was = put.current;
      const stay = again && was?.key === c.key && was.from === from ? Math.min(d.info.max, Math.max(d.info.min, was.value)) : undefined;
      const f = stay === undefined ? d.start : d.at(stay, d.start);
      put.current = { key: c.key, from, value: f.value };
      last.current = f;
      setFrame(f);
      if (stay !== undefined) viewer.current?.setPose(f.transforms);
    } catch (e) { fail(e); setChoice(undefined); }
  }, [choices, model, mates, assembly, fail]);

  // Re-open the same choice after a reload (its driver was dropped above).
  useEffect(() => {
    if (!choice || driver) return;
    if (choices.some((c) => c.key === choice)) open(choice, true);
    else put.current = undefined; // it can't be driven now: if it can again, from where it stands
  }, [driver, choices]);

  const setValue = useCallback((v: number) => {
    if (!driver || !last.current) return;
    const f = driver.at(v, last.current);
    last.current = f;
    if (put.current) put.current.value = f.value;
    setFrame(f);
    viewer.current?.setPose(f.transforms);
  }, [driver]);

  const targetOf = (c: DriveChoice) => ("mate" in c.target ? { mate: c.target.mate } : { instance: c.target.instance, ...(c.target.motion !== undefined ? { motion: c.target.motion } : {}) });

  /** From / To: stored on the joint (D0119), as yours (the drive's min / max; undo takes it back). */
  const setLimits = (min: number, max: number) => {
    if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) return;
    if (limits && limits.min === min && limits.max === max) return;
    setLimitsState({ min, max });
    setSweep(undefined);
    const c = choices.find((x) => x.key === choice);
    if (!assembly || !c) return;
    setHere.current.set(`${assembly}/${c.key}`, { min, max });
    call("drive", { assembly, ...targetOf(c), ...(last.current ? { value: last.current.value } : {}), min, max }).catch(fail);
  };

  /** "Clashes?": sweep From → To on the server and say where the parts first touch (D0119). */
  const checkSweep = () => {
    const c = choices.find((x) => x.key === choice);
    if (!assembly || !c || !limits) return;
    setPlaying(false);
    const { min, max } = limits;
    void run(`Sweeping ${driver?.info.label ?? "the joint"} for clashes…`, async () => {
      const r = await call("clash.sweep", { assembly, ...targetOf(c), from: min, to: max, count: 31 });
      setSweep(sweepFound(c.key, r, min, max));
    });
  };

  // Play: the value runs at the speed; at a limit it turns back (Loop) or stops.
  useEffect(() => {
    if (!playing || !driver || !limits) return;
    const unit = driver.info.unit === "°" ? BASE.angle : BASE.mm;
    let t0 = performance.now(), raf = 0;
    const tick = (t: number) => {
      const dt = Math.min(0.1, (t - t0) / 1000);
      t0 = t;
      // Behind another tab it waits, and goes on from there.
      if (viewer.current?.seen === false) return void (raf = requestAnimationFrame(tick));
      let v = (last.current?.value ?? limits.min) + dir.current * unit * speed * dt;
      if (v >= limits.max) { v = limits.max; if (loop) dir.current = -1; else setPlaying(false); }
      if (v <= limits.min) { v = limits.min; if (loop) dir.current = 1; else setPlaying(false); }
      setValue(v);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, driver, limits, loop, speed, setValue]);

  const play = () => {
    if (!driver) {
      const first = choices[0];
      if (!first) return false;
      open(first.key);
      setTimeout(() => setPlaying(true), 0);
      return true;
    }
    if (!playing && limits && last.current) {
      // From a limit, go the way that has room.
      if (last.current.value >= limits.max) dir.current = -1;
      else if (last.current.value <= limits.min) dir.current = 1;
    }
    setPlaying((p) => !p);
    return true;
  };

  /** "Keep this angle": the session stores the value (a mate edit, or the positions) with the person's provenance. */
  const keep = () => {
    if (!assembly || !driver || !frame) return;
    const c = choices.find((x) => x.key === choice);
    if (!c) return;
    setPlaying(false);
    void run(`Keeping ${driver.info.label} at ${+frame.value.toFixed(2)}${driver.info.unit}…`, async () => {
      await call("drive", { assembly, ...targetOf(c), value: frame.value, keep: true });
      // It is the assembly's now: read again, or undone before that, the row starts from where the parts stand.
      put.current = undefined;
      await reload(assembly);
    });
  };

  const close = () => { setPlaying(false); setChoice(undefined); setDriver(undefined); setFrame(undefined); last.current = undefined; viewer.current?.setPose(undefined); };

  return { choices, choice, open, driver, frame, setValue, limits, setLimits, playing, setPlaying, play, loop, setLoop, speed, setSpeed, keep, close, sweep, checkSweep };
}

export type DriveState = ReturnType<typeof useDriveState>;

const fmt = (v: number) => `${+v.toFixed(v % 1 ? 1 : 0)}`;

/** The row above the key strip: what to drive, the slider, Play / Pause, Loop, speed, Keep. */
export function DriveRow() {
  return useMotion() ? null : <DriveRowNow />; // Motion moves the same parts, and needs the room
}
function DriveRowNow() {
  const s = useNiulang();
  const d = s.drive;
  const km = useKeymap();
  const key = (a: keyof typeof km) => (km[a]?.[0] ? showCombo(km[a][0]) : "");
  const motion = useValue(motionAddon) && s.model?.kind === "assembly" && s.model.motion;
  if (s.model?.kind !== "assembly" || !(d.choices.length || motion)) return null;
  const info = d.driver?.info;
  const sw = d.sweep;
  return (
    <div className="nl-strip nl-drive" data-testid="drive-row">
      {motion && !d.driver && <MotionHere />}
      <span className="muted">Drive</span>
      <select className="field-input" aria-label="What to drive" value={d.choice ?? ""} onChange={(e) => d.open(e.target.value || undefined)}>
        <option value="">a joint…</option>
        {d.choices.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
      </select>
      {info && d.limits && d.frame && (
        <>
          <LimitInput label="From" value={d.limits.min} unit={info.unit} onSet={(v) => d.setLimits(v, d.limits!.max)} />
          <input type="range" className="nl-drive-slider" aria-label={`${info.label} (${info.unit})`} min={d.limits.min} max={d.limits.max} step={info.unit === "°" ? 0.5 : 0.1} value={d.frame.value} onChange={(e) => { d.setPlaying(false); d.setValue(Number(e.target.value)); }} data-testid="drive-slider" />
          <LimitInput label="To" value={d.limits.max} unit={info.unit} onSet={(v) => d.setLimits(d.limits!.min, v)} />
          <span className="nl-drive-value" data-testid="drive-value" data-value={d.frame.value}>{fmt(d.frame.value)}{info.unit}</span>
          <button type="button" className={`chip${d.playing ? " on" : ""}`} onClick={() => d.play()} data-testid="drive-play">{d.playing ? "Pause" : "Play"}<kbd>{key("play")}</kbd></button>
          <button type="button" className={`chip${d.loop ? " on" : ""}`} aria-pressed={d.loop} onClick={() => d.setLoop(!d.loop)}>Loop</button>
          <select className="field-input" aria-label="Speed" value={d.speed} onChange={(e) => d.setSpeed(Number(e.target.value))}>
            {SPEEDS.map((x) => <option key={x} value={x}>{x}×</option>)}
          </select>
          <button type="button" className="mini" onClick={() => d.keep()} disabled={!d.frame.holds || !!s.busy} data-testid="drive-keep" title="Store this value in the assembly (the mate's angle or gap)">Keep this {info.unit === "°" ? "angle" : "position"}</button>
          <button type="button" className="mini" onClick={() => d.checkSweep()} disabled={!!s.busy} data-testid="drive-sweep" title="Sweep From → To and say where the parts first touch">Clashes?</button>
          {sw && sw.key === d.choice && (sw.contact !== undefined
            ? <button type="button" className="mini level-fail" data-testid="drive-contact" data-value={sw.contact} onClick={() => { d.setPlaying(false); d.setValue(sw.contact!); }} title="Go there">{sw.text}</button>
            : <span className="nl-small level-ok" data-testid="drive-contact">{sw.text}</span>)}
          <span className={`muted nl-small${d.frame.holds ? "" : " level-fail"}`} data-testid="drive-status">{d.frame.holds ? `${d.frame.ms.toFixed(1)} ms a frame` : `doesn't hold: ${d.frame.misses[0] ?? `missed by ${d.frame.miss.toFixed(2)}${info.unit}`}`}</span>
          <button type="button" className="mini nl-right" onClick={() => d.close()} aria-label="Stop driving">✕</button>
        </>
      )}
    </div>
  );
}

function LimitInput({ label, value, unit, onSet }: { label: string; value: number; unit: string; onSet(v: number): void }) {
  const [text, setText] = useState(fmt(value));
  useEffect(() => setText(fmt(value)), [value]);
  return (
    <form className="nl-gap" onSubmit={(e) => { e.preventDefault(); onSet(Number.parseFloat(text)); }} onBlur={() => onSet(Number.parseFloat(text))}>
      <input className="field-input" aria-label={`${label} (${unit})`} value={text} onChange={(e) => setText(e.target.value)} size={4} title={`${label} limit: type and press Enter`} />
    </form>
  );
}

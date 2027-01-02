/**
 * Motion by hand (batch 46 item 9, Niulang 0258), from the assembly's card or find a command: rows under the 3D view.
 * Set what moves it (gravity, motors, springs, dampers, what touches), Run, then Play, Pause and drag through it: the
 * parts move in the 3D window and the design stays as it is. Goes through `motion.*` (the agent's niulang_motion tools).
 */
import { useEffect, useRef, useState } from "react";
import { effortUnit, type MotionCourse, motionLines, motionPose, type MotionTrack, type MotionView, type Transform, trackWords, unitOf, UNSURE, type Vec3 } from "@niulang/core";
import { showCombo } from "@zhinu/core";
import { useKeymap } from "./keys.tsx";
import { viewOf } from "./drive-panel.tsx";
import { LINES, MotionPlot, num4 } from "./motion-plot.tsx";
import { cancelMotion, lengthOf, motionNow, patchMotion, playMotion, putMotion, useMotion } from "./motion-open.tsx";
import { ServoArms } from "./servo-arms.tsx";
import { useNiulang } from "./state.tsx";
import type { LiveAssembly } from "@zhinu/core";
import { WORLD_WHAT, WorldAdd, WorldBadges, WorldRows, type WorldWhat } from "./world-rows.tsx";

const DOWN = { "-z": "down is −Z", "+z": "down is +Z", "-y": "down is −Y", "+y": "down is +Y", "-x": "down is −X", "+x": "down is +X" } as const;
const axisOf = (w: string): Vec3 => { const x = w[0] === "-" ? -1 : 1; return [w[1] === "x" ? x : 0, w[1] === "y" ? x : 0, w[1] === "z" ? x : 0]; };
const num = (x: string | undefined) => (x?.trim() && Number.isFinite(Number(x)) ? Number(x) : undefined);
/** "90", or "0: 0, 1: 90" (second: value). */
function course(x: string): MotionCourse | undefined {
  if (!x.includes(":")) return num(x);
  const pts = x.split(",").map((p) => p.split(":").map(num));
  return pts.length && pts.every((p) => p.length === 2 && p[0] !== undefined && p[1] !== undefined) ? (pts as [number, number][]).sort((a, b) => a[0] - b[0]) : undefined;
}
const courseWords = (v: MotionCourse) => (typeof v === "number" ? num4(v) : v.map(([t, x]) => `${num4(t)}: ${num4(x)}`).join(", "));

const FORCES: MotionTrack["what"][] = ["motor", "load", "touch"];

type What = "motor" | "spring" | "damper" | "limit" | "touch" | "hold" | WorldWhat;
const WHAT: Record<What, string> = { motor: "Motor", spring: "Spring", damper: "Damping, friction", limit: "Limits", touch: "Parts that touch", hold: "Held still", ...WORLD_WHAT };
const ofWorld = (w: What): w is WorldWhat => w in WORLD_WHAT;
const QUANTITY: Record<MotionTrack["what"], (unit: string) => string> = { position: (u) => (u === "°" ? "Angle" : "Position"), speed: (u) => (u === "°/s" ? "Turning speed" : "Speed"), motor: (u) => (u === "N·mm" ? "Motor torque" : "Motor force"), load: () => "Joint load", touch: () => "Touch force" };
const groupOf = (t: MotionTrack) => `${t.what}|${t.unit}`;
const groupWords = (t: MotionTrack) => `${QUANTITY[t.what](t.unit)} (${t.unit})`;

export function MotionForm() {
  const s = useNiulang(), o = useMotion(), km = useKeymap();
  const [what, setWhat] = useState<What>("motor"), [joint, setJoint] = useState(""), [other, setOther] = useState("");
  const [drive, setDrive] = useState<"angle" | "speed" | "torque">("angle");
  const [f, setF] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<string>(); // the motor, spring… being changed
  const [grams, setGrams] = useState<Record<string, string>>({});
  const [seconds, setSeconds] = useState<string>();
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const [group, setGroup] = useState<string>();
  const [slots, setSlots] = useState<(string | undefined)[]>([]); // the joints drawn, each keeping its colour
  const [worldly, setWorldly] = useState<Record<string, string | undefined>>({}), [driven, setDriven] = useState(false), [asked, setAsked] = useState(0);
  const item = s.model?.kind === "assembly" ? s.model.id : undefined;
  useEffect(() => { const now = motionNow(); if (now && now.item !== item) putMotion(undefined); }, [item]);
  // Driving a joint by hand moves the same parts.
  useEffect(() => { if (s.drive.driver) cancelMotion(); }, [s.drive.driver]);

  const who = o?.item, busy = o?.view?.job?.state === "running" || o?.view?.job?.state === "stopping";
  const take = (view: MotionView, for_: string) => { if (motionNow()?.item === for_) patchMotion({ view }); };
  useEffect(() => {
    if (!who) return;
    let live = true, timer: number | undefined;
    const read = () => s.call("motion.get", { item: who }).then((v) => {
      if (!live) return;
      take(v, who);
      if (v.job?.state === "running" || v.job?.state === "stopping") timer = window.setTimeout(read, 400);
    }, (e: Error) => { if (live) { putMotion(undefined); s.setError(e.message); } });
    void read();
    return () => { live = false; window.clearTimeout(timer); };
  }, [who, s.rev, busy]);

  // The frames of the last answer, once per answer; a run this row watched shows its start.
  const result = o?.view?.result, ran = useRef(false);
  if (busy) ran.current = true;
  useEffect(() => {
    if (!who || busy || !result || motionNow()?.frames?.at === result.at) return;
    const show = ran.current;
    ran.current = false;
    const first = !motionNow()?.frames;
    void s.call("motion.frames", { item: who }).then((x) => { if (motionNow()?.item === who && x.frames) { const f = x.frames; if (first && s.model) { const start = Object.fromEntries(viewOf(s.model).instances.map((i) => [i.id, i.transform])); s.viewer.current?.keepInSight(Array.from({ length: 25 }, (_, k) => motionPose(f, start, (lengthOf(f) * k) / 24))); } patchMotion({ frames: x.frames, t: 0, playing: false, ...(show ? { setting: false } : {}) }); } }, (e: Error) => s.setError(e.message));
  }, [who, result?.at, busy]);

  const live = useRef<(a: LiveAssembly | undefined) => void>(undefined);
  const drivenRef = useRef(false);
  drivenRef.current = driven;
  // The parts moved since the run: its movements would start from the wrong places.
  const moved = !!o?.view?.stale?.includes("assembly");
  const frames = o?.frames && !moved && result?.at === o.frames.at ? o.frames : undefined;
  const end = lengthOf(frames), t = Math.min(o?.t ?? 0, end);
  useEffect(() => {
    const v = s.viewer.current;
    if (!v || !frames || !s.model || driven) return;
    const start: Record<string, Transform> = Object.fromEntries(viewOf(s.model).instances.map((i) => [i.id, i.transform]));
    v.setPose(t > 0 ? motionPose(frames, start, t) : undefined);
  }, [frames, t, s.model, s.loaded, driven]);
  useEffect(() => () => { if (!drivenRef.current) s.viewer.current?.setPose(undefined); }, [who, frames]);
  useEffect(() => {
    if (!o?.playing || !frames) return;
    let was = performance.now(), raf = 0;
    const tick = (now: number) => {
      const o = motionNow();
      if (!o) return;
      if (s.viewer.current?.seen === false) return (was = now, void (raf = requestAnimationFrame(tick))); // behind another tab it waits
      const at = Math.min(end, o.t + Math.min(0.1, (now - was) / 1000) * o.speed);
      was = now;
      patchMotion({ t: at, ...(at >= end ? { playing: false } : {}) });
      if (at < end) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [o?.playing, frames, end]);

  if (!o || !s.model) return null;
  const view = o.view, setup = view?.setup;
  const set = (label: string, p: object) => s.run(label, async () => { take(await s.call("motion.set", { item: o.item, ...p } as never), o.item); });
  const joints = view?.joints ?? [], free = joints.filter((j) => !j.closes), balls = (w: What) => w === "motor" || w === "spring" || w === "damper" || w === "limit";
  const usable = free.filter((j) => !(balls(what) && j.kind === "ball"));
  const j = usable.find((x) => x.id === joint) ?? usable[0], u = j ? unitOf(j) : "°", n = j ? effortUnit(j) : "N·mm";
  // Named in full: two knobs each have a "Shaft".
  const parts = viewOf(s.model).instances, nameOf = (id: string) => parts.find((i) => i.id === id)?.alias ?? id;
  const word = (id: string) => joints.find((x) => x.id === id)?.label ?? "a joint that isn't there any more";
  const ju = (id: string) => { const x = joints.find((y) => y.id === id); return x ? { u: unitOf(x), n: effortUnit(x) } : { u: "°", n: "N·mm" }; };
  const box = (k: string, label: string, unit: string, enter: () => void, wide = false, placeholder = "") => (
    <span className="nl-small" key={k}>{label} <input className={`field-input ${wide ? "nl-motion-course" : "nl-num"}`} type="text" inputMode={wide ? "text" : "decimal"} spellCheck={false} value={f[k] ?? ""} placeholder={placeholder} aria-label={unit ? `${label} (${unit})` : label} onChange={(e) => setF({ ...f, [k]: e.target.value })}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); enter(); } else if (e.key === "Escape") { e.preventDefault(); cancelMotion(); } }} /> {unit}</span>
  );
  const clear = () => { setF({}); setEditing(undefined); };
  const bad = (...k: string[]) => k.find((x) => f[x]?.trim() && num(f[x]) === undefined);
  const add = () => {
    const from = f.from?.trim(), src = from ? { from } : {}, wrong = bad("limit", "top", "stiffness", "rest", "damping", "friction", "min", "max");
    if (wrong) return s.setError(`“${f[wrong]}” isn't a number`);
    const go = (label: string, p: object) => void set(label, p).then(clear);
    if (what === "hold") { const p = other || parts[0]?.id; return p ? go("Holding it still…", { hold: [p] }) : undefined; }
    if (what === "touch") {
      const friction = num(f.friction);
      if (editing) return go("Changing it…", { change: { id: editing, friction: friction ?? null, from: from || null } });
      const a = joint && parts.some((p) => p.id === joint) ? joint : parts[0]?.id, b = other || parts[1]?.id;
      return a && b ? go("Letting them touch…", { touch: { a, b, ...(friction !== undefined ? { friction } : {}), ...src } }) : undefined;
    }
    if (!j) return s.setError("No joint can take this");
    if (what === "motor") {
      const value = course(f.value ?? "");
      if (value === undefined) return s.setError("Type what the motor does: one value, or second: value, second: value (0: 0, 1: 90)");
      const limit = num(f.limit), top = drive === "angle" ? num(f.top) : undefined;
      return editing ? go("Changing the motor…", { change: { id: editing, drive, value, limit: limit ?? null, top: top ?? null, from: from || null } }) : go("Adding the motor…", { motor: { joint: j.id, drive, value, ...(limit !== undefined ? { limit } : {}), ...(top !== undefined ? { top } : {}), ...src } });
    }
    if (what === "spring") {
      const stiffness = num(f.stiffness), rest = num(f.rest) ?? 0;
      if (!(stiffness! > 0)) return s.setError("Type the spring's stiffness first, larger than 0");
      return editing ? go("Changing the spring…", { change: { id: editing, stiffness, rest, from: from || null } }) : go("Adding the spring…", { spring: { joint: j.id, stiffness, rest, ...src } });
    }
    if (what === "damper") {
      const damping = num(f.damping), friction = num(f.friction);
      if (damping === undefined && friction === undefined) return s.setError("Type the damping, the friction, or both");
      return editing ? go("Changing it…", { change: { id: editing, damping: damping ?? null, friction: friction ?? null, from: from || null } }) : go("Adding it…", { damper: { joint: j.id, ...(damping !== undefined ? { damping } : {}), ...(friction !== undefined ? { friction } : {}), ...src } });
    }
    const min = num(f.min), max = num(f.max);
    if (min === undefined || max === undefined) return s.setError("Limits need both ends");
    return go("Setting the limits…", { limit: { joint: j.id, min, max } });
  };
  const edit = (w: What, id: string, on: string, values: Record<string, string | number | undefined>, d?: typeof drive) => {
    setWhat(w); setEditing(id); setJoint(on); if (d) setDrive(d);
    setF(Object.fromEntries(Object.entries(values).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]]))));
  };
  const badge = (id: string, text: string, from: string | undefined, onEdit: (() => void) | undefined, onRemove: () => void, lost = false) => (
    <span key={id} className="badge" data-motion={id} title={from ? `From: ${from}` : undefined}>
      {onEdit ? <button type="button" className={`link${lost ? " level-fail" : ""}`} title="Change it" onClick={onEdit}>{text}</button> : text}{" "}
      <button type="button" className="link" aria-label={`Remove: ${text}`} onClick={onRemove}>Remove</button>
    </span>
  );
  const saveSeconds = (): boolean => {
    if (seconds === undefined) return true;
    const x = num(seconds);
    if (!(x! > 0 && x! <= 60)) { s.setError("How long: more than 0 and at most 60 s"); return false; }
    setSeconds(undefined);
    if (x !== setup?.seconds) saving.current = set("Setting how long…", { seconds: x });
    return true;
  };
  const start = () => { if (!saveSeconds()) return; s.setCard(undefined); patchMotion({ playing: false }); void s.run("Starting the motion…", async () => { await saving.current; take(await s.call("motion.run", { item: o.item } as never), o.item); }); };
  const down = setup?.gravity, downIs = (w: string) => !!down && axisOf(w).every((x, k) => Math.abs(x - down[k]!) < 1e-9);
  const seek = (x: number) => patchMotion({ t: x, playing: false });
  const running = busy ? view!.job! : undefined, ended = view?.job && !busy ? view.job : undefined;
  const key = km.play?.[0] ? showCombo(km.play[0]) : "";

  // What is drawn: one quantity, up to three joints.
  const tracks = result?.tracks ?? [], groups = [...new Map(tracks.map((x) => [groupOf(x), groupWords(x)])).entries()];
  const g = group && groups.some(([k]) => k === group) ? group : groups[0]?.[0];
  const mine = tracks.filter((x) => groupOf(x) === g), ofTrack = (x: MotionTrack) => x.id.slice(0, x.id.lastIndexOf("/"));
  const chosen = slots.some((x) => mine.some((y) => ofTrack(y) === x)) ? slots : mine.slice(0, LINES).map(ofTrack);
  const drawn = chosen.flatMap((id, slot) => { const track = mine.find((x) => ofTrack(x) === id); return track ? [{ track, slot }] : []; });
  const toggle = (id: string) => {
    const now = Array.from({ length: LINES }, (_, i) => chosen[i]), at = now.indexOf(id);
    if (at >= 0) { if (now.filter(Boolean).length > 1) now[at] = undefined; } else { const empty = now.findIndex((x) => !x); now[empty >= 0 ? empty : LINES - 1] = id; }
    setSlots(now);
  };
  const setting = o.setting || !frames;
  return (
    <div className="nl-strength nl-motion" data-testid="motion-form" role="group" aria-label="Motion">
      <div className="nl-tool-row">
        <span className="nl-small"><b>Motion</b></span>
        {frames && (
          <>
            <button type="button" className="chip" onClick={() => seek(0)} data-testid="motion-reset">Reset</button>
            <button type="button" className={`chip${o.playing ? " on" : ""}`} onClick={() => playMotion()} data-testid="motion-play">{o.playing ? "Pause" : "Play"} <kbd>{key}</kbd></button>
            <input type="range" className="nl-drive-slider" min={0} max={end} step="any" value={t} aria-label="Time in the run (s)" aria-valuetext={`${t.toFixed(2)} s`} data-testid="motion-time" onChange={(e) => seek(Number(e.target.value))} />
            <span className="nl-drive-value" data-testid="motion-clock" data-value={t}>{t.toFixed(2)} s</span>
            <select className="field-input" aria-label="Speed" value={o.speed} onChange={(e) => patchMotion({ speed: Number(e.target.value) })}>{[0.05, 0.1, 0.25, 0.5, 1, 2].map((x) => <option key={x} value={x}>{x}×</option>)}</select>
            <button type="button" className={`chip${o.setting ? " on" : ""}`} aria-pressed={o.setting} onClick={() => patchMotion({ setting: !o.setting })}>Set up</button>
            {view!.stale && !setting && <button type="button" className="primary" disabled={!!running || !!view!.blocked.length} onClick={start}>Run again</button>}
          </>
        )}
        {!view && <span className="nl-small muted">Reading the joints…</span>}
        <button type="button" className="mini nl-strength-close" onClick={() => cancelMotion()}>Close</button>
      </div>
      {view && <ServoArms key={o.item} item={o.item} joints={free.filter((x) => x.kind === "turn")} onRun={() => { if (motionNow()?.playing) patchMotion({ playing: false }); }} onPose={(a) => live.current?.(a)} />}
      {view && <WorldRows key={`world-${o.item}`} item={o.item} view={view} frames={frames} t={t} live={live} onDriving={setDriven} />}
      {view && setup && setting && !running && !driven && (
        <>
          <div className="nl-tool-row">
            <span className="nl-small">gravity</span>
            <select className="field-input nl-strength-way" aria-label="Gravity" value={down ? (Object.keys(DOWN).find(downIs) ?? "other") : ""} onChange={(e) => { if (e.target.value !== "other") void set("Setting gravity…", { gravity: e.target.value ? axisOf(e.target.value) : null }); }}>
              <option value="">off</option>
              {(Object.keys(DOWN) as (keyof typeof DOWN)[]).map((w) => <option key={w} value={w}>{DOWN[w]}</option>)}
              {down && !Object.keys(DOWN).some(downIs) && <option value="other">down is ({down.map(num4).join(", ")})</option>}
            </select>
            <span className="nl-small">for</span>
            <input className="field-input nl-num" type="text" inputMode="decimal" aria-label="How long (s)" value={seconds ?? String(setup.seconds)} onChange={(e) => setSeconds(e.target.value)} onBlur={saveSeconds} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); saveSeconds(); } }} />
            <span className="nl-small">s</span>
            <button type="button" className="primary" disabled={!!view.blocked.length} data-testid="motion-run" onMouseDown={(e) => e.preventDefault()} onClick={start}>{result ? "Run again" : "Run"}</button>
            {view.blocked.length > 0 && <span className="nl-small" role="status" data-testid="motion-blocked">Can't run yet: {view.blocked.join("; ")}.</span>}
          </div>
          {(view.noMass.length > 0 || setup.masses.length > 0) && (
            <div className="nl-tool-row" data-testid="motion-mass">
              {view.noMass.map((m) => (
                <span key={m.part} className="nl-small"><b>{m.name}</b>: {m.why}. Set its material, or <input className="field-input nl-num" type="text" inputMode="decimal" aria-label={`Mass of ${m.name} (g)`} value={grams[m.part] ?? ""} onChange={(e) => setGrams({ ...grams, [m.part]: e.target.value })}
                  onKeyDown={(e) => { e.stopPropagation(); const x = num(grams[m.part]); if (e.key === "Enter") { e.preventDefault(); if (x! > 0) void set("Setting the mass…", { mass: { part: m.part, grams: x } }); else s.setError("The mass is a number of grams, larger than 0"); } }} /> g <kbd>Enter</kbd></span>
              ))}
              {setup.masses.map((m) => grams[m.part] !== undefined ? (
                <span key={`mass-${m.part}`} className="nl-small"><b>{nameOf(m.part)}</b> <input className="field-input nl-num" type="text" inputMode="decimal" autoFocus aria-label={`Mass of ${nameOf(m.part)} (g)`} value={grams[m.part]} onChange={(e) => setGrams({ ...grams, [m.part]: e.target.value })}
                  onKeyDown={(e) => { e.stopPropagation(); const x = num(grams[m.part]), shut = () => setGrams(({ [m.part]: _, ...rest }) => rest); if (e.key === "Escape") { e.preventDefault(); shut(); } else if (e.key === "Enter") { e.preventDefault(); if (x! > 0) void set("Setting the mass…", { mass: { part: m.part, grams: x } }).then(shut); else s.setError("The mass is a number of grams, larger than 0"); } }} /> g <kbd>Enter</kbd></span>
              ) : badge(`mass-${m.part}`, `${nameOf(m.part)}: ${num4(m.grams)} g`, m.from, () => setGrams({ ...grams, [m.part]: String(m.grams) }), () => void set("Taking the mass away…", { mass: { part: m.part, grams: null } })))}
            </div>
          )}
          {(view.holding.length > 0 || setup.release.length > 0) && (
            <div className="nl-tool-row" data-testid="motion-holding">
              {view.holding.map((h) => <span key={h.mate} className="nl-small">{h.words} <button type="button" className="mini" onClick={() => void set("Letting it move…", { release: [h.mate] })}>Let it move</button></span>)}
              {setup.release.map((r) => badge(`let-${r}`, `${s.mate.mates?.mates.find((m) => m.id === r)?.title ?? r}: let go here`, undefined, undefined, () => void set("Taking the mate back…", { keep: [r] })))}
            </div>
          )}
          <div className="nl-tool-row" data-testid="motion-set">
            {setup.motors.map((m) => badge(m.id, `Motor on ${word(m.joint)}: ${m.drive} ${courseWords(m.value)} ${m.drive === "torque" ? ju(m.joint).n : m.drive === "speed" ? `${ju(m.joint).u}/s` : ju(m.joint).u}${m.limit !== undefined ? `, at most ${num4(m.limit)} ${ju(m.joint).n}` : ", no limit"}${m.top !== undefined ? `, no faster than ${num4(m.top)} ${ju(m.joint).u}/s` : ""}`, m.from, () => edit("motor", m.id, m.joint, { value: courseWords(m.value), limit: m.limit, top: m.top, from: m.from }, m.drive), () => void set("Removing…", { remove: [m.id] })))}
            {setup.springs.map((m) => badge(m.id, `Spring on ${word(m.joint)}: ${num4(m.stiffness)} ${ju(m.joint).n}/${ju(m.joint).u}, at rest at ${num4(m.rest)} ${ju(m.joint).u}`, m.from, () => edit("spring", m.id, m.joint, { stiffness: m.stiffness, rest: m.rest, from: m.from }), () => void set("Removing…", { remove: [m.id] })))}
            {setup.dampers.map((m) => badge(m.id, `${word(m.joint)}:${m.damping !== undefined ? ` damping ${num4(m.damping)} ${ju(m.joint).n} per ${ju(m.joint).u}/s` : ""}${m.friction !== undefined ? ` friction ${num4(m.friction)} ${ju(m.joint).n}` : ""}`, m.from, () => edit("damper", m.id, m.joint, { damping: m.damping, friction: m.friction, from: m.from }), () => void set("Removing…", { remove: [m.id] })))}
            {setup.limits.map((m) => badge(`limit-${m.joint}`, `${word(m.joint)}: ${num4(m.min)} to ${num4(m.max)} ${ju(m.joint).u}`, undefined, undefined, () => void set("Removing the limits…", { limit: { joint: m.joint, min: null, max: null } })))}
            {setup.touch.map((m) => badge(m.id, `${nameOf(m.a)} and ${nameOf(m.b)} touch, ${m.friction !== undefined ? `friction ${m.friction}` : "no friction given"}`, m.from, () => edit("touch", m.id, "", { friction: m.friction, from: m.from }), () => void set("Removing…", { remove: [m.id] })))}
            {setup.held.map((h) => badge(`held-${h}`, `${nameOf(h)}: held still`, undefined, undefined, () => void set("Letting it go…", { free: [h] })))}
            <WorldBadges view={view} set={set} badge={badge} edit={(w, values) => { clear(); setWhat(w); setWorldly(values); setAsked((n) => n + 1); }} />
            {!setup.motors.length && !setup.springs.length && !setup.touch.length && <span className="nl-small muted">Only {down ? "gravity moves it" : "nothing moves it"} so far.</span>}
          </div>
          <div className="nl-tool-row" data-testid="motion-add">
            <select className="field-input nl-strength-way" aria-label="What to add" value={what} disabled={!!editing} onChange={(e) => { setWhat(e.target.value as What); setWorldly({}); setAsked((n) => n + 1); setF({}); setJoint(""); setOther(""); }}>{(Object.keys(WHAT) as What[]).map((w) => <option key={w} value={w}>{WHAT[w]}</option>)}</select>
            {balls(what) && <><span className="nl-small">on</span><select className="field-input nl-motion-joint" aria-label="Joint" value={j?.id ?? ""} disabled={!!editing || !usable.length} onChange={(e) => setJoint(e.target.value)}>{usable.length ? usable.map((x) => <option key={x.id} value={x.id}>{x.label}</option>) : <option value="">no joint yet</option>}</select></>}
            {(what === "hold" || (what === "touch" && !editing)) && (
              <>
                {what === "touch" && <><select className="field-input nl-motion-joint" aria-label="First part" value={joint || parts[0]?.id} onChange={(e) => setJoint(e.target.value)}>{parts.map((p) => <option key={p.id} value={p.id}>{nameOf(p.id)}</option>)}</select><span className="nl-small">and</span></>}
                <select className="field-input nl-motion-joint" aria-label={what === "touch" ? "Second part" : "Part"} value={other || parts[what === "touch" ? 1 : 0]?.id} onChange={(e) => setOther(e.target.value)}>{parts.map((p) => <option key={p.id} value={p.id}>{nameOf(p.id)}</option>)}</select>
              </>
            )}
            {what === "motor" && (
              <>
                <select className="field-input nl-strength-way" aria-label="What the motor is told" value={drive} onChange={(e) => setDrive(e.target.value as typeof drive)}><option value="angle">{u === "°" ? "angle" : "position"}</option><option value="speed">speed</option><option value="torque">{u === "°" ? "torque" : "force"}</option></select>
                {box("value", "", drive === "torque" ? n : drive === "speed" ? `${u}/s` : u, add, true, drive === "angle" ? "0: 0, 1: 90" : "90, or 0: 0, 1: 90")}
                {box("limit", "at most", n, add)}
                {drive === "angle" && box("top", "no faster than", `${u}/s`, add)}
              </>
            )}
            {what === "spring" && <>{box("stiffness", "stiffness", `${n}/${u}`, add)}{box("rest", "at rest at", u, add, false, "0")}</>}
            {what === "damper" && <>{box("damping", "damping", `${n} per ${u}/s`, add)}{box("friction", "dry friction", n, add)}</>}
            {what === "limit" && <>{box("min", "from", u, add)}{box("max", "to", u, add)}<span className="nl-small muted">0 is where it stands in the design</span></>}
            {what === "touch" && box("friction", "friction coefficient", "", add)}
            {ofWorld(what) && <WorldAdd key={asked} what={what} view={view} start={worldly} set={set} onDone={() => { setWorldly({}); setAsked((n) => n + 1); }} />}
            {!ofWorld(what) && what !== "limit" && what !== "hold" && <input className="field-input nl-strength-from" type="text" value={f.from ?? ""} aria-label="Where the values are from" placeholder="where the values are from" onChange={(e) => setF({ ...f, from: e.target.value })} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); add(); } }} />}
            {!ofWorld(what) && <button type="button" className="mini" onClick={add}>{editing ? "Save" : "Add"}</button>}
            {editing && <button type="button" className="mini" onClick={clear}>Cancel</button>}
          </div>
          <div className="nl-tool-row"><div className="nl-strength-lines nl-small muted" data-testid="motion-left-out">{view.leftOut.map((x) => <p key={x}>{x}.</p>)}</div></div>
        </>
      )}
      {running && (
        <div className="nl-tool-row" data-testid="motion-running">
          <span className="nl-small" role="status">{running.text} · {running.seconds} s</span>
          <button type="button" className="mini" disabled={running.state === "stopping"} onClick={() => void s.run("Stopping…", async () => { await s.call("motion.stop", {}); take(await s.call("motion.get", { item: o.item }), o.item); })}>Stop</button>
        </div>
      )}
      {ended && <div className="nl-tool-row"><span className="nl-small" role="status" data-testid="motion-ended">{ended.state === "stopped" ? "The last run was stopped." : `✕ No answer: ${ended.error}.`}</span></div>}
      {result && !running && moved && <div className="nl-tool-row"><span className="nl-small" role="status" data-testid="motion-stale">The assembly has changed since the last run, so it can't be played any more: run it again.</span></div>}
      {result && !running && frames && (
        <div className="nl-tool-row" data-testid="motion-result" data-stale={view!.stale ? "1" : undefined}>
          <span className="nl-chips">{groups.map(([k, words]) => <button key={k} type="button" className={`chip${k === g ? " on" : ""}`} aria-pressed={k === g} onClick={() => setGroup(k)}>{words}</button>)}</span>
          {mine.length > 1 && <span className="nl-chips">{mine.map((x) => { const on = drawn.some((d) => d.track.id === x.id); return <button key={x.id} type="button" className={`chip${on ? " on" : ""}`} aria-pressed={on} title={trackWords(x)} onClick={() => toggle(ofTrack(x))}>{x.label}</button>; })}</span>}
          {drawn.length > 0 && <MotionPlot frames={frames} tracks={drawn} t={t} onSeek={seek} />}
          {drawn.some((d) => FORCES.includes(d.track.what)) && <span className="nl-small muted">Each point is the mean over 1/{num4(frames.fps)} s.{drawn.some((d) => d.track.min === undefined || d.track.max === undefined) ? " For a moment it was more than it shows, and how much can't be told." : ""}</span>}
          <details className="nl-strength-lines nl-small">
            <summary>All values</summary>
            <table className="nl-motion-table"><thead><tr><th>What</th><th>Least</th><th>Most</th><th>At the end</th></tr></thead><tbody>{tracks.map((x) => <tr key={x.id}><td>{x.label}, {QUANTITY[x.what](x.unit).toLowerCase()} ({x.unit})</td>{x.min === undefined && x.max === undefined ? <td colSpan={2}>{UNSURE[x.what]}</td> : <><td>{x.min === undefined ? UNSURE[x.what] : num4(x.min)}</td><td>{x.max === undefined ? UNSURE[x.what] : `${num4(x.max)} at ${num4(x.maxAt!)} s`}</td></>}<td>{num4(x.last)}</td></tr>)}</tbody></table>
          </details>
          <div className="nl-strength-lines nl-small" data-testid="motion-lines">
            {motionLines(result, view!.stale).map((x) => <p key={x}>{x}</p>)}
            {result.shapes.length > 0 && <p>Shapes used for touching: {result.shapes.map((x) => `${x.name} as ${x.pieces} convex piece${x.pieces === 1 ? "" : "s"}${x.air === null ? " around all of it (its skin isn't closed)" : x.air >= 0.005 ? ` (${num4(100 * x.air)} % of them is air in the part)` : ""}`).join("; ")}.</p>}
            {!setting && <p className="muted">{view!.leftOut.join(". ")}.</p>}
          </div>
        </div>
      )}
    </div>
  );
}

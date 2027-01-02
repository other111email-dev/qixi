/**
 * An assembly in its world by hand (Niulang 0270), rows of Motion (motion-form.tsx): name the world, put shapes and a floor
 * into one, a camera on a part; see the world around it, drive with the keys or by holding a button, and look along.
 */
import { useEffect, useRef, useState } from "react";
import { cameraAt, DRIVE_STEP, type DriveState, type MotionDrive, type MotionFrames, motionPose, type MotionScene, type MotionView, type ShapeMade, type Transform, type Vec3 } from "@niulang/core";
import type { LiveAssembly } from "@zhinu/core";
import { WorldLayer } from "@qixi/view3d/world-layer";
import { num4 } from "./motion-plot.tsx";
import { patchMotion } from "./motion-open.tsx";
import { useNiulang } from "./state.tsx";
import { behind, between, steering, type Way, wayOf, WAYS } from "./steer.ts";
import { viewOf } from "./drive-panel.tsx";

export type WorldWhat = "world" | "shape" | "floor" | "surface" | "camera";
export const WORLD_WHAT: Record<WorldWhat, string> = { world: "The world it moves in", shape: "Box, ramp, wall", floor: "Floor", surface: "Touches everything", camera: "Camera on a part" };
type Set_ = (label: string, p: object) => Promise<unknown>;
const NONE: Transform = { translate: [0, 0, 0], rotate: [0, 0, 0, 1] };
const FRONTS: [string, Vec3][] = [["+X", [1, 0, 0]], ["−X", [-1, 0, 0]], ["+Y", [0, 1, 0]], ["−Y", [0, -1, 0]], ["+Z", [0, 0, 1]], ["−Z", [0, 0, -1]]];
const frontWords = (v: readonly number[]) => FRONTS.find(([, f]) => f.every((x, i) => Math.abs(x - v[i]!) < 1e-9))?.[0] ?? `(${v.map(num4).join(", ")})`;
const read = (x: string | undefined): number | undefined => (x?.trim() && Number.isFinite(Number(x)) ? Number(x) : undefined);
const three = (x: string | undefined): Vec3 | undefined => { const v = (x ?? "").split(/[,;\s]+/).filter(Boolean).map(Number); return v.length === 3 && v.every(Number.isFinite) ? (v as Vec3) : undefined; };

/** What is set, as the other rows' badges. */
export function WorldBadges({ view, set, edit, badge }: { view: MotionView; set: Set_; edit: (w: WorldWhat, values: Record<string, string | undefined>) => void; badge: (id: string, text: string, from: string | undefined, onEdit: (() => void) | undefined, onRemove: () => void, lost?: boolean) => React.ReactNode }) {
  const s = useNiulang(), { world: w, floor, surfaces, camera } = view.setup, name = (id: string) => (s.model ? viewOf(s.model).instances.find((i) => i.id === id)?.alias : undefined) ?? id;
  return (
    <>
      {w && badge("world", `In ${view.world?.title ?? w.assembly} at (${w.at.map(num4).join(", ")}) mm, turned ${num4(w.turn)}°, its front is ${frontWords(w.front)}`, undefined, () => edit("world", { world: w.assembly, at: w.at.join(", "), turn: String(w.turn), front: frontWords(w.front) }), () => void set("Taking it out of the world…", { world: null }), !view.world)}
      {w && view.world && <button type="button" className="mini" onClick={() => s.open(w.assembly)}>Open {view.world.title}</button>}
      {floor && badge("floor", `Floor at ${num4(floor.height)} mm, ${floor.friction !== undefined ? `friction ${num4(floor.friction)}` : "no friction given"}`, floor.from, () => edit("floor", { height: String(floor.height), friction: floor.friction?.toString(), from: floor.from }), () => void set("Taking the floor away…", { floor: null }))}
      {surfaces.map((x) => badge(`surface-${x.part}`, `${name(x.part)} touches everything, ${x.friction !== undefined ? `friction ${num4(x.friction)}` : "no friction given"}`, x.from, () => edit("surface", { part: x.part, friction: x.friction?.toString(), from: x.from }), () => void set("Changing it…", { surface: { part: x.part, off: true } })))}
      {camera && badge("camera", `Camera on ${name(camera.part)}${camera.angle !== undefined ? `, sees ${num4(camera.angle)}° from top to bottom` : ", how wide it sees isn't given"}`, camera.from, () => edit("camera", { part: camera.part, at: camera.at.map(num4).join(", "), look: camera.look.map(num4).join(", "), angle: camera.angle?.toString(), from: camera.from }), () => void set("Taking the camera away…", { camera: null }))}
    </>
  );
}

const SHAPES: Record<ShapeMade["type"], { words: string; sizes: [string, string][] }> = {
  box: { words: "box", sizes: [["x", "long (x)"], ["y", "wide (y)"], ["z", "high"]] }, ramp: { words: "ramp, up along x", sizes: [["x", "long (x)"], ["y", "wide (y)"], ["z", "high"]] },
  wall: { words: "wall", sizes: [["x", "long (x)"], ["y", "thick"], ["z", "high"]] }, cylinder: { words: "cylinder", sizes: [["r", "radius"], ["z", "high"]] },
};
/** The fields of one of these, in the row that adds things. */
export function WorldAdd({ what, view, start, set, onDone }: { what: WorldWhat; view: MotionView; start: Record<string, string | undefined>; set: Set_; onDone: () => void }) {
  const s = useNiulang(), [f, setF] = useState<Record<string, string | undefined>>(start), [type, setType] = useState<ShapeMade["type"]>("box");
  const own = s.model?.id ?? "", parts = s.model ? viewOf(s.model).instances : [], worlds = s.items.filter((i) => i.cellKind === "assembly" && i.id !== own), part = f.part ?? parts[0]?.id;
  const put = (k: string, v: string) => setF((o) => ({ ...o, [k]: v }));
  const add = async () => {
    const wrong = ["turn", "height", "friction", "angle", "grams", "x", "y", "z", "r"].find((k) => f[k]?.trim() && read(f[k]) === undefined), friction = read(f.friction), from = f.from?.trim(), src = from ? { from } : {};
    if (wrong) return s.setError(`“${f[wrong]}” isn't a number`);
    const place = f.at?.trim() ? three(f.at) : undefined;
    if (f.at?.trim() && !place) return s.setError("A place is three numbers in mm: x, y, height (0, 0, 0)");
    if (what === "world") {
      let assembly = f.world ?? worlds[0]?.id ?? "";
      if (!assembly) {
        const title = f.title?.trim();
        if (!title) return s.setError("Type a name for the new world first");
        const made = await s.run("Making the world…", async () => { const a = await s.call("assembly.create", { title, parts: [] } as never); await s.call("motion.set", { item: a.item.id, floor: {} } as never); return a.item.id as string; });
        if (!made) return;
        assembly = made;
        void s.loadItems();
      }
      await set("Putting it into the world…", { world: { assembly, ...(place ? { at: place } : {}), turn: read(f.turn) ?? 0, front: FRONTS.find(([w]) => w === (f.front ?? "+X"))?.[1] ?? view.setup.world?.front ?? [1, 0, 0] } });
    } else if (what === "floor") await set("Setting the floor…", { floor: { height: read(f.height) ?? 0, friction: friction ?? null, ...src } });
    else if (what === "surface") { if (!part) return; await set("Letting it touch everything…", { surface: { part, friction: friction ?? null, ...src } }); }
    else if (what === "camera") {
      const look = three(f.look);
      if (!part || !place || !look) return s.setError("Turn the view to what the camera sees and press “As I look now”, or type where it is and which way it looks");
      await set("Putting the camera on…", { camera: { part, at: place, look, ...(read(f.angle) !== undefined ? { angle: read(f.angle) } : {}), ...src } });
    } else {
      const v = (k: string) => read(f[k]) ?? 0, shape: ShapeMade = type === "cylinder" ? { type, radius: v("r"), height: v("z") } : type === "wall" ? { type, length: v("x"), thick: v("y"), height: v("z") } : { type, size: [v("x"), v("y"), v("z")] };
      if (SHAPES[type].sizes.some(([k]) => !(v(k) > 0))) return s.setError("Its sizes are numbers in mm, larger than 0");
      await s.run("Making it…", () => s.call("assembly.shape", { assembly: own, shape, ...(f.title?.trim() ? { title: f.title.trim() } : {}), ...(place ? { at: place } : {}), ...(read(f.turn) !== undefined ? { turn: [0, 0, read(f.turn)!] } : {}), ...(read(f.grams) !== undefined ? { grams: read(f.grams) } : {}), ...(friction !== undefined ? { friction } : {}), ...src } as never));
    }
    onDone();
  };
  const field = (k: string, label: string, unit = "", wide = false, placeholder = "") => (
    <span className="nl-small" key={k}>{label} <input className={`field-input ${wide ? "nl-motion-course" : "nl-num"}`} type="text" spellCheck={false} value={f[k] ?? ""} placeholder={placeholder} aria-label={unit ? `${label} (${unit})` : label} onChange={(e) => put(k, e.target.value)}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); void add(); } else if (e.key === "Escape") { e.preventDefault(); onDone(); } }} /> {unit}</span>
  );
  const pick = (k: string, label: string, value: string | undefined, options: [string, string][]) => <select key={k} className="field-input nl-motion-joint" aria-label={label} value={value} onChange={(e) => put(k, e.target.value)}>{options.map(([v, w]) => <option key={v} value={v}>{w}</option>)}</select>;
  const asSeen = () => {
    const c = s.viewer.current?.getCamera();
    if (!c) return;
    const d = c.target.map((x, i) => x - c.position[i]!), l = Math.hypot(...d) || 1;
    setF((o) => ({ ...o, at: c.position.map((x) => Math.round(x * 10) / 10).join(", "), look: d.map((x) => Math.round((x / l) * 1000) / 1000).join(", ") }));
  };
  return (
    <>
      {what === "world" && <>{pick("world", "World", f.world ?? worlds[0]?.id ?? "", [...worlds.map((w): [string, string] => [w.id, w.title]), ["", "a new one…"]])}{!(f.world ?? worlds[0]?.id) && field("title", "called", "", true, "Yard")}{field("at", "at", "mm", true, "0, 0, 0")}{field("turn", "turned", "°")}<span className="nl-small">its front is</span>{pick("front", "Its front", f.front ?? "+X", [...FRONTS.map(([w]): [string, string] => [w, w]), ...(f.front && !FRONTS.some(([w]) => w === f.front) ? [[f.front, f.front] as [string, string]] : [])])}</>}
      {what === "shape" && <><select className="field-input nl-motion-joint" aria-label="Shape" value={type} onChange={(e) => setType(e.target.value as ShapeMade["type"])}>{Object.entries(SHAPES).map(([k, x]) => <option key={k} value={k}>{x.words}</option>)}</select>{SHAPES[type].sizes.map(([k, w]) => field(k, w, "mm"))}{field("at", "at", "mm", true, "0, 0, 0")}{field("turn", "turned", "°")}{field("title", "called", "", true, SHAPES[type].words.split(",")[0])}{field("grams", "loose, weighs", "g")}<span className="nl-small muted">without a weight it stands still</span></>}
      {what === "floor" && field("height", "at", "mm", false, "0")}
      {(what === "surface" || what === "camera") && pick("part", "Part", part, parts.map((p) => [p.id, p.alias]))}
      {what === "camera" && <><button type="button" className="mini" onClick={asSeen}>As I look now</button>{field("at", "at", "mm", true)}{field("look", "looks to", "", true)}{field("angle", "sees", "° from top to bottom")}</>}
      {(what === "floor" || what === "surface" || what === "shape") && field("friction", "friction coefficient")}
      {what !== "world" && <input className="field-input nl-strength-from" type="text" value={f.from ?? ""} aria-label="Where the values are from" placeholder="where the values are from" onChange={(e) => put("from", e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); void add(); } }} />}
      <button type="button" className="mini" onClick={() => void add()}>{Object.keys(start).length ? "Save" : "Add"}</button>
      {Object.keys(start).length > 0 && <button type="button" className="mini" onClick={onDone}>Cancel</button>}
    </>
  );
}

type From = "outside" | "along" | "camera";
/** How often the page asks where it is (ms), and how long a press lasts without the next one (s): the server's default. */
const ASK = 50;

/** The world around it, the drive, and where one looks from. */
export function WorldRows({ item, view, frames, t, live, onDriving }: { item: string; view: MotionView; frames: MotionFrames | undefined; t: number; /** Told where a live run (servo-arms.tsx) has everything. */ live: React.RefObject<((a: LiveAssembly | undefined) => void) | undefined>; onDriving: (on: boolean) => void }) {
  const s = useNiulang(), { world, camera } = view.setup, [scene, setScene] = useState<MotionScene>(), [from, setFrom] = useState<From>("outside");
  const layer = useRef<WorldLayer>(undefined), [drive, setDrive] = useState<MotionDrive>(), [ready, setReady] = useState(false), [held, setHeld] = useState<ReadonlySet<Way>>(new Set());
  const mine = useRef(false), hands = useRef<ReadonlySet<Way>>(held), at = useRef<{ was: DriveState; is: DriveState; since: number; ms: number }>(undefined);
  hands.current = held;
  const on = !!drive?.on, look = useRef({ from, scene, camera });
  look.current = { from, scene, camera };
  const named = JSON.stringify(world ?? null), dark = s.dark, round = useRef<{ middle: Vec3; size: number }>(undefined);

  useEffect(() => {
    if (!world) return setScene(undefined);
    let live = true;
    s.call("motion.scene", { item } as never).then((x) => { if (live) { setScene(x.scene); if (x.scene?.missing.length) s.setError(`Not drawn: ${x.scene.missing.join("; ")}`); } }, (e: Error) => { if (live) s.setError(e.message); });
    return () => { live = false; };
  }, [item, named, s.rev]);
  useEffect(() => {
    const v = s.viewer.current;
    if (!v || !scene) return;
    const l = (layer.current = new WorldLayer(v, scene, dark));
    return () => { layer.current = undefined; l.dispose(); };
  }, [scene, dark, s.loaded]);

  /** The view goes along with a part, or stays the person's. */
  const along = (moves: Record<string, Transform>, body: string | undefined) => {
    const v = s.viewer.current, { from, scene, camera } = look.current;
    if (!v) return;
    if (from === "camera" && camera && scene) return v.lookAlong({ ...cameraAt(camera, moves[camera.part] ?? NONE, scene.up), near: 1, far: 50_000, ...(camera.angle ? { fov: camera.angle } : {}) });
    const box = body && from === "along" ? round.current : undefined;
    if (box && scene) return v.lookAlong({ ...behind(moves[body!] ?? NONE, box.middle, scene, box.size), near: box.size / 100, far: box.size * 100 });
    v.lookAlong(undefined);
  };
  const everyone = () => Object.fromEntries([...(s.model ? viewOf(s.model).instances.map((i) => i.id) : []), ...(scene?.parts.map((p) => p.part) ?? [])].map((id) => [id, NONE]));

  // From outside all of it is seen, from the side one looks from: when the world comes in, and each time it is asked for
  // (the assembly has driven off since). A change to the world doesn't move the view.
  const framed = useRef<string>(undefined);
  useEffect(() => {
    const v = s.viewer.current, now = `${item} ${world?.assembly} ${from}`;
    if (!v || !scene || framed.current === now) return;
    framed.current = now;
    if (from !== "outside") return;
    v.lookAlong(undefined);
    v.lookFrom(v.lookNow());
  }, [item, from, scene, s.loaded]);

  // A run played: the world's loose things go with it.
  useEffect(() => {
    if (on || !scene) return;
    const moves = frames && t > 0 ? motionPose(frames, everyone(), t) : {};
    layer.current?.pose(moves);
    along(moves, undefined);
  }, [on, scene, frames, t, from, s.loaded]);
  useEffect(() => () => { s.viewer.current?.lookAlong(undefined); }, [item]);
  // A live run, with its circuit and program: what stands around it moves with it, and one can look from its camera.
  live.current = (a) => {
    if (on || !scene) return;
    const moves = a ? motionPose({ count: 1, fps: 1, groups: a.groups.map((g) => ({ parts: g.parts, moves: g.move })) } as unknown as MotionFrames, everyone(), 0) : {};
    layer.current?.pose(moves);
    along(moves, undefined);
  };

  // Someone (an agent, another window) may be driving it already: seen here too.
  useEffect(() => {
    if (!world) return;
    let live = true;
    s.call("motion.driving", { item } as never).then((v) => { if (live && v.on) { at.current = { was: v.state!, is: v.state!, since: performance.now(), ms: ASK }; setDrive(v); } }, () => undefined);
    return () => { live = false; };
  }, [item, !world]);
  useEffect(() => { onDriving(on); return () => onDriving(false); }, [on]);

  // Asked again and again, what is held sent along; drawn between two answers, so one answer behind.
  useEffect(() => {
    if (!on) return;
    let live = true, timer = 0, raf = 0, moving = false;
    round.current = s.viewer.current?.ofParts();
    const start = Object.fromEntries((s.model ? viewOf(s.model).instances : []).map((i) => [i.id, i.transform])), all = everyone();
    const ask = async () => {
      const began = performance.now(), want = steering(hands.current), go = want.forward !== 0 || want.turn !== 0;
      try {
        const v = mine.current && (go || moving) ? await s.call("motion.steer", { item, ...want } as never) : await s.call("motion.driving", { item } as never);
        moving = go;
        if (!live) return;
        const now = performance.now();
        if (v.on && v.state) { const old = at.current; at.current = { was: old?.is ?? v.state, is: v.state, since: now, ms: old ? Math.min(500, now - old.since) : ASK }; }
        setDrive(v);
        if (!v.on) { mine.current = false; return; }
      } catch (e) { if (live) { s.setError((e as Error).message); setDrive(undefined); } return; }
      timer = window.setTimeout(() => void ask(), Math.max(0, ASK - (performance.now() - began)));
    };
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const a = at.current;
      if (!a || s.viewer.current?.seen === false) return;
      const f = between(a.was, a.is, a.ms), x = Math.min(a.ms, performance.now() - a.since) / 1000, moves = motionPose(f, all, x);
      s.viewer.current?.setPose(motionPose(f, start, x));
      layer.current?.pose(moves);
      along(moves, a.is.groups[a.is.body]?.parts[0]);
    };
    void ask();
    raf = requestAnimationFrame(draw);
    return () => { live = false; window.clearTimeout(timer); cancelAnimationFrame(raf); at.current = undefined; s.viewer.current?.setPose(undefined); layer.current?.pose({}); s.viewer.current?.lookAlong(undefined); };
  }, [on, item, scene]);
  // Closed, or another cell opened: a drive started here ends with it.
  useEffect(() => () => { if (mine.current) { mine.current = false; void s.call("motion.park", {} as never).catch(() => undefined); } }, [item]);

  const hold = (w: Way, down: boolean) => setHeld((h) => { if (h.has(w) === down) return h; const n = new Set(h); if (down) n.add(w); else n.delete(w); return n; });
  useEffect(() => {
    if (!on || !mine.current) return;
    const typing = (e: KeyboardEvent) => (e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable]");
    const key = (e: KeyboardEvent) => { const w = wayOf(e); if (!w || (e.type === "keydown" && typing(e))) return; if (e.type === "keydown") { e.preventDefault(); e.stopPropagation(); } hold(w, e.type === "keydown"); };
    const none = () => setHeld(new Set());
    window.addEventListener("keydown", key, true); window.addEventListener("keyup", key, true); window.addEventListener("blur", none);
    return () => { window.removeEventListener("keydown", key, true); window.removeEventListener("keyup", key, true); window.removeEventListener("blur", none); none(); };
  }, [on]);

  const begin = async () => {
    patchMotion({ playing: false, t: 0 });
    setReady(true);
    const v = await s.run("Putting it into its world…", () => s.call("motion.drive", { item } as never));
    setReady(false);
    if (!v?.on) return;
    mine.current = true;
    at.current = { was: v.state!, is: v.state!, since: performance.now(), ms: ASK };
    if (from === "outside") setFrom("along");
    setDrive(v);
    (document.activeElement as HTMLElement | null)?.blur(); // the keys are for driving now
  };
  const end = async () => { mine.current = false; const v = await s.run("Stopping…", () => s.call("motion.park", {} as never)); setDrive(v); if (from === "along") setFrom("outside"); };
  if (!world) return null;
  const st = drive?.state, seen = !on && from === "along" ? "outside" : from;
  return (
    <>
      <div className="nl-tool-row" data-testid="world-row" data-drawn={!!scene}>
        {on ? <button type="button" className="mini" data-testid="drive-stop" onClick={() => void end()}>Stop driving</button> : ready ? <button type="button" className="mini" data-testid="drive-cancel" onClick={() => void s.call("motion.park", {} as never).catch(() => undefined)}>Stop</button> : <button type="button" className="primary" data-testid="drive-start" disabled={!!view.blocked.length || !!view.world?.blocked.length} onClick={() => void begin()}>Drive</button>}
        {!on && !!view.world?.blocked.length && <span className="nl-small" role="status">Can't be driven yet: {view.world.blocked.join("; ")}.</span>}
        <span className="nl-chips" role="group" aria-label="Look from">
          {([["outside", "From outside"], ...(on ? [["along", "Along with it"]] : []), ...(camera ? [["camera", "From its camera"]] : [])] as [From, string][]).map(([k, w]) => <button key={k} type="button" className={`chip${seen === k ? " on" : ""}`} aria-pressed={seen === k} data-testid={`look-${k}`} onClick={() => setFrom(k)}>{w}</button>)}
        </span>
        {on && st && <span className="nl-small" data-testid="drive-state" data-at={st.at.join(",")}>{num4(Math.round(st.speed))} mm/s · {st.t.toFixed(1)} s{drive!.pace !== undefined && drive!.pace < 0.9 ? ` · this computer can't keep up: ${drive!.pace.toFixed(2)} s in a second` : ""}</span>}
        {on && <span className="nl-small muted" data-testid="drive-coarse">coarser than a run: steps of {DRIVE_STEP * 1000} ms</span>}
        {on && !mine.current && <span className="nl-small muted">driven by {drive!.by}</span>}
        {!on && drive?.ended && <span className="nl-small" role="status">Stopped: {drive.ended}.</span>}
      </div>
      {on && mine.current && (
        <div className="nl-tool-row nl-steer" data-testid="steer" role="group" aria-label="Steer">
          {(Object.keys(WAYS) as Way[]).map((w) => (
            <button key={w} type="button" className={`chip nl-steer-${w}${held.has(w) ? " on" : ""}`} aria-pressed={held.has(w)} onContextMenu={(e) => e.preventDefault()}
              onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); hold(w, true); }} onPointerUp={() => hold(w, false)} onPointerCancel={() => hold(w, false)} onLostPointerCapture={() => hold(w, false)}>{WAYS[w]}</button>
          ))}
          <span className="nl-small muted nl-steer-keys">Hold a button, or the arrow keys or W A S D</span>
        </div>
      )}
    </>
  );
}

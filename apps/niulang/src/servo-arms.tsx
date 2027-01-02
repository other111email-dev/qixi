/**
 * An Arduino's servo that turns a joint of this assembly (Qixi Q0066), in Motion's rows: say it once (which cell's servo,
 * which joint, where zero is), then run the program, its circuit and the arm as one. The run is the live run the Code
 * window and the breadboard show (core live-run.ts), so all of them go along; the arm in 3D stands where its state says.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MotionJoint } from "@niulang/core";
import { type CodeProgram, type LiveAssembly, type LiveDo, type LiveState, type LiveTrace, type ServoArm, type ServoArmView, understood } from "@zhinu/core";
import { stopWord, WhoseRun } from "@qixi/workbench";
import { poseOfRun, startOf } from "@qixi/view3d/open-view";
import { MotionPlot, num4 } from "./motion-plot.tsx";
import { RunRow, type Timeline } from "./run-row.tsx";
import { useNiulang } from "./state.tsx";
import { joinCell, type Z } from "./wired/open.ts";
import { builtForPlay } from "./wired/play.ts";

type Cells = { cell: string; title: string; arms: ServoArm[] }[];
/** How much of a run the plot shows (s), in how many points, and how often it asks (ms); the words change no oftener. */
const SPAN = 10, POINTS = 500, EVERY_MS = 200;
const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

const GROUPS = [
  { id: "angle", label: "Angle (°)", unit: "°", of: (r: string) => [[`command(${r})`, "asked for"], [`angle(${r})`, "arm"]], by: 1 },
  { id: "torque", label: "Torque (N·mm)", unit: "N·mm", of: (r: string) => [[`torque(${r})`, "asked of the servo"]], by: 1 },
  { id: "amps", label: "Current (mA)", unit: "mA", of: (r: string) => [[`I(${r})`, "drawn"]], by: 1000 },
  { id: "supply", label: "Supply (V)", unit: "V", of: (r: string) => [[`supply(${r})`, "at the servo"]], by: 1 },
] as const;
/** A DC motor's (Q0150). */
const MOTOR_GROUPS = [
  { id: "speed", label: "Speed (turns a minute)", unit: "rpm", of: (r: string) => [[`speed(${r})`, "of the motor"]], by: 1 },
  { id: "amps", label: "Current (mA)", unit: "mA", of: (r: string) => [[`I(${r})`, "drawn"]], by: 1000 },
] as const;

/** A trace's points on an even grid, as the plot draws them. */
function even(t: LiveTrace, from: number, to: number, by: number): number[] {
  const out: number[] = [];
  let i = 0;
  for (let k = 0; k < POINTS; k++) {
    const x = from + ((to - from) * k) / (POINTS - 1);
    while (i < t.t.length - 1 && t.t[i + 1]! <= x) i++;
    const a = t.t[i], b = t.t[i + 1], y = t.y[i] ?? 0;
    out.push(by * (a !== undefined && b !== undefined && x > a ? y + ((t.y[i + 1]! - y) * (x - a)) / (b - a) : y));
  }
  return out;
}

export function ServoArms({ item, joints, onRun, onPose }: { item: string; joints: MotionJoint[]; onRun(): void; /** Where the run has everything it moves, also what stands around the assembly; undefined: no run any more. */ onPose?(a: LiveAssembly | undefined): void }) {
  const s = useNiulang();
  const [cells, setCells] = useState<Cells>(), [cell, setCell] = useState<string>();
  const [z, setZ] = useState<Z>(), [servos, setServos] = useState<ServoArmView[]>([]);
  const [programs, setPrograms] = useState<CodeProgram[]>([]), [program, setProgram] = useState<string>();
  const [run, setRun] = useState<LiveState | null>(null), [busy, setBusy] = useState<string>();
  const [editing, setEditing] = useState(false), [sure, setSure] = useState<string>();
  /** Connections closed on leaving a cell: what was still asked on one (a build takes up to two minutes) failing is no error of the next. */
  const letGo = useRef(new WeakSet<Z>()), zNow = useRef<Z>(undefined);
  zNow.current = z;
  const act = useCallback(async (f: () => Promise<unknown>) => { const on = zNow.current; s.setError(undefined); try { await f(); } catch (e) { if (!on || !letGo.current.has(on)) s.setError(words(e)); } }, [s.setError]);

  const look = useCallback(() => (s.client.call("arms.of" as never, { assembly: item } as never) as Promise<{ cells: Cells }>).then((r) => { setCells(r.cells); return r.cells; }), [s.client, item]);
  useEffect(() => { void look().then((c) => setCell((x) => x ?? c.find((y) => y.arms.length)?.cell), () => setCells([])); }, [look]);

  // ---------- The cell's own connection ----------
  const pose = useRef<(st: LiveState | null) => void>(() => undefined);
  useEffect(() => {
    if (!cell) return;
    let live = true, conn: Z | undefined;
    const offs: (() => void)[] = [];
    let at = 0, key = "";
    const heard = (st: LiveState | null) => {
      pose.current(st);
      // The parts take every state, the words and the plot a few a second.
      const now = performance.now(), k = st ? `${st.id} ${st.status}` : "";
      if (st?.status === "playing" && k === key && now - at < EVERY_MS) return;
      at = now; key = k;
      setRun(st);
    };
    void (async () => {
      const c = await joinCell(s.me, cell);
      if (!live) return c.close();
      conn = c;
      void c.closed.then(() => { if (live) { setZ(undefined); setRun(null); s.setError("Qixi isn't answering: open Motion again when it does"); } });
      const arms = async () => { const r = await c.call("arms.get", {}); if (live) setServos(r.servos); };
      const code = async () => { const p = await c.call("code.list", {}); if (live) { setPrograms(p.programs); setProgram((x) => (p.programs.some((q) => q.name === x) ? x : p.programs[0]?.name)); } };
      const quiet = (f: () => Promise<void>) => () => void f().catch(() => undefined);
      let wait: ReturnType<typeof setTimeout> | undefined;
      offs.push(c.on("live", heard), c.on("code", quiet(code)), c.on("files", quiet(arms)), c.on("txn", () => { clearTimeout(wait); wait = setTimeout(quiet(arms), 400); }), () => clearTimeout(wait));
      await Promise.all([arms(), code()]);
      const now = await c.call("live.state", {});
      if (!live) return;
      setZ(c);
      heard(now.state);
    })().catch((e) => { if (live) s.setError(words(e)); });
    return () => { live = false; offs.forEach((f) => f()); if (conn) letGo.current.add(conn); conn?.close(); setZ(undefined); setServos([]); setPrograms([]); setRun(null); setSure(undefined); };
  }, [cell, s.me.id]);

  const here = servos.filter((x) => x.arm?.assembly === item);
  const mine = run && run.assemblies?.some((a) => a.assembly === item) ? run : null, over = mine?.status === "ended" || mine?.status === "error", playing = mine?.status === "playing";

  // ---------- The arm in 3D ----------
  const start = useMemo(() => startOf(s.model), [s.model]);
  const moved = useRef(false), quiet = useRef(onRun), told = useRef(onPose);
  quiet.current = onRun;
  told.current = onPose;
  pose.current = (st) => {
    const a = poseOfRun(st, item, start), v = s.viewer.current;
    if (!v || (!a && !moved.current)) return;
    if (a) quiet.current();
    moved.current = !!a;
    v.setPose(a);
    told.current?.(a && st?.assemblies?.find((x) => x.assembly === item));
  };
  useEffect(() => () => { if (moved.current) { s.viewer.current?.setPose(undefined); told.current?.(undefined); } }, []);

  // ---------- The plot ----------
  const [group, setGroup] = useState<(typeof GROUPS | typeof MOTOR_GROUPS)[number]["id"]>("angle"), [ref, setRef] = useState<string>();
  const shown = here.find((x) => x.ref === ref) ?? here[0], groups = shown?.motor ? MOTOR_GROUPS : GROUPS, g = groups.find((x) => x.id === group) ?? groups[0];
  const [plot, setPlot] = useState<{ key: string; from: number; to: number; traces: LiveTrace[] }>();
  const asking = useRef<{ busy: boolean; next?: () => Promise<void> }>({ busy: false });
  const names = shown ? g.of(shown.ref) : undefined, key = `${mine?.id} ${shown?.ref} ${g.id}`;
  const to = mine ? Math.max(mine.t, Math.min(SPAN, mine.reached), 0.05) : 0, from = Math.max(0, to - SPAN);
  useEffect(() => {
    if (!z || !mine || !names) return;
    const ask = async () => { const r = await z.call("live.traces", { from, to, names: names.map((n) => n[0]!), points: POINTS, run: mine.id }); setPlot({ key, from, to, traces: r.traces }); };
    asking.current.next = ask;
    if (asking.current.busy) return;
    asking.current.busy = true;
    void (async () => {
      while (asking.current.next) { const f = asking.current.next; delete asking.current.next; await f().catch(() => undefined); }
      asking.current.busy = false;
    })();
  }, [z, key, from, to, mine?.reached]);
  const drawn = plot?.key === key && plot.traces.some((t) => t.t.length > 1) ? plot : undefined;
  const frames = useMemo(() => drawn && { fps: (POINTS - 1) / (drawn.to - drawn.from), count: POINTS, values: Object.fromEntries(drawn.traces.map((t) => [t.name, even(t, drawn.from, drawn.to, g.by)])) }, [drawn, g]);

  // ---------- Doing things ----------
  const go = (d: LiveDo) => act(async () => { if (z) await z.call("live.do", { ...d, ...(mine ? { run: mine.id } : {}) }); });
  const begin = () => act(async () => { if (!z || !program) return; setBusy("Starting"); try { await builtForPlay(program, { list: () => z.call("code.list", {}), build: (p) => z.call("code.build", { program: p, why: "Play" }) }, () => setBusy("Building the program")); setBusy("Starting"); await z.call("live.start", { program }); } finally { setBusy(undefined); } });
  const theirs = !!mine && !over && mine.may === "watch", chosen = programs.find((p) => p.name === program);
  const lacks = here.flatMap((x) => x.missing.filter((f) => f.needed).map((f) => `${x.ref}: ${f.words}`));
  const why = theirs ? `This is ${mine.by}'s run: you can watch it` : busy ? busy : !program ? "Its cell has no program to run" : lacks.length && !mine ? `Its figures aren't all given: ${lacks.join(", ")}` : undefined;
  const line: Timeline = {
    t: mine?.t ?? 0, reached: mine?.reached ?? 0, on: !!mine, playing, playWord: playing ? "Pause" : over ? "Play again" : "Play", why,
    words: busy ? `${busy.toLowerCase()}…` : !mine ? "" : mine.status === "error" ? `stopped: ${mine.error ?? "an error"}` : mine.status === "ended" ? "ended" : playing ? `playing${mine.speed > 0 && mine.speed < 0.95 ? `, ${Math.round(mine.speed * 100)} % of real speed` : ""}` : "paused",
    play: () => void (!mine || over ? begin() : go({ do: playing ? "pause" : "play" })), stop: () => void go({ do: "stop" }), stopWord: stopWord(mine),
    ...(theirs ? { watch: true, noStop: mine.mayStop === false } : {}), seek: (t) => go({ do: "seek", t }), steps: [{ label: "Step back", run: () => void go({ do: "back" }) }, { label: "Step", run: () => void go({ do: "step" }) }],
  };
  const knob = useRef<{ busy: boolean; next?: { ref: string; value: number } }>({ busy: false });
  const [held, setHeld] = useState<Record<string, number>>({});
  /** One at a time, the newest last, so a slow answer never makes the knob lag. */
  const turn = (r: string, value: number) => {
    setHeld((h) => ({ ...h, [r]: value }));
    knob.current.next = { ref: r, value };
    if (knob.current.busy || !z || !mine) return;
    knob.current.busy = true;
    void (async () => {
      while (knob.current.next) { const n = knob.current.next; delete knob.current.next; await act(() => z.call("live.input", { ref: n.ref, input: { kind: "position", value: n.value }, run: mine.id })); }
      knob.current.busy = false;
      setTimeout(() => { if (!knob.current.busy) setHeld({}); }, 2 * EVERY_MS);
    })();
  };
  const remove = (r: string) => act(async () => {
    if (sure !== r) return setSure(r);
    if (z) setServos((await z.call("arms.set", { ref: r, arm: null })).servos);
    setSure(undefined);
    await look();
  });

  if (!cells) return null;
  const linked = here.length > 0, any = cells.length > 0;
  if (!linked && !editing) return any && !(cell && !z) ? (
    <div className="nl-tool-row" data-testid="servo-arms"><button type="button" className="chip" onClick={() => { setCell(cell ?? cells[0]!.cell); setEditing(true); }} disabled={!joints.length} title={joints.length ? "Its program, its circuit and this arm in one run" : "No joint here turns"}>Turn a joint with an Arduino's servo or motor…</button></div>
  ) : null;
  return (
    <div className="nl-servo-arms" data-testid="servo-arms" role="group" aria-label="Turned by an Arduino's servo or motor">
      <div className="nl-tool-row">
        <span className="nl-small"><b>Turned by an Arduino</b></span>
        {here.map((x) => (
          <span key={x.ref} className="badge" title={x.text}>
            <button type="button" className="link" onClick={() => { setRef(x.ref); setEditing(true); }} title="Change it">{x.ref} of {cells.find((c) => c.cell === cell)?.title ?? cell} on {joints.find((j) => j.id === x.arm!.joint)?.label ?? "a joint that isn't there any more"}{x.motor ? "" : `, ${num4(x.arm!.zero)}° as designed`}{x.arm!.way < 0 ? ", turning the minus way" : ""}</button>{" "}
            <button type="button" className="link" onClick={() => void remove(x.ref)}>{sure === x.ref ? "Remove it: sure?" : "Remove"}</button>
          </span>
        ))}
      </div>
      {editing && <Setup key={ref ?? ""} item={item} joints={joints} cells={cells} cell={cell} pick={(c) => setCell(c)} servos={servos} start={ref} ready={!!z}
        done={() => setEditing(false)} save={(p) => act(async () => { if (!z) return; setServos((await z.call("arms.set", p)).servos); setRef(p.ref); setEditing(false); await look(); })} />}
      {linked && !editing && (
        <>
          <RunRow line={line} after={<WhoseRun state={mine} start={program ? () => void begin() : undefined} allow={(others) => void act(async () => { if (z) setRun(await z.call("live.allow", { others, ...(mine ? { run: mine.id } : {}) })); })} />}>
            {programs.length > 1 && <select className="field-input" aria-label="Program" value={program ?? ""} disabled={!!mine && !over} onChange={(e) => setProgram(e.target.value)}>{programs.map((p) => <option key={p.name} value={p.name}>{p.code.title}</option>)}</select>}
          </RunRow>
          {mine && (
            <>
              <div className="nl-tool-row">
                {Object.entries(mine.parts).flatMap(([r, p]) => (p.position === undefined ? [] : [<label key={r} className="nl-small">{r} <input type="range" className="nl-drive-slider" min={0} max={1} step={0.005} disabled={theirs || over} value={held[r] ?? p.position} aria-label={`Turn ${r}`} onChange={(e) => turn(r, Number(e.target.value))} /> {Math.round(100 * (held[r] ?? p.position))} %</label>]))}
                {Object.entries(mine.parts).flatMap(([r, p]) => (p.pressed === undefined ? [] : [<button key={r} type="button" className={`chip${p.pressed ? " on" : ""}`} aria-pressed={p.pressed} disabled={theirs || over} onClick={() => void act(async () => { if (z) await z.call("live.input", { ref: r, input: { kind: "pressed", value: !p.pressed }, run: mine.id }); })}>{r} {p.pressed ? "let go" : "press"}</button>]))}
              </div>
              <div className="nl-tool-row" data-testid="servo-arm-says" role="status">
                {here.map((x) => { const m = mine.parts[x.ref]?.motor; return m && <span key={x.ref} className="nl-small"><b>{x.ref}</b> {m.why ? `doesn't turn: ${m.why}` : `${Math.round(m.rpm!)} turns a minute, draws ${Math.round(1000 * Math.abs(m.amps ?? 0))} mA`}</span>; })}
                {here.map((x) => { const v = mine.parts[x.ref]?.servo; return v?.arm && (
                  <span key={x.ref} className="nl-small" data-doing={v.arm.doing}><b>{x.ref}</b> <span className={v.arm.doing === "stalled" ? "level-fail" : v.arm.doing === "slowed" ? "level-warn" : ""}>{v.arm.words}</span>{v.amps !== undefined ? `, draws ${Math.round(1000 * v.amps)} mA` : ", what it draws isn't known (its supply is calculated with its current without load)"}{v.why ? `; ${v.why}` : ""}</span>
                ); })}
              </div>
              <div className="nl-tool-row">
                <span className="nl-chips">{groups.map((x) => <button key={x.id} type="button" className={`chip${x === g ? " on" : ""}`} aria-pressed={x === g} onClick={() => setGroup(x.id)}>{x.label}</button>)}</span>
                {here.length > 1 && <span className="nl-chips">{here.map((x) => <button key={x.ref} type="button" className={`chip${x === shown ? " on" : ""}`} aria-pressed={x === shown} onClick={() => setRef(x.ref)}>{x.ref}</button>)}</span>}
                {frames && drawn && <MotionPlot frames={frames} from={drawn.from} tracks={drawn.traces.map((t, slot) => ({ slot, track: { id: t.name, label: names?.find((n) => n[0] === t.name)?.[1] ?? t.name, unit: g.unit } }))} t={Math.min(drawn.to, mine.t) - drawn.from} onSeek={(t) => { if (!theirs) void go({ do: "seek", t: drawn.from + t }); }} />}
              </div>
              {!!mine.events?.length && <div className="nl-tool-row"><div className="nl-strength-lines nl-small" data-testid="servo-arm-events">{mine.events.slice(-4).reverse().map((e, i) => <p key={`${e.t}-${i}`}><button type="button" className="link" disabled={theirs} onClick={() => void go({ do: "seek", t: e.t })}>{e.t.toFixed(2)} s</button> {e.ref} {e.text}</p>)}</div></div>}
              <div className="nl-tool-row"><details className="nl-strength-lines nl-small"><summary>What it takes on trust ({mine.notes.length})</summary>{mine.notes.map((n) => <p key={n}>{n}</p>)}</details></div>
              {!over && <p className="nl-small muted">A change to the assembly, its weights or its servo counts from the next start.</p>}
            </>
          )}
        </>
      )}
    </div>
  );
}

type Save = { ref: string; arm: { assembly: string; joint: string; zero: number; way: 1 | -1 }; figures?: Record<string, string>; source?: string };
function Setup({ item, joints, cells, cell, pick, servos, start, ready, save, done }: { item: string; joints: MotionJoint[]; cells: Cells; cell: string | undefined; pick(cell: string): void; servos: ServoArmView[]; start: string | undefined; ready: boolean; save(p: Save): Promise<void>; done(): void }) {
  const s = useNiulang();
  const [ref, setRef] = useState(start), servo = servos.find((x) => x.ref === ref) ?? servos.find((x) => x.arm?.assembly === item) ?? servos[0];
  const was = servo?.arm?.assembly === item ? servo.arm : undefined;
  const [joint, setJoint] = useState<string>(), [zero, setZero] = useState<string>(), [way, setWay] = useState<1 | -1>();
  const [figures, setFigures] = useState<Record<string, string>>({}), [source, setSource] = useState("");
  const j = joints.find((x) => x.id === (joint ?? was?.joint)) ?? joints[0];
  const put = () => {
    const at = Number((zero ?? String(was?.zero ?? 0)).trim() || "x"), given = Object.fromEntries(Object.entries(figures).filter(([, v]) => v.trim()));
    if (!servo || !j) return;
    if (!Number.isFinite(at)) return s.setError("Type the servo's angle, in degrees, at which the joint stands as designed");
    if (Object.keys(given).length && !source.trim()) return s.setError("Say where these figures are from: the data sheet and its page, or who gave them");
    void save({ ref: servo.ref, arm: { assembly: item, joint: j.id, zero: at, way: way ?? was?.way ?? 1 }, ...(Object.keys(given).length ? { figures: given, source: source.trim() } : {}) });
  };
  const enter = (e: React.KeyboardEvent) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); put(); } else if (e.key === "Escape") { e.preventDefault(); done(); } };
  return (
    <>
      <div className="nl-tool-row" data-testid="servo-arm-setup">
        <span className="nl-small">servo or motor</span>
        <select className="field-input" aria-label="Cell with the program" value={cell ?? ""} onChange={(e) => { setRef(undefined); pick(e.target.value); }}>{cells.map((c) => <option key={c.cell} value={c.cell}>{c.title}</option>)}</select>
        {servos.length > 0 ? <select className="field-input" aria-label="Servo" value={servo?.ref} onChange={(e) => setRef(e.target.value)}>{servos.map((x) => <option key={x.servo} value={x.ref}>{x.ref}</option>)}</select> : <span className="nl-small muted">{ready ? "has no servo or motor in its schematic" : "Reading its schematic…"}</span>}
        <span className="nl-small">turns</span>
        <select className="field-input nl-motion-joint" aria-label="Joint" value={j?.id ?? ""} onChange={(e) => setJoint(e.target.value)}>{joints.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
        {!servo?.motor && <span className="nl-small">as designed at the servo's <input className="field-input nl-num" type="text" inputMode="decimal" aria-label="Servo angle as designed (°)" value={zero ?? String(was?.zero ?? 0)} onChange={(e) => setZero(e.target.value)} onKeyDown={enter} /> °</span>}
        <span className="nl-small">{servo?.motor ? "forward turns it" : "a rising angle turns it"}</span>
        <select className="field-input" aria-label="Which way" value={way ?? was?.way ?? 1} onChange={(e) => setWay(Number(e.target.value) as 1 | -1)}><option value={1}>the plus way</option><option value={-1}>the minus way</option></select>
        <button type="button" className="primary" disabled={!servo || !j || !ready} onClick={put}>Save</button>
        <button type="button" className="mini" onClick={done}>Cancel</button>
      </div>
      {servo && servo.missing.length > 0 && (
        <div className="nl-tool-row" data-testid="servo-arm-missing">
          <span className="nl-small">{servo.ref}'s part doesn't say:</span>
          {servo.missing.map((f) => <span key={f.key} className="nl-small">{f.words} <input className="field-input nl-motion-course" type="text" spellCheck={false} aria-label={f.words} placeholder={`like ${f.form}`} value={figures[f.key] ?? ""} onChange={(e) => setFigures({ ...figures, [f.key]: e.target.value })} onKeyDown={enter} />{f.needed ? "" : " (without it, the current under load isn't known)"}{((u) => (u.text || u.wrong) && <span className={u.wrong ? "level-warn" : "muted"} data-testid={`understood-${f.key}`}> {u.text ?? u.wrong}</span>)(understood(f.key, figures[f.key] ?? ""))}</span>)}
          <input className="field-input nl-strength-from" type="text" aria-label="Where the figures are from" placeholder="which data sheet, and its page" value={source} onChange={(e) => setSource(e.target.value)} onKeyDown={enter} />
        </div>
      )}
    </>
  );
}

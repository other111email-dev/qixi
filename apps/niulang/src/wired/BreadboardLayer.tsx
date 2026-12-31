/**
 * The breadboard in a 3D window (Niulang 0257, after 0255; Ben, 2026-12-24: "wired up should just be another 3d", "the
 * breadboard i'm thinking can just be another assembly"): a cell's schematic built from library parts and jumper wires,
 * and over it the session's one live run (core live-run.ts): LEDs, knobs, voltages. Turning a knob or pressing a button
 * here is `live.input`, Play and Pause `live.do`, so every window goes along; a part or wire clicked is the person's
 * selection, which Zhinü's schematic shows.
 *
 * It draws in the window's own viewer (`viewer.extra`) and gives the window its parts list, the card and the run's row
 * (run-row.tsx); another simulation is another such layer. It has a connection of its own, joined to the schematic.
 *
 * `inside`: over the cell's own assembly instead (batch 47 item 3), where `place.json` says the breadboard stands; it tells
 * their first picture when it is in (first-picture.ts). The
 * servo that is one of the assembly's parts is there once: the window draws it, this layer its horn and the wires to it;
 * and the run moves the assembly's joints.
 */
import { type CSSProperties, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { KeyStrip, LiveSoundControls, registerCommands, setSituation, stopWord, WhoseRun } from "@qixi/workbench";
import { type Anchor, plainNet, wiredAnchors, WiredNets, wiredPicked, wiredWords } from "@zhinu/core";
import type { BreadboardPlace, CodeProgram, LiveDo, LiveMotor, LiveServo, LiveState, WiringPart, WiringView } from "@zhinu/core";
import { isNarrow } from "../pane-state.ts";
import { RunRow, type Timeline } from "../run-row.tsx";
import { useNiulang } from "../state.tsx";
import { builtForPlay } from "./play.ts";
import { cannotPlay, type Change, newer, sameBuild, sameDrawing, wrongWith } from "@qixi/view3d/wired/change";
import type { FirstPicture } from "./first-picture.ts";
import { joinCell, schematicOf, type Z } from "./open.ts";
import { DeviceCard } from "./DeviceCard.tsx";
import { readShapes } from "@qixi/view3d/wired/library";
import { poseOfRun, startOf } from "@qixi/view3d/open-view";
import { leaveExploded } from "../forms.tsx";
import { motionNow, useMotion } from "../motion-open.tsx";
import { useWalk } from "../walkthrough-open.tsx";
import { PlaceForm } from "./PlaceForm.tsx";
import { besideParts, drawnByScene, standKey, standOf } from "@qixi/view3d/wired/stand";
import { inputOf, type Stand, type WiredHit, WiredScene } from "@qixi/view3d/wired/scene";

/** What the key strip shows: with something to run, and without. */
const RUNS = "niulang.breadboard.run", STILL = "niulang.breadboard";
/** How often a knob under the hand is sent (ms); the run draws 20 times a second. */
const SEND_MS = 40;
/** How long after a lost connection, or a try that failed, the next try is (ms). */
const REJOIN_MS = 2000;
const WORDS_MS = 150;
/** How long the picture waits for the list of programs (whether they can be built here can take a while to find out). */
const PROGRAMS_MS = 500;
const NOTHING: WiringView = { wiring: { schemaVersion: 2, parts: [], wires: [] }, kept: false, parts: [], notes: [] };

/** The same picks, however their fields are ordered. */
const sameAnchors = (a: readonly Anchor[], b: readonly Anchor[]) => { const k = (x: readonly Anchor[]) => JSON.stringify(x.map((y) => Object.entries(y).sort(([m], [n]) => (m < n ? -1 : 1)))); return k(a) === k(b); };
const words = (e: unknown) => (e instanceof Error ? e.message : String(e));
const volts = (v: number) => `${Math.abs(v) < 0.005 ? "0.00" : v.toFixed(2)} V`;
/** What the run takes from a part: the circuit needs a position or a press, whether or not its shape moves. */
const inputKind = (p: WiringPart | undefined): "turn" | "slide" | undefined => (p?.kind === "pot" ? "turn" : p?.kind === "button" ? "slide" : undefined);

/** What a servo in the run is doing, in words: the pulse it reads, the angle asked for, where the arm is, its current. */
const servoWords = (x: LiveServo): string[] => [
  ...(x.pulse !== undefined ? [`Pulse ${(x.pulse * 1e6).toFixed(0)} µs`] : x.why?.startsWith("no pulse") ? [] : ["No pulse on its signal pin"]),
  ...(x.angle !== undefined ? [`Arm at ${x.angle.toFixed(0)}°${x.command !== undefined && Math.abs(x.command - x.angle) >= 1 ? x.set?.includes("arm") ? `, asked to go to ${x.command.toFixed(0)}°` : `, on its way to ${x.command.toFixed(0)}°` : ""}`] : []),
  ...(x.amps !== undefined ? [`Takes ${(x.amps * 1000).toFixed(0)} mA`] : []),
  ...(x.set?.length ? [`${x.set.map((k) => (k === "arm" ? "Arm" : "Current")).join(" and ")} set by another simulation`] : []),
  ...(x.why ? [x.why[0]!.toUpperCase() + x.why.slice(1)] : []),
];

/** What a motor in the run does. */
const motorWords = (x: LiveMotor): string[] => (x.why ? [`Doesn't turn: ${x.why}`] : [x.stands ? "Stands still: too little current for its friction and load" : `${Math.abs(x.rpm!).toFixed(0)} turns a minute${x.rpm! < -0.5 ? ", backwards" : ""}`, `Takes ${(Math.abs(x.amps ?? 0) * 1000).toFixed(0)} mA`]);

/** `built`: changes when the window's viewer is made anew (popped out). `host`: the picture's box, for what lies over it. */
export function BreadboardLayer({ host, built, width, inside: first }: { host: RefObject<HTMLDivElement | null>; built: number; width: number; inside?: FirstPicture }) {
  const inside = !!first, partsIn = !!first?.partsIn;
  const s = useNiulang();
  const cell = s.selected, item = s.items.find((i) => i.id === cell);
  const [z, setZ] = useState<Z>();
  const [err, setErr] = useState<string>();
  const [view, setView] = useState<WiringView>();
  const [design, setDesign] = useState<string>();
  /** The schematic isn't what is built here any more: what differs, and the new arrangement when nobody kept this one. */
  const [change, setChange] = useState<Change>();
  /** How often the scene was drawn anew: what is lit, turned and marked in it is then put on again. */
  const [drawn, setDrawn] = useState(0);
  const [sure, setSure] = useState(false);
  const [programs, setPrograms] = useState<{ list: CodeProgram[]; noBuild?: string }>({ list: [] });
  const [program, setProgram] = useState<string>();
  const [run, setRun] = useState<LiveState | null>(null);
  const [busy, setBusy] = useState<string>();
  const [card, setCard] = useState<string>();
  const [hover, setHover] = useState<{ hit: WiredHit; x: number; y: number }>();
  /** The cell's shared selection, made here or in Zhinü. */
  const [anchors, setAnchors] = useState<readonly Anchor[]>([]);
  /** Where each knob and button is: what was done here, else what the run says. */
  const [inputs, setInputs] = useState<Record<string, number>>({});
  const scene = useRef<WiredScene>(undefined);
  const [again, setAgain] = useState(0);
  const [pane, setPane] = useState<boolean>();
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  useEffect(() => setBox(host.current), [host, built]);
  const motion = !!useMotion();
  /** A walkthrough of this assembly moves its parts: the window draws all of a servo then, its horn too. */
  const walk = useWalk(), walking = walk?.item === cell, out = walking ? walk?.out?.join("|") ?? "" : "";
  /** The form of where it stands in the assembly. */
  const [placing, setPlacing] = useState(false);
  /** The library's shapes on their way: how many are ready. */
  const [reading, setReading] = useState<{ done: number; of: number }>();

  // ---------- The session ----------
  /** Connections closed on leaving a cell: what was still asked on one (a build takes up to two minutes) failing is no error of the next. */
  const letGo = useRef(new WeakSet<Z>()), zNow = useRef<Z>(undefined);
  zNow.current = z;
  const folders = item?.folders?.join("|");
  useEffect(() => {
    if (!item) return;
    let live = true, conn: Z | undefined, wait: ReturnType<typeof setTimeout> | undefined;
    const offs: (() => void)[] = [];
    setErr(undefined);
    let shown: WiringView | undefined, back: ReturnType<typeof setTimeout> | undefined;
    // The server went (a restart): the picture stays, and this joins again by itself until it is there.
    const rejoin = (id: string) => { back = setTimeout(() => void join(id).then(() => { if (live) setErr(undefined); }, () => { if (live) rejoin(id); }), REJOIN_MS); };
    const join = async (id: string) => {
      // A connection whose first answers failed is let go before the next.
      const old = conn;
      conn = undefined;
      old?.close();
      const c = await joinCell(s.me, id);
      if (!live) return c.close();
      conn = c;
      void c.closed.then(() => {
        if (!live || conn !== c) return;
        clearTimeout(wait);
        begun.current = undefined;
        offs.splice(0).forEach((f) => f());
        setZ(undefined);
        setRun(null);
        setErr("Qixi isn't answering. This joins again by itself when it does.");
        rejoin(id);
      });
      setDesign(id);
      offs.push(c.on("live", (st) => heard.current(st)));
      offs.push(c.on("selection", (sel) => setAnchors(sel?.anchors ?? [])));
      setZ(c);
      // The programs with them, unless they take long: the run's row comes with the breadboard, not a moment later under the picture.
      const readPrograms = async () => { const p = await c.call("code.list", {}); if (live) { setPrograms({ list: p.programs, ...(p.noBuild ? { noBuild: p.noBuild } : {}) }); setProgram((x) => (p.programs.some((q) => q.name === x) ? x : p.programs[0]?.name)); } };
      const programs = readPrograms().then(() => undefined, (e: unknown) => ({ failed: e }));
      const [state, view] = await Promise.all([c.call("live.state", {}), c.call("wiring.get", {}), Promise.race([programs, new Promise((r) => setTimeout(r, PROGRAMS_MS))])]);
      if (!live) return;
      setRun(state.state);
      // Joined again: what is drawn stays, and a schematic changed meanwhile is said like any other change.
      const again = shown !== undefined;
      if (!again) {
        setView(view);
        setChange(wrongWith(view));
        shown = view;
      }
      // The schematic changed while this is open: said, never redrawn under the person's hands.
      const look = async () => {
        try {
          const v = await c.call("wiring.get", {});
          if (!live) return;
          const n = newer(shown!, v);
          if (n.view) setView((shown = n.view));
          setChange(n.change);
        } catch (e) {
          if (live) setChange({ say: `Whether this is still the schematic's circuit isn't known: ${words(e)}`, differs: [] });
        }
      };
      relaid.current = (v) => { shown = v; };
      if (again) void look();
      offs.push(c.on("txn", () => { clearTimeout(wait); wait = setTimeout(() => void look(), 600); }));
      // Someone kept another arrangement, or took it away.
      offs.push(c.on("wiring", (d) => { if (d.cell === id) void look(); }));
      offs.push(c.on("code", () => void readPrograms().catch(() => undefined)));
      const not = await programs;
      if (not) throw not.failed;
    };
    void (async () => {
      const id = await schematicOf((m, p) => s.client.call(m as never, p as never) as Promise<unknown>, item);
      if (live) await join(id);
    })().catch((e) => { if (live) setErr(words(e)); });
    // Another cell, or an error next: nothing of this one stays (batch 45 finding 3).
    return () => { live = false; begun.current = undefined; inputsNow.current = {}; clearTimeout(wait); clearTimeout(back); offs.forEach((f) => f()); if (conn) letGo.current.add(conn); conn?.close(); setZ(undefined); setView(undefined); setChange(undefined); setSure(false); setRun(null); setInputs({}); setCard(undefined); setHover(undefined); setAnchors([]); setPrograms({ list: [] }); };
  }, [cell, folders, again, s.me.id]);
  const relaid = useRef<(v: WiringView) => void>(() => undefined);
  const update = () => act(async () => {
    if (!z || !change) return;
    // An arrangement that is kept is laid out afresh only after a yes; one made by rule is simply made again.
    if (!change.next && !sure) return setSure(true);
    const again = change.next ? undefined : await z.call("wiring.get", { fresh: true });
    const v = change.next ?? (await z.call("wiring.write", { wiring: again!.wiring, ...(again!.hash ? { baseHash: again!.hash } : {}), why: "Laid out again from the schematic" }));
    relaid.current(v);
    setSure(false);
    setChange(wrongWith(v));
    setView(v);
  });

  // ---------- The 3D ----------
  useEffect(() => {
    const v = s.viewer.current;
    if (!v) return;
    const w = new WiredScene(v);
    scene.current = w;
    // For the browser tests and the frame rate check.
    (window as unknown as { __niulangWired?: unknown }).__niulangWired = { scene: w, viewer: v };
    return () => { w.dispose(); if (scene.current === w) scene.current = undefined; };
  }, [built]);
  /**
   * Where nobody has said where it stands (Q0072: one assembly with everything in it): beside the parts placed by hand,
   * to their left, 15 mm clear, its middle at theirs. Worked out each time the parts were drawn, so it is never in them; not written.
   */
  const [auto, setAuto] = useState<BreadboardPlace>();
  useEffect(() => {
    const v = s.viewer.current;
    if (!inside || !view || view.place || !v || !partsIn) return setAuto(undefined);
    setAuto(besideParts(v, view));
  }, [inside, view, built, s.loaded, partsIn]);
  const stands = view?.place ?? auto;
  const start_ = useMemo(() => (inside ? startOf(s.model) : {}), [inside, s.model]);
  const standsAt = useMemo(() => (inside && view && stands ? standKey(view, stands, start_) : undefined), [inside, view, stands, start_]);
  const stand = useMemo((): Stand | undefined => (standsAt ? standOf(standsAt) : undefined), [standsAt]);
  /** What the scene shows now; `real`: with the library's shapes. */
  const last = useRef<{ w: WiredScene | undefined; view: WiringView; real: boolean; stand: Stand | undefined }>(undefined);
  useEffect(() => {
    const v = s.viewer.current;
    const w = scene.current, old = last.current;
    if (!view || (inside && !stand)) return void ((last.current = undefined), w?.show(NOTHING), v?.setDrawnElsewhere([]));
    // Only moved: the shapes that are drawn go along.
    if (old?.real && w && old.w === w && stand && old.stand !== stand && sameDrawing(old.view, view) && w.move(stand)) {
      last.current = { w, view, real: true, stand };
      v?.setDrawnElsewhere(drawnByScene(w, view));
      return setDrawn((n) => n + 1);
    }
    let live = true;
    // The same build with newer names and values: the camera stays, and real shapes stay until they are read again.
    const same = !!old && old.w === w && old.stand === stand && sameBuild(old.view, view), shapes = view.parts.some((p) => p.shape);
    // Plain shapes at once, the library's when they are read: the view is usable meanwhile.
    if (!(same && old.real && shapes)) {
      last.current = { w, view, real: false, stand };
      w?.show(view, undefined, stand);
      v?.applyTheme();
      if (first && !old) first.arrived();
      if (!first && !same) {
        v?.frameAll(); // the near and far planes for this size
        w?.fit();
      }
      setDrawn((n) => n + 1);
    }
    if (!shapes) first?.breadboard();
    else void readShapes(view, (item) => s.call("item.get", { item }), (done, of) => { if (live) setReading({ done, of }); }).then(({ shapes: real, failed }) => {
      if (!live || !scene.current) return;
      setReading(undefined);
      last.current = { w: scene.current, view, real: true, stand };
      scene.current.show(view, real, stand);
      s.viewer.current?.setDrawnElsewhere(drawnByScene(scene.current, view));
      s.viewer.current?.applyTheme();
      if (!inside) scene.current.refit();
      if (failed.length) setErr(`Drawn as plain stand-ins, their library shape couldn't be read: ${failed.join(", ")}`);
      setDrawn((n) => n + 1);
      first?.breadboard();
    });
    return () => { live = false; setReading(undefined); };
  }, [view, built, stand, inside]);
  // It can't be laid out, and says why: the parts don't wait for it.
  useEffect(() => { if (err && !view) first?.breadboard(); }, [err, view]);
  useEffect(() => () => s.viewer.current?.setDrawnElsewhere([]), [built]);
  /** This run is of this cell (two cells can both have an A1); a run that doesn't name its cell counts by its board. */
  const isMine = (r: LiveState) => (r.cell !== undefined ? r.cell === design : !!view?.parts.some((p) => p.ref === r.ref));
  const mine = run && isMine(run) ? run : null;
  // Which servos a run has turned: their angle is only known here.
  const ran = useRef(new Set<string>());
  useEffect(() => ran.current.clear(), [cell]);
  for (const [ref, p] of Object.entries(mine?.parts ?? {})) if (typeof p.servo?.angle === "number") ran.current.add(ref);
  const turned = [...ran.current].join("|");
  // Its horn is drawn here instead of in the window, unless the servo is hidden there or a walkthrough has it: then the window draws all of it, lit and moved as one. A servo in its place that a run turned stays here, so that it keeps following.
  useEffect(() => {
    const w = scene.current, of = view?.place?.parts;
    if (!inside || !w) return;
    const own = w.drawsOf().flatMap(({ ref, body }) => (of?.[ref] ? [{ ref, key: `${of[ref]!.instance}/${body}` }] : [])), away = out ? out.split("|") : [], isAway = (inst: string) => away.some((x) => inst === x || inst.startsWith(`${x}/`));
    const theirs = (ref: string) => walking && (isAway(of![ref]!.instance) || !turned.split("|").includes(ref));
    s.viewer.current?.setDrawnElsewhere(own.filter((x) => !theirs(x.ref)).map((x) => x.key));
    w.hideHeld(own.filter((x) => theirs(x.ref) || s.hidden.includes(x.key)).map((x) => x.ref), Object.entries(of ?? {}).filter(([, p]) => isAway(p.instance)).map(([ref]) => ref));
  }, [inside, view, s.hidden, drawn, walking, out, turned]);
  const held = useRef<{ ref: string; until: number }>(undefined);
  const inputParts = useMemo(() => (view?.parts ?? []).filter((p) => inputKind(p)), [view]);
  const valueOf = useCallback((ref: string): number => {
    const p = mine?.parts[ref], local = inputs[ref];
    if (local !== undefined && (!mine || (held.current?.ref === ref && performance.now() < held.current.until))) return local;
    return p?.position ?? (p?.pressed === undefined ? local ?? view?.parts.find((x) => x.ref === ref)?.start ?? 0 : p.pressed ? 1 : 0);
  }, [mine, inputs, view]);
  useEffect(() => { for (const p of inputParts) scene.current?.setInput(p.ref, valueOf(p.ref)); }, [inputParts, valueOf, drawn]);
  /** The arms go where the run says they are, and back without one. Where a run gives no angle an arm stays where it was, and the card says why. */
  const setArms = (r: LiveState | null) => { if (!r) scene.current?.restArms(); for (const [ref, p] of Object.entries(r?.parts ?? {})) if (typeof p.servo?.angle === "number") scene.current?.setAngle(ref, p.servo.angle); };
  useEffect(() => { scene.current?.setLights(mine?.parts); setArms(mine); }, [mine, drawn]);
  /** The assembly's joints go where the run says; Motion's own rows do it while they are open. */
  const moved = useRef(false), movedBy = useRef<string>(undefined), pose = useRef<(st: LiveState | null) => void>(() => undefined);
  pose.current = (st) => {
    const v = s.viewer.current;
    if (!inside || !v || motionNow()) return;
    const to = poseOfRun(st, cell, start_);
    // A run that takes the parts, wherever it was started, ends what else had them here: a driven joint, the exploded view.
    // Again each time it goes on: while it is paused a person may drive or explode.
    const at = to && `${st!.id} ${st!.t}`;
    if (at && movedBy.current !== at) {
      movedBy.current = at;
      if (s.drive.driver) s.drive.close();
      leaveExploded();
    }
    if (to || moved.current) v.setPose(to);
    moved.current = !!to;
  };
  useEffect(() => pose.current(mine), [mine, motion, start_, s.loaded]);
  useEffect(() => () => { if (moved.current) s.viewer.current?.setPose(undefined); moved.current = false; }, [cell, built]);
  /**
   * A state of the run: the 3D takes each at once; the words at most every WORDS_MS while it plays, since drawing the
   * window's text 20 times a second cost the camera frames (46 a second, with 50 ms ones, on 2026-12-24).
   */
  const lastWords = useRef({ at: 0, status: "" });
  const heard = useRef<(st: LiveState | null) => void>(() => undefined);
  /** The buzzers' sound takes every state, however seldom the words are drawn. */
  const sound = useRef<(st: LiveState | null) => void>(undefined);
  heard.current = (st) => {
    sound.current?.(st && isMine(st) ? st : null);
    pose.current(st && isMine(st) ? st : null);
    if (st && isMine(st)) {
      scene.current?.setLights(st.parts);
      setArms(st);
      for (const p of inputParts) {
        const v = st.parts[p.ref], h = held.current;
        if (v?.position !== undefined && !(h?.ref === p.ref && performance.now() < h.until)) scene.current?.setInput(p.ref, v.position);
      }
    }
    const now = performance.now(), key = st ? `${st.id} ${st.status}` : "";
    if (st?.status === "playing" && key === lastWords.current.status && now - lastWords.current.at < WORDS_MS) return;
    lastWords.current = { at: now, status: key };
    setRun(st);
  };
  const nets = useMemo(() => new WiredNets(view ?? NOTHING), [view]);
  const picked = useMemo(() => wiredPicked(view ?? NOTHING, nets, anchors), [view, nets, anchors]);
  useEffect(() => scene.current?.mark(picked, hover?.hit), [picked, hover?.hit, drawn]);

  // ---------- Doing things ----------
  const act = useCallback(async (f: () => Promise<unknown>) => {
    setErr(undefined);
    const on = zNow.current;
    try { await f(); } catch (e) { if (!on || !letGo.current.has(on)) setErr(words(e)); }
  }, []);
  /** One send at a time, the newest value last: a slow answer never makes the knob lag. */
  const send = useRef<{ busy: boolean; next?: { ref: string; input: ReturnType<typeof inputOf>; run: string }; answered?: () => void }>({ busy: false });
  /**
   * What was turned here, at once and not only when it is drawn; and the run started here until its first state is drawn.
   * Without them a knob turned in the moments after Play was turned for nobody: no run to send it to yet, and too late for
   * what Play takes along.
   */
  const inputsNow = useRef<Record<string, number>>({}), begun = useRef<string>(undefined), drawnRun = useRef<string>(undefined);
  useEffect(() => { drawnRun.current = mine?.id; if (mine) begun.current = undefined; }, [mine?.id]);
  /** A run that takes no input (it ended before it was drawn) isn't the one to turn for any more. */
  const tell = useCallback(async (c: Z, i: { ref: string; input: ReturnType<typeof inputOf>; run: string }) => {
    try { await c.call("live.input", i); } catch (e) { if (begun.current === i.run) begun.current = undefined; throw e; }
  }, []);
  const setInput = useCallback((ref: string, kind: "turn" | "slide", v: number) => {
    if (mine?.may === "watch") return setErr(`This is ${mine.by}'s run: you can watch it, or start your own`);
    const x = Math.min(1, Math.max(0, v));
    // The hand leads until the run has answered, however long that takes, and a moment more for its next state.
    const hold = (held.current = { ref, until: z && (mine || begun.current) ? Infinity : performance.now() + 400 });
    const answered = () => { hold.until = performance.now() + 150; };
    setInputs((i) => ({ ...i, [ref]: x }));
    inputsNow.current[ref] = x;
    const run = begun.current ?? mine?.id;
    if (!z || run === undefined) return;
    // A press and its release both count; a knob's older positions don't.
    const input = inputOf(kind, x);
    if (kind === "slide") return void act(() => tell(z, { ref, input, run })).finally(answered);
    send.current.next = { ref, input, run };
    send.current.answered = answered;
    if (send.current.busy) return;
    send.current.busy = true;
    void (async () => {
      while (send.current.next) {
        const n = send.current.next, done = send.current.answered;
        delete send.current.next;
        await act(() => tell(z, n));
        done?.();
        await new Promise((r) => setTimeout(r, SEND_MS));
      }
      send.current.busy = false;
    })();
  }, [z, mine, act]);

  const start = () => act(async () => {
    if (!z || !program) return;
    if (inside) s.drive.close(); // both would move the same parts
    setBusy("Starting");
    try {
      await builtForPlay(program, { list: () => z.call("code.list", {}), build: (p) => z.call("code.build", { program: p, why: "Play" }) }, () => setBusy("Building the program"));
      setBusy("Starting");
      const { id: run } = await z.call("live.start", { program }); // the state comes with the "live" event, as every change does
      if (zNow.current !== z) return; // another cell by now, or the server went
      if (drawnRun.current !== run) begun.current = run;
      // Knobs turned before the run began.
      for (const p of inputParts) if (inputsNow.current[p.ref] !== undefined && inputKind(p) === "turn") await tell(z, { ref: p.ref, input: inputOf("turn", inputsNow.current[p.ref]!), run });
    } finally { setBusy(undefined); }
  });
  const go = (d: LiveDo) => act(async () => { if (z) await z.call("live.do", { ...d, ...(mine ? { run: mine.id } : {}) }); });
  const playing = mine?.status === "playing", over = mine?.status === "ended" || mine?.status === "error";
  const play = () => (!mine || over ? start() : go({ do: playing ? "pause" : "play" }));
  /** A board Qixi can wire up but not run: the run's row says so. */
  const noRun = view?.noRun;
  const runs = !!view && (programs.list.length > 0 || !!noRun);
  const theirs = !!mine && !over && mine.may === "watch";
  const why = noRun && !mine ? noRun : theirs ? `This is ${mine.by}'s run: you can watch it` : !runs ? "This cell has no program to run" : !mine && cannotPlay(programs, program) ? cannotPlay(programs, program) : busy ? busy : undefined;

  /** What this layer picked last, to take back only that. */
  const picksHere = useRef<Anchor[]>(undefined);
  const select = (hit: WiredHit | undefined) => {
    if (hit?.kind === "part" || hit?.kind === "pin") setCard(hit.ref);
    else if (inside) setCard(undefined);
    const picks = view ? wiredAnchors(view, nets, hit) : [];
    // Over an assembly a click beside the breadboard is the assembly's: it only takes back what was picked here.
    if (inside && !hit && !(picksHere.current && sameAnchors(picksHere.current, anchors))) return;
    picksHere.current = picks.length ? picks : undefined;
    setAnchors(picks);
    // "board": a pick made in a physical view, which the schematic follows.
    if (z) void act(() => z.call("selection.set", { origin: "board", anchors: picks, board: [] }));
  };

  // A press on a knob or a button works it; anywhere else it is the view's own orbit, or a click.
  const drag = useRef<{ ref: string; kind: "turn" | "slide"; x: number; y: number; v: number; id: number }>(undefined);
  const down = useRef<{ x: number; y: number }>(undefined);
  /** What is pointed at: in an assembly nothing of the breadboard that is behind another part. */
  const hitAt = (x: number, y: number) => (inside && !stand ? undefined : scene.current?.hitAt(x, y, inside ? (s.viewer.current?.depthAt(x, y) ?? Infinity) + 0.5 : undefined));
  const now = useRef({ setInput, valueOf, select, hitAt });
  now.current = { setInput, valueOf, select, hitAt };
  useEffect(() => {
    const el = box;
    if (!el) return;
    let wait = 0;
    // The keys act on the window last pressed; cards over the picture are their own.
    if (el.tabIndex < 0) el.tabIndex = -1;
    const cover = (hit: WiredHit | undefined) => { const v = s.viewer.current; if (v && inside) v.covered = !!hit && !(hit.kind === "part" && !!scene.current?.holds(hit.ref)); };
    const onPicture = (e: PointerEvent) => (e.target as HTMLElement).tagName === "CANVAS";
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || !onPicture(e)) return;
      if (!inside) el.focus({ preventScroll: true });
      down.current = { x: e.clientX, y: e.clientY };
      const hit = now.current.hitAt(e.clientX, e.clientY);
      if (hit?.kind !== "part" || !hit.input) return;
      e.stopPropagation();
      e.preventDefault();
      const v = now.current.valueOf(hit.ref);
      drag.current = { ref: hit.ref, kind: hit.input, x: e.clientX, y: e.clientY, v, id: e.pointerId };
      el.setPointerCapture(e.pointerId);
      setCard(hit.ref);
      if (hit.input === "slide") now.current.setInput(hit.ref, "slide", 1);
    };
    const onMove = (e: PointerEvent) => {
      const d = drag.current;
      if (d) {
        e.stopPropagation();
        if (d.kind === "turn") now.current.setInput(d.ref, "turn", d.v + (e.clientX - d.x - (e.clientY - d.y)) / 200);
        return;
      }
      if (!onPicture(e)) return setHover(undefined);
      if (e.buttons || wait) return;
      wait = requestAnimationFrame(() => {
        wait = 0;
        const hit = now.current.hitAt(e.clientX, e.clientY), r = el.getBoundingClientRect();
        // What is the breadboard's own isn't also hovered or clicked as the assembly.
        cover(hit);
        el.style.cursor = hit?.kind === "part" && hit.input ? (hit.input === "turn" ? "grab" : "pointer") : hit ? "pointer" : "";
        setHover((h) => (hit ? { hit: h && JSON.stringify(h.hit) === JSON.stringify(hit) ? h.hit : hit, x: e.clientX - r.left, y: e.clientY - r.top } : undefined));
      });
    };
    const onUp = (e: PointerEvent) => {
      const d = drag.current, p = down.current;
      drag.current = down.current = undefined;
      const still = p && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 4;
      if (d) {
        e.stopPropagation();
        if (d.kind === "slide") now.current.setInput(d.ref, "slide", 0);
      }
      // A click on the view cube (its corner of the picture) turns the view and picks nothing.
      if (!still) return;
      const hit = now.current.hitAt(e.clientX, e.clientY), cube = !!s.viewer.current?.overCube(e.clientX, e.clientY);
      if (d || hit || !cube) now.current.select(hit);
      cover(cube ? undefined : hit);

    };
    const leave = () => { cover(undefined); setHover(undefined); };
    el.addEventListener("pointerdown", onDown, true);
    el.addEventListener("pointermove", onMove, true);
    el.addEventListener("pointerup", onUp, true);
    el.addEventListener("pointercancel", onUp, true);
    el.addEventListener("pointerleave", leave);
    return () => { cancelAnimationFrame(wait); cover(undefined); el.removeEventListener("pointerdown", onDown, true); el.removeEventListener("pointermove", onMove, true); el.removeEventListener("pointerup", onUp, true); el.removeEventListener("pointercancel", onUp, true); el.removeEventListener("pointerleave", leave); el.style.cursor = ""; };
  }, [box, inside]);

  // ---------- Keys ----------
  const situation = runs ? RUNS : STILL;
  const keysHere = s.slot.front && s.slot.keys !== false;
  useEffect(() => { if (keysHere && !inside) setSituation(situation); }, [keysHere, situation, inside]);
  const does = useRef({ play, go, fit: () => {}, mine, why });
  does.current = { play, go, fit: () => scene.current?.fit(), mine, why };
  useEffect(() => {
    if (inside) return;
    const off = () => (does.current.mine ? false : "Press Play first");
    const def = (id: string, title: string, short: string, key: string, run: () => void, disabled: () => string | false | undefined = off) => ({ id: `wired.${id}`, title, short, key, where: "Breadboard", kind: "view" as const, again: id === "step" || id === "back", strip: id === "fit" ? [RUNS, STILL] : [RUNS], disabled, run });
    return registerCommands([
      def("play", "Play or pause the run, in every window", "Play / Pause", "space", () => void does.current.play(), () => does.current.why),
      def("step", "To the next line of the program", "Step", "s", () => void does.current.go({ do: "step" })),
      def("back", "Back one step", "Step back", "shift+s", () => void does.current.go({ do: "back" })),
      def("fit", "Show everything", "Fit view", "f", () => does.current.fit(), () => false),
    ]);
  }, [inside]);
  const key = useRef<(e: KeyboardEvent) => void>(() => undefined);
  key.current = (e) => {
    const t = e.target as HTMLElement;
    if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) || (t.tagName === "BUTTON" && e.key === " ")) return;
    const k = e.key.toLowerCase(), can = !!mine;
    // Over an assembly its own keys stay; Space plays, unless Motion's rows are open or a joint is being driven.
    if (inside && (k !== " " || motionNow() || s.drive.driver || !stand || !runs)) return;
    if (k === " " && !why) void play();
    else if (k === "s" && can) void go({ do: e.shiftKey ? "back" : "step" });
    else if (k === "f") scene.current?.fit();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  useEffect(() => {
    const el = box?.closest<HTMLElement>(".nl-view-win");
    const on = (e: KeyboardEvent) => key.current(e);
    el?.addEventListener("keydown", on);
    return () => el?.removeEventListener("keydown", on);
  }, [box]);

  // ---------- What it says ----------
  const shownCard = view?.parts.find((p) => p.ref === card) ?? (inside ? undefined : inputParts[0]) ?? (inside ? undefined : view?.parts.find((p) => p.connect.light));
  const st = shownCard && mine?.parts[shownCard.ref];
  const kind = inputKind(shownCard);
  const joint = shownCard?.connect.moving?.[0];
  const at = !mine ? "" : mine.status === "playing" ? "playing" : mine.status === "error" ? `stopped: ${mine.error ?? "an error"}` : mine.status === "ended" ? "ended" : mine.at ? `paused before line ${mine.at.line}${mine.stopped === "breakpoint" ? ", a breakpoint" : ""}` : "paused";
  const tip = hover && view && wiredWords(view, nets, hover.hit);
  const warnings = Object.entries(mine?.parts ?? {}).flatMap(([r, p]) => (p.warning ? [`${r}: ${p.warning}`] : []));
  const notes = [...(view?.danger ?? []), ...(view?.notes ?? []), ...(mine?.notes ?? [])];
  const line: Timeline = {
    t: mine?.t ?? 0, reached: mine?.reached ?? 0, on: !!mine, playing, playWord: playing ? "Pause" : over ? "Play again" : "Play", why,
    words: `${busy ? `${busy.toLowerCase()}…` : at}${playing && mine.speed > 0 && mine.speed < 0.9 ? `, ${Math.round(mine.speed * 100)} % of real speed` : ""}`,
    play: () => void play(), stop: () => void go({ do: "stop" }), stopWord: stopWord(mine), ...(theirs ? { watch: true, noStop: mine.mayStop === false } : {}), seek: (t) => go({ do: "seek", t }),
    steps: [{ label: "Step back", run: () => void go({ do: "back" }) }, { label: "Step", run: () => void go({ do: "step" }) }, { label: "To breakpoint", run: () => void go({ do: "toBreak" }) }],
  };
  const open = pane ?? !isNarrow(width);
  const placed = view?.wiring.parts.flatMap((p) => view.parts.find((q) => q.ref === p.ref) ?? []) ?? [];
  /** The run names nets without the sheet's slash. */
  const voltsOn = (net: string) => { const v = mine?.nets[net] ?? mine?.nets[plainNet(net)]; return v !== undefined ? volts(v) : !mine && view?.volts?.[net] !== undefined ? `${+view.volts[net].toFixed(2)} V` : ""; };
  const wireNets = [...new Map(view?.wiring.wires.map((w) => [w.net, w.colour])).entries()];
  // In an assembly: once it is known where it stands.
  const shown = !inside || !!stand;
  const place = (to: { at: [number, number, number]; turn: number; parts: Record<string, string> } | null) => act(async () => {
    if (!z) return;
    const v = await z.call("wiring.place", { place: to, ...(view?.placeHash ? { baseHash: view.placeHash } : {}) });
    relaid.current(v);
    setView(v);
    setPlacing(false);
  });
  /** The run's row holds this button, when there is one. */
  const inRow = runs && shown && !(inside && motion) && !noRun;
  const moveIt = <button type="button" className="chip" onClick={() => setPlacing(true)} title="Move the breadboard, say which part of the assembly the servo is, or see the breadboard alone">Breadboard…</button>;
  /** Shown alone, though it stands in an assembly: the way back. */
  const madeToo = !inside && !!item?.views?.includes("assembly");
  const whole = <button type="button" className="chip" onClick={() => cell && s.open(cell)} title="Everything together: the breadboard and the parts placed by hand">Whole assembly</button>;
  /** What the picture holds, in one line; shown alone, the list's head says it while the list is open. */
  const counts = view && (inside || !open) ? <span className="nl-small muted" role="status" data-testid="breadboard-count">{placed.length} parts · {view.wiring.wires.length} wires{inside ? ` · ${s.model?.instances.length ?? 0} mechanical` : ""}</span> : null;
  const others = inside && s.model ? s.model.instances.map((i) => ({ id: i.id, name: i.alias })) : [];
  return (
    <>
      {!inside && <aside className={open ? "nl-pane nl-side" : "nl-pane closed"} aria-label="Parts on the breadboard" data-testid="breadboard-pane">
        {!open ? <button type="button" className="nl-pane-strip" onClick={() => setPane(true)} title="Show the parts" aria-label="Show the parts" aria-expanded={false}>›</button> : (
          <>
            <div className="nl-pane-head">
              <span className="nl-small muted nl-wired-kind">Breadboard · {placed.length} parts · {view?.wiring.wires.length ?? 0} wires</span>
              <button type="button" className="mini" onClick={() => setPane(false)} title="Hide the parts (a thin strip stays)" aria-label="Hide the parts" aria-expanded>‹</button>
            </div>
            {placed.length > 0 && <div className="muted nl-small nl-named-h">Parts</div>}
            {placed.map((p) => (
              <button key={p.ref} type="button" className={`nl-trow nl-i1${picked.parts.has(p.ref) || picked.points.some((x) => x.ref === p.ref) ? " sel" : ""}`} data-ref={p.ref} onClick={() => select({ kind: "part", ref: p.ref })}
                title={p.shape ? `${p.shape.title}, from the library` : "Drawn plain: no library part has its shape"}>
                <span className="nl-tw" /><span className="nl-g">{p.ref} {p.value}</span><span className="nl-v nl-type">{p.shape?.title ?? "plain"}</span>
              </button>
            ))}
            {wireNets.length > 0 && <div className="muted nl-small nl-named-h">Wires</div>}
            {wireNets.map(([net, colour]) => (
              <button key={net} type="button" className={`nl-trow nl-i1${picked.nets.has(net) ? " sel" : ""}`} onClick={() => select({ kind: "wire", index: view!.wiring.wires.findIndex((w) => w.net === net) })}>
                <span className="nl-tw" /><span className="nl-wired-colour" style={{ background: colour }} aria-hidden="true" /><span className="nl-g">{net}</span><span className="nl-v nl-type">{voltsOn(net)}</span>
              </button>
            ))}
          </>
        )}
      </aside>}
      {box && shown && createPortal(
        <>
          {shownCard && (
            <div className="nl-wired-card" data-testid="wired-card">
              <b>{shownCard.ref}</b> <span className="muted">{shownCard.value}</span>
              {kind === "turn" && <input type="range" min={0} max={1} step={0.01} value={valueOf(shownCard.ref)} aria-label={`Turn ${shownCard.ref}`} onChange={(e) => setInput(shownCard.ref, "turn", Number(e.target.value))} />}
              {kind === "turn" && <span className="nl-small">turned to {Math.round(valueOf(shownCard.ref) * 100)} %</span>}
              {kind === "slide" && <button type="button" className={`chip${valueOf(shownCard.ref) > 0.5 ? " on" : ""}`} aria-pressed={valueOf(shownCard.ref) > 0.5} onClick={() => setInput(shownCard.ref, "slide", valueOf(shownCard.ref) > 0.5 ? 0 : 1)}>{valueOf(shownCard.ref) > 0.5 ? "Let go" : "Hold down"}</button>}
              {kind && !reading && <span className="nl-small muted">{!shownCard.shape ? "Drawn plain: how far it moves here is only for show" : !joint ? "Its library part doesn't say how it moves, so it stays still here" : joint.source ? `Moves as in: ${joint.source}` : "How far it moves here has no source yet"}</span>}
              {st?.motor && <span className="nl-small" data-testid="wired-motor">{motorWords(st.motor).join(" · ")}</span>}
              {st?.driver?.why && <span className="nl-small">{`Does nothing: ${st.driver.why}`}</span>}
              {st?.servo && <span className="nl-small" data-testid="wired-servo">{servoWords(st.servo).join(" · ")}</span>}
              {(shownCard.kind === "sensor" || shownCard.kind === "display") && z && <DeviceCard key={shownCard.ref} z={z} part={shownCard} {...(st?.device ? { look: st.device } : {})} {...(mine && !over ? { run: mine.id } : {})} watch={theirs} act={act} />}
              {!mine && runs && !noRun && shownCard.kind === "servo" && <span className="nl-small muted">Press Play to see its arm turn</span>}
              {st?.amps !== undefined && <span className="nl-small">{(st.amps * 1000).toFixed(1)} mA on average</span>}
              {!mine && runs && !noRun && shownCard.connect.light && <span className="nl-small muted">Press Play to see it light</span>}
            </div>
          )}
          {hover && tip && (
            <div className="nl-wired-tip" style={{ left: hover.x + 14, top: hover.y + 14 } as CSSProperties} role="tooltip" data-testid="wired-tip">
              {tip.name}{tip.about && <span className="muted"> {tip.about}</span>}{tip.net !== undefined && voltsOn(tip.net) && <span className="muted"> {voltsOn(tip.net)}</span>}
            </div>
          )}
          {!view && <p className="nl-wired-empty muted" data-testid="wired-empty">{err ? "" : "Laying the parts out…"}</p>}
          <div className="nl-wired-foot" data-picked={[...picked.parts, ...picked.points.map((p) => `${p.ref} ${p.point}`), ...picked.nets].join(" | ")}>
            {err && <div className="nl-wired-say" role="alert"><span className="level-fail">{err}</span> {!view && <button type="button" className="mini" onClick={() => setAgain((n) => n + 1)}>Try again</button>}</div>}
            {change && (
              <div className="nl-wired-say" role="status" data-testid="wired-differs">
                <span className={sure ? undefined : "level-warn"}>{sure ? "Lay every part out again from the schematic? Where the parts stand now goes to the cell's log." : change.say}</span>
                {!sure && change.differs.length > 1 && <details className="nl-small"><summary>What differs</summary><ul>{change.differs.map((n) => <li key={n}>{n}</li>)}</ul></details>}
                {(change.next || change.mends) && <button type="button" className="mini" onClick={() => void update()}>{sure ? "Lay out again" : "Update"}</button>}
                {sure && <button type="button" className="mini" onClick={() => setSure(false)}>Keep it</button>}
              </div>
            )}
            {view?.danger && <div className="nl-wired-say" role="alert" data-testid="wired-danger"><span className="level-fail">{view.danger[0]}</span>{view.danger.length > 1 && <details className="nl-small" open><summary>{view.danger.length - 1} more like this</summary><ul>{view.danger.slice(1).map((n) => <li key={n}>{n}</li>)}</ul></details>}</div>}
            {view?.left && <div className="nl-wired-say level-warn" role="status" data-testid="wired-left">Not on this breadboard: {view.left.join(" · ")}</div>}
            {warnings.length > 0 && <div className="nl-wired-say level-warn" role="status">{warnings.join(" · ")}</div>}
            {reading && <div className="nl-wired-say muted" role="status" data-testid="wired-reading">Making the real part shapes, {reading.done} of {reading.of} ready. The first time can take minutes; plain shapes until then.</div>}
            {notes.length > 0 && !inside && <details className="nl-wired-say nl-small"><summary>{notes.length} {notes.length === 1 ? "note" : "notes"}</summary><ul>{notes.map((n) => <li key={n}>{n}</li>)}</ul></details>}
          </div>
        </>, box)}
      {inside && z && view && stands && (placing
        ? <PlaceForm view={view} start={stands} instances={others} save={(p) => void place(p)} {...(view.place ? { reset: () => void place(null) } : {})} alone={() => cell && s.open(cell, "breadboard")} done={() => { setPlacing(false); setErr(undefined); }} />
        : !inRow && <div className="nl-tool-row">{moveIt}{counts}</div>)}
      {!inside && (madeToo || counts) && !inRow && <div className="nl-tool-row">{madeToo && whole}{counts}</div>}
      {box && first && !first.held && !view && !err && createPortal(<div className="nl-wired-foot"><div className="nl-wired-say muted" role="status" data-testid="breadboard-coming">The breadboard is still coming…</div></div>, box)}
      {inside && !stand && err && <div className="nl-tool-row" role="alert" data-testid="breadboard-says"><span className="nl-small level-fail">{err}</span></div>}
      {runs && shown && !(inside && motion) && (
        <RunRow line={line} after={!noRun && <>
          <WhoseRun state={mine} start={runs ? () => void start() : undefined} allow={(others) => void act(async () => { if (z) setRun(await z.call("live.allow", { others, ...(mine ? { run: mine.id } : {}) })); })} />
          <LiveSoundControls state={mine} listen={(f) => { sound.current = f; return () => { sound.current = undefined; }; }} />
          {inside && !placing && moveIt}
          {!placing && counts}
          {madeToo && whole}
        </>}>
          {programs.list.length > 1 && <select className="field-input" value={program ?? ""} aria-label="Program" onChange={(e) => setProgram(e.target.value)}>{programs.list.map((p) => <option key={p.name} value={p.name}>{p.code.title}</option>)}</select>}
        </RunRow>
      )}
      {!inside && <div className="nl-key-strip"><KeyStrip situation={situation} held={kind === "turn"} label={kind === "turn" && (joint || !shownCard?.shape) ? "Drag a knob to turn it" : "Click a part, a pin, a hole or a wire"} /></div>}
    </>
  );
}

/**
 * A cell's assembly in the layout window (batch 47 item 2, batch 49 item 1; Ben, 2026-12-25: "I meant zhinu just displays
 * it in layout window. More of a convenience so users wont have to switch between zhinu and niulang"): the parts Niulang
 * put together and the breadboard beside them, drawn by Niulang's own viewer and scene (`@qixi/view3d`), to look at and
 * probe. A part, a pin, a hole or a wire of the breadboard clicked is the person's selection, which the schematic shows,
 * and what is picked there is marked here; a mechanical part only says its name. A live run started in the Code window is
 * followed: LEDs, servos and the arms they turn, knobs, voltages. Nothing is changed here: building it is Niulang's (Q0072).
 *
 * Loaded on first use. Without the Niulang add-on there is only the breadboard, every part drawn plain.
 */
import { type Change, newer, sameBuild, wrongWith } from "@qixi/view3d/wired/change";
import { readShapes } from "@qixi/view3d/wired/library";
import { type WiredHit, WiredScene } from "@qixi/view3d/wired/scene";
import { besideParts, drawnByScene, standKey, standOf } from "@qixi/view3d/wired/stand";
import { poseOfRun, startOf } from "@qixi/view3d/open-view";
import { Viewer } from "@qixi/view3d/viewer";
import { type Anchor, type LiveState, plainNet, type SessionClient, wiredAnchors, WiredNets, wiredPicked, wiredWords, type WiringView } from "@zhinu/core";
import { useViewCubeShown } from "@qixi/workbench";
import { type CSSProperties, type Ref, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { useLive } from "../code/use-live.ts";
import type { ViewHandle } from "./Board2D.tsx";
import { useAssembly } from "./assembly.ts";
import { webglAvailable } from "./scene3d.ts";

const NOTHING: WiringView = { wiring: { schemaVersion: 2, parts: [], wires: [] }, kept: false, parts: [], notes: [] };
const volts = (v: number) => `${Math.abs(v) < 0.005 ? "0.00" : v.toFixed(2)} V`;
const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** `folders`: where the cell lives, set where its assembly has parts placed by hand. */
type Props = { client: SessionClient; cell: string; folders?: readonly string[] | undefined; dark: boolean; ref?: Ref<ViewHandle> };

/** Without WebGL it says so: a scene that can't start would take the whole page with it. */
export function Breadboard3D(p: Props) {
  const [gl] = useState(webglAvailable);
  return gl ? <Drawn {...p} /> : <div className="muted libview-empty" data-state="nogl">The assembly is drawn in 3D, which needs WebGL, and that is off in this browser. The schematic still shows the circuit.</div>;
}

function Drawn({ client, cell, folders, dark, ref }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<{ w: WiredScene; v: Viewer }>(undefined);
  const [view, setView] = useState<WiringView>();
  const [change, setChange] = useState<Change>();
  const [err, setErr] = useState<string>();
  /** The mechanical parts that couldn't be drawn, in words: apart from `err`, which a good answer about the breadboard clears. */
  const [unread, setUnread] = useState<string>();
  const [plain, setPlain] = useState<string>();
  const [reading, setReading] = useState<{ done: number; of: number }>();
  const [anchors, setAnchors] = useState<readonly Anchor[]>([]);
  const [hover, setHover] = useState<{ hit?: WiredHit; part?: string; x: number; y: number }>();
  /** How often the scene was drawn anew: what is lit, turned and marked in it is then put on again. */
  const [drawn, setDrawn] = useState(0);

  const { assembly, missing } = useAssembly(client, folders);
  /** The assembly drawn, each time anew; undefined while it is read. Null: there is none. */
  const [parts, setParts] = useState<{ start: ReturnType<typeof startOf> } | null>();

  const fit = useCallback(() => { const s = scene.current; if (s) if (s.v.bodyKeys().length) s.v.frameAll(); else s.w.fit(); }, []);
  const refit = useRef(fit);
  refit.current = fit;
  useEffect(() => {
    const el = host.current!, v = new Viewer(el), w = new WiredScene(v);
    v.setSeeThrough(false);
    v.covered = true; // what is pointed at is asked for here (lookAt), so the viewer needn't look too, nor dot corners
    scene.current = { w, v };
    // For the browser tests.
    (window as unknown as { __zhinuBreadboard?: unknown }).__zhinuBreadboard = { scene: w, viewer: v };
    let sized = false;
    const ro = new ResizeObserver(() => {
      if (!el.clientWidth || !el.clientHeight || sized) return;
      sized = true;
      refit.current();
    });
    ro.observe(el);
    return () => { delete (window as unknown as { __zhinuBreadboard?: unknown }).__zhinuBreadboard; ro.disconnect(); w.dispose(); v.dispose(); scene.current = undefined; };
  }, []);
  // After the app has set the theme's colours (a child's effects run before its parent's).
  useEffect(() => { const f = requestAnimationFrame(() => scene.current?.v.applyTheme()); return () => cancelAnimationFrame(f); }, [dark]);
  const cubeShown = useViewCubeShown();
  useEffect(() => scene.current?.v.showCube(cubeShown), [cubeShown]);
  const drawnOnce = useRef(false);
  useEffect(() => {
    const v = scene.current?.v;
    if (!v || assembly === undefined) return;
    let on = true;
    const failed = new Map<string, string>(), nameOf = (id: string) => assembly?.instances.find((x) => x.id === id)?.alias ?? id;
    // None (any more): what was drawn goes, and so does what is still being read for it.
    v.show(assembly?.bodies ?? [], [], { keepCamera: drawnOnce.current || !assembly, plates: assembly?.plates ?? [], unread: (b, e) => failed.set(nameOf(b.instance), words(e)) }).then(() => {
      if (!on) return;
      if (assembly) drawnOnce.current = true;
      else v.setDrawnElsewhere([]);
      v.setRoutes(assembly?.routes ?? []);
      setUnread(failed.size ? `Couldn't be drawn: ${[...failed].map(([name, why]) => `${name} (${why})`).join(", ")}` : undefined);
      setParts(assembly ? { start: startOf(assembly) } : null);
    }, (e: unknown) => {
      if (!on) return;
      setUnread(`The mechanical parts couldn't be drawn: ${words(e)}`);
      v.setRoutes([]);
      v.setDrawnElsewhere([]);
      void v.show([], [], { keepCamera: true }).then(() => { if (on) setParts(null); });
    });
    return () => { on = false; };
  }, [assembly]);

  // The window's Fit key (F, Home). Points of a board have no place here.
  useImperativeHandle(ref, () => ({ fit, frame: () => undefined }), [fit]);

  // ---------- What is built, and whether it still is the schematic's ----------
  const shown = useRef<WiringView>(undefined);
  useEffect(() => {
    let on = true, wait: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      try {
        const v = await client.call("wiring.get", {});
        if (!on) return;
        setErr(undefined);
        // Never swapped under someone who builds from it: said, and drawn on a click (Niulang's rule, change.ts).
        const n = shown.current ? newer(shown.current, v) : { view: v, change: wrongWith(v) };
        if (n.view) setView((shown.current = n.view));
        setChange(n.change);
      } catch (e) {
        if (on) setErr(words(e));
      }
    };
    void look();
    const later = () => { clearTimeout(wait); wait = setTimeout(() => void look(), 600); };
    const offs = [client.on("txn", later), client.on("wiring", (d) => { if (d.cell === cell) void look(); })];
    return () => { on = false; clearTimeout(wait); for (const f of offs) f(); };
  }, [client, cell]);

  /** Where it stands among the assembly's parts, as text; "": alone; undefined: not known yet. */
  const at = useMemo(() => {
    const v = scene.current?.v;
    return !view || !v || parts === undefined ? undefined : parts ? standKey(view, view.place ?? besideParts(v, view), parts.start) : "";
  }, [view, parts]);
  // Drawn plain for want of Niulang's add-on: asked for again when it is turned on.
  const [again, setAgain] = useState(0), isPlain = useRef(false);
  isPlain.current = !!plain;
  useEffect(() => client.on("features", () => { if (isPlain.current) setAgain((n) => n + 1); }), [client]);
  const last = useRef<{ view: WiringView; at: string }>(undefined);
  useEffect(() => {
    const s = scene.current;
    if (!s || !view || at === undefined) return;
    let on = true;
    // Plain shapes at once, the library's when they are read.
    // The camera stays when only names and values are newer (Q0044), and wherever something in the assembly moved.
    const stand = at ? standOf(at) : undefined, old = last.current, same = !!old && (at ? !!old.at : !old.at && sameBuild(old.view, view));
    last.current = { view, at };
    s.w.show(view, undefined, stand);
    if (!same) {
      s.v.frameAll(); // the near and far planes for this size
      fit();
    }
    setDrawn((n) => n + 1);
    if (view.parts.some((p) => p.shape)) {
      let why = "";
      const get = (item: string) => (client.call("niulang.item.get" as never, { item } as never) as Promise<never>).catch((e: unknown) => { why = words(e); throw e; });
      void readShapes(view, get, (done, of) => { if (on) setReading({ done, of }); }).then(({ shapes, failed }) => {
        if (!on || !scene.current) return;
        setReading(undefined);
        setPlain(!failed.length ? undefined : /\badd-on\b/.test(why) ? `Drawn plain: ${failed.join(", ")}. The real shapes come from Niulang's add-on, which is off (Settings → Add-ons).` : `Drawn plain, their library shape couldn't be read: ${failed.join(", ")}`);
        if (!shapes.size) return;
        const { w, v } = scene.current;
        w.show(view, shapes, stand);
        v.setDrawnElsewhere(at ? drawnByScene(w, view) : []);
        if (!same && !at) w.refit();
        setDrawn((n) => n + 1);
      });
    }
    return () => { on = false; setReading(undefined); };
  }, [view, client, at, fit, again]);

  // ---------- Probing, both ways ----------
  const nets = useMemo(() => new WiredNets(view ?? NOTHING), [view]);
  const picked = useMemo(() => wiredPicked(view ?? NOTHING, nets, anchors), [view, nets, anchors]);
  useEffect(() => scene.current?.w.mark(picked, hover?.hit), [picked, hover?.hit, drawn]);
  // A pick of ours on its way: what is heard before its answer is older (batch 46 item 1, board-link.ts).
  const picking = useRef(0);
  useEffect(() => {
    let told = false, on = true;
    const off = client.on("selection", (sel) => { told = true; if (!picking.current) setAnchors(sel?.anchors ?? []); });
    client.call("selection.get", {}).then((sel) => { if (on && !told && !picking.current) setAnchors(sel?.anchors ?? []); }, () => undefined);
    return () => { on = false; off(); };
  }, [client]);
  const select = (hit: WiredHit | undefined) => {
    if (!view) return;
    const picks = wiredAnchors(view, nets, hit), n = ++picking.current;
    setAnchors(picks);
    void client.call("selection.set", { origin: "board", anchors: picks, board: [] }).catch((e: unknown) => setErr(words(e))).finally(() => { if (n === picking.current) picking.current = 0; });
  };

  // ---------- The run ----------
  const { state: run } = useLive(client, cell);
  const turn = useCallback((r: LiveState | null) => {
    const { w, v } = scene.current ?? {};
    if (!w || !v) return;
    // The assembly's joints go where the run says; back as designed without one.
    v.setPose(parts && assembly ? poseOfRun(r, assembly.id, parts.start) : undefined);
    w.setLights(r?.parts);
    for (const [ref, p] of Object.entries(r?.parts ?? {})) {
      if (typeof p.servo?.angle === "number") w.setAngle(ref, p.servo.angle);
      if (p.position !== undefined) w.setInput(ref, p.position);
      else if (p.pressed !== undefined) w.setInput(ref, p.pressed ? 1 : 0);
    }
  }, [assembly, parts]);
  useEffect(() => {
    // Knobs stand where the part starts until a run says otherwise.
    if (!run) scene.current?.w.restArms();
    if (!run) for (const p of view?.parts ?? []) if (p.kind === "pot" || p.kind === "button") scene.current?.w.setInput(p.ref, p.start ?? 0);
    turn(run);
  }, [drawn, run, turn, view]);

  const voltsOn = (net: string) => { const v = run?.nets[net] ?? run?.nets[plainNet(net)]; return v !== undefined ? volts(v) : !run && view?.volts?.[net] !== undefined ? `${+view.volts[net].toFixed(2)} V` : ""; };
  const tip = hover?.part ? { name: hover.part, about: "mechanical part", net: undefined } : hover?.hit && view && wiredWords(view, nets, hover.hit);
  const down = useRef<{ x: number; y: number }>(undefined);
  const overPicture = (e: { target: EventTarget; clientX: number; clientY: number }) => (e.target as Element).tagName === "CANVAS" && !scene.current?.v.overCube(e.clientX, e.clientY);
  /** What is pointed at: nothing of the breadboard behind another part, whose name is said instead. */
  const lookAt = (x: number, y: number): { hit?: WiredHit; part?: string } => {
    const { w, v } = scene.current ?? {};
    if (!w || !v) return {};
    const hit = w.hitAt(x, y, v.depthAt(x, y) + 0.5);
    if (hit) return { hit };
    const on = v.pickPoint(x, y)?.instance, part = on && assembly?.instances.find((i) => i.id === on)?.alias;
    return part ? { part } : {};
  };
  const warnings = Object.entries(run?.parts ?? {}).flatMap(([r, p]) => (p.warning ? [`${r}: ${p.warning}`] : []));
  const runWords = !run ? "No run: Play is in the Code window" : run.status === "error" ? `Run stopped: ${run.error ?? "an error"}` : `Run ${run.status}, ${run.t.toFixed(1)} s`;
  const placed = view?.wiring.parts.length ?? 0;
  return (
    <>
      <div className="board-3d" data-testid="layout-breadboard" data-picked={[...picked.parts, ...picked.points.map((p) => `${p.ref} ${p.point}`), ...picked.nets].join(" | ")} data-run={run?.status ?? ""} data-parts={assembly?.instances.length ?? 0}
        onPointerDownCapture={(e) => { down.current = e.button === 0 && overPicture(e) ? { x: e.clientX, y: e.clientY } : undefined; }}
        onPointerMoveCapture={(e) => {
          if (e.buttons) return;
          if (!overPicture(e)) return setHover(undefined);
          const now = lookAt(e.clientX, e.clientY), r = e.currentTarget.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
          setHover((h) => (now.hit ? { hit: JSON.stringify(h?.hit) === JSON.stringify(now.hit) ? h!.hit! : now.hit, x, y } : now.part ? { part: now.part, x, y } : undefined));
        }}
        onPointerLeave={() => setHover(undefined)}
        onPointerUpCapture={(e) => {
          const d = down.current;
          down.current = undefined;
          if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) select(lookAt(e.clientX, e.clientY).hit);
        }}
        onDoubleClick={(e) => { if (overPicture(e)) fit(); }}>
        <div ref={host} className="board-3d" role="img" aria-label="The assembly in 3D" style={{ cursor: hover?.hit ? "pointer" : "" }} />
        {(!view || at === undefined) && !err && <p className="breadboard-empty muted">Laying the parts out…</p>}
        {hover && tip && <div className="breadboard-tip" style={{ left: hover.x + 14, top: hover.y + 14 } as CSSProperties} role="tooltip" data-testid="breadboard-tip">{tip.name}{tip.about && <span className="muted"> {tip.about}</span>}{tip.net !== undefined && voltsOn(tip.net) && <span className="muted"> {voltsOn(tip.net)}</span>}</div>}
        <div className="breadboard-says">
          {err && <div role="alert"><span className="level-fail">{err}</span></div>}
          {change && <div role="status" data-testid="breadboard-differs"><span className="level-warn">{change.say}</span>{change.next && <> <button type="button" className="mini" onClick={() => { const v = change.next!; shown.current = v; setView(v); setChange(wrongWith(v)); }}>Show the new one</button></>}</div>}
          {view?.danger && <div role="alert"><span className="level-fail">{view.danger.join(" · ")}</span></div>}
          {view?.left && <div role="status" className="level-warn">Not on this breadboard: {view.left.join(" · ")}</div>}
          {warnings.length > 0 && <div role="status" className="level-warn">{warnings.join(" · ")}</div>}
          {reading && <div role="status" className="muted">Making the real part shapes, {reading.done} of {reading.of} ready. The first time can take minutes; plain shapes until then.</div>}
          {unread && <div role="alert" data-testid="assembly-unread"><span className="level-fail">{unread}</span></div>}
          {missing && <div role="status" className="muted" data-testid="assembly-missing">{missing}</div>}
          {plain && <div role="status" className="muted" data-testid="breadboard-plain">{plain}</div>}
        </div>
      </div>
      <div className="breadboard-foot">
        <button type="button" className="chip" onClick={fit} title="Show all of it (or double-click it)">Fit</button>
        <span className="muted" role="status" data-testid="breadboard-run">{placed} parts · {view?.wiring.wires.length ?? 0} wires{assembly ? ` · ${assembly.instances.length} mechanical` : ""} · {runWords}</span>
      </div>
    </>
  );
}

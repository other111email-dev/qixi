/**
 * The breadboard in the layout window (batch 47 item 2; Ben, 2026-12-25: "after niulang builds mechanical assembly,
 * zhinu layout window simply displays it for cross probing"): the cell's schematic as Niulang laid it out, drawn by
 * Niulang's own scene (`@qixi/view3d`), to look at and probe. A part, a pin, a hole or a wire clicked is the
 * person's selection, which the schematic shows, and what is picked there is marked here. A live run started in the
 * Code window is followed: LEDs, servos, knobs, voltages. Nothing is changed here: arranging it, updating it and
 * turning its knobs are Niulang's. Where it stands in an assembly it is still shown alone.
 *
 * Loaded on first use. Without the Niulang add-on the library's shapes can't be read, and every part is drawn plain.
 */
import { type Change, newer, sameBuild, wrongWith } from "@qixi/view3d/wired/change";
import { readShapes } from "@qixi/view3d/wired/library";
import { type Stage, type WiredHit, WiredScene } from "@qixi/view3d/wired/scene";
import { type Anchor, type LiveState, plainNet, type SessionClient, wiredAnchors, WiredNets, wiredPicked, wiredWords, type WiringView } from "@zhinu/core";
import { type CSSProperties, type Ref, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useLive } from "../code/use-live.ts";
import type { ViewHandle } from "./Board2D.tsx";
import { createScene, webglAvailable } from "./scene3d.ts";

const NOTHING: WiringView = { wiring: { schemaVersion: 2, parts: [], wires: [] }, kept: false, parts: [], notes: [] };
const volts = (v: number) => `${Math.abs(v) < 0.005 ? "0.00" : v.toFixed(2)} V`;
const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Niulang's scene in Zhinü's 3D view: the renderer, camera and orbit of the board's 3D (scene3d.ts). */
function stageOf(canvas: HTMLCanvasElement): { stage: Stage; t: ReturnType<typeof createScene> } {
  const t = createScene(canvas), extra = new THREE.Group(), ray = new THREE.Raycaster();
  t.scene.add(extra);
  const stage: Stage = {
    extra,
    canvas,
    render: () => t.render(),
    rayAt(x, y) {
      const r = canvas.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, 1 - ((y - r.top) / r.height) * 2), t.camera);
      return ray;
    },
    project(p) {
      const v = new THREE.Vector3(...p).project(t.camera);
      return v.z > 1 ? undefined : { x: ((v.x + 1) / 2) * canvas.clientWidth, y: ((1 - v.y) / 2) * canvas.clientHeight };
    },
    getCamera: () => ({ position: t.camera.position.toArray(), fov: t.camera.fov }),
    setCamera(c) {
      t.camera.up.set(0, 0, 1);
      t.camera.position.set(c.position[0]!, c.position[1]!, c.position[2]!);
      t.controls.target.set(c.target[0]!, c.target[1]!, c.target[2]!);
      t.controls.update();
      t.render();
    },
  };
  return { stage, t };
}

type Props = { client: SessionClient; cell: string; background: string; ref?: Ref<ViewHandle> };

/** Without WebGL it says so: a scene that can't start would take the whole page with it. */
export function Breadboard3D(p: Props) {
  const [gl] = useState(webglAvailable);
  return gl ? <Drawn {...p} /> : <div className="muted libview-empty" data-state="nogl">The breadboard is drawn in 3D, which needs WebGL, and that is off in this browser. The schematic still shows the circuit.</div>;
}

function Drawn({ client, cell, background, ref }: Props) {
  const host = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<{ w: WiredScene; t: ReturnType<typeof createScene> }>(undefined);
  const [view, setView] = useState<WiringView>();
  const [change, setChange] = useState<Change>();
  const [err, setErr] = useState<string>();
  const [plain, setPlain] = useState<string>();
  const [reading, setReading] = useState<{ done: number; of: number }>();
  const [anchors, setAnchors] = useState<readonly Anchor[]>([]);
  const [hover, setHover] = useState<{ hit: WiredHit; x: number; y: number }>();
  /** How often the scene was drawn anew: what is lit, turned and marked in it is then put on again. */
  const [drawn, setDrawn] = useState(0);

  useEffect(() => {
    const { stage, t } = stageOf(canvas.current!), w = new WiredScene(stage), el = host.current!;
    scene.current = { w, t };
    // For the browser tests.
    (window as unknown as { __zhinuBreadboard?: unknown }).__zhinuBreadboard = { scene: w };
    let sized = false;
    const ro = new ResizeObserver(() => {
      if (!el.clientWidth || !el.clientHeight) return;
      t.resize(el.clientWidth, el.clientHeight);
      if (!sized) w.fit();
      sized = true;
    });
    ro.observe(el);
    return () => { delete (window as unknown as { __zhinuBreadboard?: unknown }).__zhinuBreadboard; ro.disconnect(); w.dispose(); t.dispose(); scene.current = undefined; };
  }, []);
  useEffect(() => { scene.current?.t.renderer.setClearColor(background); scene.current?.t.render(); }, [background]);

  // The window's Fit key (F, Home). Points of a board have no place here.
  useImperativeHandle(ref, () => ({ fit: () => scene.current?.w.fit(), frame: () => undefined }), []);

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

  const last = useRef<WiringView>(undefined);
  useEffect(() => {
    const s = scene.current;
    if (!s || !view) return;
    let on = true;
    // Plain shapes at once, the library's when they are read. No place in an assembly is given: it is shown alone.
    // The camera stays when only names and values are newer (Q0044).
    const same = sameBuild(last.current, view);
    last.current = view;
    s.w.show(view);
    if (!same) s.w.fit();
    setDrawn((n) => n + 1);
    if (view.parts.some((p) => p.shape)) {
      let why = "";
      const get = (item: string) => (client.call("niulang.item.get" as never, { item } as never) as Promise<never>).catch((e: unknown) => { why = words(e); throw e; });
      void readShapes(view, get, (done, of) => { if (on) setReading({ done, of }); }).then(({ shapes, failed }) => {
        if (!on || !scene.current) return;
        setReading(undefined);
        setPlain(!failed.length ? undefined : /\badd-on\b/.test(why) ? `Drawn plain: ${failed.join(", ")}. The real shapes come from Niulang's add-on, which is off (Settings → Add-ons).` : `Drawn plain, their library shape couldn't be read: ${failed.join(", ")}`);
        if (!shapes.size) return;
        scene.current.w.show(view, shapes);
        if (!same) scene.current.w.refit();
        setDrawn((n) => n + 1);
      });
    }
    return () => { on = false; setReading(undefined); };
  }, [view, client]);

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
    const w = scene.current?.w;
    if (!w) return;
    w.setLights(r?.parts);
    for (const [ref, p] of Object.entries(r?.parts ?? {})) {
      if (typeof p.servo?.angle === "number") w.setAngle(ref, p.servo.angle);
      if (p.position !== undefined) w.setInput(ref, p.position);
      else if (p.pressed !== undefined) w.setInput(ref, p.pressed ? 1 : 0);
    }
  }, []);
  useEffect(() => {
    // Knobs stand where the part starts until a run says otherwise.
    if (!run) for (const p of view?.parts ?? []) if (p.kind === "pot" || p.kind === "button") scene.current?.w.setInput(p.ref, p.start ?? 0);
    turn(run);
  }, [drawn, run, turn, view]);

  const voltsOn = (net: string) => { const v = run?.nets[net] ?? run?.nets[plainNet(net)]; return v !== undefined ? volts(v) : !run && view?.volts?.[net] !== undefined ? `${+view.volts[net].toFixed(2)} V` : ""; };
  const tip = hover && view && wiredWords(view, nets, hover.hit);
  const down = useRef<{ x: number; y: number }>(undefined);
  const hitAt = (x: number, y: number) => scene.current?.w.hitAt(x, y);
  const warnings = Object.entries(run?.parts ?? {}).flatMap(([r, p]) => (p.warning ? [`${r}: ${p.warning}`] : []));
  const runWords = !run ? "No run: Play is in the Code window" : run.status === "error" ? `Run stopped: ${run.error ?? "an error"}` : `Run ${run.status}, ${run.t.toFixed(1)} s`;
  const placed = view?.wiring.parts.length ?? 0;
  return (
    <>
      <div ref={host} className="board-3d" data-testid="layout-breadboard" data-picked={[...picked.parts, ...picked.points.map((p) => `${p.ref} ${p.point}`), ...picked.nets].join(" | ")} data-run={run?.status ?? ""}>
        <canvas ref={canvas} className="board-canvas" aria-label="Breadboard in 3D" style={{ cursor: hover ? "pointer" : "" }}
          onContextMenu={(e) => e.preventDefault()}
          onPointerDown={(e) => { if (e.button === 0) down.current = { x: e.clientX, y: e.clientY }; }}
          onPointerMove={(e) => {
            if (e.buttons) return;
            const hit = hitAt(e.clientX, e.clientY), r = e.currentTarget.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
            setHover((h) => (hit ? { hit: h && JSON.stringify(h.hit) === JSON.stringify(hit) ? h.hit : hit, x, y } : undefined));
          }}
          onPointerLeave={() => setHover(undefined)}
          onPointerUp={(e) => {
            const d = down.current;
            down.current = undefined;
            if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) select(hitAt(e.clientX, e.clientY));
          }}
          onDoubleClick={() => scene.current?.w.fit()} />
        {!view && !err && <p className="breadboard-empty muted">Laying the parts out…</p>}
        {hover && tip && <div className="breadboard-tip" style={{ left: hover.x + 14, top: hover.y + 14 } as CSSProperties} role="tooltip" data-testid="breadboard-tip">{tip.name}{tip.about && <span className="muted"> {tip.about}</span>}{tip.net !== undefined && voltsOn(tip.net) && <span className="muted"> {voltsOn(tip.net)}</span>}</div>}
        <div className="breadboard-says">
          {err && <div role="alert"><span className="level-fail">{err}</span></div>}
          {change && <div role="status" data-testid="breadboard-differs"><span className="level-warn">{change.say}</span>{change.next && <> <button type="button" className="mini" onClick={() => { const v = change.next!; shown.current = v; setView(v); setChange(wrongWith(v)); }}>Show the new one</button></>}</div>}
          {view?.danger && <div role="alert"><span className="level-fail">{view.danger.join(" · ")}</span></div>}
          {view?.left && <div role="status" className="level-warn">Not on this breadboard: {view.left.join(" · ")}</div>}
          {warnings.length > 0 && <div role="status" className="level-warn">{warnings.join(" · ")}</div>}
          {reading && <div role="status" className="muted">Making the real part shapes, {reading.done} of {reading.of} ready. The first time can take minutes; plain shapes until then.</div>}
          {plain && <div role="status" className="muted" data-testid="breadboard-plain">{plain}</div>}
        </div>
      </div>
      <div className="breadboard-foot">
        <button type="button" className="chip" onClick={() => scene.current?.w.fit()} title="Show all of it (or double-click it)">Fit</button>
        <span className="muted" role="status" data-testid="breadboard-run">{placed} parts · {view?.wiring.wires.length ?? 0} wires · {runWords}</span>
      </div>
    </>
  );
}

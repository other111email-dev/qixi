/**
 * Cable routes in the app (Qixi Q0025, batch 33 n2): the Cables row above the key strip of an assembly, in the shared
 * look (.chip, .mini, primary, the inputs). Every change is a session command (Zhinü D0004).
 *
 *  - **Add cable**: pick the cable cell and its ref (W1); each end is put where it plugs in by a click on the part
 *    ("Pick"), snapped to the nearest named ref there by the same code as a mate's arrow (`mate.hit`); a waypoint is
 *    made above the middle. `route.set`.
 *  - **Move points**: the route's free waypoints become handles; drag one, the route re-fits as you go (the same
 *    plain-code geometry as the server's, @niulang/core `routeGeometry`), and the release stores it (`route.set`).
 *  - **The length** is shown with the route, route + slack; **Check length** asks `route.length` (a person's is never
 *    written at once: it comes back as a card), and the card's **Keep / Drop** is `route.lengthDecide`. An agent's
 *    length written in Auto shows as "Applied by …" with Keep (approve) / Drop (put the old one back).
 *  - An agent's **proposed route** (Manual mode) shows with Keep / Drop (`route.decide`).
 *  - **Sweep with drive**: with a joint picked in the Drive row, `route.drive` over its From → To: tightest slack,
 *    smallest bend radius, clashes. While the drive's slider moves, the routes are re-fitted here, live.
 *  - **Harness drawing** (batch 36 Y, Niulang 0235, add-on `drawings`): the route laid flat in its own Drawing
 *    window, made the first time (`drawing.create` with the route), opened after.
 */
import { useEffect, useMemo, useState } from "react";
import { type AssemblyView, type MateEnd, type Route, type RouteDraft, type RouteDriveReport, routeGeometry, endWorld, type Vec3 } from "@niulang/core";
import { viewOf } from "./drive-panel.tsx";
import { useNiulang } from "./state.tsx";

type RouteRow = NonNullable<AssemblyView["routes"]>[number];

const mm1 = (v: number) => `${(Math.round(v * 10) / 10).toFixed(1)} mm`;
const nameOf = (r: Route) => (r.ref ? `${r.ref} (${r.title})` : r.title);

/** A route redrawn where its parts are (a drive frame, or a waypoint being dragged), for the 3D view. */
export function refitRoutes(model: { id: string; title: string; instances: AssemblyView["instances"]; interfaces: AssemblyView["interfaces"] }, routes: RouteRow[], transforms?: Record<string, AssemblyView["instances"][number]["transform"]>, moved?: { route: string; point: string; at: Vec3 }) {
  const view = viewOf(model as never);
  return routes.map((r) => {
    const route = moved && moved.route === r.route.id ? { ...r.route, points: r.route.points.map((p) => (p.id === moved.point ? { id: p.id, at: moved.at } : p)) } : r.route;
    if (!transforms && !moved) return { id: r.route.id, branches: r.geometry.branches, joints: r.geometry.joints };
    try {
      const g = routeGeometry(route, (on) => endWorld(view, on as MateEnd, transforms), r.cable);
      return { id: r.route.id, branches: g.branches, joints: g.joints, length: g.length.length };
    } catch {
      return { id: r.route.id, branches: r.geometry.branches, joints: r.geometry.joints };
    }
  });
}

export function RoutesRow() {
  const s = useNiulang();
  const model = s.model?.kind === "assembly" ? s.model : undefined;
  const routes = model?.routes ?? [];
  const [pick, setPick] = useState<string>();
  const [moving, setMoving] = useState(false);
  const [dragLen, setDragLen] = useState<number>();
  const [adding, setAdding] = useState(false);
  const [drive, setDrive] = useState<RouteDriveReport>();
  const [note, setNote] = useState<string>();
  const sel = routes.find((r) => r.route.id === pick) ?? routes[0];
  useEffect(() => { setDrive(undefined); setNote(undefined); }, [sel?.route.id, model?.id]);

  // Waypoint handles while "Move points" is on: drag one, the route re-fits; let go, it's stored.
  useEffect(() => {
    const v = s.viewer.current;
    if (!v || !model || !sel || !moving) { v?.setRouteHandles(undefined); return; }
    const pts = sel.route.points.filter((p) => !p.on && p.at).map((p) => ({ route: sel.route.id, point: p.id, at: p.at as Vec3, size: Math.max(2, (sel.geometry.branches[0]?.diameter ?? 4) * 0.9) }));
    v.setRouteHandles(pts, (route, point, at, done) => {
      if (!done) {
        const drawn = refitRoutes(model, routes, undefined, { route, point, at });
        v.setRoutes(drawn);
        setDragLen(drawn.find((d) => d.id === route)?.length);
        return;
      }
      setDragLen(undefined);
      const r = sel.route;
      const draft: RouteDraft & { id: string } = { id: r.id, title: r.title, ends: r.ends, branches: r.branches, points: r.points.map((p) => (p.id === point ? { id: p.id, at } : p)), ...(r.cable ? { cable: r.cable } : {}), ...(r.ref ? { ref: r.ref } : {}), ...(r.bendRadius ? { bendRadius: r.bendRadius } : {}), ...(r.slack ? { slack: r.slack } : {}), ...(r.profile ? { profile: r.profile } : {}) };
      void s.run(`Moving ${point} of ${r.title}…`, async () => {
        const a = await s.call("route.set", { assembly: model.id, route: draft });
        setNote(a.text);
        await s.reload(model.id);
      });
    });
    return () => v.setRouteHandles(undefined);
  }, [moving, sel, model, s.loaded]);

  if (!model) return null;
  const lp = sel?.route.lengthProposal;
  const lenCard = lp && (lp.state === "proposed" || lp.state === "applied") ? lp : undefined;

  const checkLength = () => sel && void s.run(`Checking ${nameOf(sel.route)}'s length…`, async () => {
    const r = await s.call("route.length", { assembly: model.id, route: sel.route.id, apply: false });
    setNote(r.text);
    await s.reload(model.id);
  });
  const decideLength = (keep: boolean) => sel && void s.run(keep ? "Keeping the length…" : "Dropping the length…", async () => {
    const r = await s.call("route.lengthDecide", { assembly: model.id, route: sel.route.id, keep });
    setNote(r.text);
    await s.reload(model.id);
  });
  const decideRoute = (keep: boolean) => sel && void s.run(keep ? "Keeping the route…" : "Dropping the route…", async () => {
    const r = await s.call("route.decide", { assembly: model.id, route: sel.route.id, keep });
    setNote(r.text);
    await s.reload(model.id);
  });
  const remove = () => sel && void s.run(`Removing ${sel.route.title}…`, async () => {
    await s.call("route.remove", { assembly: model.id, route: sel.route.id });
    setPick(undefined);
    await s.reload(model.id);
  });
  // The cable's flattened harness drawing: the one kept for this route, else a new one; opened in a Drawing window.
  const harness = () => sel && void s.run(`Laying ${nameOf(sel.route)} flat…`, async () => {
    const list = await s.client.call("niulang.drawing.list", { item: model.id });
    const id = list.find((x) => x.route === sel.route.id)?.id ?? (await s.client.call("niulang.drawing.create", { item: model.id, route: sel.route.id })).drawing.id;
    window.dispatchEvent(new CustomEvent("niulang-panel", { detail: { id: `drawing:${id}`, params: { drawing: id } } }));
  });
  const d = s.drive;
  const choice = d.choices.find((c) => c.key === d.choice);
  const sweep = () => sel && choice && d.limits && void s.run(`Sweeping ${sel.route.title} over the drive…`, async () => {
    const t = choice.target;
    const r = await s.call("route.drive", { assembly: model.id, route: sel.route.id, ...("mate" in t ? { mate: t.mate } : { instance: t.instance, ...(t.motion !== undefined ? { motion: t.motion } : {}) }), from: d.limits!.min, to: d.limits!.max, count: 21 });
    setDrive(r);
  });

  return (
    <>
      <div className="nl-strip nl-routes" data-testid="routes-row">
        <span className="muted">Cables</span>
        {routes.length > 0 && (
          <select className="field-input" aria-label="Which cable" value={sel?.route.id ?? ""} onChange={(e) => setPick(e.target.value)}>
            {routes.map((r) => <option key={r.route.id} value={r.route.id}>{nameOf(r.route)}{r.route.state === "proposed" ? " (proposed)" : ""}</option>)}
          </select>
        )}
        {sel && (
          <span className="nl-route-len" data-testid="route-length" data-value={sel.geometry.length.length} title={`Route ${mm1(sel.geometry.length.longest)} + slack ${mm1(sel.geometry.length.slack)}`}>
            {dragLen !== undefined ? `${mm1(dragLen)} (moving)` : mm1(sel.geometry.length.length)}
          </span>
        )}
        {sel && sel.geometry.findings.some((f) => f.level === "warn") && <span className="nl-small level-warn" title={sel.geometry.findings.filter((f) => f.level === "warn").map((f) => f.text).join(" ")}>{sel.geometry.findings.filter((f) => f.level === "warn").length} to fix</span>}
        <button type="button" className={`chip${adding ? " on" : ""}`} onClick={() => setAdding(!adding)} data-testid="route-add">Add cable</button>
        {sel && <button type="button" className={`chip${moving ? " on" : ""}`} aria-pressed={moving} onClick={() => setMoving(!moving)} disabled={!sel.route.points.some((p) => !p.on)} title="Drag a waypoint in the 3D view" data-testid="route-move">Move points</button>}
        {sel?.route.cable && <button type="button" className="mini" onClick={checkLength} disabled={!!s.busy} data-testid="route-check-length" title="Compare with the cable's Cable_Length in the schematic">Check length</button>}
        {sel && <button type="button" className="mini" onClick={sweep} disabled={!choice || !!s.busy} data-testid="route-sweep" title={choice ? `Over ${choice.label}, From → To` : "Pick a joint in the Drive row first"}>Sweep with drive</button>}
        {sel && <button type="button" className="mini" onClick={harness} disabled={!!s.busy} data-testid="route-harness" title="The route laid flat at true lengths: connector faces, wire list, lengths; PDF / DXF">Harness drawing</button>}
        {sel && <button type="button" className="mini nl-right" onClick={remove} disabled={!!s.busy}>Remove</button>}
      </div>
      {adding && <AddCable onDone={(t) => { setAdding(false); if (t) setNote(t); }} />}
      {sel?.route.state === "proposed" && (
        <div className="nl-strip" data-testid="route-proposal">
          <span>{sel.route.provenance?.by ?? "An agent"} proposes {nameOf(sel.route)} ({mm1(sel.geometry.length.length)}).</span>
          <button type="button" className="mini primary" onClick={() => decideRoute(true)}>Keep</button>
          <button type="button" className="mini" onClick={() => decideRoute(false)}>Drop</button>
        </div>
      )}
      {lenCard && (
        <div className="nl-strip" data-testid="length-card">
          <span className={lenCard.level === "warn" ? "level-warn" : lenCard.level === "note" ? "muted" : ""}>
            {lenCard.ref} Cable_Length {lenCard.was || "(none)"} → {lenCard.value}
          </span>
          <span className="nl-small muted">{lenCard.state === "applied" ? `Applied by ${lenCard.by}, waiting for you. ` : ""}{lenCard.text}</span>
          <button type="button" className="mini primary" onClick={() => decideLength(true)} data-testid="length-keep">Keep</button>
          <button type="button" className="mini" onClick={() => decideLength(false)} data-testid="length-drop">Drop</button>
        </div>
      )}
      {drive && <div className="nl-strip nl-small" data-testid="route-sweep-result"><span className={drive.tightest.slack < 0 || drive.clashes.length || drive.smallestBend.radius < drive.minBend - 1e-6 ? "level-warn" : "level-ok"}>{drive.text}</span><button type="button" className="mini nl-right" onClick={() => setDrive(undefined)}>Close</button></div>}
      {note && !drive && !lenCard && <div className="nl-strip nl-small" data-testid="route-note"><span>{note}</span><button type="button" className="mini nl-right" onClick={() => setNote(undefined)}>Close</button></div>}
    </>
  );
}

/** Add a cable: its cell, its ref, an end per connector put by a click on where it plugs in. */
function AddCable({ onDone }: { onDone(text?: string): void }) {
  const s = useNiulang();
  const model = s.model!;
  // The cable cells (batch 34 e2, k5): the server's list, where a cell's kind decides (a Zhinü cable cell without a
  // README of its own included), not Niulang's items, which list only cells with a README.
  const [cells, setCells] = useState<{ id: string; title: string; dir: string }[]>([]);
  useEffect(() => {
    let live = true;
    s.call("route.cables", {}).then((r) => live && setCells(r.cables), () => undefined);
    return () => {
      live = false;
    };
  }, [s.items]);
  const [cable, setCable] = useState("");
  const [ref, setRef] = useState("W1");
  const [ends, setEnds] = useState<{ id: string; at?: { instance: string; ref: string }; name?: string }[]>([{ id: "J1" }, { id: "J2" }]);
  const [picking, setPicking] = useState<number>();
  useEffect(() => () => s.viewer.current?.pickOnce(undefined), []);

  const pickEnd = (k: number) => {
    const v = s.viewer.current;
    if (!v) return;
    setPicking(k);
    v.pickOnce((hit) => {
      setPicking(undefined);
      if (!hit) return;
      void s.run("Finding where it plugs in…", async () => {
        const h = await s.call("mate.hit", { assembly: model.id, at: hit.at, instance: hit.instance });
        const c = h.candidates[0];
        if (!c) throw new Error(`Nothing named there on ${hit.instance}: click a face, hole or connector`);
        setEnds((es) => es.map((e, i) => (i === k ? { ...e, at: { instance: c.end.instance, ref: c.end.ref }, name: c.name } : e)));
      });
    });
  };

  const add = () => void s.run("Adding the cable…", async () => {
    const placed = ends.filter((e) => e.at);
    if (placed.length < 2) throw new Error("Put at least two ends (Pick, then click where each plugs in)");
    // A waypoint above the middle of the first two ends, so the cable leaves its connectors and bends once.
    const view = viewOf(model as never);
    const at = placed.map((e) => endWorld(view, e.at as MateEnd).p);
    const mid: Vec3 = [(at[0]![0] + at[1]![0]) / 2, (at[0]![1] + at[1]![1]) / 2, Math.max(at[0]![2], at[1]![2]) + 30];
    const branches = placed.length === 2
      ? [{ id: "b1", path: [placed[0]!.id, "p1", placed[1]!.id] }]
      : placed.map((e, i) => ({ id: `b${i + 1}`, path: [e.id, "p1"] })); // more ends: a breakout at p1 (no Y kind)
    const title = cells.find((c) => c.id === cable)?.title ?? (ref || "Cable");
    const r = await s.call("route.set", { assembly: model.id, route: { title, ref, ...(cable ? { cable } : { profile: { conductors: 2 } }), ends: ends.map((e) => ({ id: e.id, ...(e.at ? { at: e.at } : {}) })), points: [{ id: "p1", at: mid }], branches } });
    await s.reload(model.id);
    onDone(r.text);
  });

  return (
    <div className="nl-strip nl-routes" data-testid="route-add-form">
      <select className="field-input" aria-label="Cable cell" data-testid="route-add-cable" value={cable} onChange={(e) => setCable(e.target.value)}>
        <option value="">loose leads (no cell)</option>
        {cells.map((c) => <option key={c.id} value={c.id} title={c.dir}>{c.title}</option>)}
      </select>
      <input className="field-input" aria-label="Ref" value={ref} onChange={(e) => setRef(e.target.value)} style={{ width: "4em" }} />
      {ends.map((e, k) => (
        <span key={k} className="nl-route-end">
          <input className="field-input" aria-label={`End ${k + 1} connector`} value={e.id} onChange={(ev) => setEnds((es) => es.map((x, i) => (i === k ? { ...x, id: ev.target.value } : x)))} style={{ width: "3.5em" }} />
          <button type="button" className={`chip${picking === k ? " on" : ""}`} onClick={() => pickEnd(k)} data-testid={`route-pick-${k}`} title="Then click where it plugs in">{e.at ? `${e.at.instance}: ${e.name ?? e.at.ref}` : picking === k ? "Click it…" : "Pick"}</button>
        </span>
      ))}
      <button type="button" className="mini" onClick={() => setEnds((es) => [...es, { id: `J${es.length + 1}` }])}>Another end</button>
      <button type="button" className="mini primary" onClick={add} disabled={!!s.busy} data-testid="route-add-go">Add</button>
      <button type="button" className="mini" onClick={() => onDone()}>Cancel</button>
    </div>
  );
}

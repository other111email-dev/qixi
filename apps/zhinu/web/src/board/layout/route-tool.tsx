/**
 * Routing in the board view (D0281–D0285), after the layout mockup v2: routing is drawing a **Path (W)**
 * that follows its net. On a copper layer, click a pad or track: the path takes its net, and as the mouse
 * moves it walks round other nets' copper at the net's width and clearance (the server plans it with the
 * same rules the DRC checks: layout.route.plan). Click places what's shown and goes on from there;
 * **V** puts a via and goes on on the other copper layer, **+ / −** the same up or down; reaching the
 * net's own copper ends the route (connected); **Enter** finishes, **Backspace** takes the last piece
 * back (undo), **Esc** stops. On a layer that isn't copper, Path draws a plain path as before.
 *
 * **Autoroute** (find a command: /, "autoroute"): Zhinü's router as a job on the server; Stop stops it;
 * the result is one proposal (ghost tracks here, Keep / Drop in the Route section, Ctrl+Enter / Ctrl+⌫).
 * Also through /: unroute, Specctra DSN export, session import, Freerouting (when set up).
 *
 * Replaces layout-place's plain Path tool (same id "path", same key W) as its file is imported after it.
 */
import { poly, type Layout, type NmPoint, type PlannedRoute, pointFeatureDistance, type RouteItem, routeItems, unrouteOps } from "@zhinu/board";
import type { AutorouteSummary } from "@zhinu/core";
import { plainError } from "@qixi/workbench";
import { useSyncExternalStore } from "react";
import { stepLayer } from "./builtin-tools.ts";
import { editor, toMm, useEditor } from "./store.ts";
import { registerLayoutStatus, registerLayoutTool, type ToolContext } from "./tools.ts";

const ROUTE = "#ffb347";

// ---- state shared with the Route section (a tiny store) ----------------------------------------

interface RouteState {
  /** A route in progress. */
  active?: { net: string | null; layer: string; from: NmPoint; plan?: PlannedRoute; want?: NmPoint; asking: boolean; again: boolean };
  /** The plain path on a non-copper layer. */
  plain: NmPoint[];
  hover?: NmPoint;
  /** Autoroute running (its job's label) / its last result. */
  running?: string;
  last?: AutorouteSummary;
  note?: string;
}
let rs: RouteState = { plain: [] };
const subs = new Set<() => void>();
const setRs = (p: Partial<RouteState>) => {
  rs = { ...rs, ...p };
  subs.forEach((f) => f());
};
const useRoute = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => rs, () => rs);

const isCopper = (ctx: ToolContext, layer?: string) => ctx.layout().technology.layers.find((l) => l.id === (layer ?? ctx.active()?.id))?.role === "conductor";
const conductors = (ctx: ToolContext) => ctx.layout().technology.layers.filter((l) => l.role === "conductor").sort((a, b) => a.order - b.order);
const mmText = (nm: number) => `${+(nm / 1e6).toFixed(3)}`;

/** Copper under a board point (mm) on a layer: its net and, for a pad, its centre. Plain code over the layout. */
function copperAt(ctx: ToolContext, p: { x: number; y: number }, layer: string): { net: string | null; at?: NmPoint; label: string } | undefined {
  const db = ctx.layout();
  const items = itemsFor(db);
  const q = { x: p.x * 1e6, y: p.y * 1e6 };
  const tol = Math.max(ctx.mmPerPx() * 4 * 1e6, 1);
  let best: { d: number; it: (typeof items)[number] } | undefined;
  for (const it of items) {
    if (it.layer !== layer || (it.kind !== "pad" && it.kind !== "track" && it.kind !== "via" && it.kind !== "zone")) continue;
    const d = pointFeatureDistance(q, it.feature);
    if (d <= tol && (!best || d < best.d)) best = { d, it };
  }
  if (!best) return undefined;
  const b = poly.featureBox(best.it.feature);
  // A pad: start at its anchor nearest the click (centre, or a point on an oblong pad's long axis: D0311).
  const anchors = best.it.anchors ?? [{ x: Math.round((b.x0 + b.x1) / 2), y: Math.round((b.y0 + b.y1) / 2) }];
  const at = anchors.reduce((m, a) => (Math.hypot(a.x - q.x, a.y - q.y) < Math.hypot(m.x - q.x, m.y - q.y) ? a : m));
  return { net: best.it.net, label: best.it.label, ...(best.it.kind === "pad" ? { at } : {}) };
}
let itemsCache: { db: Layout; items: RouteItem[] } | undefined;
const itemsFor = (db: Layout) => {
  if (itemsCache?.db !== db) itemsCache = { db, items: routeItems(db) };
  return itemsCache.items;
};

/** Ask for the walkaround to `want`; one request at a time, the latest wins. */
function plan(ctx: ToolContext) {
  const a = rs.active;
  if (!a?.want || !ctx.client) return;
  if (a.asking) return void (a.again = true);
  a.asking = true;
  const want = a.want;
  ctx.client
    .call("layout.route.plan", { net: a.net, layer: a.layer, from: a.from, to: want })
    .then((r) => {
      if (rs.active !== a) return;
      a.plan = r;
      setRs({ note: r.text });
      ctx.redraw();
    })
    .catch((e: Error) => setRs({ note: e.message }))
    .finally(() => {
      a.asking = false;
      if (a.again && rs.active === a) {
        a.again = false;
        plan(ctx);
      }
    });
}

/** Place what's shown; go on from its end (or end the route when it joined its net). */
async function commit(ctx: ToolContext, end = false): Promise<void> {
  const a = rs.active;
  if (!a) return;
  const pts = a.plan?.points ?? [];
  if (pts.length >= 2) {
    await ctx.edit([{ op: "add_shape", shape: { layer: a.layer, ...(a.net ? { net: a.net } : {}), purpose: "track", geom: { type: "path", points: pts, width: a.plan!.width, ends: "round" } } }], `routed by hand in the layout view (${a.net ?? "no net"}, ${a.plan!.rules})`);
    if (a.plan!.joined) {
      ctx.toast(`Connected${a.net ? `: ${a.net}` : ""}`);
      return void setRs({ active: undefined, note: `Connected ${a.net ?? ""} on ${a.layer}.` });
    }
    setRs({ active: { ...a, from: pts.at(-1)!, plan: undefined, asking: false, again: false } });
  }
  if (end) setRs({ active: undefined });
}

/** A via at the route's end, and on on the next copper layer (up or down). */
async function via(ctx: ToolContext, dir: 1 | -1) {
  const a = rs.active;
  if (!a) return void stepLayer(ctx, dir === 1 ? 1 : -1);
  if (!ctx.pcb()) return void ctx.toast("On a chip, change metal with a cut: draw it with Via outside a route (vias in routes are PCB only for now)");
  if (a.plan?.points.length && a.plan.points.length >= 2) await commit(ctx);
  const cur = rs.active;
  if (!cur) return;
  const cu = conductors(ctx);
  const i = cu.findIndex((l) => l.id === cur.layer);
  const next = cu[(i + dir + cu.length) % cu.length];
  if (!next || next.id === cur.layer) return void ctx.toast("Only one copper layer");
  const r = await ctx.client?.call("layout.route.rules", { net: cur.net });
  if (!r?.via) return;
  await ctx.edit([{ op: "add_via", via: { at: cur.from, net: cur.net, diameter: r.via.diameter, drill: r.via.drill, from: cu[0]!.id, to: cu.at(-1)!.id, tented: [] } }], `via while routing ${cur.net ?? ""} in the layout view`);
  ctx.set({ active: next.id, note: `Active layer: ${next.name}` });
  setRs({ active: { ...cur, layer: next.id, plan: undefined, asking: false, again: false } });
  plan(ctx);
}

registerLayoutTool({
  id: "path", title: "Path (route a track)", short: "Path", key: "path", words: ["track", "wire", "route", "trace", "route by hand", "line", "connect"], strip: ["layout.idle"], label: "Path",
  start: () => setRs({ active: undefined, plain: [], note: undefined }),
  stop: () => setRs({ active: undefined, plain: [], hover: undefined }),
  onKey(e, ctx) {
    const k = e.key;
    if (rs.active) {
      if (k === "Escape") return (setRs({ active: undefined, note: "Route stopped." }), ctx.redraw(), true);
      if (k === "Enter") return (void commit(ctx, true), true);
      if (k === "v" || k === "V") return (void via(ctx, 1), true);
      if (k === "+" || k === "=" || k === "PageUp") return (void via(ctx, -1), true);
      if (k === "-" || k === "PageDown") return (void via(ctx, 1), true);
      // Back: undo the last placed piece and stop (start again from where it now ends).
      if (k === "Backspace") {
        setRs({ active: undefined, note: "Taking the last piece back…" });
        void ctx.client?.call("layout.undo", {}).then(() => setRs({ note: "Took the last piece back." }), (e: unknown) => setRs({ note: `The last piece is still there. ${plainError(e)}` }));
        return true;
      }
      return false;
    }
    if (rs.plain.length) {
      if (k === "Enter") return (finishPlain(ctx), true);
      if (k === "Backspace") return (setRs({ plain: rs.plain.slice(0, -1) }), ctx.redraw(), true);
      if (k === "Escape") return (setRs({ plain: [] }), ctx.redraw(), true);
    }
    return false;
  },
  pointer: (ctx) => ({
    cursor: "crosshair",
    hover(p) {
      if (rs.active) {
        rs.active.want = { x: Math.round(p.x * 1e6), y: Math.round(p.y * 1e6) };
        plan(ctx);
      } else setRs({ hover: ctx.snap(p) });
      ctx.redraw();
    },
    down(p, e) {
      const layer = ctx.active()?.id;
      if (!layer) return (ctx.toast("Pick a layer first (click it in the layer list)"), true);
      if (rs.active) return (void commit(ctx), true);
      if (!isCopper(ctx, layer)) {
        // Not copper: a plain path (a drawing) as before.
        setRs({ plain: [...rs.plain, ctx.snap(p, e.altKey)] });
        ctx.redraw();
        return true;
      }
      const hit = copperAt(ctx, p, layer);
      const from = hit?.at ?? ctx.snap(p, e.altKey);
      setRs({ active: { net: hit?.net ?? null, layer, from, asking: false, again: false }, note: hit ? `Routing ${hit.net ?? "no net"} from ${hit.label}` : "Routing with no net (start on a pad or track to follow its net)" });
      ctx.redraw();
      return true;
    },
    dblclick: () => (rs.active ? void commit(ctx, true) : finishPlain(ctx)),
  }),
  draw(g, v, ctx) {
    const a = rs.active;
    if (a) {
      const pts = (a.plan?.points ?? [a.from]).map(toMm).map((q) => v.project(q)).filter((q): q is { x: number; y: number } => !!q);
      const w = Math.max(1.5, ((a.plan?.width ?? 250_000) / 1e6) * v.scale);
      g.save();
      g.strokeStyle = ROUTE;
      g.globalAlpha = 0.75;
      g.lineCap = "round";
      g.lineJoin = "round";
      g.lineWidth = w;
      g.beginPath();
      pts.forEach((q, i) => (i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y)));
      g.stroke();
      // Its clearance, thin and dashed, so the person sees what it keeps away from.
      if (a.plan) {
        g.globalAlpha = 0.5;
        g.lineWidth = 1;
        g.setLineDash([3, 3]);
        g.strokeStyle = ROUTE;
        const r = ((a.plan.width / 2 + a.plan.clearance) / 1e6) * v.scale;
        for (const q of [pts[0], pts.at(-1)]) if (q) (g.beginPath(), g.arc(q.x, q.y, r, 0, 2 * Math.PI), g.stroke());
      }
      g.restore();
      if (a.want && a.plan && !a.plan.reached) {
        const c = v.project(toMm(a.want));
        if (c) {
          g.save();
          g.strokeStyle = "#e5484d";
          g.beginPath();
          g.moveTo(c.x - 5, c.y - 5), g.lineTo(c.x + 5, c.y + 5), g.moveTo(c.x + 5, c.y - 5), g.lineTo(c.x - 5, c.y + 5);
          g.stroke();
          g.restore();
        }
      }
      return;
    }
    const plain = [...rs.plain, ...(rs.hover && rs.plain.length ? [rs.hover] : [])];
    const s = plain.map(toMm).map((q) => v.project(q)).filter((q): q is { x: number; y: number } => !!q);
    if (s.length >= 2) {
      g.save();
      g.strokeStyle = "#b393ff";
      g.setLineDash([5, 4]);
      g.lineWidth = 1.5;
      g.beginPath();
      s.forEach((q, i) => (i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y)));
      g.stroke();
      g.restore();
    }
    void ctx;
  },
});

function finishPlain(ctx: ToolContext) {
  const pts = rs.plain;
  setRs({ plain: [] });
  const l = ctx.active();
  if (pts.length < 2 || !l) return ctx.redraw();
  const db = ctx.layout();
  const rule = db.technology.rules.find((r) => r.check === "width" && r.layer === l.id)?.min;
  void ctx.edit([{ op: "add_shape", shape: { layer: l.id, purpose: "drawing", geom: { type: "path", points: pts, width: ctx.pcb() ? Math.max(150_000, rule ?? 0) : (rule ?? 200), ends: "round" } } }], "path drawn in the layout view");
}

// While routing: its own words on the strip (keys work through the Path tool's onKey).
registerLayoutTool({ id: "routeVia", title: "Via here, go on on the other copper layer (while routing)", short: "Via", key: "via", words: ["change layer while routing"], strip: ["layout.tool.path"], pcbOnly: true, disabled: () => (rs.active ? false : "Start a route first (click a pad)"), run: (ctx) => void via(ctx, 1) });
registerLayoutTool({ id: "routeEnd", title: "Finish the route", short: "Finish", words: ["end route", "done routing"], disabled: () => (rs.active ? false : "No route in progress"), run: (ctx) => void commit(ctx, true) });

// ---- Autoroute, a job with Stop; the result a proposal -------------------------------------------

async function autoroute(ctx: ToolContext, opts: { unroute?: boolean; nets?: string[] } = {}) {
  if (!ctx.client) return;
  if (rs.running) return ctx.toast("The autorouter is running: Stop it first");
  setRs({ running: "autoroute", note: "Autorouting… (Stop in the status line, or ? → stop)" });
  try {
    const r = await ctx.client.call("layout.route.autoroute", { ...(opts.unroute ? { unroute: true } : {}), ...(opts.nets ? { nets: opts.nets } : {}) });
    setRs({ last: r, note: r.text.split("\n")[0] });
    ctx.toast(r.proposal ? `Autoroute proposed: ${r.routed} nets${r.unrouted ? `, ${r.unrouted} connections left` : ""}. Ctrl+Enter keeps it` : r.text.split("\n")[0]!);
  } catch (e) {
    setRs({ note: (e as Error).message });
    ctx.toast((e as Error).message);
  } finally {
    setRs({ running: undefined });
  }
}
async function stopAutoroute(ctx: ToolContext) {
  const { jobs } = (await ctx.client?.call("jobs.list", {})) ?? { jobs: [] };
  await Promise.all(jobs.filter((j) => j.kind === "autoroute" && j.state === "running").map((j) => ctx.client!.call("jobs.cancel", { id: j.id })));
}
registerLayoutTool({ id: "autoroute", title: "Autoroute (Zhinü's router; the result is a proposal)", short: "Autoroute", words: ["auto route", "route all", "route the board", "router", "maze"], pcbOnly: true, disabled: () => (rs.running ? "Running" : false), run: (ctx) => void autoroute(ctx) });
registerLayoutTool({ id: "autorouteFresh", title: "Autoroute from scratch (take the old tracks off first)", words: ["reroute", "rip up", "unroute and route"], pcbOnly: true, disabled: () => (rs.running ? "Running" : false), run: (ctx) => void autoroute(ctx, { unroute: true }) });
registerLayoutTool({ id: "autorouteStop", title: "Stop the autorouter", short: "Stop", words: ["cancel route", "stop routing"], disabled: () => (rs.running ? false : "Not running"), run: (ctx) => void stopAutoroute(ctx) });
registerLayoutTool({
  id: "unroute", title: "Unroute (take tracks and vias off)", words: ["rip up", "delete tracks", "remove routing", "clear routes"],
  run: (ctx) => {
    const ops = unrouteOps(ctx.layout());
    if (!ops.length) return ctx.toast("No tracks or vias to take off");
    void ctx.edit(ops, "unrouted in the layout view");
  },
});
registerLayoutTool({ id: "exportDsn", edits: false, title: "Export Specctra DSN (for Freerouting)", words: ["dsn", "specctra", "freerouting", "export for autorouter"], pcbOnly: true, run: (ctx) => void ctx.client?.call("layout.route.exportDsn", {}).then((r) => ctx.toast(r.text), (e: Error) => ctx.toast(e.message)) });
registerLayoutTool({
  id: "importSes", title: "Import a Specctra session (.ses) as a proposal", words: ["ses", "session", "freerouting result", "import routes"], pcbOnly: true,
  run: (ctx) => {
    const path = window.prompt("Session file in the cell's folder", "exports/layout/freerouting.ses");
    if (path) void ctx.client?.call("layout.route.importSes", { path }).then((r) => ctx.toast(r.text), (e: Error) => ctx.toast(e.message));
  },
});
registerLayoutTool({ id: "freeroute", title: "Route with Freerouting (when set up)", words: ["freerouting", "external router"], pcbOnly: true, run: (ctx) => void ctx.client?.call("layout.route.freeroute", {}).then((r) => ctx.toast(r.text), (e: Error) => ctx.toast(e.message)) });

// ---- Proposed tracks and vias ----------------------------------------------------------
// Drawn by the layout editor with every other proposal: in the layer's own colour, marked "proposed" (D0309,
// proposal-board.ts / proposal-overlay.ts; was teal ghosts here, D0282). Keep / Drop on the proposals card (D0310);
// the side panel's Route section went with e6 (D0492).

// ---- The route's state in the window's status line (e6, D0492) ------------------------------------

function RouteStatus({ ctx }: { ctx: ToolContext }) {
  const r = useRoute();
  const s = useEditor();
  if (r.running) return <>autorouting… <button type="button" className="link" aria-label="Stop autoroute" onClick={() => void stopAutoroute(ctx)} title="Nothing is proposed when stopped">Stop</button></>;
  if (r.active) return <span data-route-net={r.active.net ?? ""}>routing {r.active.net ?? "no net"} on {r.active.layer}{r.active.plan ? `, ${mmText(r.active.plan.width)} mm wide, ${mmText(r.active.plan.clearance)} mm clear` : ""}{r.note && !r.note.startsWith("Routing ") ? ` · ${r.note}` : ""}</span>;
  if (s.tool === "path") return <span>{r.note ?? "click a pad or track on a copper layer: the path follows its net"}</span>;
  if (r.last) return <span title={r.last.text}>last autoroute: {r.last.text.split("\n")[0]}</span>;
  return null;
}
registerLayoutStatus({ id: "route", order: 20, render: (ctx) => <RouteStatus ctx={ctx} /> });

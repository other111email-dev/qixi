/**
 * Copper pours in the layout editor (D0286–D0288, layout mockup v2: "a pour is a Polygon with fill rules"):
 * - **Pour (Z)**: click the corners on the active layer, Enter or double-click closes it; the net is the one
 *   chosen in the Pour tool's own prompt (e6, D0492). Kept as one `layout.edit`
 *   (add_zone), then filled.
 * - **Refill (Shift+B)**: `layout.pour.fill` for every pour (KiCad's B; B stays Box here, D0288).
 * - A picked pour (click inside it on the board) shows in the selection card (e6, D0492): its net, layer, Refill,
 *   Filled / Outlines only, and its fill rules as inputs (priority, clearance, min width, pad connection, thermal
 *   gap and spoke width, islands). The side panel holds layers only. "Show pours as outlines only / filled", Delete
 *   and Refill are also in find-a-command (?). The Pour tool asks for the new pour's net in its own prompt.
 * Zone outlines are drawn on every layer shown (dashed; the picked one solid).
 */
import { type LayoutZone, type NmPoint, topCell } from "@zhinu/board";
import { useEffect, useState } from "react";
import type { OverlayView } from "../api.ts";
import { boardOf, editor, loadLayout, toMm, useEditor } from "./store.ts";
import { layoutTool, registerLayoutCardRow, registerLayoutOverlay, registerLayoutTool, type ToolContext } from "./tools.ts";

const ACCENT = "#b393ff";
const CONNECT = ["thermal", "full", "none", "tht-thermal"] as const;
const CONNECT_WORDS: Record<(typeof CONNECT)[number], string> = { thermal: "Thermal", full: "Solid", none: "None", "tht-thermal": "Thermal THT" };
const ISLANDS = ["always", "never", "area"] as const;
const ISLAND_WORDS: Record<(typeof ISLANDS)[number], string> = { always: "Remove", never: "Keep", area: "Below area" };

// Module state of the tool and section (the editor store keeps the layout; this only what's being drawn / picked).
let pts: NmPoint[] = [];
let hoverPt: NmPoint | undefined;
/** The picked pour: the editor store's `zone` (e6, D0492). */
const pickedZone = () => editor.get().zone;
let newNet: string | undefined;
let lastFill: { text: string; at: number } | undefined;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());
const usePourState = () => {
  const [, set] = useState(0);
  useEffect(() => {
    const l = () => set((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
};

/** The layout's nets, most-connected first (the pour net chooser). */
function netsOf(ctx: ToolContext): string[] {
  const count = new Map<string, number>();
  const top = topCell(ctx.layout());
  for (const i of top.instances) for (const n of i.pcb?.nets ?? []) if (n) count.set(n, (count.get(n) ?? 0) + 1);
  for (const s of top.shapes) if (s.net) count.set(s.net, (count.get(s.net) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([n]) => n);
}
const defaultNet = (ctx: ToolContext) => newNet ?? (netsOf(ctx).find((n) => /^\/?(GND|VSS|0V)$/i.test(n)) ?? netsOf(ctx)[0] ?? null);

async function refill(ctx: ToolContext, zones?: number[]) {
  if (!ctx.client) return;
  editor.set({ busy: true, note: "Filling pours…" });
  try {
    const r = await ctx.client.call("layout.pour.fill", zones?.length ? { zones } : {});
    lastFill = { text: r.text, at: Date.now() };
    // A pour that couldn't be filled comes first: its copper is still the old one.
    const stayed = r.failed.map((f) => `Zone ${f.index + 1}${f.name ? ` "${f.name}"` : ""}`);
    if (stayed.length) ctx.toast(`${stayed.join(", ")} couldn't be filled and stay${stayed.length === 1 ? "s" : ""} as before: see the Pour tool`);
    editor.set({ note: stayed.length ? `Not filled: ${stayed.join(", ")}` : r.zones.length ? `Filled ${new Set(r.zones.map((z) => z.index)).size} pour${new Set(r.zones.map((z) => z.index)).size === 1 ? "" : "s"} in ${r.ms} ms` : r.text.split("\n")[0] });
    await loadLayout(ctx.client);
  } catch (e) {
    editor.set({ note: (e as Error).message });
  } finally {
    editor.set({ busy: false });
    changed();
  }
}

async function finish(ctx: ToolContext) {
  const list = pts;
  pts = [];
  hoverPt = undefined;
  const layer = ctx.active();
  if (list.length < 3) return ctx.redraw();
  if (!layer || layer.role !== "conductor") return ctx.toast("Pick a copper (conductor) layer first: + / − or click it in Layers");
  const net = defaultNet(ctx);
  const pcb = ctx.pcb();
  const zone = { net, layers: [layer.id], fills: [], outline: list, ...(pcb ? { clearance: 500_000 } : {}) } as LayoutZone;
  const n = topCell(ctx.layout()).zones?.length ?? 0;
  const text = await ctx.edit([{ op: "add_zone", zone }], "drawn in the layout view");
  ctx.redraw();
  if (text && !/propos/i.test(text)) {
    editor.set({ zone: n, selected: [], shapes: [], texts: [], vias: [], pad: undefined });
    await refill(ctx, [n]);
  }
}

registerLayoutTool({
  id: "pour", title: "Pour (copper zone)", short: "Pour", key: "pour", words: ["zone", "pour", "plane", "fill", "copper area", "ground plane", "polygon with fill rules"], strip: ["layout.idle"], label: "Pour",
  start: () => void (pts = []),
  stop: () => void ((pts = []), (hoverPt = undefined)),
  prompt: (ctx) => <PourPrompt ctx={ctx} />,
  onKey(e, ctx) {
    if (e.key === "Enter") return void finish(ctx), true;
    if (e.key === "Backspace") return (pts.pop(), ctx.redraw(), true);
    return false;
  },
  disabled: (ctx) => (ctx.active()?.role !== "conductor" ? "Pick a copper (conductor) layer first" : false),
  pointer: (ctx) => ({
    cursor: "crosshair",
    hover: (p) => ((hoverPt = ctx.snap(p)), ctx.redraw()),
    down: (p, e) => (pts.push(ctx.snap(p, e.altKey)), ctx.redraw(), true),
    dblclick: () => void finish(ctx),
  }),
  draw(g, v) {
    const s = [...pts, ...(hoverPt && pts.length ? [hoverPt] : [])].map((p) => v.project(toMm(p))).filter((p): p is { x: number; y: number } => !!p);
    if (s.length < 2) return;
    g.save();
    g.strokeStyle = ACCENT;
    g.fillStyle = ACCENT;
    g.globalAlpha = 0.18;
    g.beginPath();
    s.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
    g.closePath();
    g.fill();
    g.globalAlpha = 1;
    g.lineWidth = 1.5;
    g.setLineDash([5, 4]);
    g.stroke();
    g.restore();
  },
});

// Every pour's outline; the picked one solid (route-tool's overlay registry, D0282).
registerLayoutOverlay((g, v, ctx) => {
  {
    const db = ctx.layout();
    const zones = topCell(db).zones ?? [];
    const picked = pickedZone();
    const few = zones.filter((z) => !z.teardrop).length < 12;
    zones.forEach((z, i) => {
      if (z.teardrop || !z.outline || z.outline.length < 3) return;
      const s = z.outline.map((p) => v.project(toMm(p))).filter((p): p is { x: number; y: number } => !!p);
      if (s.length < 3) return;
      g.save();
      g.strokeStyle = z.keepout ? "#e0a030" : i === picked ? ACCENT : "#8a8f98";
      g.lineWidth = i === picked ? 2 : 1;
      g.setLineDash(i === picked ? [] : z.keepout ? [2, 3] : [6, 4]);
      g.beginPath();
      s.forEach((p, k) => (k ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
      g.closePath();
      g.stroke();
      if (i === picked || few) {
        g.font = "11px system-ui";
        g.fillStyle = g.strokeStyle;
        g.fillText(`${z.keepout ? "keep-out" : z.net ?? "no net"}${z.name ? ` · ${z.name}` : ""}`, s[0]!.x + 4, s[0]!.y + 13);
      }
      g.restore();
    });
  }
});

registerLayoutTool({ id: "refill", title: "Refill all pours", short: "Refill", key: "refill", words: ["refill", "fill zones", "pour", "zone fill", "repour", "plane"], strip: ["layout.idle"], run: (ctx) => void refill(ctx), disabled: (ctx) => ((topCell(ctx.layout()).zones ?? []).some((z) => z.outline && !z.keepout && !z.teardrop) ? false : "No pours to fill: draw one with Pour (Z)") });
registerLayoutTool({
  id: "pour-delete", title: "Delete the picked pour", words: ["remove zone", "delete pour", "delete zone"],
  disabled: () => (pickedZone() === undefined ? "Pick a pour on the board first (click inside it)" : false),
  run: (ctx) => {
    const i = pickedZone();
    if (i === undefined) return;
    editor.set({ zone: undefined });
    void ctx.edit([{ op: "remove_zone", index: i }], "deleted in the layout view").then(() => changed());
  },
});
registerLayoutTool({
  id: "pour-view", edits: false, title: "Show pours as outlines only / filled", words: ["zone outlines", "hide fill", "show fill", "pour display"],
  run: (ctx) => {
    const next = editor.get().zoneView === "outline" ? "filled" : "outline";
    editor.set({ zoneView: next, note: next === "outline" ? "Pours: outlines only" : "Pours: filled" });
    const st = editor.get();
    if (st.layout) editor.viewer().openBoard(boardOf(st.layout), { reveal: false, ...(st.designId ? { designId: st.designId } : {}), from: "layout" });
    ctx.redraw();
    changed();
  },
});

/** A setting's number input in the person's units; Enter sets it (set_zone) and refills that pour. */
function Num({ ctx, z, k, label, value, unit, step }: { ctx: ToolContext; z: number; k: string; label: string; value: number | undefined; unit: string; step: number }) {
  return (
    <label className="pour-kv">
      <span>{label}</span>
      <input key={`${z}${k}${value}`} type="number" min={0} step={step} defaultValue={value ?? ""} placeholder="default" aria-label={`${label} (${unit})`}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          const raw = (e.target as HTMLInputElement).value.trim();
          const n = raw === "" ? null : parseFloat(raw);
          if (n !== null && !Number.isFinite(n)) return;
          const per = unit === "µm" ? 1e3 : 1e6;
          const v = n === null ? null : k === "priority" ? Math.round(n) : Math.round(n * per);
          void ctx.edit([{ op: "set_zone", index: z, settings: { [k]: v } }], "changed in the layout view").then((t) => { if (t && !/propos/i.test(t)) void refill(ctx, [z]); });
        }} />
      <span className="muted">{k === "priority" ? "" : unit}</span>
    </label>
  );
}

/** A picked pour's rows in the selection card (e6, D0492): net, layer, Refill, Filled / Outlines only, fill rules. */
function PourRows({ ctx, index, readOnly }: { ctx: ToolContext; index: number; readOnly: boolean }) {
  usePourState();
  const s = useEditor();
  if (!s.layout) return null;
  const zones = topCell(s.layout).zones ?? [];
  const z = zones[index];
  if (!z) return null;
  const u = ctx.unit();
  const pcb = ctx.pcb();
  const nets = netsOf(ctx);
  const set = (settings: Record<string, unknown>) => void ctx.edit([{ op: "set_zone", index, settings }], "changed in the layout's card").then((t) => { if (t && !/propos/i.test(t)) void refill(ctx, [index]); });
  const per = u.name === "µm" ? 1e3 : 1e6;
  const show = (nm: number | undefined) => (nm === undefined ? undefined : +(nm / per).toFixed(4));
  return (
    <div className="pour-settings" aria-label={`Pour ${index + 1} fill rules`} data-zone={index + 1}>
      {!z.keepout && (
        <label className="pour-kv">
          <span>Net</span>
          <select value={z.net ?? ""} aria-label="Net" disabled={readOnly} onChange={(e) => set({ net: e.target.value || null })}>
            <option value="">(no net)</option>
            {[...new Set([...(z.net ? [z.net] : []), ...nets])].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
      )}
      <label className="pour-kv">
        <span>Layer</span>
        <select value={z.layers[0]} aria-label="Layer" disabled={readOnly} onChange={(e) => set({ layers: [e.target.value] })}>
          {s.layout.technology.layers.filter((l) => l.role === "conductor").map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </label>
      <div className="pour-view">
        {!z.keepout && <button type="button" className="mini" disabled={readOnly || s.busy || !z.outline} onClick={() => void refill(ctx, [index])} title="Fill this pour again (Shift+B refills them all)">Refill</button>}
        <span className="muted">Show</span>
        <button type="button" className={`chip${s.zoneView !== "outline" ? " on" : ""}`} aria-pressed={s.zoneView !== "outline"} onClick={() => s.zoneView === "outline" && layoutView(ctx)}>Filled</button>
        <button type="button" className={`chip${s.zoneView === "outline" ? " on" : ""}`} aria-pressed={s.zoneView === "outline"} onClick={() => s.zoneView !== "outline" && layoutView(ctx)}>Outlines only</button>
      </div>
      <details>
        <summary className="muted">Fill rules</summary>
        {!z.keepout && <fieldset disabled={readOnly} className="pour-rules">
          <Num ctx={ctx} z={index} k="priority" label="Priority" value={z.priority} unit="" step={1} />
          <Num ctx={ctx} z={index} k="clearance" label="Clearance" value={show(z.clearance)} unit={u.name} step={u.name === "mm" ? 0.05 : 0.01} />
          <Num ctx={ctx} z={index} k="minWidth" label="Min width" value={show(z.minWidth)} unit={u.name} step={u.name === "mm" ? 0.05 : 0.01} />
          {pcb && <>
            <div className="pour-kv" role="group" aria-label="Pads of the net">
              <span>Pads</span>
              <span className="pour-chips">{CONNECT.map((c) => <button key={c} type="button" className={`chip${(z.connect ?? "thermal") === c ? " on" : ""}`} aria-pressed={(z.connect ?? "thermal") === c} onClick={() => set({ connect: c })}>{CONNECT_WORDS[c]}</button>)}</span>
            </div>
            <Num ctx={ctx} z={index} k="thermalGap" label="Thermal gap" value={show(z.thermalGap)} unit={u.name} step={0.05} />
            <Num ctx={ctx} z={index} k="spokeWidth" label="Spoke width" value={show(z.spokeWidth)} unit={u.name} step={0.05} />
          </>}
          <div className="pour-kv" role="group" aria-label="Islands">
            <span>Islands</span>
            <span className="pour-chips">{ISLANDS.map((c) => <button key={c} type="button" className={`chip${(z.islands ?? "always") === c ? " on" : ""}`} aria-pressed={(z.islands ?? "always") === c} onClick={() => set({ islands: c })}>{ISLAND_WORDS[c]}</button>)}</span>
          </div>
          <p className="muted">Enter in a box sets it and refills; empty = KiCad's default{pcb ? " (clearance 0.5, min width 0.25, thermal gap and spoke 0.5 mm)" : ""}. Delete: ? → delete pour.</p>
        </fieldset>}
      </details>
      {lastFill && Date.now() - lastFill.at < 120_000 && <pre className="pour-result muted" aria-label="Last refill">{lastFill.text}</pre>}
    </div>
  );
}
const layoutView = (ctx: ToolContext) => layoutTool("pour-view")?.run?.(ctx);

registerLayoutCardRow({ id: "pour", render: (card, ctx, readOnly) => (card.kind === "pour" && card.zone !== undefined ? <PourRows key="pour" ctx={ctx} index={card.zone} readOnly={readOnly} /> : null) });

/** The Pour tool's own prompt while drawing (e6, D0492): the new pour's net (was in the Pours section). */
export function PourPrompt({ ctx }: { ctx: ToolContext }) {
  usePourState();
  const nets = netsOf(ctx);
  return (
    <div className="layout-tool-prompt" role="group" aria-label="New pour">
      <label>
        Net for this pour{" "}
        <select value={defaultNet(ctx) ?? ""} aria-label="Net for new pours" onChange={(e) => ((newNet = e.target.value || undefined), changed())}>
          {nets.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
      <span className="muted">Click the corners on the active layer; Enter closes it.</span>
    </div>
  );
}

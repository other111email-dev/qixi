/**
 * ⚙ Session panel (D0078): a live, read-only, ComfyUI-style map of how this
 * session is set up. Node boxes with typed ports, wires coloured by data
 * type, 🖥/☁ badges, status dots; each person's path highlighted (yours by
 * default); what leaves this computer on top; wires glow when something
 * passes. Own SVG, drawn with inline colours so SVG/PNG exports look the
 * same as the screen. Left-to-right columns by default (core layoutSessionMap);
 * every node can be dragged, positions kept per design in this browser, with
 * Reset layout (D0150). Wires are ComfyUI-style curves, slightly see-through,
 * that bend round boxes through the router's channels and fork at their ports
 * (D0160); where one still has to pass a box (a box dragged onto a port) it's
 * drawn over it dashed with a gap in the border. Hovering a wire names both
 * ends; hovering a wire or a node brightens its wires and fades the rest.
 *
 * Offline (no session server) the page draws the map from what it knows
 * itself, so it still shows the session.
 *
 * Shared by Zhinü and Niulang (moved to @qixi/workbench in batch 10, D0234): the app gives the session
 * client, who is looking, the theme, where dragged positions are kept, and its extras beside the map
 * (Zhinü: the design's part library stack, D0206 rule 3, D0214; Niulang: the add-ons on in the session).
 */
import { said } from "@zhinu/core/words";
import {
  type ActivityPulse, type Actor, buildSessionMap, type ChatAgentState, CLAUDE_CODE_MODES, type ClaudeCodeMode, DATA_TYPES, type DataType, describeLeaves, MAP_GEOMETRY, type MapNode, type MapPoint, type NodeStatus, pathMiddle, placeSessionMap, type SessionMap, wireSessionMap,
} from "@zhinu/core";
import { clockTime } from "../settings/clock.ts";
import { type ReactNode, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { SHOW_PERMISSION_EVENT } from "../adapters.ts";

/** What the map needs of a session client (Zhinü's session; Niulang's app is on it too). */
export interface SessionMapClient {
  call(method: "session.map", params: { watch?: boolean }): Promise<SessionMap>;
  /** Stop a running job (D0251): the Stop button on a job's box. */
  call(method: "jobs.cancel", params: { id: string }): Promise<unknown>;
  /** A chat's Claude Code mode, from the chat agent's box (Qixi Q0015). */
  call(method: "chat.agent", params: { mode?: ClaudeCodeMode; window?: string }): Promise<ChatAgentState>;
  on(event: "sessionMap", fn: (m: SessionMap) => void): () => void;
  on(event: "sessionActivity", fn: (a: { pulses: ActivityPulse[] }) => void): () => void;
}

export interface SessionMapProps {
  client: SessionMapClient | undefined;
  /** "live": read the session's map; "offline": draw it from what the page knows; anything else: waiting. */
  mode: string;
  me: Actor | undefined;
  dark: boolean;
  /** Dragged positions are kept per this key (Zhinü: the design) in this browser. */
  positionsKey: string | undefined;
  /** The app's extras beside "What leaves this computer". */
  extra?: ReactNode;
  /** Which app draws it (D0254): the offline map leaves out the other app's boxes too. */
  app?: "zhinu" | "niulang";
}

type Palette = Record<DataType, string> & { bg: string; node: string; header: string; border: string; fg: string; muted: string; dim: number; status: Record<NodeStatus, string> };

const LIGHT: Palette = {
  audio: "#8e44ad", text: "#2f7fc1", image: "#d4870f", commands: "#2e9d5b", files: "#7a7f87",
  bg: "#f5f2ff", node: "#ffffff", header: "#efe9ff", border: "#d9d0f2", fg: "#262140", muted: "#655f84", dim: 0.16,
  status: { running: "#2e9d5b", connected: "#2f7fc1", idle: "#9aa3ad", off: "#c9c4b8", error: "#d0352b", none: "#c9c4b8" },
};
const DARK: Palette = {
  audio: "#c08ae0", text: "#6fb0ea", image: "#f0b04a", commands: "#5ccf8a", files: "#a0a6ae",
  bg: "#17142a", node: "#241f3d", header: "#2e2750", border: "#463d6e", fg: "#ece8ff", muted: "#a8a1cc", dim: 0.18,
  status: { running: "#5ccf8a", connected: "#6fb0ea", idle: "#7d858f", off: "#555a62", error: "#ff6b5e", none: "#555a62" },
};

const GLOW_MS = 1400;
const EVERYONE = "";

/** The map the page can draw on its own, without a session server. */
function offlineMap(me: string | undefined, app?: "zhinu" | "niulang"): SessionMap {
  return buildSessionMap({
    at: new Date().toISOString(),
    server: { localOnly: true, running: false },
    clients: [{ connection: "this-page", actor: { kind: "human", id: me || "you" }, device: "browser" }],
    chat: { provider: "openai-compatible", model: "", anthropicHost: "api.anthropic.com", conversations: [] },
    voice: { configured: false, available: false, running: false },
    unit: {},
    board: null,
    kicadCli: { installed: false },
  }, app ? { app } : {});
}

/** Where dragged nodes are kept: per design, in this browser only (the map isn't part of the design, D0078). */
const POSITIONS = (design: string | undefined) => `zhinu.sessionMap.positions.v1:${design || "-"}`;
function loadPositions(design: string | undefined): Record<string, MapPoint> {
  try {
    const v = JSON.parse(localStorage.getItem(POSITIONS(design)) ?? "{}") as unknown;
    return v && typeof v === "object" ? (v as Record<string, MapPoint>) : {};
  } catch {
    return {};
  }
}
function savePositions(design: string | undefined, pos: Record<string, MapPoint>) {
  try {
    if (Object.keys(pos).length) localStorage.setItem(POSITIONS(design), JSON.stringify(pos));
    else localStorage.removeItem(POSITIONS(design));
  } catch {
    /* private window: positions last until the page closes */
  }
}

/** A short gap in a box's border where a wire passing over it goes in or out. */
function borderGap(p: MapPoint, b: { x: number; y: number; w: number; h: number }): string | null {
  const g = 6;
  const on = (u: number, v: number) => Math.abs(u - v) < 0.01;
  if (on(p.x, b.x) || on(p.x, b.x + b.w)) return `M ${p.x} ${p.y - g} V ${p.y + g}`;
  if (on(p.y, b.y) || on(p.y, b.y + b.h)) return `M ${p.x - g} ${p.y} H ${p.x + g}`;
  return null; // ends inside (a port the box was dragged over)
}

const badge = (n: MapNode) => (n.where === "cloud" ? "☁" : n.where === "unknown" ? "?" : "🖥");

export function SessionMapView(props: SessionMapProps) {
  const src = { client: props.client, mode: props.mode, me: props.me, designId: props.positionsKey };
  const pal = props.dark ? DARK : LIGHT;
  const [live, setLive] = useState<SessionMap | null>(null);
  const [error, setError] = useState<string>();
  const [person, setPerson] = useState<string | undefined>(undefined);
  const [selected, setSelected] = useState<string>();
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const [hover, setHover] = useState<string>();
  const [hoverNode, setHoverNode] = useState<string>();
  const design = src.designId;
  const [pos, setPos] = useState<Record<string, MapPoint>>(() => loadPositions(design));
  useEffect(() => setPos(loadPositions(design)), [design]);
  const glow = useRef(new Map<string, number>());
  const [, tick] = useState(0);
  const svg = useRef<SVGSVGElement>(null);
  const box = useRef<HTMLDivElement>(null);

  // Live: ask once and watch; the server sends the map again when it changes, and pulses as things pass.
  useEffect(() => {
    const c = src.client;
    if (src.mode !== "live" || !c) return;
    let alive = true;
    c.call("session.map", { watch: true }).then((m) => alive && setLive(m), (e: Error) => alive && setError(e.message));
    const offMap = c.on("sessionMap", (m) => setLive(m));
    const offAct = c.on("sessionActivity", ({ pulses }) => {
      const now = performance.now();
      for (const p of pulses) glow.current.set(p.edge, now);
      tick((t) => t + 1);
      fade.current();
    });
    return () => {
      alive = false;
      offMap();
      offAct();
      c.call("session.map", { watch: false }).catch(() => undefined);
    };
  }, [src.client, src.mode]);

  // Fade glows out: a timer only while something glows (batch 41 p1: it ran every 120 ms while the map was open).
  const fade = useRef<() => void>(() => undefined);
  useEffect(() => {
    let id: ReturnType<typeof setInterval> | undefined;
    const stop = () => {
      if (id !== undefined) clearInterval(id);
      id = undefined;
    };
    fade.current = () => {
      if (id !== undefined) return;
      id = setInterval(() => {
        const now = performance.now();
        let any = false;
        for (const [k, t] of glow.current) if (now - t > GLOW_MS) glow.current.delete(k);
        else any = true;
        tick((t) => t + 1);
        if (!any) stop();
      }, 120);
    };
    return stop;
  }, []);

  const map = useMemo(() => (src.mode === "live" ? live : src.mode === "offline" ? offlineMap(src.me?.id, props.app) : null), [src.mode, live, src.me?.id, props.app]);
  const layout = useMemo(() => (map ? placeSessionMap(map, pos) : null), [map, pos]);
  // Routing can take ~0.1 s when boxes sit on top of each other mid-drag: let the boxes move first.
  const routeLayout = useDeferredValue(layout);
  const routes = useMemo(() => (map && routeLayout ? wireSessionMap(map, routeLayout) : {}), [map, routeLayout]);
  // Yours by default; "everyone" when you aren't on the map (e.g. an agent's view).
  const me = src.me?.kind === "human" ? src.me.id : undefined;
  const who = person ?? (me && map?.people.includes(me) ? me : EVERYONE);

  const onPath = useMemo(() => {
    if (!map) return { edges: new Set<string>(), nodes: new Set<string>() };
    const edges = new Set(map.edges.filter((e) => who === EVERYONE || e.people.includes(who)).map((e) => e.id));
    const nodes = new Set<string>();
    for (const e of map.edges) if (edges.has(e.id)) nodes.add(e.from.node).add(e.to.node);
    if (who === EVERYONE) for (const n of map.nodes) nodes.add(n.id);
    else nodes.add("server");
    return { edges, nodes };
  }, [map, who]);

  const fit = () => {
    const el = box.current;
    if (!el || !layout) return;
    const k = Math.min(1.4, Math.max(0.2, Math.min(el.clientWidth / layout.width, el.clientHeight / layout.height)));
    setView({ k, x: (el.clientWidth - layout.width * k) / 2 - layout.minX * k, y: Math.max(0, (el.clientHeight - layout.height * k) / 2) - layout.minY * k });
  };
  // Fit when the graph's size or the panel's changes, until the person pans or zooms themselves.
  const moved = useRef(false);
  const fitRef = useRef(fit);
  fitRef.current = fit;
  const [refit, setRefit] = useState(0);
  const sizeKey = layout ? `${layout.width}x${layout.height}x${layout.minX}x${layout.minY}x${refit}` : "";
  useEffect(() => {
    if (!moved.current) fit();
  }, [sizeKey]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => !moved.current && fitRef.current());
    ro.observe(el);
    return () => ro.disconnect();
  }, [!!layout]);

  // Pan by dragging the background, zoom with the wheel (about the pointer) or by pinching;
  // drag a node to move it (a press that doesn't move is a click: it selects the node).
  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);
  const nodeDrag = useRef<{ id: string; x: number; y: number; bx: number; by: number; moved: boolean } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; cx: number; cy: number; v: { x: number; y: number; k: number } } | null>(null);
  // Pointer capture sends the click after a press to the canvas itself: remember whether that press was on a node, or panned.
  const keepSelection = useRef(false);
  const posRef = useRef(pos);
  posRef.current = pos;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      moved.current = true;
      const r = el.getBoundingClientRect();
      const px = e.clientX - r.left, py = e.clientY - r.top;
      setView((v) => {
        const k = Math.min(3, Math.max(0.15, v.k * Math.exp(-e.deltaY * 0.0015)));
        return { k, x: px - ((px - v.x) * k) / v.k, y: py - ((py - v.y) * k) / v.k };
      });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [!!layout]);

  if (!map || !layout) {
    return <div className="panel-empty">{error ? `Couldn't read the session map: ${error}` : "Reading the session…"}</div>;
  }

  const byId = new Map(map.nodes.map((n) => [n.id, n]));
  const now = performance.now();
  const sel = selected ? byId.get(selected) : undefined;
  const leaves = describeLeaves(map);

  const exportSvg = (): string => {
    const el = svg.current!;
    const clone = el.cloneNode(true) as SVGSVGElement;
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("width", String(layout.width));
    clone.setAttribute("height", String(layout.height + 60));
    clone.setAttribute("viewBox", `${layout.minX} ${layout.minY - 60} ${layout.width} ${layout.height + 60}`);
    clone.querySelectorAll(".sm-hit").forEach((h) => h.remove());
    clone.querySelector("g.zoom")?.setAttribute("transform", "");
    // The summary goes into the picture too.
    const ns = "http://www.w3.org/2000/svg";
    const head = document.createElementNS(ns, "g");
    const lines = [`Zhinü session · ${clockTime(map.at)}`, ...leaves];
    lines.forEach((l, i) => {
      const t = document.createElementNS(ns, "text");
      t.setAttribute("x", String(layout.minX + 24));
      t.setAttribute("y", String(layout.minY - 42 + i * 15));
      t.setAttribute("font-size", i ? "12" : "13");
      t.setAttribute("font-weight", i ? "400" : "600");
      t.setAttribute("fill", pal.fg);
      t.setAttribute("font-family", "system-ui, sans-serif");
      t.textContent = l;
      head.appendChild(t);
    });
    clone.insertBefore(head, clone.firstChild!.nextSibling);
    return new XMLSerializer().serializeToString(clone);
  };
  const download = (name: string, blob: Blob) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  const saveSvg = () => download(`zhinu-session-${stamp()}.svg`, new Blob([exportSvg()], { type: "image/svg+xml" }));
  const savePng = () => {
    const img = new Image();
    const url = URL.createObjectURL(new Blob([exportSvg()], { type: "image/svg+xml" }));
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement("canvas");
      canvas.width = layout.width * scale;
      canvas.height = (layout.height + 60) * scale;
      const g = canvas.getContext("2d")!;
      g.scale(scale, scale);
      g.drawImage(img, 0, 0, layout.width, layout.height + 60);
      URL.revokeObjectURL(url);
      canvas.toBlob((b) => b && download(`zhinu-session-${stamp()}.png`, b), "image/png");
    };
    img.src = url;
  };

  const hoverEdge = hover ? map.edges.find((e) => e.id === hover) : undefined;
  const hoverRoute = hoverEdge ? routes[hoverEdge.id] : undefined;
  const endName = (node: string, port: string) => {
    const n = byId.get(node);
    return `${n?.title ?? node} · ${n?.ports.find((p) => p.id === port)?.label ?? port}`;
  };
  // Hovering a wire or a node: its wires come forward and brighten, the rest fade (D0160).
  const focus = hoverEdge ? new Set([hoverEdge.id]) : hoverNode ? new Set(map.edges.filter((e) => e.from.node === hoverNode || e.to.node === hoverNode).map((e) => e.id)) : undefined;
  const edgesInOrder = focus ? [...map.edges.filter((e) => !focus.has(e.id)), ...map.edges.filter((e) => focus.has(e.id))] : map.edges;
  const hoverTip = hoverEdge && hoverRoute ? (() => {
    const m = pathMiddle(hoverRoute.samples);
    return { x: view.x + m.x * view.k, y: view.y + m.y * view.k, text: `${endName(hoverEdge.from.node, hoverEdge.from.port)} → ${endName(hoverEdge.to.node, hoverEdge.to.port)}`, more: `${hoverEdge.type}${hoverEdge.label ? `: ${hoverEdge.label}` : ""}${hoverEdge.people.length ? ` · ${hoverEdge.people.join(", ")}` : ""}${hoverEdge.off ? " · not working now" : ""}` };
  })() : undefined;

  const G = MAP_GEOMETRY;
  return (
    <div className="session-map" aria-label="Session map">
      <div className="sm-top">
        <div className="sm-leaves" aria-label="What leaves this computer">
          <b>What leaves this computer</b>
          {map.leaves.length === 0 && <div className="muted">Nobody is connected.</div>}
          {map.leaves.map((l, i) => (
            <div key={l.person} className={`sm-leave${l.person === who ? " on" : ""}${l.flows.length ? " out" : ""}`}>{l.flows.length ? "☁ " : "🖥 "}{leaves[i]}</div>
          ))}
        </div>
        {props.extra}
        <div className="sm-tools">
          <span className="muted">Path:</span>
          {map.people.map((p) => (
            <button key={p} className={`mini${who === p ? " on" : ""}`} aria-pressed={who === p} onClick={() => setPerson(p)}>{p}{p === me ? " (you)" : ""}</button>
          ))}
          <button className={`mini${who === EVERYONE ? " on" : ""}`} aria-pressed={who === EVERYONE} onClick={() => setPerson(EVERYONE)}>everyone</button>
          <span className="sm-sep" />
          <button className="mini" onClick={() => ((moved.current = false), fit())} title="Fit the map to the panel">Fit</button>
          <button
            className="mini"
            disabled={Object.keys(pos).length === 0}
            onClick={() => {
              setPos({});
              savePositions(design, {});
              moved.current = false;
              setRefit((r) => r + 1);
            }}
            title="Put every node back where the map puts it"
          >
            Reset layout
          </button>
          <button className="mini" onClick={saveSvg} title="Save the map as an SVG picture">SVG</button>
          <button className="mini" onClick={savePng} title="Save the map as a PNG picture">PNG</button>
        </div>
      </div>
      <div
        ref={box}
        className="sm-canvas"
        style={{ background: pal.bg }}
        onPointerDown={(e) => {
          if ((e.target as Element).closest(".sm-detail")) return;
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          if (pointers.current.size === 2) {
            // Two fingers: pinch to zoom (and pan with the middle), whatever the first one was doing.
            const [p, q] = [...pointers.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            pinch.current = { d: Math.hypot(p.x - q.x, p.y - q.y) || 1, cx: (p.x + q.x) / 2 - r.left, cy: (p.y + q.y) / 2 - r.top, v: view };
            drag.current = null;
            nodeDrag.current = null;
            moved.current = true;
            return;
          }
          const id = (e.target as Element).closest("[data-node]")?.getAttribute("data-node");
          const b = id ? layout.boxes[id] : undefined;
          if (id && b) nodeDrag.current = { id, x: e.clientX, y: e.clientY, bx: b.x, by: b.y, moved: false };
          else drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
        }}
        onPointerMove={(e) => {
          if (!pointers.current.has(e.pointerId)) return;
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          const pz = pinch.current;
          if (pz && pointers.current.size >= 2) {
            const [p, q] = [...pointers.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            const cx = (p.x + q.x) / 2 - r.left, cy = (p.y + q.y) / 2 - r.top;
            const k = Math.min(3, Math.max(0.15, (pz.v.k * Math.hypot(p.x - q.x, p.y - q.y)) / pz.d));
            setView({ k, x: cx - ((pz.cx - pz.v.x) * k) / pz.v.k, y: cy - ((pz.cy - pz.v.y) * k) / pz.v.k });
            return;
          }
          const nd = nodeDrag.current;
          if (nd) {
            if (!nd.moved && Math.hypot(e.clientX - nd.x, e.clientY - nd.y) < 4) return;
            nd.moved = true;
            moved.current = true;
            const at = { x: Math.round(nd.bx + (e.clientX - nd.x) / view.k), y: Math.round(nd.by + (e.clientY - nd.y) / view.k) };
            setPos((p) => ({ ...p, [nd.id]: at }));
            return;
          }
          const d = drag.current;
          if (d) {
            if (Math.hypot(e.clientX - d.x, e.clientY - d.y) >= 3) moved.current = true;
            setView((v) => ({ ...v, x: d.vx + e.clientX - d.x, y: d.vy + e.clientY - d.y }));
          }
        }}
        onPointerUp={(e) => {
          pointers.current.delete(e.pointerId);
          if (pointers.current.size < 2) pinch.current = null;
          const nd = nodeDrag.current;
          keepSelection.current = !!nd || moved.current && !!drag.current && (Math.abs(view.x - drag.current.vx) > 2 || Math.abs(view.y - drag.current.vy) > 2);
          if (nd) {
            if (nd.moved) savePositions(design, posRef.current);
            else setSelected(nd.id);
          }
          nodeDrag.current = null;
          drag.current = null;
        }}
        onPointerCancel={(e) => {
          pointers.current.delete(e.pointerId);
          pinch.current = null;
          if (nodeDrag.current?.moved) savePositions(design, posRef.current);
          nodeDrag.current = null;
          drag.current = null;
        }}
        onClick={(e) => {
          const t = e.target as Element;
          if (keepSelection.current) {
            keepSelection.current = false;
            return;
          }
          if (!t.closest("[data-node]") && !t.closest("[data-edge]") && !t.closest(".sm-detail")) {
            setSelected(undefined);
            setHover(undefined);
          }
        }}
      >
        <svg ref={svg} width="100%" height="100%" role="img" aria-label="Session map graph" style={{ display: "block" }}>
          <rect x={-100000} y={-100000} width={200000} height={200000} fill={pal.bg} />
          <g className="zoom" transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            {edgesInOrder.map((e) => {
              const r = routes[e.id];
              if (!r) return null;
              const on = onPath.edges.has(e.id);
              const focused = focus?.has(e.id);
              const t = glow.current.get(e.id);
              const lit = t !== undefined && now - t < GLOW_MS;
              const fade = lit ? 1 - (now - t!) / GLOW_MS : 0;
              const d = r.d;
              // 85 % so crossings read (D0160); a focused wire full and thicker, the others faded.
              const opacity = focus ? (focused ? 1 : 0.12) : on ? 1 : pal.dim;
              return (
                <g key={e.id} data-edge={e.id} data-type={e.type} data-on={on ? "1" : "0"} data-focus={focus ? (focused ? "1" : "0") : undefined} data-crossings={r.crossings.length} data-waypoints={r.anchors.length - 2} opacity={opacity}>
                  {lit && <path d={d} fill="none" stroke={pal[e.type]} strokeWidth={9} strokeOpacity={0.35 * fade} strokeLinecap="round" />}
                  <path d={d} fill="none" stroke={pal[e.type]} strokeWidth={focused ? 3.2 : on ? 2.6 : 1.6} strokeDasharray={e.off ? "5 5" : undefined} strokeOpacity={e.off ? 0.6 : focused ? 1 : 0.85} strokeLinecap="round" />
                  <path
                    className="sm-hit"
                    d={d}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={12}
                    style={{ pointerEvents: "stroke", cursor: "help" }}
                    onPointerEnter={(ev) => ev.pointerType === "mouse" && setHover(e.id)}
                    onPointerLeave={(ev) => ev.pointerType === "mouse" && setHover((h) => (h === e.id ? undefined : h))}
                    onClick={() => setHover(e.id)}
                  />
                </g>
              );
            })}
            {map.nodes.map((n) => {
              const r = layout.boxes[n.id]!;
              const on = onPath.nodes.has(n.id);
              const isSel = n.id === selected;
              const ins = n.ports.filter((p) => p.dir === "in"), outs = n.ports.filter((p) => p.dir === "out");
              const top = G.header + n.lines.length * G.line + G.portRow / 2;
              return (
                <g
                  key={n.id}
                  data-node={n.id}
                  data-where={n.where ?? ""}
                  data-status={n.status}
                  transform={`translate(${r.x} ${r.y})`}
                  style={{ cursor: "move" }}
                  onPointerEnter={(ev) => ev.pointerType === "mouse" && setHoverNode(n.id)}
                  onPointerLeave={(ev) => ev.pointerType === "mouse" && !nodeDrag.current?.moved && setHoverNode((h) => (h === n.id ? undefined : h))}
                >
                  {/* Opaque even when dimmed, so no wire shows through a box (D0150). */}
                  <rect width={r.w} height={r.h} rx={8} fill={pal.bg} />
                  <g opacity={on ? 1 : 0.35}>
                  <rect width={r.w} height={r.h} rx={8} fill={pal.node} stroke={isSel ? pal[n.ports[0]?.type ?? "text"] : pal.border} strokeWidth={isSel ? 2.5 : 1} />
                  <path d={`M 0 8 a 8 8 0 0 1 8 -8 h ${r.w - 16} a 8 8 0 0 1 8 8 v 30 h ${-r.w} z`} fill={pal.header} />
                  <circle cx={12} cy={13} r={4.5} fill={pal.status[n.status]}><title>{n.status}{n.statusText ? `: ${n.statusText}` : ""}</title></circle>
                  <text x={22} y={17} fontSize={12.5} fontWeight={600} fill={pal.fg} fontFamily="system-ui, sans-serif">{clip(n.title, 22)}</text>
                  <text x={r.w - 8} y={17} fontSize={12} textAnchor="end" fontFamily="system-ui, sans-serif">{badge(n)}</text>
                  {n.subtitle && <text x={10} y={32} fontSize={10.5} fill={pal.muted} fontFamily="system-ui, sans-serif">{clip(n.subtitle, 32)}</text>}
                  {n.lines.map((l, i) => (
                    <text key={i} x={10} y={G.header + 11 + i * G.line} fontSize={10.5} fill={pal.fg} fontFamily="system-ui, sans-serif">{clip(l, 32)}</text>
                  ))}
                  {ins.map((p, i) => (
                    <g key={`i${p.id}`}>
                      <circle cx={0} cy={top + i * G.portRow} r={4.5} fill={pal[p.type]} stroke={pal.node} strokeWidth={1.5} />
                      <text x={9} y={top + i * G.portRow + 3.5} fontSize={10} fill={pal.muted} fontFamily="system-ui, sans-serif">{p.label}</text>
                    </g>
                  ))}
                  {outs.map((p, i) => (
                    <g key={`o${p.id}`}>
                      <circle cx={r.w} cy={top + i * G.portRow} r={4.5} fill={pal[p.type]} stroke={pal.node} strokeWidth={1.5} />
                      <text x={r.w - 9} y={top + i * G.portRow + 3.5} fontSize={10} fill={pal.muted} textAnchor="end" fontFamily="system-ui, sans-serif">{p.label}</text>
                    </g>
                  ))}
                  </g>
                  <title>{[n.title, n.subtitle, ...n.lines, n.statusText].filter(Boolean).join("\n")}</title>
                </g>
              );
            })}
            {/* Over the boxes: the parts of wires that pass a box, dashed and dimmed, with a gap in the border where they go in and out. */}
            {map.edges.map((e) =>
              (routes[e.id]?.crossings ?? []).map((c, i) => {
                const b = layout.boxes[c.node]!;
                const on = onPath.edges.has(e.id);
                return (
                  <g key={`${e.id}#${i}`} className="sm-crossing" data-crossing={e.id} data-over={c.node} pointerEvents="none">
                    {[c.a, c.b].map((p, k) => {
                      const gd = borderGap(p, b);
                      return gd ? <path key={k} d={gd} stroke={pal.node} strokeWidth={3} /> : null;
                    })}
                    <path d={`M ${c.a.x} ${c.a.y} L ${c.b.x} ${c.b.y}`} stroke={pal[e.type]} strokeWidth={1.6} strokeDasharray="3 4" opacity={(on ? 1 : pal.dim) * 0.6} />
                  </g>
                );
              }),
            )}
            {hoverEdge && hoverRoute && (
              <g className="sm-hover" data-hover={hoverEdge.id} pointerEvents="none">
                <path d={hoverRoute.d} fill="none" stroke={pal[hoverEdge.type]} strokeWidth={8} strokeOpacity={0.25} strokeLinecap="round" />
                <path d={hoverRoute.d} fill="none" stroke={pal[hoverEdge.type]} strokeWidth={3} strokeLinecap="round" />
                {[hoverRoute.samples[0]!, hoverRoute.samples[hoverRoute.samples.length - 1]!].map((p, k) => (
                  <circle key={k} cx={p.x} cy={p.y} r={6.5} fill={pal[hoverEdge.type]} stroke={pal.node} strokeWidth={2} />
                ))}
              </g>
            )}
          </g>
        </svg>
        {hoverTip && (
          <div className="sm-edge-tip" role="status" aria-label="Wire" style={{ left: hoverTip.x, top: hoverTip.y }}>
            <b>{hoverTip.text}</b>
            <span className="muted">{hoverTip.more}</span>
          </div>
        )}
        <div className="sm-legend" aria-label="Legend">
          {DATA_TYPES.map((t) => (
            <span key={t}><i style={{ background: pal[t] }} />{t}</span>
          ))}
          <span>🖥 local</span>
          <span>☁ cloud</span>
          <span><i className="dash" style={{ borderColor: pal.muted }} />off</span>
          <span><i className="dot" style={{ borderColor: pal.muted }} />passes over a box</span>
          {(["running", "connected", "idle", "error"] as const).map((s) => (
            <span key={s}><b style={{ background: pal.status[s] }} />{s}</span>
          ))}
        </div>
        {sel && (
          <div className="sm-detail" aria-label="Node details">
            <b>{badge(sel)} {sel.title}</b>
            {sel.subtitle && <div className="muted">{sel.subtitle}</div>}
            <div>Status: {sel.status}{sel.statusText ? ` · ${sel.statusText}` : ""}</div>
            {sel.id.startsWith("job:") && sel.status === "running" && props.client && (
              <button className="mini" title="Stop this job; whoever started it gets an error saying you stopped it" onClick={() => props.client!.call("jobs.cancel", { id: sel.id.slice("job:".length) }).catch((e: Error) => setError(e.message))}>■ Stop</button>
            )}
            {sel.chats?.map((c) => (
              <div key={c.window} className="sm-chat" aria-label={`Chat of ${c.person}`}>
                {c.person} · {c.provider}
                {c.mode && props.client && (
                  <>
                    {" · "}
                    <select
                      value={c.mode}
                      aria-label={`Claude Code mode, ${c.person}'s chat`}
                      title="Claude Code's mode for this chat (new chats start in Settings → Agents' mode)"
                      onChange={(e) => props.client!.call("chat.agent", { mode: e.target.value as ClaudeCodeMode, window: c.window }).catch((er: Error) => setError(er.message))}
                    >
                      {CLAUDE_CODE_MODES.map((m) => <option key={m.value} value={m.value}>{said(m.label).toLowerCase()}</option>)}
                    </select>
                  </>
                )}
                {c.waiting > 0 && (
                  <>
                    {" · "}
                    <button
                      className="mini"
                      title="Show the card in the chat"
                      onClick={() => {
                        window.dispatchEvent(new CustomEvent("zhinu-panel", { detail: "chat" }));
                        window.dispatchEvent(new CustomEvent(SHOW_PERMISSION_EVENT, { detail: { id: c.first } }));
                      }}
                    >
                      {c.waiting} waiting
                    </button>
                  </>
                )}
              </div>
            ))}
            {sel.person && <div>Person: {sel.person}{sel.role ? ` (${sel.role})` : ""}</div>}
            {sel.host && <div>Sends to: {sel.host}</div>}
            {sel.vision && <div>Sees images: {sel.vision}</div>}
            {sel.stats && <div>Calls: {sel.stats.calls} · errors {sel.stats.errors}{sel.stats.avgLatencyMs !== undefined ? ` · avg ${(sel.stats.avgLatencyMs / 1000).toFixed(1)} s` : ""}{sel.where === "cloud" && sel.stats.tokens ? ` · ${sel.stats.tokens.input} in / ${sel.stats.tokens.output} out tokens` : ""}</div>}
            {sel.stats?.lastError && <div className="muted">Last error: {sel.stats.lastError}</div>}
            {sel.settings.length > 0 && (
              <table>
                <tbody>
                  {sel.settings.map((s) => (
                    <tr key={s.key}><td>{s.label}</td><td>{s.value === null ? "—" : String(s.value)}</td><td className="muted">{s.source}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
            {!sel.chats?.length && <div className="muted">Read-only for now; rewiring to change settings comes later.</div>}
          </div>
        )}
      </div>
    </div>
  );
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

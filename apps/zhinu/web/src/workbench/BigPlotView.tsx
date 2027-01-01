/**
 * A Plot window over a file too big to send whole (D0464; Ben: "don't want it
 * crashing"). The server keeps the file
 * and its min / max summaries (packages/server/src/plot-big.ts); this view asks
 * for what it shows: at most one min / max pair per pixel column per trace, or,
 * zoomed in far enough, the real samples (drawn as dots). So pan and zoom cost
 * pixels × traces, not samples. Drawing is on a canvas; a slow answer is
 * dropped when a newer view was asked for; closing never waits (the server
 * stops building at its next chunk).
 *
 * Gestures as in the Plot tab (D0464): the wheel zooms both axes, Shift+wheel
 * X only, Ctrl+wheel Y only; right-drag pans, a drag draws the zoom box
 * (D0531); Fit (Home) shows it all, rounded out to ticks. Ticks are round exact values (plot-ticks.ts).
 */
import { touchMove } from "./plot-touch.ts";
import { type BigPlotInfo, type BigPlotSlice, fitRange, fitValues, niceTicks, panRange, type SessionClient, siFormat, type TickNotation, zoomRange } from "@zhinu/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const COLOURS = ["#0072B2", "#E69F00", "#009E73", "#CC79A7", "#56B4E9", "#D55E00", "#F0E442", "#999999"];
type Range = { min: number; max: number };
const MB = 1024 * 1024;
const pendingClose = new Map<string, ReturnType<typeof setTimeout>>();

export function BigPlotView({ info: first, client, title, dark }: { info: BigPlotInfo; client: SessionClient; title?: string; dark: boolean }) {
  const [info, setInfo] = useState(first);
  const [shown, setShown] = useState<string[]>(() => first.traces.slice(0, 8).map((t) => t.name));
  const [notation, setNotation] = useState<TickNotation>("si");
  const [x, setX] = useState<Range>();
  const [y, setY] = useState<Range>();
  const [slice, setSlice] = useState<BigPlotSlice>();
  const [ms, setMs] = useState<number>();
  const [error, setError] = useState<string>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 400 });
  const closed = useRef(false);

  // Progress from the server; close (or cancel) when the window goes, without waiting.
  useEffect(() => {
    // React's development double mount unmounts and mounts again at once: a close is held back a moment and dropped then.
    clearTimeout(pendingClose.get(first.id));
    pendingClose.delete(first.id);
    closed.current = false;
    const off = client.on("plotBig", (e) => e.id === first.id && setInfo(e));
    // The build may have finished before the listener was there.
    client.call("plot.big.info", { id: first.id }).then(setInfo, () => undefined);
    return () => {
      off();
      closed.current = true;
      pendingClose.set(first.id, setTimeout(() => {
        pendingClose.delete(first.id);
        void client.call("plot.big.close", { id: first.id }).catch(() => undefined);
      }, 30));
    };
  }, [client, first.id]);

  const colourOf = useCallback((n: string) => COLOURS[Math.max(0, info.traces.findIndex((t) => t.name === n)) % COLOURS.length]!, [info.traces]);
  const fitY = useCallback((names: string[]): Range => {
    const ts = info.traces.filter((t) => names.includes(t.name) && Number.isFinite(t.min));
    if (!ts.length) return { min: -1, max: 1 };
    return fitValues(Math.min(...ts.map((t) => t.min)), Math.max(...ts.map((t) => t.max)), 6);
  }, [info.traces]);
  const fit = useCallback(() => {
    if (!info.ready) return;
    setX(fitRange(info.x.min, info.x.max, 8));
    setY(fitY(shown));
  }, [info, shown, fitY]);
  useEffect(() => {
    if (info.ready && !x) fit();
  }, [info.ready, x, fit]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: Math.max(200, el.clientWidth), h: Math.max(160, el.clientHeight) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Plot area inside the canvas (css px): room for the y ticks on the left and x ticks below.
  const area = useMemo(() => ({ l: 72, t: 8, w: Math.max(50, size.w - 84), h: Math.max(50, size.h - 36) }), [size]);

  // Ask for what's in view; a newer ask wins over a slower older answer.
  const seq = useRef(0);
  useEffect(() => {
    if (!info.ready || !x || !shown.length) return;
    const n = ++seq.current;
    const t0 = performance.now();
    const timer = setTimeout(() => {
      client.call("plot.big.view", { id: info.id, x0: x.min, x1: x.max, columns: Math.round(area.w), traces: shown }).then(
        (r) => {
          if (n !== seq.current || closed.current) return;
          setSlice(r);
          setMs(Math.round(performance.now() - t0));
          setError(undefined);
        },
        (e: Error) => n === seq.current && setError(e.message),
      );
    }, 16);
    return () => clearTimeout(timer);
  }, [client, info.id, info.ready, x, shown, area.w]);

  // Draw.
  useEffect(() => {
    const c = canvas.current;
    if (!c || !x || !y) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = size.w * dpr;
    c.height = size.h * dpr;
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);
    const fg = dark ? "#c8c4d8" : "#3a3550";
    const grid = dark ? "#ffffff1a" : "#0000001a";
    const px = (v: number) => area.l + ((v - x.min) / (x.max - x.min)) * area.w;
    const py = (v: number) => area.t + area.h - ((v - y.min) / (y.max - y.min)) * area.h;
    ctx.font = "11px sans-serif";
    ctx.fillStyle = fg;
    ctx.strokeStyle = grid;
    ctx.lineWidth = 1;
    const xt = niceTicks(x.min, x.max, { target: Math.max(2, Math.round(area.w / 100)), notation, unit: info.x.unit ?? "" }).ticks;
    const unitY = info.traces.find((t) => t.name === shown[0])?.unit ?? "";
    const yt = niceTicks(y.min, y.max, { target: Math.max(2, Math.round(area.h / 45)), notation, unit: unitY }).ticks;
    ctx.textAlign = "center";
    for (const t of xt) {
      const X = Math.round(px(t.value)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(X, area.t);
      ctx.lineTo(X, area.t + area.h);
      ctx.stroke();
      ctx.fillText(t.label, X, area.t + area.h + 14);
    }
    ctx.textAlign = "right";
    for (const t of yt) {
      const Y = Math.round(py(t.value)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(area.l, Y);
      ctx.lineTo(area.l + area.w, Y);
      ctx.stroke();
      ctx.fillText(t.label, area.l - 6, Y + 4);
    }
    if (!slice) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(area.l, area.t, area.w, area.h);
    ctx.clip();
    for (const n of shown) {
      ctx.fillStyle = ctx.strokeStyle = colourOf(n);
      if (slice.mode === "samples") {
        // The real samples: dots (D0464).
        const ys = slice.ys[n] ?? [];
        for (let i = 0; i < slice.x.length; i++) {
          const v = ys[i]!;
          if (!Number.isFinite(v)) continue;
          ctx.beginPath();
          ctx.arc(px(slice.x[i]!), py(v), 2, 0, 2 * Math.PI);
          ctx.fill();
        }
      } else {
        // One min / max bar per pixel column: every extreme shows, however many samples it stands for.
        const mn = slice.mins[n] ?? [], mx = slice.maxs[n] ?? [];
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let i = 0; i < slice.x.length; i++) {
          if (!Number.isFinite(mn[i]!)) continue;
          const X = Math.round(px(slice.x[i]!)) + 0.5;
          ctx.moveTo(X, py(mx[i]!) - 0.5);
          ctx.lineTo(X, py(mn[i]!) + 0.5);
        }
        ctx.stroke();
      }
    }
    ctx.restore();
  }, [slice, x, y, size, area, shown, notation, dark, info, colourOf]);

  // Wheel: both axes; Shift X only; Ctrl Y only (D0464).
  const onWheel = useCallback(
    (e: WheelEvent) => {
      if (!x || !y) return;
      e.preventDefault();
      const r = canvas.current!.getBoundingClientRect();
      const f = e.deltaY > 0 ? 1.25 : 0.8;
      const ax = x.min + ((e.clientX - r.left - area.l) / area.w) * (x.max - x.min);
      const ay = y.min + (1 - (e.clientY - r.top - area.t) / area.h) * (y.max - y.min);
      const onlyX = e.shiftKey, onlyY = e.ctrlKey || e.metaKey;
      if (!onlyY) setX(zoomRange(x, ax, f));
      if (!onlyX) setY(zoomRange(y, ay, f));
    },
    [x, y, area],
  );
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    c.addEventListener("wheel", onWheel, { passive: false });
    return () => c.removeEventListener("wheel", onWheel);
  }, [onWheel]);
  // Right- or middle-drag pans, a drag draws the zoom box (D0531); a touch has no right button, so a finger pans.
  const drag = useRef<{ cx: number; cy: number; x: Range; y: Range; pan: boolean }>(undefined);
  const [zoomBox, setZoomBox] = useState<{ left: number; top: number; width: number; height: number }>();
  /** The box from where the drag began, in the canvas' own pixels; flat one way, it zooms the other only. */
  const boxAt = (e: React.PointerEvent) => {
    const d = drag.current!, r = canvas.current!.getBoundingClientRect();
    const inX = (v: number) => Math.max(area.l, Math.min(area.l + area.w, v - r.left)), inY = (v: number) => Math.max(area.t, Math.min(area.t + area.h, v - r.top));
    const [l, right, t, b] = [Math.min(inX(d.cx), inX(e.clientX)), Math.max(inX(d.cx), inX(e.clientX)), Math.min(inY(d.cy), inY(e.clientY)), Math.max(inY(d.cy), inY(e.clientY))];
    return { left: l, top: t, width: right - l, height: b - t };
  };
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current;
    if (d && !d.pan) {
      const b = boxAt(e);
      if (b.width >= 8) setX({ min: d.x.min + ((b.left - area.l) / area.w) * (d.x.max - d.x.min), max: d.x.min + ((b.left + b.width - area.l) / area.w) * (d.x.max - d.x.min) });
      if (b.height >= 8) setY({ min: d.y.max - ((b.top + b.height - area.t) / area.h) * (d.y.max - d.y.min), max: d.y.max - ((b.top - area.t) / area.h) * (d.y.max - d.y.min) });
    }
    drag.current = undefined;
    setZoomBox(undefined);
  };
  // Fingers: one moves it, two zoom it.
  const fingers = useRef<Map<number, { x: number; y: number }>>(new Map()), held = useRef<{ from: { x: number; y: number }[]; x: Range; y: Range } | undefined>(undefined);
  const hold = () => void (held.current = fingers.current.size && x && y ? { from: [...fingers.current.values()], x, y } : undefined);
  const finger = (e: React.PointerEvent) => { const b = canvas.current!.getBoundingClientRect(); fingers.current.set(e.pointerId, { x: e.clientX - b.left, y: e.clientY - b.top }); };
  const lift = (e: React.PointerEvent) => void (fingers.current.delete(e.pointerId) && hold());
  const onDown = (e: React.PointerEvent) => {
    if (e.pointerType === "touch" && x && y && fingers.current.size < 2) {
      (e.target as Element).setPointerCapture?.(e.pointerId);
      return finger(e), hold();
    }
    if (e.pointerType === "touch" || !x || !y || drag.current) return;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    drag.current = { cx: e.clientX, cy: e.clientY, x, y, pan: e.button !== 0 };
  };
  const onMove = (e: React.PointerEvent) => {
    const h = held.current;
    if (h && fingers.current.has(e.pointerId)) {
      finger(e);
      const { f, at, by } = touchMove(h.from, [...fingers.current.values()]);
      const rx = zoomRange(h.x, h.x.min + ((at.x - area.l) / area.w) * (h.x.max - h.x.min), f.x), ry = zoomRange(h.y, h.y.max - ((at.y - area.t) / area.h) * (h.y.max - h.y.min), f.y);
      setX(panRange(rx, -by.x / area.w));
      return setY(panRange(ry, by.y / area.h));
    }
    const d = drag.current;
    if (!d) return;
    if (!d.pan) return setZoomBox(Math.hypot(e.clientX - d.cx, e.clientY - d.cy) < 4 ? undefined : boxAt(e));
    const dx = ((e.clientX - d.cx) / area.w) * (d.x.max - d.x.min);
    const dy = ((e.clientY - d.cy) / area.h) * (d.y.max - d.y.min);
    setX({ min: d.x.min - dx, max: d.x.max - dx });
    setY({ min: d.y.min + dy, max: d.y.max + dy });
  };
  const toggle = (n: string) => setShown((s) => (s.includes(n) ? s.filter((x) => x !== n) : [...s, n]));

  const loading = !info.ready && !info.error;
  return (
    <div className="wb plot-panel plot-big" aria-label={`Big plot ${title ?? info.title}`} data-ready={info.ready ? "1" : "0"} data-mode={slice?.mode ?? ""} data-view-ms={ms ?? ""} data-columns={slice?.x.length ?? 0} data-x={x ? `${x.min} ${x.max}` : ""} tabIndex={0} onKeyDown={(e) => e.key === "Home" && fit()}>
      <div className="wb-bar plot-bar">
        <strong>{title ?? info.title}</strong>
        <span className="muted">{info.points.toLocaleString()} points × {info.traces.length} traces, read from the file on the server</span>
        <button className="mini" onClick={fit} disabled={!info.ready} title="Show it all, rounded out to ticks (Home)">Fit</button>
        <span className="plot-seg" role="group" aria-label="Tick labels">
          <button className={`chip${notation === "si" ? " on" : ""}`} aria-pressed={notation === "si"} onClick={() => setNotation("si")}>SI</button>
          <button className={`chip${notation === "sci" ? " on" : ""}`} aria-pressed={notation === "sci"} onClick={() => setNotation("sci")}>×10ⁿ</button>
        </span>
        <span className="muted" title="Memory the summaries take on the server, and this window's budget">{Math.ceil(info.bytes / MB)} MB of {Math.round(info.budget / MB)} MB</span>
        {slice && <span className="muted">{slice.mode === "samples" ? `${slice.points} samples (dots)` : `${slice.points.toLocaleString()} samples as ${slice.x.length} columns`}</span>}
      </div>
      <div className="wb-body plot-main">
        <div className="plot-box plot-big-canvas" ref={box}>
          {loading && (
            <div className="wb-message" role="status">
              Reading {info.source}: {Math.round(info.progress * 100)} %{" "}
              <button className="mini" onClick={() => void client.call("plot.big.close", { id: info.id }).then(() => setInfo({ ...info, error: "Cancelled" }))}>Cancel</button>
            </div>
          )}
          {(info.error || error) && <div className="wb-message error" role="alert">{info.error ?? error}</div>}
          <canvas ref={canvas} style={{ width: size.w, height: size.h, touchAction: "none" }} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={(e) => (lift(e), onUp(e))} onPointerCancel={(e) => (lift(e), drag.current = undefined, setZoomBox(undefined))} onContextMenu={(e) => e.preventDefault()} aria-label="Plot" />
          {zoomBox && <div className="plot-boxzoom" style={{ display: "block", ...zoomBox }} />}
        </div>
        <aside className="plot-side-legend" aria-label="Legend">
          <table>
            <tbody>
              {info.traces.map((t) => {
                const on = shown.includes(t.name);
                return (
                  <tr key={t.name} className={on ? "" : "hidden"}>
                    <td><button className={`chip plot-eye${on ? " on" : ""}`} aria-pressed={on} aria-label={`Show ${t.name}`} onClick={() => toggle(t.name)}>{on ? "👁" : "–"}</button></td>
                    <td title="samples: drawn as dots when zoomed in, a min / max bar per pixel column when not"><i className="plot-key samples" style={{ color: colourOf(t.name) }} />{t.name}</td>
                    <td className="num muted">{Number.isFinite(t.min) ? `${siFormat(t.min)}…${siFormat(t.max)}${t.unit ?? ""}` : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </aside>
      </div>
    </div>
  );
}

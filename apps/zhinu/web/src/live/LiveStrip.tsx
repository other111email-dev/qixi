/**
 * One signal of the live run (D0530), drawn as the Plot draws (its ticks, colours and grid) on a canvas, since the data
 * changes many times a second. Quick values are a thin grey line under a SPICE curve, and never drawn as one.
 */
import { niceTicks } from "@zhinu/core";
import type { LiveDetail, LiveTrace } from "@zhinu/core";
import { useEffect, useRef, useState } from "react";
import { type Range, shapeOf, yRange } from "./live-view.ts";

const L = 58, R = 10, TOP = 6;
export interface StripData {
  quick?: LiveTrace | undefined;
  spice: { from: number; to: number; x: number[]; y: number[] }[];
}

export function LiveStrip(p: { label: string; colour: string; data: StripData; /** Left out: V. */ unit?: LiveTrace["unit"] | undefined; x: Range; t: number; details: LiveDetail[]; dark: boolean; last: boolean; onSeek(t: number): void; onZoom(at: number, f: number): void; onPan(from: Range, dt: number): void; /** The zoom box (D0531): this stretch of time. */ onBox(x: Range): void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 400, h: 130 });
  const now = useRef(p);
  now.current = p;
  useEffect(() => {
    const el = box.current!;
    const see = new ResizeObserver(() => setSize({ w: Math.max(120, el.clientWidth), h: Math.max(44, el.clientHeight) }));
    see.observe(el);
    return () => see.disconnect();
  }, []);
  const bottom = p.last ? 20 : 6;
  const w = size.w - L - R, h = size.h - TOP - bottom;
  const timeAt = (clientX: number) => {
    const { x } = now.current;
    return x.min + ((clientX - canvas.current!.getBoundingClientRect().left - L) / w) * (x.max - x.min);
  };

  useEffect(() => {
    const c = canvas.current!;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(size.w * dpr);
    c.height = Math.round(size.h * dpr);
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size.w, size.h);
    const css = getComputedStyle(c);
    const fg = css.getPropertyValue("--fg"), muted = css.getPropertyValue("--muted"), accent = css.getPropertyValue("--accent");
    const grid = p.dark ? "#ffffff1a" : "#0000001a";
    const { x, data } = p;
    const q = data.quick;
    const average = !!q && shapeOf(q) === "average";
    const inView: number[] = [];
    const see = (xs: number[], ys: number[]) => xs.forEach((t, i) => t >= x.min && t <= x.max && inView.push(ys[i]!));
    for (const s of data.spice) see(s.x, s.y);
    // Zoomed into a stretch, its curves set the scale; the quick line is there to compare.
    if (q && !data.spice.some((s) => s.from <= x.min && s.to >= x.max)) see(q.t, q.y);
    const y = yRange(inView, p.unit !== "°C"); // 0 °C is no zero to show
    const X = (t: number) => L + ((t - x.min) / (x.max - x.min)) * w;
    const Y = (v: number) => TOP + ((y.max - v) / (y.max - y.min)) * h;
    g.font = "11px system-ui, sans-serif";
    g.lineWidth = 1;
    g.fillStyle = muted;
    g.textBaseline = "middle";
    g.textAlign = "right";
    for (const k of niceTicks(y.min, y.max, { target: Math.max(2, Math.round(h / 36)), unit: p.unit === "deg" ? "°" : p.unit === "N·mm" ? " N·mm" : (p.unit ?? "V") }).ticks) {
      const at = Math.round(Y(k.value)) + 0.5;
      g.strokeStyle = grid;
      g.beginPath();
      g.moveTo(L, at);
      g.lineTo(L + w, at);
      g.stroke();
      g.fillText(k.label, L - 6, at);
    }
    g.textAlign = "center";
    for (const k of niceTicks(x.min, x.max, { target: Math.max(2, Math.round(w / 90)), unit: "s" }).ticks) {
      const at = Math.round(X(k.value)) + 0.5;
      g.strokeStyle = grid;
      g.beginPath();
      g.moveTo(at, TOP);
      g.lineTo(at, TOP + h);
      g.stroke();
      if (p.last) g.fillText(k.label, Math.min(size.w - 22, at), TOP + h + 13);
    }
    g.save();
    g.beginPath();
    g.rect(L, TOP, w, h);
    g.clip();
    for (const d of p.details) {
      if (d.state === "failed") continue;
      g.fillStyle = accent;
      g.globalAlpha = d.state === "done" ? 0.14 : 0.07;
      g.fillRect(X(d.from), TOP, Math.max(3, X(d.to) - X(d.from)), h);
      g.globalAlpha = 1;
    }
    const line = (xs: number[], ys: ArrayLike<number>) => {
      g.beginPath();
      for (let i = 0; i < xs.length; i++) i ? g.lineTo(X(xs[i]!), Y(ys[i]!)) : g.moveTo(X(xs[i]!), Y(ys[i]!));
      g.stroke();
    };
    if (q) {
      const over = data.spice.length > 0;
      if (average) {
        // The band it switches in, faint, and its average over it.
        g.strokeStyle = p.colour;
        g.globalAlpha = 0.14;
        line(q.t, q.y);
        g.globalAlpha = 1;
      }
      g.strokeStyle = p.colour;
      g.lineWidth = 2;
      line(q.t, average ? q.mean! : q.y);
      if (over) {
        // Inside a stretch run again in SPICE the quick line steps back: grey and dashed.
        for (const s of data.spice) {
          g.save();
          g.beginPath();
          g.rect(X(s.from), TOP, X(s.to) - X(s.from), h);
          g.clip();
          g.clearRect(X(s.from), TOP, X(s.to) - X(s.from), h);
          g.fillStyle = accent;
          g.globalAlpha = 0.14;
          g.fillRect(X(s.from), TOP, X(s.to) - X(s.from), h);
          g.globalAlpha = 1;
          g.strokeStyle = muted;
          g.lineWidth = 1;
          g.setLineDash([4, 4]);
          line(q.t, average ? q.mean! : q.y);
          g.setLineDash([]);
          g.strokeStyle = p.colour;
          g.lineWidth = 1.5;
          line(s.x, s.y);
          g.restore();
        }
      }
    }
    if (p.t >= x.min && p.t <= x.max) {
      g.strokeStyle = fg;
      g.lineWidth = 1;
      g.setLineDash([4, 3]);
      g.beginPath();
      g.moveTo(X(p.t), TOP);
      g.lineTo(X(p.t), TOP + h);
      g.stroke();
    }
    g.restore();
  }, [p.data, p.x, p.t, p.details, p.colour, p.dark, p.last, size, w, h]);

  useEffect(() => {
    const c = canvas.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      now.current.onZoom(timeAt(e.clientX), e.deltaY > 0 ? 1.25 : 0.8);
    };
    c.addEventListener("wheel", wheel, { passive: false });
    return () => c.removeEventListener("wheel", wheel);
  });
  const drag = useRef<{ at: number; x: Range; moved: boolean; pan: boolean }>(undefined);
  const [sel, setSel] = useState<{ left: number; width: number }>();
  /** Where the zoom box is, in the canvas' own pixels. */
  const boxTo = (at: number, to: number) => {
    const left = canvas.current!.getBoundingClientRect().left, inside = (v: number) => Math.max(L, Math.min(L + w, v - left));
    return { left: Math.min(inside(at), inside(to)), width: Math.abs(inside(to) - inside(at)) };
  };
  return (
    <div className="plot-chart live-chart" ref={box}>
      <canvas
        ref={canvas}
        role="img"
        aria-label={`${p.label}: a click moves the run there, a drag or the wheel zooms, right-drag pans`}
        style={{ width: size.w, height: size.h }}
        onPointerDown={(e) => {
          if (drag.current) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { at: e.clientX, x: p.x, moved: false, pan: e.button !== 0 || e.pointerType === "touch" };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || (!d.moved && Math.abs(e.clientX - d.at) < 4)) return;
          d.moved = true;
          if (!d.pan) return setSel(boxTo(d.at, e.clientX));
          p.onPan(d.x, ((d.at - e.clientX) / w) * (d.x.max - d.x.min));
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = undefined;
          setSel(undefined);
          if (!d) return;
          if (!d.moved) return void (e.button === 0 && p.onSeek(timeAt(e.clientX)));
          if (d.pan) return;
          const b = boxTo(d.at, e.clientX), at = (px: number) => d.x.min + ((px - L) / w) * (d.x.max - d.x.min);
          if (b.width >= 8) p.onBox({ min: at(b.left), max: at(b.left + b.width) });
        }}
        onPointerCancel={() => (drag.current = undefined, setSel(undefined))}
        onContextMenu={(e) => e.preventDefault()}
      />
      {sel && <div className="plot-boxzoom" style={{ display: "block", ...sel, top: TOP, height: h }} />}
    </div>
  );
}

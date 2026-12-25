/** Motion's plot (Niulang 0258): one quantity over the run for up to three joints, with the time the parts are shown at. */
import { useMemo, useRef, useState } from "react";
import type { MotionFrames, MotionTrack } from "@niulang/core";

/** Blue, orange, green, checked for colour-blind eyes on both backgrounds; each also has its own dash. */
export const LINES = 3;
const DASH = ["", "7 3", "2 3"];
const W = 1000, H = 100;
export const num4 = (x: number) => (Math.abs(x) < 1e-9 ? "0" : `${Number(x.toPrecision(4))}`);

/** Round steps for the axis. */
function ticks(lo: number, hi: number, n = 4): number[] {
  const raw = (hi - lo) / n, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map((k) => k * p).find((s) => s >= raw)!;
  const out: number[] = [];
  for (let x = Math.ceil(lo / step - 1e-9) * step; x <= hi + 1e-9 * step; x += step) out.push(Math.abs(x) < 1e-9 * step ? 0 : x);
  return out;
}

export function MotionPlot({ frames: f, tracks, t, onSeek, from = 0 }: { frames: Pick<MotionFrames, "fps" | "count" | "values">; tracks: { track: Pick<MotionTrack, "id" | "label" | "unit">; slot: number }[]; /** From the plot's left edge, s. */ t: number; onSeek(t: number): void; /** What the left edge is in the run, s. */ from?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<number>();
  const end = (f.count - 1) / f.fps, unit = tracks[0]?.track.unit ?? "";
  const [least, most] = useMemo(() => tracks.flatMap((x) => f.values[x.track.id] ?? []).reduce<[number, number]>(([a, b], v) => [Math.min(a, v), Math.max(b, v)], [0, 0]), [f, tracks.map((x) => x.track.id).join("\n")]);
  let lo = least, hi = most;
  if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
  const pad = 0.06 * (hi - lo);
  lo -= pad; hi += pad;
  const y = (v: number) => H - ((v - lo) / (hi - lo)) * H;
  const paths = useMemo(() => tracks.map(({ track }) => {
    const v = f.values[track.id] ?? [], every = Math.max(1, Math.floor(v.length / 700)), out: string[] = [];
    // The least and the most of each stretch, so a short peak isn't lost.
    for (let i = 0; i < v.length; i += every) {
      let a = i, b = i;
      for (let k = i; k < Math.min(v.length, i + every); k++) { if (v[k]! < v[a]!) a = k; if (v[k]! > v[b]!) b = k; }
      for (const k of a === b ? [a] : [Math.min(a, b), Math.max(a, b)]) out.push(`${out.length ? "L" : "M"}${((k / (f.count - 1)) * W).toFixed(2)} ${y(v[k]!).toFixed(2)}`);
    }
    return out.join("");
  }), [f, tracks.map((x) => x.track.id).join("\n"), lo, hi]);
  const timeAt = (x: number) => { const r = box.current!.getBoundingClientRect(); return Math.max(0, Math.min(end, ((x - r.left) / r.width) * end)); };
  const shown = at ?? t, i = Math.round(shown * f.fps), x = (shown / end) * 100;
  return (
    <div className="nl-motion-plot" data-testid="motion-plot">
      <div className="nl-motion-legend nl-small">
        <span className="muted">{num4(from + shown)} s</span>
        {tracks.map(({ track, slot }) => (
          <span key={track.id}><svg width="18" height="8" aria-hidden="true"><line x1="0" x2="18" y1="4" y2="4" className={`nl-motion-line-${slot}`} strokeWidth="2" strokeDasharray={DASH[slot]} /></svg> {track.label} <b>{num4(f.values[track.id]?.[i] ?? 0)} {unit}</b></span>
        ))}
      </div>
      <div className="nl-motion-graph">
        <div className="nl-motion-ticks nl-small muted" aria-hidden="true">{ticks(lo, hi).map((v) => <span key={v} style={{ top: `${y(v)}%` }}>{num4(v)}</span>)}</div>
        <div ref={box} className="nl-motion-area" role="img" aria-label={`${tracks.map((x) => x.track.label).join(", ")} over ${num4(end)} s, in ${unit}`}
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); onSeek(timeAt(e.clientX)); }}
          onPointerMove={(e) => { const s = timeAt(e.clientX); setAt(s); if (e.buttons & 1) onSeek(s); }} onPointerLeave={() => setAt(undefined)}>
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
            {ticks(lo, hi).map((v) => <line key={v} x1="0" x2={W} y1={y(v)} y2={y(v)} className={v === 0 ? "nl-motion-zero" : "nl-motion-grid"} vectorEffect="non-scaling-stroke" />)}
            {paths.map((d, k) => <path key={tracks[k]!.track.id} d={d} fill="none" className={`nl-motion-line-${tracks[k]!.slot}`} strokeWidth="2" strokeDasharray={DASH[tracks[k]!.slot]} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />)}
          </svg>
          <i className="nl-motion-now" style={{ left: `${(t / end) * 100}%` }} />
          {at !== undefined && <i className="nl-motion-at" style={{ left: `${x}%` }} />}
        </div>
      </div>
      <div className="nl-motion-times nl-small muted" aria-hidden="true">{ticks(from, from + end, 6).map((v) => <span key={v} style={{ left: `${((v - from) / end) * 100}%` }}>{num4(v)} s</span>)}</div>
    </div>
  );
}

/**
 * Hovering a net shows its simulated value and a mini waveform (PLAN §5.11):
 * the latest operating point, and the latest run with a waveform for that net
 * (transient, DC sweep, AC magnitude). Says when the result is out of date.
 */
import { describeAnalysis, formatSi, isRunStale, type Project, runsOf, traceOfNet, voltageOf } from "@zhinu/core";

export interface SimHoverAt {
  net: string;
  /** Position in the panel (px). */
  x: number;
  y: number;
}

/** What there is to show for a net, or undefined (no simulation of it). */
export function simForNet(project: Project, net: string, currentHash: string) {
  const runs = runsOf(project);
  const op = runs.find((r) => r.op && voltageOf(r, net));
  const wave = runs.find((r) => r.plots[0] && traceOfNet(r.plots[0], net));
  if (!op && !wave) return undefined;
  return { op, wave, stale: (op && isRunStale(op, currentHash)) || (wave && isRunStale(wave, currentHash)) };
}

export function SimHover({ project, at, currentHash }: { project: Project; at: SimHoverAt; currentHash: string }) {
  const s = simForNet(project, at.net, currentHash);
  if (!s) return null;
  const v = s.op ? voltageOf(s.op, at.net) : undefined;
  const plot = s.wave?.plots[0];
  const trace = plot ? traceOfNet(plot, at.net) : undefined;
  const W = 180, H = 56;
  let path = "";
  if (plot && trace) {
    const xs = plot.x.values, ys = trace.y;
    const log = !!plot.x.log;
    const fx = (x: number) => (log ? Math.log10(Math.max(x, 1e-30)) : x);
    const x0 = fx(xs[0]!), x1 = fx(xs[xs.length - 1]!);
    const finite = ys.filter(Number.isFinite);
    let y0 = Math.min(...finite), y1 = Math.max(...finite);
    if (y1 - y0 < 1e-12) (y0 -= 1), (y1 += 1);
    path = xs.map((x, i) => `${i ? "L" : "M"}${(((fx(x) - x0) / (x1 - x0 || 1)) * W).toFixed(1)},${(H - ((ys[i]! - y0) / (y1 - y0)) * H).toFixed(1)}`).join("");
  }
  return (
    <div className="sim-hover" style={{ left: at.x + 14, top: at.y + 14 }} role="tooltip" aria-label={`Simulated ${at.net}`}>
      <div className="sim-hover-head">
        <b>{at.net}</b>
        {v && <span>{formatSi(v.volts, "V")}</span>}
        {s.stale && <span className="sim-stale">out of date</span>}
      </div>
      {trace && plot && (
        <>
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-label="Mini waveform" data-points={trace.y.length}>
            <path d={path} fill="none" stroke="currentColor" strokeWidth="1.5" />
          </svg>
          <div className="muted">{describeAnalysis(s.wave!.analysis, s.wave!.step)}: {formatSi(Math.min(...trace.y.filter(Number.isFinite)), trace.unit ?? "")} … {formatSi(Math.max(...trace.y.filter(Number.isFinite)), trace.unit ?? "")}</div>
        </>
      )}
    </div>
  );
}

/**
 * A datasheet's curves (Qixi Q0597), drawn from the points that were read, one small card a figure: lines, or a
 * logarithmic axis where the page has one. Point at it and it says the nearest read point of each line; the numbers
 * themselves are in the datasheet view's data folder and in what an agent reads (`wiki_page`).
 */
import { type KeyboardEvent, type PointerEvent, type ReactNode, useMemo, useState } from "react";
import type { WikiCurve, WikiInline } from "@zhinu/core";
import { said } from "@zhinu/core/words";

const W = 330, H = 190, LEFT = 46, RIGHT = 12, TOP = 8, BOTTOM = 34;

/** Round places for an axis's lines, with both ends of the data inside them. */
export function axisTicks(lo: number, hi: number, log: boolean): number[] {
  if (log) {
    const a = Math.floor(Math.log10(lo) + 1e-9), b = Math.max(a + 1, Math.ceil(Math.log10(hi) - 1e-9)), step = Math.ceil((b - a) / 7);
    const out: number[] = [];
    for (let e = a; e < b + step; e += step) out.push(Number(`1e${e}`));
    // Within a decade or two the whole powers alone say too little.
    return b - a > 2 ? out : Array.from({ length: b - a }, (_, i) => [1, 2, 5].map((m) => Number(`${m}e${a + i}`))).flat().concat(Number(`1e${b}`)).filter((v, i, all) => (all[i + 1] ?? Infinity) > lo * (1 - 1e-9) && (all[i - 1] ?? 0) < hi * (1 + 1e-9));
  }
  if (hi === lo) { const d = Math.abs(lo) * 0.1 || 1; lo -= d; hi += d; }
  const raw = (hi - lo) / 5, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].find((m) => m * p >= raw * 0.999)! * p;
  const a = Math.floor(lo / step + 1e-9), b = Math.ceil(hi / step - 1e-9);
  return Array.from({ length: b - a + 1 }, (_, i) => Number(((a + i) * step).toPrecision(12)));
}
/** 1500000 → "1.5M": short enough for an axis. */
export function axisNumber(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e4 || (a > 0 && a < 1e-3)) {
    const [u, f] = ([["T", 1e12], ["G", 1e9], ["M", 1e6], ["k", 1e3], ["m", 1e-3], ["µ", 1e-6], ["n", 1e-9], ["p", 1e-12]] as const).find(([, x]) => a >= x * 0.9999) ?? ["p", 1e-12];
    return `${Number((v / f).toPrecision(4))}${u}`;
  }
  return String(Number(v.toPrecision(4))).replace("-", "−");
}

export function Curves({ curves, inline, open }: { curves: readonly WikiCurve[]; open?(c: WikiCurve): void; inline(xs: WikiInline[]): ReactNode }) {
  return <div className="wiki-curves">{curves.map((c, i) => <Curve key={i} c={c} inline={inline} {...(open ? { open } : {})} />)}</div>;
}

function Curve({ c, inline, open }: { c: WikiCurve; open?(c: WikiCurve): void; inline(xs: WikiInline[]): ReactNode }) {
  const [near, setNear] = useState<number>();
  const g = useMemo(() => {
    const xs = c.lines.flatMap((l) => l.points.map((p) => p[0])), ys = c.lines.flatMap((l) => l.points.map((p) => p[1]));
    const tx = axisTicks(Math.min(...xs), Math.max(...xs), c.x.log), ty = axisTicks(Math.min(...ys), Math.max(...ys), c.y.log);
    const on = (t: number[], log: boolean, from: number, to: number) => { const f = log ? Math.log10 : Number, a = f(t[0]!), b = f(t.at(-1)!); return (v: number) => from + ((f(v) - a) / (b - a)) * (to - from); };
    const X = on(tx, c.x.log, LEFT, W - RIGHT), Y = on(ty, c.y.log, H - BOTTOM, TOP);
    return { tx, ty, X, Y, paths: c.lines.map((l) => l.points.map(([x, y]) => `${X(x).toFixed(1)},${Y(y).toFixed(1)}`).join(" ")), all: [...new Set(xs)].sort((a, b) => a - b) };
  }, [c]);
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect(), at = ((e.clientX - r.left) / r.width) * W;
    setNear(g.all.reduce((a, b) => (Math.abs(g.X(b) - at) < Math.abs(g.X(a) - at) ? b : a)));
  };
  // Each line's own read point nearest to there: nothing is worked out between two points.
  const read = near === undefined ? [] : c.lines.map((l) => l.points.reduce((a, b) => (Math.abs(g.X(b[0]) - g.X(near)) < Math.abs(g.X(a[0]) - g.X(near)) ? b : a)));
  const unit = (v: number, u: string) => `${axisNumber(v)}${u ? `${/^\d.*[a-zA-Zµ]$/.test(axisNumber(v)) ? "" : " "}${u}` : ""}`;
  const say = (i: number) => `${unit(read[i]![1], c.y.unit)} at ${unit(read[i]![0], c.x.unit)}`;
  // The picture is the button: a click, Enter or Space opens it large.
  const press = open && { role: "button", tabIndex: 0, "aria-label": `${said("Open in the Plot window")}: ${c.title}`, onClick: () => open(c), onKeyDown: (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(c); } } };
  return (
    <figure className={`wiki-curve${open ? " opens" : ""}`}>
      <figcaption><b>{c.title}</b>{c.marks && <> {inline(c.marks.flatMap((m) => [m, " "]))}</>}{c.at && <div className="wiki-meta">{c.at}</div>}</figcaption>
      <div className="wiki-meta wiki-curve-y">{c.y.label}{c.y.unit ? `, ${c.y.unit}` : ""}</div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${c.y.label} against ${c.x.label.toLowerCase()}`} onPointerMove={move} onPointerLeave={() => setNear(undefined)} {...press}>
        {g.tx.map((v) => <g key={v}><line className="grid" x1={g.X(v)} x2={g.X(v)} y1={TOP} y2={H - BOTTOM} /><text x={g.X(v)} y={H - BOTTOM + 13} textAnchor="middle">{axisNumber(v)}</text></g>)}
        {g.ty.map((v) => <g key={v}><line className="grid" x1={LEFT} x2={W - RIGHT} y1={g.Y(v)} y2={g.Y(v)} /><text x={LEFT - 5} y={g.Y(v) + 3.5} textAnchor="end">{axisNumber(v)}</text></g>)}
        <text x={(LEFT + W - RIGHT) / 2} y={H - 5} textAnchor="middle">{c.x.label}{c.x.unit ? `, ${c.x.unit}` : ""}</text>
        {near !== undefined && <line className="cross" x1={g.X(near)} x2={g.X(near)} y1={TOP} y2={H - BOTTOM} />}
        {g.paths.map((d, i) => <polyline key={i} className={`line s${i % 3}${i > 2 ? ` d${Math.min(2, Math.floor(i / 3))}` : ""}`} points={d} />)}
        {read.map((p, i) => <circle key={i} className={`dot s${i % 3}`} cx={g.X(p[0])} cy={g.Y(p[1])} r={4} />)}
      </svg>
      {c.lines.length > 1 ? (
        <div className="wiki-curve-legend">{c.lines.map((l, i) => <span key={i}><svg width="18" height="8" aria-hidden="true"><line className={`line s${i % 3}${i > 2 ? ` d${Math.min(2, Math.floor(i / 3))}` : ""}`} x1="0" x2="18" y1="4" y2="4" /></svg>{l.name}{read[i] && <b> {say(i)}</b>}</span>)}</div>
      ) : <div className="wiki-curve-legend">{read[0] ? <b>{say(0)}</b> : "\u00a0"}</div>}
      <div className="wiki-meta">{inline(c.from)}</div>
    </figure>
  );
}

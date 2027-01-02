/** A footprint's drawing (D0176), apart from the chooser and its session: qixi.app's parts page draws it too (Qixi Q0574). */
import type { Footprint } from "@zhinu/core";

/** The footprint drawn from above: courtyard, fab and silkscreen outlines, pads (those with no symbol pin marked). */
export function FootprintPreview({ fp, noPin }: { fp: Footprint; noPin?: ReadonlySet<string> }) {
  const pad = 0.6;
  const xs = [fp.bounds.x0, fp.bounds.x1, ...fp.pads.flatMap((p) => [p.x - p.w / 2, p.x + p.w / 2])];
  const ys = [fp.bounds.y0, fp.bounds.y1, ...fp.pads.flatMap((p) => [p.y - p.h / 2, p.y + p.h / 2])];
  const x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad, w = Math.max(...xs) - x0 + pad, h = Math.max(...ys) - y0 + pad;
  const layerClass = (l: string) => (l === "F.CrtYd" ? "fp-crtyd" : l === "F.SilkS" ? "fp-silk" : l === "F.Fab" ? "fp-fab" : undefined);
  return (
    <svg className="fp-preview" viewBox={`${x0} ${y0} ${w} ${h}`} role="img" aria-label={`Footprint ${fp.name}: ${fp.pads.length} pads`}>
      {fp.graphics.map((g, i) => {
        const cls = layerClass(g.layer);
        if (!cls) return null;
        const sw = Math.max(g.width, 0.05);
        if (g.kind === "line") return <line key={i} className={cls} x1={g.a.x} y1={g.a.y} x2={g.b.x} y2={g.b.y} strokeWidth={sw} />;
        if (g.kind === "rect") return <rect key={i} className={cls} x={Math.min(g.a.x, g.b.x)} y={Math.min(g.a.y, g.b.y)} width={Math.abs(g.b.x - g.a.x)} height={Math.abs(g.b.y - g.a.y)} strokeWidth={sw} />;
        if (g.kind === "circle") return <circle key={i} className={cls} cx={g.c.x} cy={g.c.y} r={g.r} strokeWidth={sw} />;
        if (g.kind === "poly") return <polygon key={i} className={cls} points={g.pts.map((p) => `${p.x},${p.y}`).join(" ")} strokeWidth={sw} />;
        // An arc through three points: SVG's arc with the sweep from the middle point's side.
        const { start: a, mid: m, end: b } = g;
        const d = 2 * (a.x * (m.y - b.y) + m.x * (b.y - a.y) + b.x * (a.y - m.y));
        if (!d) return <line key={i} className={cls} x1={a.x} y1={a.y} x2={b.x} y2={b.y} strokeWidth={sw} />;
        const ux = ((a.x ** 2 + a.y ** 2) * (m.y - b.y) + (m.x ** 2 + m.y ** 2) * (b.y - a.y) + (b.x ** 2 + b.y ** 2) * (a.y - m.y)) / d;
        const uy = ((a.x ** 2 + a.y ** 2) * (b.x - m.x) + (m.x ** 2 + m.y ** 2) * (a.x - b.x) + (b.x ** 2 + b.y ** 2) * (m.x - a.x)) / d;
        const r = Math.hypot(a.x - ux, a.y - uy);
        // Going from start through mid to end: increasing screen angle (y down) is SVG's sweep 1.
        const ang = (p: { x: number; y: number }) => Math.atan2(p.y - uy, p.x - ux);
        const turn = (t: number) => ((t % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        const toMid = turn(ang(m) - ang(a)), toEnd = turn(ang(b) - ang(a));
        const sweep = toMid < toEnd ? 1 : 0, extent = sweep ? toEnd : 2 * Math.PI - toEnd;
        return <path key={i} className={cls} d={`M ${a.x} ${a.y} A ${r} ${r} 0 ${extent > Math.PI ? 1 : 0} ${sweep} ${b.x} ${b.y}`} strokeWidth={sw} />;
      })}
      {fp.pads.map((p, i) => {
        const cls = `fp-pad${!p.copper ? " fp-pad-other" : p.type === "np_thru_hole" ? " fp-pad-hole" : noPin?.has(p.number) ? " fp-pad-bad" : ""}`;
        const rx = p.shape === "circle" || p.shape === "oval" ? Math.min(p.w, p.h) / 2 : p.shape === "roundrect" ? Math.min(p.w, p.h) * 0.25 : 0;
        const font = Math.min(p.w, p.h) * 0.55;
        return (
          <g key={i} transform={`translate(${p.x} ${p.y}) rotate(${-p.angle})`}>
            <rect className={cls} x={-p.w / 2} y={-p.h / 2} width={p.w} height={p.h} rx={rx} />
            {p.drill > 0 && <circle className="fp-drill" r={p.drill / 2} />}
            {p.number && p.copper && font > 0.15 && <text className="fp-num" fontSize={font} textAnchor="middle" dominantBaseline="central" transform={`rotate(${p.angle})`}>{p.number}</text>}
          </g>
        );
      })}
    </svg>
  );
}

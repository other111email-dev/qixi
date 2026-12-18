/**
 * An agent's marks on a photo the person sent (D0144, mark_photo): circles,
 * boxes, arrows and short words, in fractions of the picture, drawn over it
 * in the chat; `markedImage` burns them in, for filing the marked photo in a
 * unit's record.
 */
import { useState } from "react";

export interface PhotoMark {
  shape: "circle" | "box" | "arrow" | "text";
  x: number;
  y: number;
  r?: number;
  w?: number;
  h?: number;
  fromX?: number;
  fromY?: number;
  label?: string;
}

const COLOR = "#ff3d7f";

/** SVG for the marks over a picture `w`×`h` px. */
function MarkLayer({ marks, w, h }: { marks: PhotoMark[]; w: number; h: number }) {
  const sw = Math.max(2, w / 250);
  const fs = Math.max(12, w / 40);
  return (
    <svg className="photo-marks" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden>
      <defs>
        <marker id="photo-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill={COLOR} />
        </marker>
      </defs>
      {marks.map((m, i) => {
        const x = m.x * w, y = m.y * h;
        const label = m.label ? <text x={x + (m.shape === "circle" ? (m.r ?? 0.05) * w : 0) + sw * 2} y={y - sw * 2} fontSize={fs} fill={COLOR} stroke="#000" strokeWidth={fs / 12} paintOrder="stroke">{m.label}</text> : null;
        if (m.shape === "circle") return <g key={i}><circle cx={x} cy={y} r={(m.r ?? 0.05) * w} fill="none" stroke={COLOR} strokeWidth={sw} />{label}</g>;
        if (m.shape === "box") return <g key={i}><rect x={x} y={y} width={(m.w ?? 0.1) * w} height={(m.h ?? 0.1) * h} fill="none" stroke={COLOR} strokeWidth={sw} />{label}</g>;
        if (m.shape === "arrow") {
          const fx = (m.fromX ?? Math.min(1, m.x + 0.15)) * w, fy = (m.fromY ?? Math.max(0, m.y - 0.15)) * h;
          return <g key={i}><line x1={fx} y1={fy} x2={x} y2={y} stroke={COLOR} strokeWidth={sw} markerEnd="url(#photo-arrow)" />{m.label ? <text x={fx + sw} y={fy - sw} fontSize={fs} fill={COLOR} stroke="#000" strokeWidth={fs / 12} paintOrder="stroke">{m.label}</text> : null}</g>;
        }
        return <text key={i} x={x} y={y} fontSize={fs} fill={COLOR} stroke="#000" strokeWidth={fs / 12} paintOrder="stroke">{m.label ?? ""}</text>;
      })}
    </svg>
  );
}

/** The photo with the agent's marks over it. */
export function MarkedPhoto({ src, marks, alt }: { src: string; marks: PhotoMark[]; alt: string }) {
  const [size, setSize] = useState<{ w: number; h: number }>();
  return (
    <figure className="marked-photo">
      <img src={src} alt={alt} onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
      {size && <MarkLayer marks={marks} w={size.w} h={size.h} />}
    </figure>
  );
}

/** The photo with its marks drawn in, as JPEG base64 (no marks: the photo as it is). */
export async function markedImage(src: string, marks: PhotoMark[]): Promise<{ mediaType: "image/jpeg" | "image/png"; data: string }> {
  const img = new Image();
  img.src = src;
  await img.decode();
  const w = img.naturalWidth, h = img.naturalHeight;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(img, 0, 0);
  if (marks.length) {
    const svg = new XMLSerializer().serializeToString(svgElement(marks, w, h));
    const layer = new Image();
    layer.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await layer.decode();
    ctx.drawImage(layer, 0, 0, w, h);
  }
  const url = c.toDataURL("image/jpeg", 0.9);
  return { mediaType: "image/jpeg", data: url.slice(url.indexOf(",") + 1) };
}

function svgElement(marks: PhotoMark[], w: number, h: number): SVGSVGElement {
  // The same drawing as MarkLayer, built without React (for the canvas).
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("xmlns", ns);
  svg.setAttribute("width", String(w));
  svg.setAttribute("height", String(h));
  const sw = Math.max(2, w / 250), fs = Math.max(12, w / 40);
  const el = (tag: string, attrs: Record<string, string | number>, text?: string) => {
    const e = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
    if (text) e.textContent = text;
    svg.appendChild(e);
  };
  const label = (x: number, y: number, t?: string) => t && el("text", { x, y, "font-size": fs, fill: COLOR, stroke: "#000", "stroke-width": fs / 12, "paint-order": "stroke", "font-family": "sans-serif" }, t);
  for (const m of marks) {
    const x = m.x * w, y = m.y * h;
    if (m.shape === "circle") {
      el("circle", { cx: x, cy: y, r: (m.r ?? 0.05) * w, fill: "none", stroke: COLOR, "stroke-width": sw });
      label(x + (m.r ?? 0.05) * w + sw * 2, y - sw * 2, m.label);
    } else if (m.shape === "box") {
      el("rect", { x, y, width: (m.w ?? 0.1) * w, height: (m.h ?? 0.1) * h, fill: "none", stroke: COLOR, "stroke-width": sw });
      label(x + sw * 2, y - sw * 2, m.label);
    } else if (m.shape === "arrow") {
      const fx = (m.fromX ?? Math.min(1, m.x + 0.15)) * w, fy = (m.fromY ?? Math.max(0, m.y - 0.15)) * h;
      el("line", { x1: fx, y1: fy, x2: x, y2: y, stroke: COLOR, "stroke-width": sw });
      const a = Math.atan2(y - fy, x - fx), k = sw * 5;
      el("path", { d: `M${x},${y} L${x - k * Math.cos(a - 0.4)},${y - k * Math.sin(a - 0.4)} L${x - k * Math.cos(a + 0.4)},${y - k * Math.sin(a + 0.4)} z`, fill: COLOR });
      label(fx + sw, fy - sw, m.label);
    } else label(x, y, m.label);
  }
  return svg;
}

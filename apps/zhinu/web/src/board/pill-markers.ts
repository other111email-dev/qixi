/**
 * What a cell's find pills draw on its layout (batch 27 e1, Q0002): pad keys to tint, and the markers of a part's or
 * pin's Probe, Circle or Arrow. Kept apart from board-window.tsx so it is unit tested without the app.
 */
import type { Pill } from "../find-pills.ts";
import type { BoardMarker } from "./api.ts";
import { PROBE_BLACK } from "@zhinu/render";

/** Highlight keys ("U3", "U3.7") for a find target, read off the board itself (no schematic link needed). */
export function padKeysFor(board: { footprints: { refdes: string; pads: { number?: string; net?: string | null }[] }[] }, target: string): string[] {
  if (target.startsWith("net:")) {
    const net = target.slice(4);
    return board.footprints.flatMap((f) => f.pads.filter((p) => p.net === net && p.number).map((p) => `${f.refdes}.${p.number}`));
  }
  const dot = target.indexOf(".");
  if (dot < 0) return board.footprints.some((f) => f.refdes === target) ? [target] : [];
  return [`${target.slice(0, dot)}.${target.slice(dot + 1)}`];
}

/**
 * The pad keys a cell's pills tint on the layout (batch 35 fix C): every pill shown there, except a black probe, whose
 * net (usually ground) stays plain as on the sheet (D0067); its own probe marker still shows.
 */
export function pillPadKeys(board: Parameters<typeof padKeysFor>[0], pills: readonly Pick<Pill, "target" | "marker" | "layout" | "polarity">[]): string[] {
  return pills.filter((p) => p.layout && !(p.marker === "probe" && p.polarity === "black")).flatMap((p) => padKeysFor(board, p.target));
}

type MarkBoard = { footprints: { refdes: string; side: "top" | "bottom"; pads: { number?: string; net?: string | null; at: { x: number; y: number }; size: { w: number; h: number }; rotation?: number }[] }[] };

/**
 * The board markers of a cell's pills (batch 27 e1): a part's or pin's Probe, Circle or Arrow at its pad (a pin) or
 * round its pads (a part), or a Note's dot with its words. Highlights, and every net pill, are a thick outline in the
 * pill's colour round each pad (batch 35 n3, D0518; they are pad tints too, padKeysFor). `colors`: the pill colour
 * names as CSS (the schematic's overlay colours, so a pill looks the same in both windows).
 */
export function pillMarkers(board: MarkBoard, pills: Pick<Pill, "id" | "target" | "kind" | "marker" | "color" | "label" | "text" | "layout" | "polarity">[], colors: Record<string, string>): BoardMarker[] {
  const out: BoardMarker[] = [];
  for (const p of pills) {
    if (!p.layout) continue;
    const black = p.marker === "probe" && p.polarity === "black";
    const color = black ? PROBE_BLACK : (colors[p.color] ?? "#e53e3e");
    const id = `pill:${p.id}`;
    // A highlight, and any mark on a net, is a thick outline in its colour round each of its pads (D0518: several at
    // once, each its own colour, as on the sheet); a net's note or arrow has no one place, so it is that too.
    if (p.marker === "highlight" || p.kind === "net") {
      if (black) continue; // a black probe's net (usually ground) stays plain, as on the sheet (D0067)
      for (const key of padKeysFor(board, p.target)) {
        const dot = key.indexOf(".");
        const f = board.footprints.find((x) => x.refdes === (dot < 0 ? key : key.slice(0, dot)));
        const pads = dot < 0 ? (f?.pads ?? []) : (f?.pads.filter((q) => q.number === key.slice(dot + 1)) ?? []);
        for (const q of pads) out.push({ id: `${id}:${f!.refdes}.${q.number ?? ""}:${q.at.x},${q.at.y}`, color, at: { point: q.at, side: f!.side }, style: "pad", padBox: { w: q.size.w, h: q.size.h, rotation: q.rotation ?? 0 } });
      }
      continue;
    }
    const base = { id, color, ...(p.label ? { label: p.label } : {}) };
    if (p.kind === "pin") {
      const [key] = padKeysFor(board, p.target);
      if (!key) continue;
      if (p.marker === "probe") out.push({ ...base, at: { pad: key }, style: "probe", polarity: black ? "black" : "red", ...(black ? {} : { glyphColor: color }), label: p.label ?? p.text });
      else if (p.marker === "note") out.push({ ...base, at: { pad: key }, style: "dot", size: 16, label: p.label ?? p.text });
      else if (p.marker === "circle") out.push({ ...base, at: { pad: key }, style: "ring", size: 28 });
      else out.push({ ...base, at: { pad: key }, style: "arrow", size: 44 });
      continue;
    }
    const f = board.footprints.find((x) => x.refdes === p.target);
    if (!f || !f.pads.length) continue;
    // The part's middle (of its pads) and how far its pads reach from there.
    const xs = f.pads.map((q) => q.at.x), ys = f.pads.map((q) => q.at.y);
    const c = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
    const reach = Math.max(...f.pads.map((q) => Math.hypot(q.at.x - c.x, q.at.y - c.y) + Math.max(q.size.w, q.size.h) / 2));
    const at = { point: c, side: f.side };
    if (p.marker === "probe") out.push({ ...base, at, style: "probe", polarity: black ? "black" : "red", ...(black ? {} : { glyphColor: color }), label: p.label ?? p.text });
    else if (p.marker === "note") out.push({ ...base, at, style: "dot", size: 16, label: p.label ?? p.text });
    else if (p.marker === "circle") out.push({ ...base, at, style: "ring", size: 28, radiusMm: reach });
    else out.push({ ...base, at, style: "arrow", size: 44 });
  }
  return out;
}

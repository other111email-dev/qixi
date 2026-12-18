/**
 * The board viewer (D0066) as the `BoardViewerApi` the schematic↔board link
 * expects (D0067, board-link.ts): the two were built in parallel with
 * slightly different shapes, so this adapts keys, picks and markers.
 */
import { type Board, type BoardKey, padKey, type Side } from "@zhinu/board";
import type { ProbeMarker } from "@zhinu/core";
import { probeColors } from "@zhinu/render";
import type { BoardViewerApi } from "../board-link.ts";
import { overlayColors } from "../overlays.ts";
import { boardViewer } from "./api.ts";

/** Viewer highlight strings ("U3.7" pads, "U3" parts) for board keys; a net lights all its pads. */
export function highlightStrings(board: Board, keys: BoardKey[]): string[] {
  const nets = new Set(keys.flatMap((k) => (k.type === "net" ? [k.name] : [])));
  const out = keys.flatMap((k) => (k.type === "pad" ? [k.key] : k.type === "footprint" ? [k.refdes] : []));
  if (nets.size) for (const f of board.footprints) for (const p of f.pads) if (p.net && nets.has(p.net) && p.number) out.push(padKey(f.refdes, p.number));
  return out;
}

export function viewerApi(board: Board, side: () => Side): BoardViewerApi {
  return {
    highlight: (keys) => boardViewer.highlight(highlightStrings(board, keys)),
    onPick: (fn) =>
      boardViewer.onPick((p) => fn([p.pad ? { type: "pad", key: padKey(p.refdes, p.pad) } : { type: "footprint", refdes: p.refdes }])),
    setMarkers: (markers: ProbeMarker[]) => boardViewer.setMarkers("probes", probeBoardMarkers(markers)),
    side,
  };
}

/** Probe markers as the board viewer draws them (the main window's link, and a layout window of its own, D0493). */
export function probeBoardMarkers(markers: ProbeMarker[]) {
  return markers.map((m) => ({
    id: m.id,
    at: m.padKey ? { pad: m.padKey } : { point: m.at, side: m.side },
    color: probeColors(m.polarity, true).body,
    style: "probe" as const,
    polarity: m.polarity,
    // A colour set from its find pill (D0491).
    ...(m.color ? { glyphColor: overlayColors(true)[m.color] } : {}),
    // No fixed lean: the board viewer places the pair as the schematic does (D0490), apart and clear of R1.
    label: m.label,
  }));
}

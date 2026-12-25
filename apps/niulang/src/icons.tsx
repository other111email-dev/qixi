/**
 * Niulang's tree icons (batch 26 d10, Niulang 0223): one table, kind → an emoji or a drawn icon, for the Workspace and
 * the feature tree only (Ben, 2026-12-04: "keep where it is useful in the workspace and files tab tree. everywhere
 * else like buttons and top bar ... unecessary clutter"). Change an icon here and both trees follow.
 *
 * Ben, 2026-12-04: "i think niulang both feature tree and workspace row symbols look drab and inconsistent with the
 * cute emojis zhinu has". The emoji are M1 §3's (apps/zhinu/docs/mockups/batch-26-bars-and-workspace.html); mate is
 * the chain link (Ben: "mate emoji was two linked chains which i think is better"). Where no emoji fits (fillet,
 * chamfer, flange, bend, surface) the icon is drawn, from M4 (apps/niulang/docs/mockups/feature-icons.html): fillet
 * and chamfer "mimic solidworks ... but with niulang color styles", surface "the first thin patch, grid lines"; flange
 * and bend are M4's i-flange2 and i-bend, Ben's picks since 2026-12-05 (batch 27 e7): "also approved the niulang bend and flange icons from planning session for last batch, so please implment in this batch".
 * Kinds neither mockup names got the nearest one here (marked "not in M1").
 */
import type { ReactNode } from "react";
import type { Feature } from "@niulang/core";

/** A drawn icon: inline SVG in a 64 × 64 box, M4's shapes (the view cube's brown outline, Niulang's tints). */
type Drawn = "fillet" | "chamfer" | "flange" | "bend" | "surface";

const OUT = "#6b4423";
const svg = (title: string, body: ReactNode, defs?: ReactNode) => (
  <svg className="nl-drawn-ic" viewBox="0 0 64 64" width="16" height="16" role="img" aria-label={title}>
    {defs && <defs>{defs}</defs>}
    {body}
  </svg>
);

/** The drawn icons, M4's i-fillet, i-chamfer, i-flange2, i-bend, i-surface (gradient ids prefixed so they don't clash with a page's own). */
const DRAWN: Record<Drawn, () => ReactNode> = {
  fillet: () => svg("fillet", (
    <g stroke={OUT} strokeWidth="2" strokeLinejoin="round" transform="translate(64 0) scale(-1 1)">
      <path d="M32 8 L56 20 L38 29 L14 17 Z" fill="#fffbf3" />
      <path d="M8 28 L32 40 L32 58 L8 46 Z" fill="#ead8b6" />
      <path d="M38 29 L56 20 L56 46 L32 58 L32 40 Q32 32 38 29 Z" fill="#f6dfaa" />
      <path d="M14 17 L38 29 Q32 32 32 40 L8 28 Q8 20 14 17 Z" fill="url(#nl-ic-roll)" />
    </g>
  ), <linearGradient id="nl-ic-roll" x1="0" y1="0" x2="0.35" y2="1"><stop offset="0" stopColor="#ffd7a8" /><stop offset=".45" stopColor="#f28c28" /><stop offset="1" stopColor="#b4530f" /></linearGradient>),
  chamfer: () => svg("chamfer", (
    <g stroke={OUT} strokeWidth="2" strokeLinejoin="round">
      <path d="M32 8 L56 20 L38 29 L14 17 Z" fill="#fffbf3" />
      <path d="M8 28 L32 40 L32 58 L8 46 Z" fill="#f6dfaa" />
      <path d="M38 29 L56 20 L56 46 L32 58 L32 40 Z" fill="#ead8b6" />
      <path d="M14 17 L38 29 L32 40 L8 28 Z" fill="#f28c28" />
    </g>
  )),
  flange: () => svg("flange", (
    <g stroke={OUT} strokeWidth="2" strokeLinejoin="round">
      <path d="M6 46 L40 46 Q50 46 50 36 L50 8 L58 8 L58 36 Q58 54 40 54 L6 54 Z" fill="#f6dfaa" />
      <path d="M50 36 Q50 46 40 46" fill="none" stroke="#f28c28" strokeWidth="3" />
    </g>
  )),
  bend: () => svg("bend", (
    <g stroke={OUT} strokeWidth="2" strokeLinejoin="round">
      <path d="M6 50 L30 50 Q46 50 46 34 L46 10 L56 10 L56 34 Q56 60 30 60 L6 60 Z" fill="url(#nl-ic-bend)" />
      <path d="M30 50 Q46 50 46 34 L56 34 Q56 60 30 60 Z" fill="#f28c28" opacity=".55" />
    </g>
  ), <linearGradient id="nl-ic-bend" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#f6dfaa" /><stop offset=".5" stopColor="#fff4dc" /><stop offset="1" stopColor="#f7c48f" /></linearGradient>),
  surface: () => svg("surface", (
    <g stroke="#3d4f73" strokeWidth="2" strokeLinejoin="round" fill="none">
      <path d="M6 24 Q20 10 34 20 Q46 28 58 16 L58 42 Q46 54 34 46 Q20 36 6 50 Z" fill="url(#nl-ic-surf)" />
      <path d="M6 37 Q20 23 34 33 Q46 41 58 29" strokeWidth="1.2" opacity=".7" />
      <path d="M20 16 L20 42 M34 20 L34 46 M46 26 L46 50" strokeWidth="1.2" opacity=".7" />
    </g>
  ), <linearGradient id="nl-ic-surf" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#dbe6f7" /><stop offset="1" stopColor="#9dbbea" /></linearGradient>),
};

/** An icon: an emoji, or one of the drawn ones. */
export type Icon = string | { drawn: Drawn };

/**
 * Every feature kind's icon (the feature tree). Solids that add material share the pad's brick, ones that remove it the
 * pocket's pick; every surface kind is the drawn patch; sheet metal flanges and hems are the drawn flange and bend.
 */
export const FEATURE_ICON: Record<Feature["feature"], Icon> = {
  pad: "🧱",
  pocket: "⛏️",
  hole: "🕳️",
  frame: "🖼️",
  "snap-clip": "🪝",
  "snap-catch": "⛏️", // a recess
  fillet: { drawn: "fillet" },
  "face-fillet": { drawn: "fillet" },
  chamfer: { drawn: "chamfer" },
  revolve: "🔄",
  groove: "🔄", // not in M1: a revolved cut, revolve's icon
  pattern: "🔁", // a mirror pattern is M1's 🪞 (MIRROR_ICON, featureIcon)
  imported: "📥",
  direct: "✋",
  // Not in M1: the nearest.
  shell: "🥚",
  loft: "🧱",
  sweep: "🧱",
  rib: "🧱",
  thicken: "🧱",
  draft: "🔻",
  boolean: "🔀",
  split: "✂️",
  // Surfaces (M4's patch).
  "surface-extrude": { drawn: "surface" },
  "surface-revolve": { drawn: "surface" },
  fill: { drawn: "surface" },
  ruled: { drawn: "surface" },
  boundary: { drawn: "surface" },
  trim: { drawn: "surface" },
  knit: { drawn: "surface" },
  // Sheet metal (M4's flange and bend).
  "base-flange": { drawn: "flange" },
  "edge-flange": { drawn: "flange" },
  hem: { drawn: "bend" },
  jog: { drawn: "bend" },
};

/** The other rows of the trees (cells and what's in them). */
export const ROW_ICON = {
  part: "🧊",
  assembly: "⚙️",
  sheetMetal: "🥫",
  library: "🔩",
  // Not in M1 (Niulang lists Zhinü's boards, systems, cables): Zhinü's PCB icon for a board (D0453's ⚡), the nearest for the rest.
  board: "⚡",
  system: "🗺️",
  cable: "🧵",
  software: "💾",
  sketch: "✏️",
  mate: "🔗",
  interface: "🔌",
  drawing: "📐",
  measurement: "📏",
  whiteboard: "🖍",
  note: "📝",
  named: "🏷️", // not in M1: a face named by you
  failed: "❗",
} as const;

/** Sheet metal features: a part with one of them is a sheet-metal part (🥫). */
export const SHEET_FEATURES = new Set<Feature["feature"]>(["base-flange", "edge-flange", "hem", "jog"]);

/** An icon to draw in a tree row. */
export function iconNode(icon: Icon): ReactNode {
  return typeof icon === "string" ? icon : DRAWN[icon.drawn]();
}

/** M1 §3's mirror: a mirror is a pattern (`pattern: "mirror"`, Niulang D0146), so it is picked by the pattern's kind. */
export const MIRROR_ICON = "🪞";

/** A feature's icon, ready to draw: its kind's, a mirror pattern's 🪞. */
export function featureIcon(f: Feature): ReactNode {
  if (f.feature === "pattern" && f.pattern === "mirror") return MIRROR_ICON;
  return iconNode(FEATURE_ICON[f.feature] ?? "🧱");
}

type CellKind = "assembly" | "mechanical" | "board" | "system" | "cable" | "software";

/** A cell's icon in the Workspace: its kind; a part from a library is a library part, a sheet-metal one the can. */
export function cellIcon(kind: CellKind, opts: { dir?: string; sheetMetal?: boolean } = {}): string {
  if (kind === "mechanical") return opts.dir?.startsWith("libraries/") ? ROW_ICON.library : opts.sheetMetal ? ROW_ICON.sheetMetal : ROW_ICON.part;
  return kind === "assembly" ? ROW_ICON.assembly : ROW_ICON[kind];
}

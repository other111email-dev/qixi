/**
 * Test-only reference reader: pads (refdes.pad, absolute position, net) of a
 * .kicad_pcb, for the fab-package oracle (D0065). It is deliberately minimal
 * and independent of the importers; once the .kicad_pcb importer (D0064) is
 * merged, the oracle should compare against that as well.
 *
 * Pad placement as KiCad 9.0.8 does it: a pad's (at x y) is in its
 * footprint's unrotated frame and is rotated by the footprint's orientation,
 * with RotatePoint (libs/kimath/src/trigo.cpp): x' = x·cos + y·sin,
 * y' = y·cos − x·sin, angle in degrees counter-clockwise on a y-down screen.
 * Bottom footprints are stored already flipped, so no mirroring is needed
 * (pcbnew/footprint.cpp, FOOTPRINT::Flip).
 */
import { BOARD_SCHEMA_VERSION, Board, type Footprint } from "@zhinu/board";
import { parseSExpr, type SExpr, type SList } from "@zhinu/kicad-io";

const isList = (e: SExpr | undefined): e is SList => e?.type === "list";
const head = (e: SExpr) => (isList(e) && e.items[0]?.type === "atom" ? e.items[0].value : undefined);
const child = (l: SList, name: string) => l.items.find((e): e is SList => isList(e) && head(e) === name);
const children = (l: SList, name: string) => l.items.filter((e): e is SList => isList(e) && head(e) === name);
const atom = (l: SList | undefined, k: number) => {
  const e = l?.items[k];
  return e?.type === "atom" ? e.value : undefined;
};

/**
 * The top-level (footprint …) blocks, each parsed on its own: parseSExpr's
 * string scan looks ahead for a backslash to the end of its input, which is
 * quadratic on a whole multi-megabyte board.
 */
function footprintBlocks(text: string): SList[] {
  const out: SList[] = [];
  let depth = 0;
  let start = -1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === "\\") i++;
    } else if (c === "(") {
      depth++;
      if (depth === 2 && text.startsWith("(footprint ", i)) start = i;
    } else if (c === ")") {
      if (depth === 2 && start >= 0) {
        out.push(parseSExpr(text.slice(start, i + 1)));
        start = -1;
      }
      depth--;
    }
  }
  if (depth !== 0) throw new Error(`not well-formed: ${depth > 0 ? "unclosed" : "extra"} parentheses (${Math.abs(depth)})`);
  return out;
}

export function referencePads(text: string): Board {
  const footprints: Footprint[] = [];
  for (const fp of footprintBlocks(text)) {
    const at = child(fp, "at");
    const fx = Number(atom(at, 1));
    const fy = Number(atom(at, 2));
    const frot = Number(atom(at, 3) ?? 0);
    const layer = atom(child(fp, "layer"), 1);
    let refdes = "";
    for (const p of children(fp, "property")) if (atom(p, 1) === "Reference") refdes = atom(p, 2) ?? "";
    const a = (frot * Math.PI) / 180;
    const pads = children(fp, "pad").map((pad) => {
      const pat = child(pad, "at");
      const px = Number(atom(pat, 1));
      const py = Number(atom(pat, 2));
      const net = child(pad, "net");
      // KiCad 9 writes (net <code> "name"); later versions (net "name").
      const netName = net ? (atom(net, 2) ?? atom(net, 1) ?? null) : null;
      const type = atom(pad, 2);
      return {
        number: atom(pad, 1) ?? "",
        net: netName === "" ? null : netName,
        kind: type === "thru_hole" ? ("tht" as const) : type === "np_thru_hole" ? ("npth" as const) : type === "connect" ? ("connector" as const) : ("smd" as const),
        shape: "custom" as const,
        rotation: 0,
        at: { x: fx + px * Math.cos(a) + py * Math.sin(a), y: fy + py * Math.cos(a) - px * Math.sin(a) },
        size: { w: 0, h: 0 },
        layers: children(pad, "layers").flatMap((l) => l.items.slice(1).map((x) => (x.type === "atom" ? x.value : ""))),
      };
    });
    footprints.push({ id: refdes, refdes, value: "", at: { x: fx, y: fy }, rotation: frot, side: layer === "B.Cu" ? "bottom" : "top", pads, graphics: [], models: [], dnp: false, testPoint: false });
  }
  return Board.parse({ boardSchemaVersion: BOARD_SCHEMA_VERSION, source: { format: "kicad_pcb", files: [] }, outline: [], layers: [], footprints });
}

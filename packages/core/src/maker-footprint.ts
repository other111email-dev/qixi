/**
 * The maker's own pads in a library cell (Zhinü D0556): the datasheet's recommended land pattern as plain numbers,
 * one per package, in the settings of the cell's footprint generator:
 *
 *   views/layout/footprint.json
 *   { "byPackage": { "SOD-123FL": { "footprint": "Diode_SMD:D_SMF" } },
 *     "generator": { "id": "zhinu.ipc7351b", "version": 1, "settings": { "packages": { "SOD-123FL": { "maker": {
 *       "page": 3, "land": { "G": 2.0, "Y": 1.2, "X": 1.2 }, "body": { "L": 2.8, "W": 1.8, "over": [3.5, 4.0] } } } } } } }
 *
 * `byPackage` keeps KiCad's name: a Qixi from before this reads past the settings and places that one, so the
 * library's format stays as it is. Placed here, the part takes the maker's pads when they are complete, and KiCad's
 * otherwise, with the reason. Nothing is worked out that the maker doesn't give: no IPC formula fills a gap.
 *
 * What is ours and by rule, from the body: see `outlineOf`.
 *
 * Portable (D0019): numbers in, numbers out.
 */
import { z } from "zod";
import { inputsHash } from "./generators.ts";
import { clip, exposedPaste, FAB_W, IPC_CLASSES, type LandHole, type LandLine, type LandPad, type LandPoly, outward, padBox, r4, roundBase, SILK_OFF, SILK_PAD, SILK_W } from "./land-pattern.ts";
import type { LibraryCell } from "./library.ts";
import { type PartFootprint, partFootprintId } from "./part-footprint.ts";

/** A number as the maker prints it, mm, or its range (the middle is taken). */
const Size = z.union([z.number().positive(), z.tuple([z.number().positive(), z.number().positive()]).refine(([a, b]) => a <= b, "a range is [smaller, larger]")]);
type Size = z.infer<typeof Size>;
const mid = (s: Size) => r4(typeof s === "number" ? s : (s[0] + s[1]) / 2);
const most = (s: Size) => (typeof s === "number" ? s : s[1]);

const MakerPad = z.strictObject({ number: z.string().min(1), x: z.number(), y: z.number(), w: z.number().positive(), h: z.number().positive() });
/** A plated hole through a pad's middle, as wide (w) and high (h) as given: a slot with rounded ends, or a round hole when they are equal. */
const Slot = z.strictObject({ w: z.number().positive(), h: z.number().positive() });

/** Strict: a word this version doesn't know could change what the numbers mean, so the package then stays KiCad's. */
export const MakerPads = z.strictObject({
  /** The datasheet's page of the pads. */
  page: z.number().int().positive(),
  /** Equal pads in rows: G gap between the left and right pads, Y their length along that line, X their width, Z over both, C centre to centre, P pitch; X2, Y2 the exposed pad. */
  land: z.strictObject({ G: Size, Y: Size, X: Size, Z: Size, C: Size, P: Size, X2: Size, Y2: Size }).partial().optional(),
  /** Every pad by itself: centre and size, seen from above, y down, 0,0 the middle of the body. */
  pads: z.array(MakerPad.extend({ slot: Slot.optional() })).min(1).optional(),
  /** Holes without copper, for the part's locating pegs: centre and diameter, as `pads`. */
  holes: z.array(z.strictObject({ x: z.number(), y: z.number(), d: z.number().positive() })).min(1).optional(),
  /** What isn't as the maker draws it, and why, in a few words: said with the footprint. */
  differs: z.string().min(1).max(300).optional(),
  /** The solder paste openings where the datasheet draws them smaller than a pad: centre and size, as `pads`. The pad they lie on gets no others. */
  paste: z.array(MakerPad.omit({ number: true })).min(1).optional(),
  /** The body without its leads: L left to right, W top to bottom; `over`: left to right over the leads. */
  body: z.strictObject({ L: Size, W: Size, over: Size.optional() }),
  /** More than two pads: how many on each of the left and right sides (`rows`), on the bottom and top (`cols`), the places left empty (anticlockwise from the top left), an exposed pad. */
  leads: z.strictObject({ rows: z.number().int().positive(), cols: z.number().int().min(0).default(0), omit: z.array(z.number().int().positive()).default([]), ep: z.boolean().default(false) }).optional(),
  /** The pad the silkscreen marks on a polarised two-pad part; a pin named K is marked without it. */
  mark: z.string().optional(),
});
export type MakerPads = z.infer<typeof MakerPads>;

export interface MakerFootprint {
  libId: string;
  footprint: PartFootprint;
  /** Things to look at that don't stop it. */
  notes: string[];
}
export type MakerResult = { asked: false } | { asked: true; why: string } | ({ asked: true; why?: undefined } & MakerFootprint);

/** Numbers of one land pattern printed twice (G, Y and Z) may differ by rounding this much. */
const AGREE = 0.05;
/** Closer than this, two pads are one blob of solder: the numbers were misread. */
const MIN_GAP = 0.1;
/**
 * A pad this much larger (by area) than the middle one of a part's pads, and at least this large (mm²), is looked at as
 * a thermal pad: one paste opening over all of it may be too much solder. Ours, and only for the note.
 */
const LARGE = 3, LARGE_AREA = 4;

class Incomplete extends Error {}

/** The pads from the land pattern's numbers, numbered anticlockwise from the top left (KiCad's numbering). */
function padsOf(m: MakerPads): LandPad[] {
  const layers = ["F.Cu", "F.Mask", "F.Paste"];
  // Square corners: the maker's drawing has them, and rounding them would be a change of ours.
  const pad = (number: string, x: number, y: number, w: number, h: number): LandPad => ({ number, x: r4(x), y: r4(y), w: r4(w), h: r4(h), shape: "rect", layers });
  if (m.pads) {
    if (m.land || m.leads) throw new Incomplete("the pads are given twice, one by one and as a land pattern");
    return m.pads.map((p) => {
      if (!p.slot) return pad(p.number, p.x, p.y, p.w, p.h);
      if (p.slot.w >= p.w || p.slot.h >= p.h) throw new Incomplete(`the hole in pad ${p.number} leaves no copper around it`);
      // Copper on every layer and no paste, as a part's through pins have it.
      return { ...pad(p.number, p.x, p.y, p.w, p.h), shape: "oval" as const, layers: ["*.Cu", "*.Mask"], drill: { w: r4(p.slot.w), h: r4(p.slot.h) } };
    });
  }
  const l = m.land ?? {};
  const v = (k: keyof typeof l) => (l[k] === undefined ? undefined : mid(l[k]!));
  const X = v("X"), C = v("C"), G = v("G"), Y = v("Y"), Z = v("Z"), P = v("P");
  if (X === undefined) throw new Incomplete("the maker's pad width (X) is missing");
  let z: number, g: number;
  if (G !== undefined && Y !== undefined) [z, g] = [G + 2 * Y, G];
  else if (Z !== undefined && G !== undefined) [z, g] = [Z, G];
  else if (Z !== undefined && Y !== undefined) [z, g] = [Z, Z - 2 * Y];
  else if (C !== undefined && Y !== undefined) [z, g] = [C + Y, C - Y];
  else if (C !== undefined && G !== undefined) [z, g] = [2 * C - G, G];
  else if (C !== undefined && Z !== undefined) [z, g] = [Z, 2 * C - Z];
  else throw new Incomplete("the maker's land pattern needs two of gap (G), pad length (Y), over both (Z) and centre to centre (C)");
  const say = (what: string, given: number | undefined, is: number) => {
    if (given !== undefined && Math.abs(given - is) > AGREE + 1e-9) throw new Incomplete(`the maker's numbers don't agree: ${what} is ${given} mm, but ${r4(is)} mm by the others`);
  };
  say("the length over both pads (Z)", Z, z), say("the centre distance (C)", C, (z + g) / 2), say("the pad length (Y)", Y, (z - g) / 2);
  if (g <= 0 || z <= g) throw new Incomplete(`the maker's numbers leave no gap or no pad (gap ${r4(g)} mm, over both ${r4(z)} mm)`);
  const len = (z - g) / 2, c = (z + g) / 4;
  if (!m.leads) return [pad("1", -c, 0, len, X), pad("2", c, 0, len, X)];
  const { rows, cols, omit, ep } = m.leads;
  if ((rows > 1 || cols > 1) && P === undefined) throw new Incomplete("the maker's pitch (P) is missing");
  // One set of numbers can't say two different sides.
  if (cols && Math.abs(mid(m.body.L) - mid(m.body.W)) > AGREE) throw new Incomplete("the body isn't square: give each pad by itself");
  const off = (k: number, n: number) => (k - (n - 1) / 2) * (P ?? 0);
  const places: [number, number, number, number][] = [];
  for (let k = 0; k < rows; k++) places.push([-c, off(k, rows), len, X]);
  for (let k = 0; k < cols; k++) places.push([off(k, cols), c, X, len]);
  for (let k = rows - 1; k >= 0; k--) places.push([c, off(k, rows), len, X]);
  for (let k = cols - 1; k >= 0; k--) places.push([off(k, cols), -c, X, len]);
  const pads = places.filter((_, i) => !omit.includes(i + 1)).map((p, i) => pad(String(i + 1), ...p));
  if (ep) {
    const X2 = v("X2"), Y2 = v("Y2");
    if (X2 === undefined || Y2 === undefined) throw new Incomplete("the maker's exposed pad (X2, Y2) is missing");
    pads.push({ ...pad(String(pads.length + 1), 0, 0, X2, Y2), layers: ["F.Cu", "F.Mask"], heatsink: true });
  }
  return pads;
}

/** The paste openings the datasheet draws, each on the one pad it lies on; that pad's own opening goes. */
function pasteOf(given: MakerPads["paste"], pads: LandPad[]): LandPad[] | undefined {
  return given?.map((o) => {
    const w: LandPad = { number: "", x: r4(o.x), y: r4(o.y), w: r4(o.w), h: r4(o.h), shape: "rect", layers: ["F.Paste"] }, b = padBox(w);
    const on = pads.find((p) => { const q = padBox(p, 1e-6); return b.x0 >= q.x0 && b.x1 <= q.x1 && b.y0 >= q.y0 && b.y1 <= q.y1; });
    if (!on) throw new Incomplete(`a paste opening at ${w.x}, ${w.y} lies on no pad`);
    on.layers = on.layers.filter((l) => l !== "F.Paste");
    return w;
  });
}

const holeBox = (h: LandHole, grow = 0) => padBox({ x: h.x, y: h.y, w: h.d, h: h.d }, grow);
/** Two contacts on one pad (a USB-C's A1 and B12): the same place and size. */
const samePad = (a: LandPad, b: LandPad) => !a.drill && !b.drill && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

type Box = ReturnType<typeof padBox>;
const gapOf = (a: Box, b: Box) => Math.hypot(Math.max(0, Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1)), Math.max(0, Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1)));

/**
 * The outline, by rule, from the body the datasheet gives; the numbers are the land pattern generator's
 * (land-pattern.ts, which says where each is from):
 * - fab: the body, a corner cut at the marked pad;
 * - courtyard: pads, body and leads plus IPC-7351B's nominal excess as KiCad's footprint generator has it
 *   (`IPC_CLASSES`): 0.15 mm for a two-pad part shorter than 1.6 mm, else 0.25 mm; out to 0.01 mm;
 * - silkscreen: the body 0.11 mm out, cut 0.2 mm (plus half the line) before every pad;
 * - the mark, a rule of ours and no standard's: on two pads a bar 0.2 mm past the outer end of the marked one, as long
 *   as the pad is wide; on more a triangle 0.3 mm high pointing at pad 1 from outside. It may lie past the courtyard.
 */
function outlineOf(pads: LandPad[], m: MakerPads, mark: LandPad | undefined, holes: LandHole[]) {
  const w = mid(m.body.L), h = mid(m.body.W), hx = w / 2, hy = h / 2, over = m.body.over === undefined ? w : Math.max(w, most(m.body.over));
  const lines: LandLine[] = [], polys: LandPoly[] = [], silk = "F.SilkS";
  const cut = mark ? r4(Math.min(1, 0.25 * Math.min(w, h))) : 0;
  const sx = mark && mark.x > 0 ? -1 : 1, sy = mark && mark.y > 0 ? -1 : 1;
  polys.push({ pts: [{ x: -hx + cut, y: -hy }, { x: hx, y: -hy }, { x: hx, y: hy }, { x: -hx, y: hy }, { x: -hx, y: -hy + cut }].slice(0, cut ? 5 : 4).map((p) => ({ x: r4(p.x * sx), y: r4(p.y * sy) })), layer: "F.Fab", width: FAB_W, fill: false });
  const sxo = r4(hx + SILK_OFF), syo = r4(hy + SILK_OFF), keep = [...pads.map((p) => padBox(p, SILK_PAD + SILK_W / 2)), ...holes.map((h) => holeBox(h, SILK_PAD + SILK_W / 2))];
  const corners = [{ x: -sxo, y: -syo }, { x: sxo, y: -syo }, { x: sxo, y: syo }, { x: -sxo, y: syo }];
  for (let i = 0; i < 4; i++) for (const [a, b] of clip(corners[i]!, corners[(i + 1) % 4]!, keep)) lines.push({ a, b, layer: silk, width: SILK_W });
  if (mark) {
    const two = pads.length === 2, along = two ? Math.abs(mark.x) >= Math.abs(mark.y) : mark.w >= mark.h;
    // Worked out as if the pad's outer end looked along +u; (u, v) → (x, y) after.
    const dir = (along ? mark.x : mark.y) < 0 ? -1 : 1, end = (along ? mark.w : mark.h) / 2, half = (along ? mark.h : mark.w) / 2;
    const at = (u: number, v: number) => (along ? { x: r4(mark.x + dir * u), y: r4(mark.y + v) } : { x: r4(mark.x + v), y: r4(mark.y + dir * u) });
    if (two) lines.push({ a: at(end + SILK_PAD + SILK_W / 2, -half), b: at(end + SILK_PAD + SILK_W / 2, half), layer: silk, width: SILK_W });
    else {
      const tip = end + SILK_PAD + SILK_W / 2;
      polys.push({ pts: [at(tip, 0), at(tip + 0.3, -0.15), at(tip + 0.3, 0.15)], layer: silk, width: SILK_W, fill: true });
    }
  }
  const small = pads.length === 2 && over < 1.6 - 1e-6, excess = IPC_CLASSES[small ? "chip_small" : "chip_large"]!.nominal[3];
  const all = [...pads.map((p) => padBox(p)), ...holes.map((h) => holeBox(h)), { x0: -Math.max(hx, over / 2), y0: -hy, x1: Math.max(hx, over / 2), y1: hy }];
  const courtyard = { x0: outward(Math.min(...all.map((b) => b.x0)) - excess), y0: outward(Math.min(...all.map((b) => b.y0)) - excess), x1: outward(Math.max(...all.map((b) => b.x1)) + excess), y1: outward(Math.max(...all.map((b) => b.y1)) + excess) };
  return { lines, polys, courtyard, body: { w, h }, text: { refY: r4(courtyard.y0 - 0.7), valueY: r4(courtyard.y1 + 0.7), fabSize: r4(Math.max(0.25, Math.min(1, roundBase(Math.min(w, h) / 3, 0.01)))) } };
}

/** The maker's entry for a package, unread: undefined when the cell has none. */
export function makerEntry(cell: Pick<LibraryCell, "views">, pkg: string | undefined): unknown {
  const g = cell.views.footprint?.generator;
  if (!g || g.id !== "zhinu.ipc7351b" || !pkg) return undefined;
  const packages = (g.settings as { packages?: Record<string, { maker?: unknown }> } | undefined)?.packages;
  return packages && Object.hasOwn(packages, pkg) ? packages[pkg]?.maker : undefined;
}
/** The packages a cell has maker's pads for, complete or not. */
export const makerPackages = (cell: Pick<LibraryCell, "views">): string[] =>
  Object.keys((cell.views.footprint?.generator?.settings as { packages?: object } | undefined)?.packages ?? {}).filter((pkg) => makerEntry(cell, pkg) !== undefined);

/** The footprint of the maker's pads for a package of a cell, or why there is none. */
export function makerFootprint(library: string, cell: Pick<LibraryCell, "name" | "views" | "symbol" | "revision" | "datasheet">, pkg: string | undefined): MakerResult {
  const entry = makerEntry(cell, pkg);
  if (entry === undefined || !pkg) return { asked: false };
  const read = MakerPads.safeParse(entry);
  if (!read.success) {
    const i = read.error.issues[0]!;
    return { asked: true, why: `the maker's pads can't be read: ${i.path.length ? `${i.path.join(".")}: ` : ""}${i.message}` };
  }
  const m = read.data, stored = cell.views.footprint?.byPackage[pkg];
  try {
    const pads = padsOf(m), notes: string[] = [];
    const pins = [...new Map(cell.symbol.pins.map((p) => [stored?.pinMap?.[p.number] ?? p.number, p.name])).entries()];
    const lost = pins.filter(([n]) => !pads.some((p) => p.number === n)).map(([n]) => n);
    if (lost.length) throw new Incomplete(`no pad for pin${lost.length === 1 ? "" : "s"} ${lost.join(", ")}`);
    if (m.mark !== undefined && !pads.some((p) => p.number === m.mark)) throw new Incomplete(`the marked pad ${m.mark} isn't one of its pads`);
    for (let i = 0; i < pads.length; i++) for (let j = i + 1; j < pads.length; j++) {
      const a = pads[i]!, b = pads[j]!, gap = r4(gapOf(padBox(a), padBox(b)));
      if (a.number !== b.number && gap < MIN_GAP && !samePad(a, b)) throw new Incomplete(`pads ${a.number} and ${b.number} are ${gap} mm apart`);
    }
    const holes: LandHole[] = (m.holes ?? []).map((h) => ({ x: r4(h.x), y: r4(h.y), d: r4(h.d) }));
    for (const h of holes) for (const p of pads) {
      // From the round hole itself, not its box.
      const b = padBox(p), gap = r4(Math.hypot(Math.max(0, b.x0 - h.x, h.x - b.x1), Math.max(0, b.y0 - h.y, h.y - b.y1)) - h.d / 2);
      if (gap < MIN_GAP) throw new Incomplete(`the hole at ${h.x}, ${h.y} is ${Math.max(0, gap)} mm from pad ${p.number}`);
    }
    const reach = 2 * Math.max(...pads.map((p) => Math.abs(p.x) + p.w / 2)), over = most(m.body.over ?? m.body.L);
    if (!m.leads?.cols && over > reach + 1e-9) notes.push(`The longest part (${r4(over)} mm) ends past the maker's pads (${r4(reach)} mm over them)`);
    // Two pads: the mark asked for, or the pin named K (the cathode); more: pad 1.
    const k = pins.find(([, name]) => name === "K")?.[0];
    const mark = pads.find((p) => p.number === (m.mark ?? (pads.length > 2 ? "1" : k)));
    const ep = pads.find((p) => p.heatsink), drawn = pasteOf(m.paste, pads), paste = drawn ?? (ep ? exposedPaste(ep.w, ep.h) : []);
    if (ep && !drawn) notes.push(`Pad ${ep.number} (${ep.w} x ${ep.h} mm) gets four solder paste openings by Qixi's rule: none are given for it. Look in the datasheet before you order a stencil`);
    if (ep && drawn && !drawn.some((o) => Math.abs(o.x - ep.x) <= ep.w / 2 && Math.abs(o.y - ep.y) <= ep.h / 2)) throw new Incomplete(`no paste opening on the exposed pad ${ep.number}`);
    const sizes = pads.map((p) => p.w * p.h).sort((a, b) => a - b), middle = sizes[(sizes.length - 1) >> 1]!;
    for (const p of pads) if (p.layers.includes("F.Paste") && p.w * p.h >= Math.max(LARGE_AREA, LARGE * middle)) notes.push(`Pad ${p.number} (${p.w} x ${p.h} mm) gets one solder paste opening as large as itself: no smaller ones are given for it. Look in the datasheet before you order a stencil`);
    for (const n of new Set(pads.map((p) => p.number))) if (!pins.some(([pin]) => pin === n)) notes.push(`Pad ${n} has no pin in the symbol, so nothing connects it: look in the datasheet what it belongs to`);
    if (m.differs) notes.push(`Not as the maker draws it: ${m.differs}`);
    const shape = {
      description: `${cell.name} ${pkg}: the maker's pads (datasheet page ${m.page})${m.differs ? `, but ${m.differs}` : ""}; outline, silkscreen and courtyard by rule, made by Qixi`, tags: `${pkg} qixi maker`,
      pads, paste, ...(holes.length ? { holes } : {}), ...outlineOf(pads, m, mark, holes), ...(cell.datasheet ? { datasheet: cell.datasheet } : {}),
    };
    const name = `${`${cell.name}_${pkg}`.replace(/[^\w.+-]+/g, "_")}_${inputsHash(shape).slice(0, 8)}`;
    const footprint: PartFootprint = { name, ...shape, from: { library, cell: cell.name, package: pkg, revision: cell.revision, page: m.page, ...(stored?.footprint ? { kicad: stored.footprint } : {}) } };
    return { asked: true, libId: partFootprintId(footprint), footprint, notes };
  } catch (e) {
    if (e instanceof Incomplete) return { asked: true, why: e.message };
    throw e;
  }
}

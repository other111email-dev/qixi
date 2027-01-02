/**
 * A design's library stack and part bindings (D0206 rule 3 and 7, D0207),
 * saved with the design in `libraries.json` (design format v20). Kept apart
 * from library.ts so model.ts can use it without an import cycle.
 *
 * Portable (D0019).
 */
import { z } from "zod";
import { PartFootprint, partFootprintId } from "./part-footprint.ts";
import { SymbolStyle } from "./symbol-style.ts";

/** The library shipped with Zhinü (generic-library.ts). */
export const GENERIC_LIBRARY = "generic";

/**
 * KiCad 9's symbol libraries as one read-only library (batch 14 item 22, D0335): "KiCad 9", its categories KiCad's own libraries (Device, Oscillator, …), its cells their symbols
 * by KiCad libId ("Oscillator:XO32"). Read from a KiCad install, else from the
 * copy shipped with Qixi (D0523); absent when there is neither.
 */
export const KICAD_LIBRARY = "kicad9";
export const KICAD_LIBRARY_TITLE = "KiCad 9";

/** How to get KiCad's libraries where they're missing (Q0041, D0523): Qixi Setup ships them, so mostly a source checkout. */
export const kicadLibrariesHowTo = (kind: "symbol" | "footprint"): string =>
  `Qixi Setup brings KiCad's libraries with it: if they have gone missing, run Setup again. On a Qixi server, whoever runs it adds them (the guide to setting up a server says how; from source too). A KiCad 9 install is used too (or set KICAD9_${kind.toUpperCase()}_DIR to its ${kind}s folder; when that is set, only that folder is looked at).`;

/**
 * The stack as used (D0335): KiCad's library comes after the design's own libraries and the
 * generic one, as a fallback, whenever it is there and the design's stack doesn't place it.
 * Taking it out of the stack means setting it to "never" (it stays listed, so it never seems to vanish).
 */
export function withInstalled(stack: readonly StackEntry[], kicadInstalled: boolean): StackEntry[] {
  const s = normalizeStack(stack);
  return kicadInstalled && !s.some((e) => e.library === KICAD_LIBRARY) ? [...s, { library: KICAD_LIBRARY, policy: "fallback" }] : s;
}

export const LibraryPolicy = z.enum(["prefer", "fallback", "never"]);
export type LibraryPolicy = z.infer<typeof LibraryPolicy>;

export const StackEntry = z.object({ library: z.string().min(1), policy: LibraryPolicy });
export type StackEntry = z.infer<typeof StackEntry>;

/** A placed part is this library cell (and package). `from`: the generic or n-port cell it was bound from (D0206 rule 7). */
export const PartBinding = z.object({
  library: z.string().min(1),
  cell: z.string().min(1),
  package: z.string().optional(),
  /** Parameter values given when placed ("value": "330"). */
  parameters: z.record(z.string(), z.string()).default({}),
  from: z.object({ library: z.string(), cell: z.string(), package: z.string().optional() }).optional(),
  /**
   * The cell revision this part uses (design format v22, D0368): a newer revision of the cell is offered,
   * never taken silently (D0347 point 6). Designs from before v22 pin revision 1.
   */
  revision: z.number().int().positive().optional(),
  /**
   * A generated view (D0369): which generator made the placed symbol, its version and the hash of its
   * inputs, so the same inputs give the same symbol and a newer generator says what it would change.
   */
  generated: z.object({ view: z.string(), generator: z.string(), version: z.number().int(), inputs: z.string() }).optional(),
  /**
   * The order numbers and footprint the library gave it, by field (design format v31, D0557): what differs is a person's
   * and is never touched, and a number the library takes back is known to be its own. Parts from before have none.
   */
  gave: z.record(z.string(), z.string()).optional(),
  /** Why (an agent's fallback reason, D0206 rule 6). */
  why: z.string().optional(),
  by: z.string().optional(),
  at: z.string().optional(),
});
export type PartBinding = z.infer<typeof PartBinding>;

/** An order number, and the value its part had when it was given (D0557). */
export const NumberFor = z.object({ number: z.string(), value: z.string() });
export type NumberFor = z.infer<typeof NumberFor>;

/** A library just said which numbers are this part's: nothing is left to check about those (D0557). */
export function numbersVouched(l: DesignLibraries, uuid: string, gave: Readonly<Record<string, string>> | undefined): void {
  const kept = l.orderFor?.[uuid];
  if (!kept || !gave) return;
  for (const [f, k] of Object.entries(kept)) if (gave[f] === k.number) delete kept[f];
  if (!Object.keys(kept).length) delete l.orderFor![uuid];
}

export const DesignLibraries = z.object({
  /** Libraries in priority order. The generic library is always in it. */
  stack: z.array(StackEntry),
  /** Placed part (symbol uuid) → its library cell. */
  bindings: z.record(z.string(), PartBinding).default({}),
  /** The design's symbol style (v21, D0331): overrides the person's when placing, and is what exports draw. Absent = each person's own. */
  style: SymbolStyle.optional(),
  /** Footprints the design carries itself (v31, D0556), by id (`Qixi_Parts:<name>`): a library part's pads from its maker, kept whether the part uses them or KiCad's. */
  footprints: z.record(z.string(), PartFootprint).optional(),
  /** Order numbers that stayed when a part's value changed (v31, D0557), by symbol uuid and field: to be checked (order-doubt.ts). */
  orderFor: z.record(z.string(), z.record(z.string(), NumberFor)).optional(),
});
export type DesignLibraries = z.infer<typeof DesignLibraries>;

/** The stack a design gets when it doesn't say (v19 designs, new designs): the generic library only. */
export const defaultStack = (): StackEntry[] => [{ library: GENERIC_LIBRARY, policy: "prefer" }];
export const defaultLibraries = (): DesignLibraries => ({ stack: defaultStack(), bindings: {} });

/** Duplicates dropped (first wins); the generic library added last as `fallback` when missing. */
export function normalizeStack(stack: readonly StackEntry[]): StackEntry[] {
  const seen = new Set<string>();
  const out = stack.filter((e) => !seen.has(e.library) && seen.add(e.library));
  if (!seen.has(GENERIC_LIBRARY)) out.push({ library: GENERIC_LIBRARY, policy: out.length ? "fallback" : "prefer" });
  return out;
}

/** Keep a footprint with the design (D0556). One that is there stays: its name says its numbers. */
export function keepPartFootprint(l: { footprints?: Record<string, PartFootprint> | undefined }, fp: PartFootprint): void {
  const id = partFootprintId(fp);
  if (!Object.hasOwn(l.footprints ?? {}, id)) (l.footprints ??= {})[id] = fp;
}

export const isDefaultLibraries = (l: DesignLibraries | undefined) =>
  !l || (Object.keys(l.bindings).length === 0 && !l.style && !Object.keys(l.footprints ?? {}).length && !Object.keys(l.orderFor ?? {}).length && JSON.stringify(l.stack) === JSON.stringify(defaultStack()));

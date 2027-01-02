/**
 * Release-check rules for part libraries (D0206 rule 8, D0215): before a
 * design is ordered, every part should be a real, checked part from a library
 * the design means to use. The release check (release.ts, D0087) lists:
 *
 * - **still generic**: a part bound to a generic cell (R, C, an op-amp …): it
 *   simulates and has a footprint, but no MPN, so it can't be bought;
 * - **n-port without a real part**: an n-port block (D0212) not yet bound to
 *   a real part or a cell of one's own;
 * - **from a fallback library**: a part from a library this design's stack
 *   marks `fallback` (an "all ADI" design with one part from elsewhere);
 * - **unverified library part**: a part whose library cell nobody has
 *   verified yet (D0016), when the caller can look cells up;
 * - **known mistake**: a part made with a version of its library cell that
 *   was found wrong later (`revisions[].mistake`, Qixi Q0573).
 *
 * Each item says how to fix it. Still generic and n-port block (not buyable)
 * are blockers; fallback and unverified are warnings, like unverified AI
 * work elsewhere. They block exports only when a person set `release.block`.
 *
 * A part whose binding names a real cell but whose symbol is still the generic
 * one (an agent's bind that was dropped: proposals restore the part, not its
 * binding) counts as still generic.
 *
 * Portable (D0019): cells of workspace libraries come through `cells`, which
 * a host passes when it can read them; without it the generic and fallback
 * rules still run.
 */
import { genericLibrary } from "./generic-library.ts";
import { GENERIC_KICAD_LIB, GENERIC_LIBRARY, normalizeStack, type CellRevision, type PartKind } from "./library.ts";
import type { Project } from "./model.ts";

/** What the release check needs to know about a library cell. */
export interface ReleaseCellInfo {
  kind: PartKind;
  /** The cell has an MPN. */
  buyable: boolean;
  verification: string;
  /** Versions found wrong later (Q0573): version → what is wrong. */
  mistakes?: Record<number, string>;
}

/** A cell's versions with a known mistake, for `ReleaseCellInfo.mistakes`. */
export const mistakesOf = (revisions: readonly CellRevision[] | undefined): Pick<ReleaseCellInfo, "mistakes"> => {
  const bad = (revisions ?? []).filter((r) => r.mistake);
  return bad.length ? { mistakes: Object.fromEntries(bad.map((r) => [r.revision, r.mistake!])) } : {};
};

/** Looks up a cell of a workspace library (undefined: not known here). */
export type ReleaseCells = (library: string, cell: string) => ReleaseCellInfo | undefined;

export type LibraryReleaseKind = "generic-part" | "nport-part" | "fallback-part" | "unverified-part" | "mistaken-part";

export interface LibraryReleaseItem {
  kind: LibraryReleaseKind;
  severity: "blocker" | "warning";
  id: string;
  text: string;
  where: string[];
}

/** What `releaseCellsFor` asks the host for: a workspace library cell (the `libraries.cell` command's answer), undefined when it isn't there. */
export type FetchReleaseCell = (library: string, cell: string) => Promise<{ kind: PartKind; sourcing?: { mpn?: string }; revisions?: CellRevision[]; provenance: { verification: { level: string } } } | undefined>;

/**
 * Looks up the workspace cells of a design's bound parts once, through the host (the session's
 * `libraries.cell` command), so a caller that runs the release check synchronously (the web's `/check`,
 * the agent's release_check) has the unverified-part rule too (D0215). A cell that can't be read is
 * left out (not known here), as without a lookup.
 */
export async function releaseCellsFor(project: Project, fetch: FetchReleaseCell): Promise<ReleaseCells> {
  const cells = new Map<string, ReleaseCellInfo>();
  for (const b of Object.values(project.libraries?.bindings ?? {})) {
    const k = `${b.library}:${b.cell}`;
    if (b.library === GENERIC_LIBRARY || cells.has(k)) continue;
    const c = await fetch(b.library, b.cell).catch(() => undefined);
    if (c) cells.set(k, { kind: c.kind, buyable: !!c.sourcing?.mpn, verification: c.provenance.verification.level, ...mistakesOf(c.revisions) });
  }
  return (l, c) => cells.get(`${l}:${c}`);
}

const isNport = (cell: string) => /^n-?port/i.test(cell);

/** The library rules' items, in designator order. */
export function libraryReleaseItems(project: Project, cells?: ReleaseCells): LibraryReleaseItem[] {
  const libs = project.libraries;
  if (!libs || !Object.keys(libs.bindings).length) return [];
  const stack = normalizeStack(libs.stack);
  const policy = (l: string) => stack.find((e) => e.library === l)?.policy;
  const generic = genericLibrary();
  const info = (library: string, cell: string): ReleaseCellInfo | undefined => {
    if (library === GENERIC_LIBRARY) {
      const c = generic.cells[cell];
      return c ? { kind: c.kind, buyable: false, verification: c.provenance.verification.level } : isNport(cell) ? { kind: "nport", buyable: false, verification: "unverified" } : undefined;
    }
    return cells?.(library, cell);
  };

  const out: LibraryReleaseItem[] = [];
  const seen = new Set<string>();
  for (const sheet of Object.values(project.sheets)) {
    for (const s of sheet.symbols) {
      const b = libs.bindings[s.uuid];
      if (!b || seen.has(s.uuid)) continue;
      seen.add(s.uuid);
      const ref = s.annotations[0]?.reference ?? s.fields["Reference"] ?? s.uuid.slice(0, 8);
      if (ref.startsWith("#")) continue;
      const c = info(b.library, b.cell);
      if (c?.kind === "power") continue;
      const value = s.fields["Value"];
      const what = `${b.library}:${b.cell}${b.package ? ` ${b.package}` : ""}`;
      const pol = policy(b.library);
      // A real binding on a part still drawn with a generic symbol: the bind didn't stay (a dropped proposal).
      const notApplied = b.library !== GENERIC_LIBRARY && s.libId.startsWith(`${GENERIC_KICAD_LIB}:`);
      const nport = c?.kind === "nport" || (!c && isNport(b.cell));
      if (nport && (b.library === GENERIC_LIBRARY || c?.buyable === false)) {
        out.push({ kind: "nport-part", severity: "blocker", id: s.uuid, where: [ref], text: `${ref} is an n-port block (${what}) with no real part behind it. Fix: bind it to a real part with the same pins (ask the chat, or the bind_part tool; give a pin map if its pins are numbered differently), or to a cell of your own library.` });
        continue;
      }
      if (b.library === GENERIC_LIBRARY || notApplied) {
        const shown = notApplied ? `${GENERIC_LIBRARY}:${b.from?.cell ?? "?"}` : what;
        out.push({
          kind: "generic-part", severity: "blocker", id: s.uuid, where: [ref],
          text: `${ref}${value ? ` ${value}` : ""} is still a generic part (${shown}), not a buyable one${notApplied ? ` (its binding to ${what} was dropped)` : ""}${pol === "fallback" && b.library === GENERIC_LIBRARY ? "; the stack has the generic library as a fallback" : ""}. Fix: bind it to a real part with an MPN and LCSC number from a library in this design's stack (ask the chat, or the bind_part tool).`,
        });
        continue;
      }
      const mistake = c?.mistakes?.[b.revision ?? 1];
      if (mistake) {
        out.push({ kind: "mistaken-part", severity: "warning", id: s.uuid, where: [ref], text: `${ref} is version ${b.revision ?? 1} of ${what}, which has a known mistake: ${mistake}. Fix: look at the newer version in the Library view and take it, or check that the mistake doesn't matter here.` });
      }
      if (pol === "fallback") {
        out.push({ kind: "fallback-part", severity: "warning", id: s.uuid, where: [ref], text: `${ref} is ${what}, from ${b.library}, which this design's stack uses only as a fallback. Fix: bind it to a part from a preferred library, or make ${b.library} preferred in the Library view's Library column (the stack) if that's what you want.` });
      }
      if (c && c.verification !== "verified") {
        out.push({ kind: "unverified-part", severity: "warning", id: s.uuid, where: [ref], text: `${ref} is library part ${what}, which nobody has verified yet (${c.verification}). Fix: check its symbol, pins, footprint and sourcing against the datasheet, then verify the cell in ${b.library}.` });
      }
    }
  }
  const num = (r: string) => r.replace(/\d+/g, (d) => d.padStart(8, "0"));
  return out.sort((a, b) => num(a.where[0]!).localeCompare(num(b.where[0]!)));
}

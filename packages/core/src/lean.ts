/**
 * The lean project (zhinu/v3, D0204): a design's state without each sheet's KiCad compatibility text
 * (`SheetDoc.kicad`: the original S-expressions of every item and embedded library symbol, kept only so
 * exports and re-imports preserve what Zhinü doesn't model). For the KiCad `vme-wren` demo that text is
 * 26 of the 40 MB of `state.get`, and nothing in a window reads it: export, re-import and placing a part
 * the design already uses all run in the engine, which keeps the full project.
 *
 * A connection that speaks zhinu/v3 gets `leanProject` from `state.get` and `leanPatches` in `txn`, so
 * its copy stays consistent: no patch reaches into a `kicad` block it doesn't have.
 */
import type { Patch } from "immer";
import type { LibSymbol, Project, SheetDoc } from "./model.ts";

const leanSheet = (s: SheetDoc): SheetDoc => {
  if (!s || typeof s !== "object" || !("kicad" in s)) return s;
  const { kicad: _, ...rest } = s;
  return rest as SheetDoc;
};

const leanSheets = (sheets: Record<string, SheetDoc>): Record<string, SheetDoc> => {
  if (!sheets || typeof sheets !== "object") return sheets;
  let out: Record<string, SheetDoc> | undefined;
  for (const [f, s] of Object.entries(sheets)) {
    const l = leanSheet(s);
    if (l !== s) (out ??= { ...sheets })[f] = l;
  }
  return out ?? sheets;
};

/** The project without its sheets' KiCad text. Shares everything else with `p` (no deep copy). */
export function leanProject(p: Project): Project {
  const sheets = leanSheets(p.sheets);
  return sheets === p.sheets ? p : { ...p, sheets };
}

/** Is this project lean (no sheet has KiCad text)? */
export const isLean = (p: Project): boolean => Object.values(p.sheets).every((s) => !s.kicad);

/**
 * The patches as a lean copy needs them: patches inside a sheet's `kicad` are dropped, and values that
 * hold whole sheets (or the whole project) are made lean.
 */
export function leanPatches(patches: Patch[]): Patch[] {
  let out: Patch[] | undefined;
  patches.forEach((p, i) => {
    const path = p.path;
    let next: Patch | null = p;
    if (path.length >= 3 && path[0] === "sheets" && path[2] === "kicad") next = null;
    else if ("value" in p && p.value !== undefined) {
      if (path.length === 0) next = { ...p, value: leanProject(p.value as Project) };
      else if (path.length === 1 && path[0] === "sheets") next = { ...p, value: leanSheets(p.value as Record<string, SheetDoc>) };
      else if (path.length === 2 && path[0] === "sheets") next = { ...p, value: leanSheet(p.value as SheetDoc) };
      if (next && next.value === p.value) next = p;
    }
    if (next !== p) {
      out ??= patches.slice(0, i);
    }
    if (out && next) out.push(next);
  });
  return out ?? patches;
}

/**
 * Library symbols sent once (batch-6 B): a design's sheets each embed the library symbols they use, mostly the
 * same ones (vme-wren: 4.4 MB over 36 sheets, 1.5 MB of them different). `symbols` holds each once; `sheets` says
 * which of them each sheet had. A symbol that differs between sheets under the same id stays in its sheet.
 */
export interface SharedLibSymbols {
  symbols: Record<string, LibSymbol>;
  sheets: Record<string, string[]>;
}

const shared = new WeakMap<Project, { project: Project; libSymbols: SharedLibSymbols }>();

/** The project with its sheets' library symbols moved to one table (`unshareLibSymbols` puts them back). Cached per project. */
export function shareLibSymbols(p: Project): { project: Project; libSymbols: SharedLibSymbols } {
  const hit = shared.get(p);
  if (hit) return hit;
  const symbols: Record<string, LibSymbol> = {};
  const text = new Map<string, string>();
  const json = (l: LibSymbol) => JSON.stringify(l);
  // The first sheet to have an id decides its shared symbol; a sheet with a different one keeps its own.
  for (const s of Object.values(p.sheets)) {
    for (const [id, l] of Object.entries(s.libSymbols ?? {})) {
      if (!(id in symbols)) {
        symbols[id] = l;
        text.set(id, json(l));
      }
    }
  }
  const sheets: Record<string, string[]> = {};
  const out: Record<string, SheetDoc> = {};
  for (const [f, s] of Object.entries(p.sheets)) {
    const own: Record<string, LibSymbol> = {};
    const ids: string[] = [];
    for (const [id, l] of Object.entries(s.libSymbols ?? {})) {
      if (l === symbols[id] || json(l) === text.get(id)) ids.push(id);
      else own[id] = l;
    }
    sheets[f] = ids;
    out[f] = { ...s, libSymbols: own };
  }
  const r = { project: { ...p, sheets: out }, libSymbols: { symbols, sheets } };
  shared.set(p, r);
  return r;
}

/** Each sheet's library symbols back from the shared table (the same objects: no copies). */
export function unshareLibSymbols(p: Project, libs: SharedLibSymbols): Project {
  const sheets: Record<string, SheetDoc> = {};
  for (const [f, s] of Object.entries(p.sheets)) {
    const ids = libs.sheets[f] ?? [];
    sheets[f] = ids.length ? { ...s, libSymbols: { ...Object.fromEntries(ids.flatMap((id) => (libs.symbols[id] ? [[id, libs.symbols[id]!]] : []))), ...s.libSymbols } } : s;
  }
  return { ...p, sheets };
}

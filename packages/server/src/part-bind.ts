/**
 * `part.bind` (D0206 rule 7, D0214): bind a placed part, usually a generic
 * one, to a real library cell. Builds the new part with `placeCell` (symbol,
 * fields, binding), checks the pins (core library-bind.ts), and runs the
 * `libraries.bindPart` command through the session's dispatch, so it is one
 * undo step, in the history, and, for an agent, always a proposal (the
 * session forces it, as for symbol.usePart: sourcing the person hasn't seen).
 */
import {
  type Actor, type BindResult, bindPinCheck, cellDefaultPackage, cellPackages, GENERIC_LIBRARY, genericVariant, type LibraryCell, parametricCell, type LibSymbol, type Methods, mistakesOf, PACKAGE_PARAM, parseValue, placeCell, type Project, type ReleaseCells, sameValue, type SymbolInstance,
} from "@zhinu/core";
import { isTestbench, testbenchTests } from "@zhinu/kb";
import { libSymbolKicad } from "@zhinu/kicad-io";
import type { PartLibraries } from "./part-libraries.ts";
import { cellFor } from "./shared-library/versions.ts";

export interface PartBindHost {
  libraries: PartLibraries;
  project(): Project | undefined;
  dispatch(commands: unknown[], why: string | undefined, client: { actor: Actor }): { created: string[]; seq: number };
  /** Whether this agent's changes wait as proposals (its person's Manual mode, D0380); default: an agent's do. */
  proposes?(actor: Actor): boolean;
}

/** A part by uuid or designator ("R1"), with its sheet's library symbol. */
export function findPart(p: Project, part: string): { sym: SymbolInstance; lib: LibSymbol | undefined } {
  for (const sheet of Object.values(p.sheets)) {
    for (const s of sheet.symbols) {
      if (s.uuid === part || s.fields["Reference"] === part || s.annotations.some((a) => a.reference === part)) return { sym: s, lib: sheet.libSymbols[s.libId] };
    }
  }
  throw new Error(`No part ${part}`);
}

/** Parts whose Value is a number that says which one of a family it is; another part's Value is its name. */
const VALUED = new Set(["resistor", "potentiometer", "capacitor", "inductor", "zener", "fuse"]);

/** What the design says of a placed part besides its value: the size its footprint is, and ratings somebody gave it. */
export interface PlacedSaid { footprint?: string; package?: string; stated?: Record<string, string> }

/** The size a part has on the sheet, by the cell's own names: its footprint says it, else what it was placed as. */
function sizeNow(cell: LibraryCell, was: PlacedSaid): string | undefined {
  const sizes = cellPackages(cell), fp = was.footprint?.trim();
  if (!fp) return was.package;
  const same = Object.keys(sizes).find((k) => sizes[k]!.footprint === fp);
  // "Capacitor_SMD:C_0805_2012Metric": the size in inches, as the families name it.
  const inches = same ?? fp.match(/_(\d{4,5})_\d{4,5}Metric/)?.[1];
  return inches ?? was.package ?? fp.split(":").pop();
}

/**
 * The value, size and ratings a placed part has are the design's, and stay when a family of parts is bound to it
 * (D0585): the row with them is taken. None, or several that differ in something the design doesn't say, is said and
 * not guessed. `given`, `pkg`: what was asked for, which wins.
 */
export function keepsValue(cell: LibraryCell, was: string | undefined, given: Record<string, string> = {}, pkg?: string, placed: PlacedSaid = {}): { parameters?: Record<string, string>; package?: string } {
  const key = Object.entries(cell.parameters).find(([, d]) => d.field === "Value" && !d.fixed)?.[0];
  if (key === undefined || !VALUED.has(cell.kind)) return {};
  const value = given[key] ?? was?.trim();
  // A name or nothing there ("R", "~") says no value; what begins with a digit does, also where it can't be read.
  if (!value || (given[key] === undefined && !/^[.\d]/.test(value))) return {};
  const size = pkg ?? sizeNow(cell, placed);
  const t = cell.table;
  if (!t?.columns.includes(key)) return { parameters: { ...given, [key]: value }, ...(size !== undefined && cellPackages(cell)[size] ? { package: size } : {}) };
  const others = t.columns.filter((c) => c !== key && c !== PACKAGE_PARAM && cell.parameters[c]), sized = t.columns.includes(PACKAGE_PARAM);
  const says: Record<string, string> = { ...placed.stated, ...given };
  const said = (r: (typeof t.rows)[number]) => [...(sized ? [r.values[PACKAGE_PARAM]] : []), ...others.map((c) => r.values[c])].filter(Boolean).join(" ");
  // "330 50V" would be read as 33050: two numbers are no value, only the same words are.
  const readable = !/\d\s+\d/.test(value) && parseValue(value) !== undefined;
  const valued = t.rows.filter((r) => r.values[key] !== undefined && (readable ? sameValue(r.values[key], value) : r.values[key].trim().toLowerCase() === value.toLowerCase()));
  const fits = valued.filter((r) => (!sized || size === undefined || r.values[PACKAGE_PARAM]?.toLowerCase() === size.toLowerCase()) && others.every((c) => says[c] === undefined || (r.values[c] !== undefined && sameValue(r.values[c], says[c]))));
  if (!fits.length) {
    const asked = [sized ? size : undefined, ...others.map((c) => says[c])].filter(Boolean).join(" "), has = [...new Set(valued.map(said))].filter(Boolean);
    const unread = !readable ? ". Only the value belongs in Value, such as 4.7k or 100n" : "";
    throw new Error(`${cell.name} has no ${value}${asked ? ` as ${asked}` : ""}${has.length ? `: it has ${value} as ${has.join(", ")}` : ""}${unread}. Nothing was changed`);
  }
  // Where the design doesn't say, the family's usual size and rating; else it is asked.
  const usualSize = sized && size === undefined ? fits.filter((r) => r.values[PACKAGE_PARAM] === cellDefaultPackage(cell)) : [];
  const inSize = usualSize.length ? usualSize : fits;
  const usual = inSize.filter((r) => others.every((c) => says[c] !== undefined || cell.parameters[c]!.default === undefined || (r.values[c] !== undefined && sameValue(r.values[c], cell.parameters[c]!.default!))));
  const of = usual.length ? usual : inSize;
  const kinds = [...new Set(of.map(said))];
  if (kinds.length > 1) throw new Error(`${cell.name} has ${value} as ${kinds.join(", ")}: say which (${[...(sized ? [PACKAGE_PARAM] : []), ...others].join(", ")}). Nothing was changed`);
  const row = of[0]!, own = row.values[PACKAGE_PARAM];
  return { parameters: { ...given, [key]: value, ...Object.fromEntries(others.flatMap((c) => (row.values[c] !== undefined ? [[c, row.values[c]]] : []))) }, ...(own !== undefined ? { package: own } : {}) };
}

/** Fields a cell writes when placed, other than the ones every part has. */
const cellFieldNames = (fields: Record<string, string>) => Object.keys(fields);

/** Ratings somebody gave a part: a field of that name ("Voltage"), or an input that isn't what its old cell comes with. */
function statedOf(cell: LibraryCell, fields: Record<string, string>, old: { parameters?: Record<string, string> } | undefined, oldCell: LibraryCell | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, def] of Object.entries(cell.parameters)) {
    if (k === PACKAGE_PARAM || def.field === "Value") continue;
    const typed = Object.entries(fields).find(([f]) => f.toLowerCase() === (def.field ?? k).toLowerCase())?.[1]?.trim();
    const had = old?.parameters?.[k], usual = oldCell?.parameters[k]?.default;
    if (typed) out[k] = typed;
    else if (had !== undefined && usual !== undefined && !sameValue(had, usual)) out[k] = had;
  }
  return out;
}

export function partBindHandlers(host: PartBindHost): { "part.bind": (p: Methods["part.bind"]["params"], client: { actor: Actor }) => BindResult } {
  return {
    "part.bind": (p, client) => {
      const project = host.project();
      if (!project) throw new Error("No cell is open");
      const { sym, lib: oldLib } = findPart(project, p.part);
      if (!oldLib) throw new Error(`${p.part}: its library symbol ${sym.libId} is missing`);
      const { lib, cell } = cellFor(host.libraries, project, p.library, p.cell); // a shared part: the version this design has (Q0573)
      if (!cell) throw new Error(`No cell ${p.cell} in library ${p.library}`);
      // As libraries.place (M review fix 4): a proposal or a testbench is never bound to a part.
      if (cell.proposal) throw new Error(`${p.cell} is a proposal by ${cell.proposal.by}: keep it in the library view first (only a person can, D0386)`);
      if (isTestbench(cell)) throw new Error(`${p.cell} is a testbench (it tests ${testbenchTests(cell).join(", ") || "what fits its slot"}), not a part: it can't be bound to a part (Q0045)`);
      const pins = new Set(oldLib.pins.map((x) => x.number)).size;
      // A generic switch, controlled source or battery is drawn for the inputs given (D0511).
      const old = project.libraries?.bindings[sym.uuid];
      const oldOf = (b: typeof old) => {
        if (!b) return undefined;
        try {
          return cellFor(host.libraries, project, b.library, b.cell).cell;
        } catch {
          return undefined; // the old library is gone
        }
      };
      const kept = p.library === GENERIC_LIBRARY ? {} : keepsValue(cell, sym.fields["Value"], p.parameters, p.package ?? p.parameters?.[PACKAGE_PARAM], {
        ...(sym.fields["Footprint"] ? { footprint: sym.fields["Footprint"] } : {}), ...(old?.package ? { package: old.package } : {}), stated: statedOf(cell, sym.fields, old, oldOf(old)),
      });
      const pkg = kept.package ?? p.package, parameters = kept.parameters ?? p.parameters;
      const placed = placeCell(lib, p.library === GENERIC_LIBRARY ? parametricCell(cell, p.parameters) : cell, {
        ...(pkg ? { package: pkg } : {}),
        ...(parameters ? { parameters } : {}),
        ...(p.footprint ? { footprint: p.footprint } : {}),
        ...(cell.kind === "connector" && cell.parameters["pins"] && !cell.parameters["pins"].fixed ? { pins } : {}),
      }, genericVariant);
      const check = bindPinCheck(oldLib, placed.symbol, p.pinMap ?? {});
      if (!check.ok) throw new Error(`Can't bind ${sym.fields["Reference"] ?? p.part} to ${p.library}:${p.cell}: ${check.problems.join("; ")}`);
      // The old cell's own fields that the new one doesn't set (a generic model's Sim.* fields, its LCSC…).
      let oldFields: string[] = [];
      if (old) {
        try {
          const oc = cellFor(host.libraries, project, old.library, old.cell).cell;
          if (oc) oldFields = cellFieldNames(placeCell({ name: old.library }, oc, { ...(old.package ? { package: old.package } : {}) }, genericVariant).fields);
        } catch {
          // the old library is gone: drop nothing
        }
      }
      // Sim fields always go with the old model; sourcing fields always come from the new cell.
      const SOURCING = ["Manufacturer", "MPN", "LCSC", "JLC Class"];
      // The words that describe the part come from the real part too (G40, D0409): its cell's description (else
      // its symbol's), its symbol's keywords and footprint filters; a generic cell's "not a buyable part" never stays.
      const DESCRIBING = ["Description", "ki_keywords", "ki_fp_filters"];
      const describing: Record<string, string> = {};
      // Its first line: the rest is its page in the library.
      const desc = cell.description.trim().split("\n")[0]!.trim() || placed.symbol.fields["Description"]?.trim();
      if (desc) describing["Description"] = desc;
      for (const k of ["ki_keywords", "ki_fp_filters"]) if (placed.symbol.fields[k]?.trim()) describing[k] = placed.symbol.fields[k]!;
      const fields = { ...describing, ...placed.fields };
      const drop = [...new Set([...oldFields, ...Object.keys(sym.fields).filter((k) => /^Sim\./.test(k) || SOURCING.includes(k) || DESCRIBING.includes(k))])].filter((k) => !(k in fields));
      const reference = sym.fields["Reference"] ?? sym.annotations[0]?.reference ?? p.part;
      // Never change what kind of part it is without saying so (D0206 rule 9): an n-port block may become anything.
      const oldCell = old ? (() => { try { return cellFor(host.libraries, project, old.library, old.cell).cell; } catch { return undefined; } })() : undefined;
      if (oldCell && oldCell.kind !== "nport" && oldCell.kind !== cell.kind && !["ic", "module", "other"].includes(cell.kind)) {
        throw new Error(`${reference} is a ${oldCell.kind} (${old!.library}:${old!.cell}); ${p.library}:${p.cell} is a ${cell.kind}. Delete it and place the other part instead`);
      }
      const warnings = [...check.warnings];
      const was = sym.fields["Value"], now = placed.fields["Value"];
      if (was && now && was !== now) warnings.push(`${reference}'s value changes from ${was} to ${now}`);
      const base: BindResult = {
        uuid: sym.uuid, reference, library: p.library, cell: p.cell, ...(placed.binding.package ? { package: placed.binding.package } : {}),
        fields, drop, pinMap: check.map, warnings, applied: false, proposal: host.proposes ? host.proposes(client.actor) : client.actor.kind === "agent",
      };
      if (p.check) return base;
      // (Unnumbered units, "U?", may be another chip's.) Every unit of it, or a dual op amp would be two parts under one name (D0585).
      const units = Object.values(project.sheets).flatMap((d) => d.symbols).filter((s) => s.uuid === sym.uuid || (s.libId === sym.libId && s.unit !== sym.unit && s.fields["Reference"] === sym.fields["Reference"] && /\d$/.test(s.fields["Reference"] ?? "")));
      const r = host.dispatch(units.map(({ uuid }) => ({
        type: "libraries.bindPart",
        args: { uuid, libSymbol: placed.symbol, kicad: libSymbolKicad(placed.symbol), fields, drop, pinMap: check.map, binding: { ...placed.binding, ...(p.why ? { why: p.why } : {}) }, ...(placed.footprint ? { footprint: placed.footprint } : {}) },
      })), p.why ?? `bind ${reference} to ${p.library}:${p.cell}`, client);
      return { ...base, applied: true, seq: r.seq };
    },
  };
}

/** Workspace library cells for the release check's unverified-part rule (D0215). */
export const releaseCells = (libs: PartLibraries): ReleaseCells => (library, cell) => {
  try {
    const c = libs.get(library).cells[cell];
    return c ? { kind: c.kind, buyable: !!c.sourcing?.mpn, verification: c.provenance.verification.level, ...mistakesOf(c.revisions) } : undefined;
  } catch {
    return undefined;
  }
};

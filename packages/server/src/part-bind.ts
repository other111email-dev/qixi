/**
 * `part.bind` (D0206 rule 7, D0214): bind a placed part, usually a generic
 * one, to a real library cell. Builds the new part with `placeCell` (symbol,
 * fields, binding), checks the pins (core library-bind.ts), and runs the
 * `libraries.bindPart` command through the session's dispatch, so it is one
 * undo step, in the history, and, for an agent, always a proposal (the
 * session forces it, as for symbol.usePart: sourcing the person hasn't seen).
 */
import {
  type Actor, type BindResult, bindPinCheck, GENERIC_LIBRARY, genericVariant, parametricCell, type LibSymbol, type Methods, mistakesOf, placeCell, type Project, type ReleaseCells, type SymbolInstance,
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

/** Fields a cell writes when placed, other than the ones every part has. */
const cellFieldNames = (fields: Record<string, string>) => Object.keys(fields);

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
      const placed = placeCell(lib, p.library === GENERIC_LIBRARY ? parametricCell(cell, p.parameters) : cell, {
        ...(p.package ? { package: p.package } : {}),
        ...(p.parameters ? { parameters: p.parameters } : {}),
        ...(p.footprint ? { footprint: p.footprint } : {}),
        ...(cell.kind === "connector" && cell.parameters["pins"] && !cell.parameters["pins"].fixed ? { pins } : {}),
      }, genericVariant);
      const check = bindPinCheck(oldLib, placed.symbol, p.pinMap ?? {});
      if (!check.ok) throw new Error(`Can't bind ${sym.fields["Reference"] ?? p.part} to ${p.library}:${p.cell}: ${check.problems.join("; ")}`);
      // The old cell's own fields that the new one doesn't set (a generic model's Sim.* fields, its LCSC…).
      const old = project.libraries?.bindings[sym.uuid];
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
      const desc = cell.description.trim() || placed.symbol.fields["Description"]?.trim();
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
      const r = host.dispatch([{
        type: "libraries.bindPart",
        args: { uuid: sym.uuid, libSymbol: placed.symbol, kicad: libSymbolKicad(placed.symbol), fields, drop, pinMap: check.map, binding: { ...placed.binding, ...(p.why ? { why: p.why } : {}) }, ...(placed.footprint ? { footprint: placed.footprint } : {}) },
      }], p.why ?? `bind ${reference} to ${p.library}:${p.cell}`, client);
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

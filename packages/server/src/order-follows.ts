/**
 * The order number follows the part (Zhinü D0557), at the one place every change of an open cell goes through: for each
 * library part whose fields these commands change, what core's `orderFollows` says, as commands for the same step.
 */
import { type CommandCall, KICAD_LIBRARY, librariesOf, noValueYet, numbersFor, numbersText, orderFollows, type PartBinding, type Project, type SymbolInstance } from "@zhinu/core";
import type { PartLibraries } from "./part-libraries.ts";
import { cellFor } from "./shared-library/versions.ts";

export function orderCommands(libraries: PartLibraries, project: Project, list: readonly CommandCall[]): { commands: CommandCall[]; notes: string[] } {
  const changes = new Map<string, Record<string, string>>(), whole = new Set<string>();
  for (const c of list) {
    const a = c?.args as { uuid?: unknown; name?: unknown; value?: unknown; fields?: unknown } | undefined;
    if (typeof a?.uuid !== "string") continue;
    if (c.type === "symbol.setField" && typeof a.name === "string" && typeof a.value === "string") changes.set(a.uuid, { ...changes.get(a.uuid), [a.name]: a.value });
    else if (c.type === "symbol.usePart" && a.fields && typeof a.fields === "object") changes.set(a.uuid, { ...changes.get(a.uuid), ...(a.fields as Record<string, string>) });
    else if (c.type.startsWith("libraries.")) whole.add(a.uuid); // placed anew from its cell: its numbers come with it
  }
  if (!changes.size) return { commands: [], notes: [] };
  const { bindings } = librariesOf(project);
  const parts = Object.values(project.sheets).flatMap((d) => d.symbols.flatMap((s): Changed[] => {
    const given = changes.get(s.uuid), binding = bindings[s.uuid];
    return given && !whole.has(s.uuid) ? [{ uuid: s.uuid, ...(binding ? { binding } : {}), before: s.fields, unset: noValueYet(s, d.libSymbols[s.libId]), given, reference: given["Reference"] ?? nameOf(s) }] : [];
  }));
  return follow(libraries, project, parts);
}

/**
 * The same for what KiCad's files bring back (`cell.reimport`): `sheets` as merged. A part copied in KiCad has a new id
 * and nothing that says which library part it is; the same symbol with the same order number is the same part.
 */
export function reimportCommands(libraries: PartLibraries, project: Project, sheets: Project["sheets"]): { commands: CommandCall[]; notes: string[] } {
  const { bindings, orderFor } = librariesOf(project), all = (d: Project["sheets"]) => Object.values(d).flatMap((x) => x.symbols);
  const was = new Map(all(project.sheets).map((s) => [s.uuid, s])), bound = [...was.values()].sort((a, b) => Number(!!bindings[b.uuid]) - Number(!!bindings[a.uuid]));
  const symbols = Object.assign({}, ...Object.values(project.sheets).map((d) => d.libSymbols)) as Project["sheets"][string]["libSymbols"];
  const parts: Changed[] = [], commands: CommandCall[] = [];
  for (const s of all(sheets)) {
    const own = was.get(s.uuid), from = own ?? bound.find((b) => b.libId === s.libId && ["LCSC", "MPN"].some((f) => !!b.fields[f] && b.fields[f] === s.fields[f]));
    const binding = from && bindings[from.uuid];
    if (!from) continue;
    const given = Object.fromEntries([...new Set([...Object.keys(from.fields), ...Object.keys(s.fields)])].filter((k) => (from.fields[k] ?? "") !== (s.fields[k] ?? "")).map((k) => [k, s.fields[k] ?? ""]));
    if (!own && binding) {
      const { by: _by, at: _at, why: _why, ...rest } = binding;
      commands.push({ type: "libraries.bind", args: { uuid: s.uuid, binding: { ...rest, why: `copied in KiCad from ${nameOf(from)}` } } } as CommandCall);
    }
    if (Object.keys(given).length || (!own && orderFor?.[from.uuid])) parts.push({ uuid: s.uuid, ...(binding ? { binding } : {}), from: from.uuid, before: from.fields, unset: noValueYet(from, symbols[from.libId]), given, reference: nameOf(s), outside: true });
  }
  const r = follow(libraries, project, parts);
  return { commands: [...commands, ...r.commands], notes: r.notes };
}

const nameOf = (s: SymbolInstance) => s.annotations[0]?.reference ?? s.fields["Reference"] ?? "This part";

interface Changed {
  uuid: string;
  /** Its library part; none: nothing says which number fits another value. */
  binding?: PartBinding;
  /** The part it was copied from, whose numbers it has. */
  from?: string;
  before: Record<string, string>;
  /** It had no value yet: the symbol's own word. */
  unset: boolean;
  /** The fields that are written, with their new values. */
  given: Record<string, string>;
  reference: string;
  outside?: boolean;
}

function follow(libraries: PartLibraries, project: Project, parts: readonly Changed[]): { commands: CommandCall[]; notes: string[] } {
  const commands: CommandCall[] = [], notes: string[] = [], { footprints, orderFor } = librariesOf(project), said = new Set<string>();
  const say = (text: string | undefined) => void (text && !said.has(text) && (said.add(text), notes.push(text))); // a part of several units says it once
  for (const { uuid, from, binding, before, unset: blank, given, reference, outside } of parts) {
    const unset = blank && !["LCSC", "MPN"].some((f) => before[f] && binding?.gave?.[f] === before[f]); // a number its library gave was for this very part
    const after = { ...before, ...given }, had = orderFor?.[uuid] ?? orderFor?.[from ?? ""];
    // The numbers nobody can say still fit are kept in mind with the value they were given for, until somebody checks.
    const inMind = (left?: readonly string[], own: Record<string, string> = after) => {
      const now = numbersFor({ had, before, after: own, unset, given: new Set(Object.keys(given)), ...(left ? { left } : {}) });
      const numbers = now === undefined && !orderFor?.[uuid] ? had : now; // a copy takes its original's along; null is "checked"
      if (numbers !== undefined) commands.push({ type: "libraries.orderFor", args: { uuid, numbers } } as CommandCall);
      return numbers === undefined ? had : numbers;
    };
    if (!binding || binding.library === KICAD_LIBRARY) { // KiCad's symbols give no numbers
      const numbers = inMind();
      if (given["Value"] !== undefined && given["Value"] !== before["Value"]) say(numbersText(reference, after, numbers ?? undefined));
      continue;
    }
    let cell;
    try {
      cell = cellFor(libraries, project, binding.library, binding.cell).cell;
    } catch {
      // Its library isn't here or can't be read: nothing says which number fits.
    }
    if (!cell) {
      inMind();
      const number = after["LCSC"] || after["MPN"];
      if (number && ["Value", "Footprint"].some((f) => !(unset && f === "Value") && given[f] !== undefined && given[f] !== before[f])) say(`${reference}'s order number ${number} stayed: ${binding.library}:${binding.cell} can't be read here, so check that it still fits.`);
      continue;
    }
    const r = orderFollows({ reference, library: binding.library, cell, binding, before, after, given: new Set(Object.keys(given)), ...(outside ? { outside } : {}), ...(unset ? { unset } : {}), ...(footprints ? { footprints } : {}) });
    inMind(r?.check ?? [], { ...after, ...r?.set });
    if (!r) continue;
    for (const [name, value] of Object.entries(r.set)) commands.push({ type: "symbol.setField", args: { uuid, name, value } } as CommandCall);
    if (r.binding) {
      const { by: _by, at: _at, ...rest } = binding;
      commands.push({ type: "libraries.bind", args: { uuid, binding: { ...rest, ...r.binding } } } as CommandCall);
    }
    say(r.text);
  }
  return { commands, notes };
}

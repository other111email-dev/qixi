/**
 * PWR_FLAG symbols → the "powered" net property (D0332): used by the v20 → v21 migration and the KiCad
 * importer. Kept apart from power-nets.ts because it needs connectivity (which model.ts can't import).
 *
 * Portable (D0019).
 */
import { computeNetlist } from "./connectivity.ts";
import type { Project } from "./model.ts";
import { isPowerFlag } from "./power-nets.ts";

/** The nets that carry a PWR_FLAG symbol, each with the flag symbols on it. */
export function flaggedNets(project: Project): Map<string, string[]> {
  const flags = new Set<string>();
  for (const doc of Object.values(project.sheets)) for (const s of doc.symbols) {
    const lib = doc.libSymbols[s.libId];
    if (lib && isPowerFlag(lib)) flags.add(s.uuid);
  }
  const out = new Map<string, string[]>();
  if (!flags.size) return out;
  for (const p of computeNetlist(project).ercPins) {
    if (!flags.has(p.symbolUuid) || !p.netName) continue;
    out.set(p.netName, [...new Set([...(out.get(p.netName) ?? []), p.symbolUuid])]);
  }
  return out;
}

/** Mark every net with a PWR_FLAG as powered (inferred), keeping what's already said. Returns the nets marked. */
export function flagsToPowered(project: Project, by: string, at: string): string[] {
  const done: string[] = [];
  for (const net of flaggedNets(project).keys()) {
    project.nets ??= {};
    if (project.nets[net]?.powered) continue;
    project.nets[net] = { ...(project.nets[net] ?? {}), powered: { by, at, inferred: true, why: "From a PWR_FLAG symbol on this net (KiCad's way of saying it is powered from outside); the symbol isn't drawn" } };
    done.push(net);
  }
  return done;
}

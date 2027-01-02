/**
 * Whose a project or an example's copy is, on a Qixi where people sign in (Q0074): so that new things start as a person's
 * own there. It decides defaults and what is said beside a name; nothing is hidden or locked by it. It goes by names, so it must
 * never decide what someone may do: that is access/ (a new person under a removed one's name counts as the same here).
 */
import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Actor } from "@zhinu/core";
import { PROJECTS_DIR, readCellReadme } from "@zhinu/kb";
import { readProjectMeta } from "@zhinu/kb-host";
import { samePerson } from "./access/store.ts";
import { itemDir, scanWorkspace } from "./workspace.ts";

/** The person asking, and the names of those who may sign in: a record may name a tool or a model instead. */
export interface Asker { person: string; people: readonly string[] }

const known = (name: unknown, a: Asker): string | undefined => (typeof name === "string" ? [a.person, ...a.people].find((p) => samePerson(p, name)) : undefined);
export const isMine = (by: string | undefined, a: Asker): boolean => by !== undefined && samePerson(by, a.person);

/** What a new project's README notes of who made it: a person, or an agent and the person it works for. */
export const madeBy = (a: Actor): { by: string; onBehalfOf?: string } => (a.kind === "human" ? { by: a.id } : { by: a.model, ...(a.onBehalfOf ? { onBehalfOf: a.onBehalfOf } : {}) });
/** The same as a new cell's README says it. */
export const cellMadeBy = (a: Actor, at: string): Record<string, string> => {
  const { by, onBehalfOf } = madeBy(a);
  return { by, ...(onBehalfOf ? { on_behalf_of: onBehalfOf } : {}), date: at };
};

/** Who made a project, or had it made by an agent; undefined: not known. */
export function projectBy(dir: string, a: Asker): string | undefined {
  const p = readProjectMeta(dir)?.provenance;
  return known(p?.onBehalfOf, a) ?? known(p?.by, a);
}

/** Who made the folder a cell is in, or the nearest one above it that says so. */
function folderBy(cell: string, a: Asker): string | undefined {
  for (let d = dirname(cell); basename(d) !== PROJECTS_DIR && dirname(d) !== d; d = dirname(d)) {
    const by = projectBy(d, a);
    if (by) return by;
  }
  return undefined;
}

/** Who added an example's copy: its README says, or, before it did, who made the project it came in (`ownProject`: not an assembly example's, whose project is a copy too and names who drew it for Qixi). */
export function exampleBy(cell: string, meta: Record<string, unknown>, a: Asker, ownProject = true): string | undefined {
  return known(meta["exampleBy"], a) ?? (ownProject ? folderBy(cell, a) : undefined);
}

/**
 * Who made a cell, as far as it is written down (Qixi Q0101): the example's README, a mechanical cell's provenance, the
 * schematic's first saved change. Its project's maker only when none is written down: another person's name there, also of
 * somebody who isn't here any more, means it isn't theirs. Undefined: not known.
 */
export function cellBy(kb: string, dir: string, a: Asker): string | undefined {
  const cell = join(kb, dir);
  const read = <T>(f: () => T): T | undefined => {
    try {
      return f();
    } catch {
      return undefined;
    }
  };
  const meta = read(() => readCellReadme(readFileSync(join(cell, "README.md"), "utf8"))?.meta), p = meta?.["provenance"] as Record<string, unknown> | undefined;
  const first = read(() => {
    const at = join(cell, "views/schematic/history"), file = readdirSync(at).filter((f) => f.endsWith(".jsonl")).sort()[0]!;
    const line = JSON.parse(readFileSync(join(at, file), "utf8").split("\n")[0]!) as { actor?: Actor };
    return line.actor && (line.actor.kind === "human" ? line.actor.id : line.actor.onBehalfOf);
  });
  if (!meta && first === undefined) return undefined; // being made this moment, or it can't be read
  const written = [meta?.["exampleBy"], p?.["on_behalf_of"], p?.["onBehalfOf"], p?.["for"], p?.["by"], first].filter((x) => typeof x === "string" && x);
  return written.length ? written.map((x) => known(x, a)).find(Boolean) : folderBy(cell, a);
}

/** Who added each example's copy among the cells, by the cell's id. */
export function examplesBy(kb: string, a: Asker, ws = scanWorkspace(kb)): Map<string, string> {
  return new Map(ws.flatMap((w) => {
    if (!w.own) return [];
    const cell = itemDir(w.dir);
    try {
      const meta = readCellReadme(readFileSync(join(cell, "README.md"), "utf8"))?.meta, by = meta?.["example"] ? exampleBy(cell, meta, a) : undefined;
      return by ? [[w.id, by] as const] : [];
    } catch {
      return [];
    }
  }));
}

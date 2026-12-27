/**
 * Whose a project or an example's copy is, on a Qixi where people sign in (Q0074): so that new things start as a person's
 * own there. It decides defaults and what is said beside a name; nothing is hidden or locked by it. It goes by names, so it must
 * never decide what someone may do: that is access/ (a new person under a removed one's name counts as the same here).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Actor } from "@zhinu/core";
import { readCellReadme } from "@zhinu/kb";
import { readProjectMeta } from "@zhinu/kb-host";
import { samePerson } from "./access/store.ts";
import { itemDir, scanWorkspace } from "./workspace.ts";

/** The person asking, and the names of those who may sign in: a record may name a tool or a model instead. */
export interface Asker { person: string; people: readonly string[] }

const known = (name: unknown, a: Asker): string | undefined => (typeof name === "string" ? [a.person, ...a.people].find((p) => samePerson(p, name)) : undefined);
export const isMine = (by: string | undefined, a: Asker): boolean => by !== undefined && samePerson(by, a.person);

/** What a new project's README notes of who made it: a person, or an agent and the person it works for. */
export const madeBy = (a: Actor): { by: string; onBehalfOf?: string } => (a.kind === "human" ? { by: a.id } : { by: a.model, ...(a.onBehalfOf ? { onBehalfOf: a.onBehalfOf } : {}) });

/** Who made a project, or had it made by an agent; undefined: not known. */
export function projectBy(dir: string, a: Asker): string | undefined {
  const p = readProjectMeta(dir)?.provenance;
  return known(p?.onBehalfOf, a) ?? known(p?.by, a);
}

/** Who added an example's copy: its README says, or, before it did, who made the project it came in (`ownProject`: not an assembly example's, whose project is a copy too and names who drew it for Qixi). */
export function exampleBy(cell: string, meta: Record<string, unknown>, a: Asker, ownProject = true): string | undefined {
  return known(meta["exampleBy"], a) ?? (ownProject ? projectBy(join(cell, ".."), a) : undefined);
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

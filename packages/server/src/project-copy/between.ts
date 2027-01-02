/**
 * A project copied or moved to another knowledge base of the same server (Qixi Q0118). It goes as the file that a
 * project goes to another Qixi in (Q0063), but no person's computer is on its way: the one process writes it, the front
 * passes its place on, the other reads it. So what comes in is what stood in the first, which is why an editor may do it
 * here, and only an owner may take in a file of their own.
 *
 * Everything is new there, or nothing is written: whoever has other work on the same cells there chooses between them
 * with the file and its list (Q0063). What a project uses of the libraries is added when it isn't there; a part that is
 * there stays as it is, and that is said.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { Actor, DeleteReport } from "@zhinu/core";
import { KB_LOCAL_DIR } from "@zhinu/kb";
import { cellIndex, findCellByRef, listProjects } from "@zhinu/kb-host";
import { walk } from "./files.ts";
import { collectLinks, noLinks } from "./links.ts";
import { NEVER, packProject } from "./pack.ts";
import { planProject, staysInside, withCopyNote } from "./plan.ts";
import { lookOf } from "./swap.ts";
import { takeProject } from "./take.ts";
import { plainWords, unpackProject } from "./unpack.ts";

/** Refused, in words for the person. */
export class CarryRefusal extends Error {}

export interface Carrier {
  /** Writes the project to `file`. `look`: how it stood before; `links`: what stays here and points at it. */
  send(o: { project: string; person: string; file: string; links: boolean }): Promise<{ title: string; look: string; links: string[]; leftOut: string[] }>;
  /** Takes in what another knowledge base wrote. */
  take(o: { file: string; person: string; /** It stays in the first one too: this says so, on its page and in its history; `from`: that one's name, when these people may know it. */ copy?: { from?: string } }): Promise<{ folder: string; notes: string[] }>;
  /** To the trash, now that it is somewhere else; false when it isn't any more what was sent. */
  leave(o: { project: string; person: string; look: string }): Promise<boolean>;
}
export interface CarrierHost {
  kb(): string | undefined;
  flush(): void;
  putAway(dirs: string[]): () => void;
  changed(paths: string[], libraries: string[]): void;
  /** What a delete of these would break; and the delete itself, to the trash. */
  report(paths: string[], actor: Actor): Promise<DeleteReport>;
  trash(paths: string[], actor: Actor, why: string): Promise<void>;
  /** Why this person can't write any more, or nothing; and what they wrote (Q0059). */
  full(person: string): string | undefined;
  wrote(person: string, bytes: number): void;
}

/** In a line of a page: nothing that a page would read as its own. */
const inLine = (s: string) => plainWords(s).replace(/[<>[\]`*_]/g, "");
const some = (l: string[]) => `${l.slice(0, 5).join(", ")}${l.length > 5 ? ` and ${l.length - 5} more` : ""}`;
/** For a file that a person sends off, said of every one; here it is the same server. */
const COMMON = [NEVER, "What Qixi can make again", "The name of this computer's folders"];

/** Cells elsewhere in the knowledge base that have one of the project's in them: a schematic, an assembly, a table. */
async function cellsUsing(kb: string, project: string): Promise<string[]> {
  const index = cellIndex(kb), out: string[] = [];
  for (const c of index) {
    if (c.top === "projects" && c.home === project) continue;
    const links = noLinks();
    await collectLinks(kb, (await walk(kb, c.dir)).files, links, new Set([c.dir]));
    if ([...links.ids, ...links.paths].some((ref) => { const to = findCellByRef(kb, ref, index); return to?.top === "projects" && to.home === project; })) out.push(c.title);
  }
  return out;
}

export function carrier(host: CarrierHost): Carrier {
  const actor = (person: string): Actor => ({ kind: "human", id: person });
  const kb = () => host.kb() ?? (() => { throw new Error("no knowledge base"); })();
  const projectHere = (folder: string) => {
    const p = listProjects(kb()).find((x) => x.folder === folder);
    if (!p) throw new CarryRefusal("That project isn't here any more");
    staysInside(kb(), `projects/${p.folder}`);
    return { ...p, path: `projects/${p.folder}` };
  };
  return {
    async send({ project, person, file, links }) {
      const p = projectHere(project);
      host.flush();
      const look = lookOf(join(kb(), p.path));
      const broken = links ? [...(await cellsUsing(kb(), p.folder)), ...(await host.report([p.path], actor(person))).links.filter((l) => l.via === "link").map((l) => l.title ?? l.from)] : [];
      const r = await packProject({ kb: kb(), project: p.folder, chats: false, by: person, at: new Date().toISOString(), out: file });
      return {
        title: p.title, look, links: [...new Set(broken)],
        leftOut: r.leftOut.filter((l) => !COMMON.some((c) => l.startsWith(c))).map((l) => l.replace(/: tick them to send them too$/, "")),
      };
    },

    async take({ file, person, copy }) {
      const root = kb(), full = host.full(person);
      if (full) throw new CarryRefusal(full);
      const top = join(root, KB_LOCAL_DIR, "carried"); // on the disk of the knowledge base: what comes in is moved into place
      staysInside(root, `${KB_LOCAL_DIR}/carried`);
      await rm(top, { recursive: true, force: true }); // one at a time (the front), so this is of one that was cut off
      try {
        mkdirSync(top, { recursive: true, mode: 0o700 });
        host.flush();
        const un = await unpackProject(file, join(top, "kb")), p = await planProject(root, un, { id: "carried" });
        const own = p.plan.items.filter((i) => i.kind === "project" || i.kind === "cell"), there = own.filter((i) => i.state !== "new" && i.state !== "same");
        if (there.length) throw new CarryRefusal(`${some(there.map((i) => i.title))} ${there.length === 1 ? "is" : "are"} there already, and not the same. Nothing was changed`);
        if (own.every((i) => i.state === "same")) throw new CarryRefusal(`${p.plan.project.title} is there already, just the same. Nothing was changed`);
        const kept = p.plan.items.filter((i) => (i.kind === "library" || i.kind === "technology") && (i.state === "different" || i.state === "elsewhere"));
        const at = new Date().toISOString(), copyOf = copy && `${inLine(p.plan.project.title)}, from ${copy.from ? inLine(copy.from) : "another knowledge base"}`;
        const readme = join(un.kb, "projects", p.folder, "README.md");
        if (copyOf && own.some((i) => i.kind === "project" && i.state === "new") && existsSync(readme)) writeFileSync(readme, withCopyNote(readFileSync(readme, "utf8"), `> A copy of ${copyOf}, made by ${inLine(person)} on ${at.slice(0, 10)}. A change in one isn't in the other.`));
        const r = await takeProject({ kb: root, ...(copyOf ? { copyOf } : {}), flush: () => host.flush(), actor: actor(person), by: person, at, putAway: (d) => host.putAway(d) }, un, p, {});
        host.wrote(person, un.bytes);
        host.changed(r.written.map((w) => w.path), [...new Set(r.written.flatMap((w) => (w.path.startsWith("libraries/") ? [w.path.split("/")[1]!] : [])))]);
        return { folder: r.project.folder, notes: [...(kept.length ? [`There already and kept, though not the same: ${some(kept.map((i) => i.title))}. The project uses what is there`] : []), ...r.notes] };
      } finally {
        await rm(top, { recursive: true, force: true });
      }
    },

    async leave({ project, person, look }) {
      const p = projectHere(project);
      host.flush();
      if (lookOf(join(kb(), p.path)) !== look) return false;
      // Whoever else is in this one doesn't learn where it went: they may not know that there is another.
      await host.trash([p.path], actor(person), "Moved to another knowledge base");
      return true;
    },
  };
}

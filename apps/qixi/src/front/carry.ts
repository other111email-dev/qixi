/**
 * Carries a project from one knowledge base's process to another's (Q0118): the one writes it to a file, the other takes
 * it in, and for a move the first then puts its own in the trash. The front hands on where the file is and never what is
 * in it. A move that stops halfway leaves two, never none.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Carrier } from "@zhinu/server/between";
import type { KbApiOptions } from "./kb-api.ts";
import { type KbEntry, KbRefusal, SHARED } from "./kbs.ts";

/** Chosen. */
const AT_ONCE = 3;

/** `use`: the process of a knowledge base, awake for a person until `done`. `dir`: for the file while it is on its way. */
export function carrying(o: { dir: string; use(kb: KbEntry, by: string): Promise<{ carrier: Carrier; done(): void }>; log(line: string): void }): KbApiOptions["carry"] {
  rmSync(o.dir, { recursive: true, force: true }); // left when the server was cut off
  const busy = new Set<string>();
  return async ({ from, to, project, person, by, move, sure, may }) => {
    // One at a time for each person, and few at once: each may take room for a large project twice.
    if (busy.has(by) || busy.size >= AT_ONCE) throw new KbRefusal(busy.has(by) ? "Another project of yours is on its way just now. Try again in a moment" : "Several projects are on their way just now. Try again in a moment");
    busy.add(by);
    const file = join(o.dir, `${randomUUID()}.qixi`), leases: { done(): void }[] = [];
    const still = () => {
      if (!may()) throw new KbRefusal("What you may do there changed meanwhile, so it stopped");
    };
    try {
      mkdirSync(o.dir, { recursive: true, mode: 0o700 });
      const a = await o.use(from, by);
      leases.push(a);
      const sent = await a.carrier.send({ project, person, file, links: move && !sure });
      if (sent.links.length) return { stays: sent.links };
      const b = await o.use(to, by);
      leases.push(b);
      still();
      const { folder, notes } = await b.carrier.take({ file, person, ...(move ? {} : { copy: from.id === SHARED ? { from: from.name } : {} }) });
      const all = [...sent.leftOut.map((l) => `Not taken along: ${l}`), ...notes];
      if (!move) return { title: sent.title, folder, gone: false, notes: all };
      let gone = false;
      try {
        still();
        gone = await a.carrier.leave({ project, person, look: sent.look });
        if (!gone) all.unshift(`Somebody changed it in ${from.name} meanwhile, so it stayed there too: now there are two`);
      } catch (e) {
        o.log(`Qixi: a project was copied from ${from.id} to ${to.id} and couldn't be taken out: ${(e as Error).message}`);
        all.unshift(`It couldn't be taken out of ${from.name}, so now there are two`);
      }
      return { title: sent.title, folder, gone, notes: all };
    } finally {
      busy.delete(by);
      for (const l of leases) l.done();
      rmSync(file, { force: true });
    }
  };
}

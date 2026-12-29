/**
 * Carries a project from one knowledge base's process to another's (Q0118): the one writes it to a file, the other takes
 * it in, and for a move the first then puts its own in the trash. The front hands on where the file is and never what is
 * in it. A move that stops halfway leaves two, never none.
 */
import { randomUUID } from "node:crypto";
import { constants, mkdirSync, rmSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import type { Carrier } from "@zhinu/server/between";
import type { KbApiOptions } from "./kb-api.ts";
import { type KbEntry, KbRefusal, SHARED } from "./kbs.ts";

/** Chosen, both. A file can be long and take nothing on the disk where it is; its copy takes all of it. */
const AT_ONCE = 3, MOST_BYTES = 2 * 1024 ** 3;

/**
 * From the folder of one Linux user to another's (Q0144). The first may have put a link there, to a file that the front can read and it can't: nothing
 * but a plain file goes on.
 */
export async function handOver(from: string, to: string, most = MOST_BYTES): Promise<void> {
  const a = await open(from, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const s = await a.stat(), tooLarge = () => new KbRefusal("That project is too large to go to another knowledge base");
    if (!s.isFile()) throw new Error("what was sent isn't a file");
    if (s.size > most) throw tooLarge();
    // Its folder is open to that knowledge base and the front alone; the one it is for isn't in the front's group.
    const b = await open(to, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try {
      await b.chmod(0o644);
      const piece = Buffer.allocUnsafe(1024 * 1024);
      for (let n, all = 0; (n = (await a.read(piece, 0, piece.length, null)).bytesRead) > 0; ) {
        if ((all += n) > most) throw tooLarge(); // it goes on writing
        await b.writeFile(piece.subarray(0, n));
      }
    } finally {
      await b.close();
    }
  } finally {
    await a.close();
  }
}

/** `apart`: each has a folder of its own for this, that the front reaches too (Q0144). `use`: the process of a knowledge base, awake for a person until `done`. `dir`: for the file while it is on its way. */
export function carrying(o: { dir: string; apart?: (kb: KbEntry) => string; use(kb: KbEntry, by: string): Promise<{ carrier: Carrier; done(): void }>; log(line: string): void }): KbApiOptions["carry"] {
  if (!o.apart) rmSync(o.dir, { recursive: true, force: true }); // left when the server was cut off
  const busy = new Set<string>();
  return async ({ from, to, project, person, by, move, sure, may }) => {
    // One at a time for each person, and few at once: each may take room for a large project twice.
    if (busy.has(by) || busy.size >= AT_ONCE) throw new KbRefusal(busy.has(by) ? "Another project of yours is on its way just now. Try again in a moment" : "Several projects are on their way just now. Try again in a moment");
    busy.add(by);
    const name = `${randomUUID()}.qixi`, file = join(o.apart?.(from) ?? o.dir, name), there = join(o.apart?.(to) ?? o.dir, name), leases: { done(): void }[] = [];
    const still = () => {
      if (!may()) throw new KbRefusal("What you may do there changed meanwhile, so it stopped");
    };
    try {
      if (!o.apart) mkdirSync(o.dir, { recursive: true, mode: 0o700 });
      const a = await o.use(from, by);
      leases.push(a);
      const sent = await a.carrier.send({ project, person, file, links: move && !sure });
      if (sent.links.length) return { stays: sent.links };
      const b = await o.use(to, by);
      leases.push(b);
      still();
      if (there !== file) await handOver(file, there);
      const { folder, notes } = await b.carrier.take({ file: there, person, ...(move ? {} : { copy: from.id === SHARED ? { from: from.name } : {} }) });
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
      for (const f of [file, there]) {
        try {
          rmSync(f, { force: true });
        } catch (e) { // a folder in its place: what was done is done, and said
          o.log(`Qixi: what was left of a project on its way: ${(e as Error).message}`);
        }
      }
    }
  };
}

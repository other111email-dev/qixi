/**
 * `project.copy.*` (Qixi Q0063): a project's file made, fetched in pieces, handed over in pieces, looked at and taken in.
 * The files wait in `_kb/local/copies/<id>/` (this machine's own, never part of a knowledge base), each for the one
 * person who asked; what is left there from an earlier run goes at the first use.
 */
import { randomBytes } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, statSync } from "node:fs";
import { open, rm, stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { type Actor, type CopyMade, PROJECT_COPY_EXT, PROJECT_COPY_LIMITS, PROJECT_COPY_PIECE, type ProjectCopyMethods } from "@zhinu/core";
import { KB_LOCAL_DIR } from "@zhinu/kb";
import type { Named } from "../access/store.ts";
import { refuseFile } from "./archive.ts";
import { packProject } from "./pack.ts";
import { planProject } from "./plan.ts";
import { type TakeHost, takeProject } from "./take.ts";
import { type Unpacked, unpackProject } from "./unpack.ts";

export interface CopyClient { actor: Actor }
export interface ProjectCopyHost {
  /** The knowledge base, if this server keeps one. */
  kb(): string | undefined;
  /** Whose files these are: the signed-in person, or the one name an owner's own computer has. */
  person(c: CopyClient): string;
  owner(c: CopyClient): boolean;
  /** Whose chats go along. */
  named(c: CopyClient): Named;
  /** People sign in here, so each has chats of their own. */
  signIn(): boolean;
  /** Save what is open, so the disk has it. */
  flush(): void;
  /** Bytes this person put on the server's disk beyond the message itself (Q0059). */
  wrote(c: CopyClient, bytes: number): void;
  putAway: TakeHost["putAway"];
  /** Tell everyone's windows what is new, and what was replaced. */
  changed(paths: string[], libraries: string[]): void;
  now(): string;
}

interface Held {
  person: string;
  dir: string;
  file: string;
  kind: "made" | "handed";
  /** Its full size: what is here so far may be less. */
  bytes: number;
  have: number;
  at: number;
  busy: boolean;
  /** Being looked at: `drop` stops that. */
  looking?: boolean;
  stop?: boolean;
  un?: Unpacked;
}

const COPIES = `${KB_LOCAL_DIR}/copies`;
/** How many files wait for one person, and for how long. Choices: one going out and one coming in, and a working day. A newer one takes the oldest's place, and whoever goes on with that one is told. */
const EACH = 2;
/** How many of those are remembered, to say so. A choice. */
const GAVE_WAY = 100;
const KEEP_MS = 8 * 60 * 60 * 1000;

type Handlers = { [M in keyof ProjectCopyMethods]: (p: ProjectCopyMethods[M]["params"], c: CopyClient) => Promise<ProjectCopyMethods[M]["result"]> };

export function projectCopyHandlers(host: ProjectCopyHost): Handlers {
  const held = new Map<string, Held>();
  /** Files that gave way to a newer one, and whose they were. */
  const gaveWay = new Map<string, string>();
  let cleaned: string | undefined;
  const kb = () => host.kb() ?? (() => { throw new Error("This Qixi keeps no knowledge base, so there is no project to copy"); })();
  const forget = async (id: string) => {
    const h = held.get(id);
    held.delete(id);
    if (h) await rm(h.dir, { recursive: true, force: true });
  };
  const fresh = async (person: string, kind: Held["kind"], bytes: number): Promise<{ id: string; h: Held }> => {
    const root = join(kb(), COPIES);
    if (cleaned !== root) {
      cleaned = root;
      await rm(root, { recursive: true, force: true });
    }
    for (const [id, h] of [...held]) if (!h.busy && Date.now() - h.at > KEEP_MS) await forget(id);
    const theirs = [...held].filter(([, h]) => h.person === person);
    for (const [id, h] of theirs.slice(0, Math.max(0, theirs.length - EACH + 1))) {
      if (h.busy) throw new Error("Qixi is still working on another project file of yours: wait for it to end");
      await forget(id);
      gaveWay.set(id, person);
      if (gaveWay.size > GAVE_WAY) gaveWay.delete(gaveWay.keys().next().value!);
    }
    const id = randomBytes(16).toString("hex"), dir = join(root, id);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const h: Held = { person, dir, file: join(dir, `project${PROJECT_COPY_EXT}`), kind, bytes, have: 0, at: Date.now(), busy: false };
    held.set(id, h);
    return { id, h };
  };
  /** A person's own file, and nobody else's. */
  const mine = (id: unknown, c: CopyClient, kind: Held["kind"]): Held => {
    const h = typeof id === "string" ? held.get(id) : undefined;
    if (!h && typeof id === "string" && gaveWay.get(id) === host.person(c)) throw new Error(`Qixi keeps ${EACH} project files waiting for each person, and a newer one of yours took this one's place: start again`);
    if (!h || h.person !== host.person(c) || h.kind !== kind) throw new Error("That project file isn't here any more: start again");
    h.at = Date.now();
    return h;
  };
  /** One thing at a time with a file. */
  const working = async <T>(h: Held, fn: () => Promise<T>): Promise<T> => {
    if (h.busy) throw new Error("Qixi is still working on this file: wait for it to end");
    h.busy = true;
    try {
      return await fn();
    } finally {
      h.busy = false;
      h.at = Date.now();
    }
  };
  const nameOf = (a: Actor) => (a.kind === "human" ? a.id : a.onBehalfOf ? `${a.onBehalfOf} (with ${a.model})` : a.model);

  return {
    "project.copy.make": async ({ project, chats, folder }, c) => {
      const root = kb();
      if (chats && !host.owner(c)) throw new Error("Chats and drawings are the server admin's to send");
      if (chats && c.actor.kind === "agent") throw new Error("Sending chats is your person's choice: they make the file in Qixi (Files, Copy a project)");
      if (folder !== undefined && !(isAbsolute(folder) && existsSync(folder) && statSync(folder).isDirectory())) throw new Error(`${folder} isn't a folder on this computer`);
      host.flush();
      const { id, h } = await fresh(host.person(c), "made", 0);
      try {
        const r = await working(h, () => packProject({ kb: root, project: String(project), chats: !!chats, ...(host.signIn() ? { chatsOf: host.named(c) } : {}), by: nameOf(c.actor), at: host.now(), out: h.file }));
        h.bytes = h.have = r.bytes;
        host.wrote(c, r.bytes);
        const made: CopyMade = { id, ...r };
        if (folder === undefined) return made;
        let path = join(folder, r.name);
        for (let i = 2; existsSync(path); i++) path = join(folder, r.name.replace(PROJECT_COPY_EXT, `-${i}${PROJECT_COPY_EXT}`));
        // wx: a file that appeared there meanwhile is never written over.
        await pipeline(createReadStream(h.file), createWriteStream(path, { flags: "wx" }));
        await forget(id);
        return { ...made, path };
      } catch (e) {
        await forget(id);
        throw e;
      }
    },

    "project.copy.read": async ({ id, offset }, c) => {
      const h = mine(id, c, "made");
      if (!Number.isInteger(offset) || offset < 0 || offset > h.bytes) throw new Error("No such place in the file");
      const f = await open(h.file, "r");
      try {
        const b = Buffer.alloc(Math.min(PROJECT_COPY_PIECE, h.bytes - offset));
        const { bytesRead } = b.length ? await f.read(b, 0, b.length, offset) : { bytesRead: 0 };
        return { data: b.subarray(0, bytesRead).toString("base64"), bytes: h.bytes, done: offset + bytesRead >= h.bytes };
      } finally {
        await f.close();
      }
    },

    "project.copy.start": async ({ bytes, path }, c) => {
      const most = PROJECT_COPY_LIMITS.packedBytes;
      if (path !== undefined) {
        if (typeof path !== "string" || !isAbsolute(path)) throw new Error("Give the file's full path");
        const s = await stat(path).catch(() => undefined);
        if (!s?.isFile()) throw new Error(`There is no file ${path}`);
        if (s.size > most) return refuseFile(`the file is over ${most / 1024 / 1024} MB`);
        const { id, h } = await fresh(host.person(c), "handed", s.size);
        await pipeline(createReadStream(path, { end: Math.max(0, s.size - 1) }), createWriteStream(h.file, { flags: "wx", mode: 0o600 }));
        h.have = (await stat(h.file)).size;
        return { id };
      }
      if (!Number.isInteger(bytes) || bytes! < 1) throw new Error("Say how large the file is");
      if (bytes! > most) return refuseFile(`the file is over ${most / 1024 / 1024} MB`);
      return { id: (await fresh(host.person(c), "handed", bytes!)).id };
    },

    "project.copy.add": async ({ id, offset, data }, c) => {
      const h = mine(id, c, "handed");
      return working(h, async () => {
        if (typeof data !== "string" || data.length > Math.ceil(PROJECT_COPY_PIECE / 3) * 4) throw new Error("That piece is too large");
        const b = Buffer.from(data, "base64");
        if (h.un || offset !== h.have || !b.length || h.have + b.length > h.bytes) throw new Error("That piece doesn't follow the last one: start again");
        const f = await open(h.file, "a", 0o600);
        try {
          await f.writeFile(b);
        } finally {
          await f.close();
        }
        h.have += b.length;
        return { have: h.have };
      });
    },

    "project.copy.look": async ({ id }, c) => {
      const root = kb(), h = mine(id, c, "handed");
      return working(h, async () => {
        if (h.have !== h.bytes) return refuseFile("only a part of the file arrived");
        host.flush();
        // Unpacked anew each time: looking renames things in the unpacked copy to what they are called here.
        const at = join(h.dir, "kb");
        delete h.un;
        h.looking = true;
        await rm(at, { recursive: true, force: true });
        try {
          const un = await unpackProject(h.file, at, () => !!h.stop);
          host.wrote(c, un.bytes);
          const p = await planProject(root, un, { id, stopped: () => !!h.stop });
          h.un = un;
          return p.plan;
        } catch (e) {
          await rm(at, { recursive: true, force: true });
          throw e;
        } finally {
          h.looking = false;
          if (h.stop) await forget(id);
        }
      });
    },

    "project.copy.take": async ({ id, stamp, choices }, c) => {
      const root = kb(), h = mine(id, c, "handed");
      return working(h, async () => {
        if (!h.un) throw new Error("Look at the file first: Qixi shows what it would write before it writes it");
        if (choices !== undefined && (!choices || typeof choices !== "object" || Array.isArray(choices))) throw new Error("choices is { item key: choice }");
        host.flush();
        const p = await planProject(root, h.un, { id });
        if (p.plan.stamp !== stamp) throw new Error("Something here changed since you looked. Look again, then take it in");
        const asked = { ...(choices ?? {}) };
        try {
          // From here the unpacked copy is used up, whatever happens: a second try unpacks the file again.
          const un = h.un;
          delete h.un;
          const r = await takeProject({ kb: root, flush: () => host.flush(), actor: c.actor, by: nameOf(c.actor), at: host.now(), putAway: (dirs) => host.putAway(dirs) }, un, p, asked);
          host.changed(r.written.map((w) => w.path), [...new Set(r.written.flatMap((w) => (w.path.startsWith("libraries/") ? [w.path.split("/")[1]!] : [])))]);
          return r;
        } finally {
          await rm(join(h.dir, "kb"), { recursive: true, force: true });
        }
      });
    },

    "project.copy.drop": async ({ id }, c) => {
      const h = typeof id === "string" ? held.get(id) : undefined;
      if (!h || h.person !== host.person(c)) return { dropped: false };
      if (h.busy && h.looking) {
        h.stop = true; // the look sees it between two files, and forgets the file then
        return { dropped: true };
      }
      if (h.busy) throw new Error("Qixi is still working on this file: wait for it to end");
      await forget(id);
      return { dropped: true };
    },
  };
}

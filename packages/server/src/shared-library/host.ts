/**
 * Get shared parts (Qixi Q0057, batch 43 l2): `libraries.shared`, `libraries.getShared`, `libraries.declineShared`.
 *
 * Nothing is asked of the network until a person clicks: then one download of the library's repository, from the one
 * address shown beforehand, sending nothing but the request. It is unpacked and checked in a worker, in memory; the
 * person sees what would change; only then is anything written. An agent can only ask, and waits for its person.
 *
 * The cache rule: the checked download is kept in memory while its list waits. Bound: one, at most MAX_DOWNLOAD
 * (unpack.ts). Cleanup: taken, declined, a new look, OFFER_MS, or the session's end. Safe to lose: look again.
 */
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { type Actor, actorLabel, type Methods, PUBLIC_LIBRARIES, type PublicLibraryState, publicLibrary, type SharedLibraryState, type SharedPartChange } from "@zhinu/core";
import { libraryCellDir } from "@zhinu/kb-host";
import type { Incoming } from "./digest.ts";
import { folderOf, type Plan, planShared, readRecord, retireMoved, SHARED_LIBRARY, stepsTaken, takeShared } from "./plan.ts";
import { MAX_DOWNLOAD, SharedLibraryError } from "./unpack.ts";
import type { SharedWorkerReply, SharedWorkerRequest } from "./worker.ts";

export const SHARED_PAGE = "https://github.com/other111email-dev/qixi-library";
export const SHARED_URL = "https://codeload.github.com/other111email-dev/qixi-library/tar.gz/refs/heads/main";
/** The largest download at 1 Mbit/s takes 4.5 minutes. */
const DOWNLOAD_MS = 5 * 60_000;
/** Checking it may take no longer than getting it: a library made to hang the check ends in words. */
const CHECK_MS = DOWNLOAD_MS;
/** Choices: time to read the list before its memory is given back; an agent waits as long as for an add-on (features.ts). */
export const OFFER_MS = 30 * 60_000;
const ASK_MS = 10 * 60_000;

export interface SharedLibraryHost {
  kb(): string | undefined;
  now(): string;
  /** The library's files changed: open Library views read them again. */
  changed(library: string): void;
  state(s: SharedLibraryState): void;
}

type Result = Methods["libraries.getShared"]["result"];
interface Ask { id: string; by: Actor; why?: string; at: string; done(r: Result | Error): void }

/** Where it comes from: the shared library, or `$QIXI_SHARED_LIBRARY` (another repository's `.tar.gz` address, or a file; tests). */
function sourceOf(): { page: string; url: string } {
  const own = process.env["QIXI_SHARED_LIBRARY"];
  return own ? { page: own, url: own } : { page: SHARED_PAGE, url: SHARED_URL };
}

async function download(url: string, signal: AbortSignal): Promise<Uint8Array> {
  const tooBig = () => new SharedLibraryError(`The shared library is over ${MAX_DOWNLOAD / 1024 / 1024} MB, more than this Qixi takes. Nothing was taken.`);
  if (!/^https?:/i.test(url)) {
    if (!existsSync(url)) throw new SharedLibraryError(`There is no file ${url} (QIXI_SHARED_LIBRARY). Nothing was taken.`);
    if (statSync(url).size > MAX_DOWNLOAD) throw tooBig();
    return new Uint8Array(readFileSync(url));
  }
  const host = new URL(url).host;
  let r: Response;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    // Only the address the person was shown: a redirect to another one is an error.
    r = await fetch(url, { redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(DOWNLOAD_MS)]), headers: { "user-agent": "Qixi", accept: "application/gzip" } });
    if (r.ok && r.body)
      for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) {
        size += c.length;
        if (size > MAX_DOWNLOAD) throw tooBig();
        chunks.push(c);
      }
  } catch (e) {
    if (e instanceof SharedLibraryError) throw e;
    throw new SharedLibraryError(`Couldn't get the shared parts from ${host}. Are you online? Everything else in Qixi works without it, and the parts you have stay as they are.`);
  }
  if (!r.ok) throw new SharedLibraryError(r.status === 404 ? `${host} has no shared library at that address (404): it may have moved, or not be public. Nothing was taken.` : `${host} answered ${r.status}, so the shared parts couldn't be downloaded. Try again later; nothing was taken.`);
  return Buffer.concat(chunks);
}

export function worker(req: SharedWorkerRequest, signal?: AbortSignal, checkMs = CHECK_MS): Promise<SharedWorkerReply> {
  return new Promise((ok, fail) => {
    const w = new Worker(new URL("./worker.ts", import.meta.url), { name: "shared-library", workerData: req });
    const end = (f: () => void) => {
      clearTimeout(late);
      signal?.removeEventListener("abort", stop);
      f();
      void w.terminate();
    };
    const stop = () => end(() => fail(new SharedLibraryError("Stopped. Nothing was taken.")));
    const late = setTimeout(() => end(() => fail(new SharedLibraryError("Checking the download took too long, so it was stopped. Nothing was taken."))), checkMs);
    signal?.addEventListener("abort", stop);
    w.once("message", (m: SharedWorkerReply) => end(() => (m.error !== undefined ? fail(new SharedLibraryError(m.error)) : ok(m))));
    w.once("error", (e) => end(() => fail(new SharedLibraryError(`The download couldn't be checked (${e.message}). Nothing was taken.`))));
  });
}

const list = (names: string[]) => (names.length > 12 ? `${names.slice(0, 12).join(", ")} and ${names.length - 12} more` : names.join(", "));

export class SharedLibrary {
  private readonly host: SharedLibraryHost;
  private offer: { gz: Uint8Array; commit: string; incoming: Record<string, Incoming>; source: string; at: string; timer: ReturnType<typeof setTimeout> } | undefined;
  private busy = false;
  private readonly asks = new Map<string, Ask>();
  private readonly stop = new AbortController();
  private readonly offerMs: number;

  constructor(host: SharedLibraryHost, opts: { offerMs?: number } = {}) {
    this.host = host;
    this.offerMs = opts.offerMs ?? OFFER_MS;
  }

  /** Bytes of downloads held in memory (the cache rule's test). */
  get held(): number {
    return this.offer?.gz.length ?? 0;
  }

  state(): SharedLibraryState {
    const libraries = PUBLIC_LIBRARIES.map((l) => this.one(l.name)), shared = libraries.find((l) => l.library === SHARED_LIBRARY)!;
    return {
      libraries,
      folder: shared.folder,
      source: sourceOf(),
      ...(shared.installed ? { installed: shared.installed } : {}),
      ...(shared.offer ? { offer: shared.offer } : {}),
      asks: [...this.asks.values()].map(({ done: _done, ...a }) => a),
      busy: this.busy,
    };
  }

  private one(library: string): PublicLibraryState {
    const { title, about } = publicLibrary(library)!, folder = folderOf(library);
    const kb = this.host.kb();
    const record = kb ? readRecord(kb, library) : undefined;
    const o = this.offer, inc = o?.incoming[library];
    const plan = kb && inc ? planShared(kb, inc, record, library) : undefined;
    return {
      library, title, about, folder,
      ...(o && !inc ? { missing: true } : {}),
      ...(record ? { installed: { commit: record.commit, at: record.at, by: record.by, parts: Object.keys(record.parts).filter((n) => existsSync(libraryCellDir(join(kb!, folder), n))).length } } : {}),
      ...(o && plan ? { offer: { commit: o.commit, bytes: o.gz.length, at: o.at, parts: plan.steps.map((s) => s.change), takes: stepsTaken(plan).length } } : {}),
    };
  }

  async get(p: Methods["libraries.getShared"]["params"], actor: Actor): Promise<Result> {
    if (!this.host.kb()) throw new Error("No knowledge base is open: libraries are kept in it");
    if (actor.kind === "agent") {
      if (p.take !== undefined || p.bringBack || p.library !== undefined) throw new Error("Only a person takes shared parts, after seeing what they change: ask without `take`");
      return this.ask(actor, p.why);
    }
    const library = p.library ?? SHARED_LIBRARY;
    if (!publicLibrary(library)) throw new Error(`${library} isn't a library that can be got: ${PUBLIC_LIBRARIES.map((l) => l.name).join(", ")}`);
    if (this.busy) throw new Error("Already on it: the shared parts are being downloaded or checked");
    this.busy = true;
    this.tell();
    let r: Omit<Result, "state">;
    try {
      r = p.take === undefined ? await this.look() : await this.take(library, p.take, p.bringBack ?? [], actor);
    } catch (e) {
      this.busy = false;
      if (p.take === undefined) this.answer(e as Error);
      this.tell();
      throw e;
    }
    this.busy = false;
    // Taken, or nothing to take: that is the answer to every agent waiting. A list still to be taken isn't yet.
    const state = this.state(), done: Result = { ...r, state: r.status === "look" ? state : { ...state, asks: [] } };
    if (r.status !== "look") this.answer(done);
    this.host.state(done.state);
    return done;
  }

  decline(p: Methods["libraries.declineShared"]["params"], actor: Actor): SharedLibraryState {
    if (actor.kind !== "human") throw new Error("Only a person says no to shared parts");
    if (p.ask !== undefined) {
      const a = this.asks.get(p.ask);
      if (!a) throw new Error("No such request (it may have ended already)");
      a.done(new Error("Not done: the person said no to getting the shared parts"));
    } else this.drop();
    this.tell();
    return this.state();
  }

  close(): void {
    this.stop.abort();
    this.drop();
    this.answer(new Error("Not done: Qixi closed before the person answered"));
  }

  private tell() {
    if (this.stop.signal.aborted) return;
    try {
      this.host.state(this.state());
    } catch {
      // an unreadable record: whoever asks (libraries.shared) is told
    }
  }

  private drop() {
    clearTimeout(this.offer?.timer);
    this.offer = undefined;
  }

  private answer(r: Result | Error) {
    for (const a of [...this.asks.values()]) a.done(r);
  }

  private ask(by: Actor, why?: string): Promise<Result> {
    return new Promise((ok, fail) => {
      const id = randomUUID();
      const timer = setTimeout(() => (done(new Error("Not done: nobody answered (the person gets the shared parts in the Library view)")), this.tell()), ASK_MS);
      timer.unref?.();
      const done = (r: Result | Error) => {
        if (!this.asks.delete(id)) return;
        clearTimeout(timer);
        if (r instanceof Error) fail(r);
        else ok(r);
      };
      this.asks.set(id, { id, by, ...(why ? { why: why.slice(0, 500) } : {}), at: this.host.now(), done });
      this.tell();
    });
  }

  private async look(): Promise<Omit<Result, "state">> {
    this.drop();
    const { url } = sourceOf();
    const gz = await download(url, this.stop.signal);
    const { incoming: inc } = await worker({ gz }, this.stop.signal);
    if (!inc) throw new SharedLibraryError("The download couldn't be checked. Nothing was taken.");
    const kb = this.host.kb()!;
    // Before it is kept: a folder it can't go to is said now.
    const plans = PUBLIC_LIBRARIES.filter((l) => inc[l.name]).map((l) => ({ title: l.title, plan: planShared(kb, inc[l.name]!, readRecord(kb, l.name), l.name) }));
    const commit = inc[SHARED_LIBRARY]!.commit;
    const timer = setTimeout(() => (this.drop(), this.tell()), this.offerMs);
    timer.unref?.();
    this.offer = { gz, commit, incoming: inc, source: url, at: this.host.now(), timer };
    const takes = plans.some((p) => stepsTaken(p.plan).length);
    return { status: takes ? "look" : "current", text: plans.map((p) => planText(p.plan, p.title, commit)).join("\n") };
  }

  private async take(library: string, commit: string, bringBack: string[], actor: Actor): Promise<Omit<Result, "state">> {
    const o = this.offer, kb = this.host.kb()!;
    if (!o || o.commit !== commit) throw new Error("That list is gone: get the libraries again to see what they change now");
    const inc = o.incoming[library];
    if (!inc) throw new Error(`${publicLibrary(library)!.title} isn't in the public library yet`);
    const before = stepsTaken(planShared(kb, inc, readRecord(kb, library), library), bringBack);
    const { files = {} } = await worker({ gz: o.gz, library, files: ["README.md", ...before.flatMap((s) => s.write.map((p) => `${s.change.name}/${p}`))] }, this.stop.signal);
    // Planned again, then written with nothing in between: a part edited while the files were read stays as edited.
    const record = readRecord(kb, library), plan = planShared(kb, inc, record, library);
    const shown = new Map(before.map((s) => [s.change.name, s]));
    const steps = stepsTaken(plan, bringBack).filter((s) => s.write.every((p) => shown.get(s.change.name)?.write.includes(p)));
    if (!steps.length) return { status: "current", text: "Nothing to take: the knowledge base has every part of it that it can." };
    takeShared(kb, inc, plan, steps, record, files, { source: o.source, by: actorLabel(actor), at: this.host.now(), askedBy: [...this.asks.values()].map((a) => actorLabel(a.by)) }, library);
    const others = PUBLIC_LIBRARIES.map((l) => l.name).filter((l) => l !== library);
    // Taken from either side: a part leaves its old library once it is here in its new one.
    const moved = [...retireMoved(kb, library, others), ...others.filter((l) => o.incoming[l]).flatMap((l) => retireMoved(kb, l, [library]))];
    // The download stays while another library still has something to take.
    if (!others.some((l) => o.incoming[l] && stepsTaken(planShared(kb, o.incoming[l]!, readRecord(kb, l), l)).length)) this.drop();
    for (const l of moved.length ? [library, ...others] : [library]) this.host.changed(l);
    const by = (...c: SharedPartChange["change"][]) => steps.filter((s) => c.includes(s.change.change)).map((s) => s.change.name);
    const added = by("new", "deleted"), changed = by("changed"), same = by("same");
    const said = [added.length && `added ${list(added)}`, changed.length && `updated ${list(changed)} (cells that use them keep their version until you take the new one there)`, same.length && `noted ${list(same)} as the library's`, moved.length && `${list(moved)} moved here from another library, and cells that use them still find them`].filter(Boolean).join("; ");
    return { status: "taken", text: `${said[0]!.toUpperCase()}${said.slice(1)}, in ${folderOf(library)}/ (commit ${commit.slice(0, 7)}).` };
  }
}

/** A list in words, for an agent or a terminal. */
function planText(plan: Plan, title: string, commit: string): string {
  const of = (c: SharedPartChange["change"]) => plan.steps.filter((s) => s.change.change === c).map((s) => s.change);
  const lines = [
    ["new", of("new").map((p) => p.name)], ["would change", of("changed").map((p) => `${p.name} (${p.from !== undefined && p.version !== undefined ? `version ${p.from} to ${p.version}; ` : ""}${p.what?.join(", ")})`)],
    ["kept as you edited them", of("yours").map((p) => p.name)], ["deleted here", of("deleted").map((p) => p.name)],
    ["no longer shared, kept", of("gone").map((p) => p.name)], ["refused", of("refused").map((p) => `${p.name} (${p.why})`)], ["the same", of("same").map((p) => p.name)],
  ] as const;
  return `${title}, commit ${commit.slice(0, 7)}: ${lines.filter(([, l]) => l.length).map(([w, l]) => `${w}: ${list([...l])}`).join("; ")}.`;
}

export type SharedMethod = "libraries.shared" | "libraries.getShared" | "libraries.declineShared";
export function sharedLibraryHandlers(s: SharedLibrary): { [M in SharedMethod]: (p: Methods[M]["params"], client: { actor: Actor }) => Methods[M]["result"] | Promise<Methods[M]["result"]> } {
  return {
    "libraries.shared": () => s.state(),
    "libraries.getShared": (p, { actor }) => s.get(p, actor),
    "libraries.declineShared": (p, { actor }) => s.decline(p, actor),
  };
}

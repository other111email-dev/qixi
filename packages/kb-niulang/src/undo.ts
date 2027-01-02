/**
 * Undo your own changes in Niulang (Niulang D0107, Zhinü D0362): feature changes, direct edits, pads and
 * sketch edits; and (Niulang D0117) making an assembly, adding or taking out its parts, mates (add, edit, keep or
 * drop, remove), Keep this angle (drive with keep), intent notes, kept measurements and clash settings. Niulang's changes are files in the knowledge base (features.json, sketches.json, refs.json,
 * the body's STEP), so one change is the files one command wrote, with their bytes before and after.
 * Each writer has its own undo and redo stacks: a person, or an agent of theirs (`asDoer`). Not by `by`, which is an
 * agent's model: two people's agents of one model are two (Qixi Q0572). Without anybody said (the CLI, a server of one
 * person's own), by `by`; a change made so is nobody's who is told apart.
 *
 * Undo puts your change's files back as they were before it, if they still are as it left them. If a later
 * change by someone else wrote one of the same files (the agent padded the part you push/pulled), it is
 * refused, naming them; `anyway` takes theirs too, in one step. A file changed outside this session (an
 * external MCP server, an editor) refuses the same way.
 *
 * One journal per knowledge base root, shared by every handler set in the process (a person's and the
 * agents', session-addon.ts). In memory: like Zhinü's undo patches (D0022), it lasts while the server runs.
 */
import { decodeView3d } from "@zhinu/core";
import { isView3dFile, nodeMapText } from "./view-store.ts";
import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { DIRECT_TITLES, type DirectCommand, type Method, type UndoReply } from "@niulang/core";
import { cellNameOf, readCellReadme } from "@zhinu/kb";
import { duplicateCellIds, invalidateCellIndex, isInside } from "@zhinu/kb-host";

interface FileChange { before: Buffer | null; after: Buffer | null }

/** Which cell one is, whatever is edited in its README: who made it and when, or its id where that isn't said. */
interface CellMark { id: string; made?: string }
/** A cell README's front matter; undefined where it is none, or can't be read. */
const cellMeta = (b: Buffer | null): Record<string, unknown> | undefined => {
  try {
    return b ? (readCellReadme(b.toString("utf8"))?.meta as Record<string, unknown> | undefined) : undefined;
  } catch {
    return undefined;
  }
};
const markOf = (readme: Buffer | null): CellMark | undefined => {
  const meta = cellMeta(readme);
  if (!meta) return undefined;
  const p = (meta["provenance"] ?? {}) as Record<string, unknown>, c = (p["created"] ?? p) as Record<string, unknown>;
  return { id: String(meta["id"]), ...(c["date"] ? { made: JSON.stringify([c["by"], c["date"], c["exampleBy"] ?? meta["exampleBy"]]) } : {}) };
};
const sameCell = (was: CellMark, now: CellMark) => (was.made ?? now.made ? was.made === now.made : was.id === now.id);

interface Entry {
  seq: number;
  by: string;
  /** Whose undo it is on (`UndoJournal.who`). */
  who: string;
  /** In words: "Push/pull Lid top face 2 mm". */
  label: string;
  files: Map<string, FileChange>;
  /** An undo or redo: the entries it acted on (its own first). */
  undid?: number[];
  kind: "do" | "undo" | "redo";
  /** The cells it wrote in, by folder, as it left them; null: it took the cell away. To know another that stands there later. */
  cells?: Map<string, CellMark | null>;
  /** An undo anyway: the others' changes it took with it (said again by its redo). */
  with?: { by: string; who: string; label: string }[];
  /** Taken back by someone's undo anyway, or undone: not on anyone's stack any more. */
  gone?: boolean;
  /** When it was made (ISO), and whether its writer is an agent (the review lens, Niulang D0192). */
  at: string;
  agent: boolean;
  /**
   * A command that isn't on anyone's undo stack (a drawing, an export; batch 34 k1): it only keeps what its files
   * were, so a failing write is rolled back whole. Its `children` are the tracked commands it called (they log as usual).
   */
  scratch?: boolean;
  /** The entry this one runs inside (a tracked command called from a scratch one): its touches are kept there too. */
  parent?: Entry;
  children?: Entry[];
  /** The nodes it wrote through the engine, by file (`wrote`): a rollback puts back only those in that file. */
  keys?: Map<string, Set<string>>;
  /**
   * By file: the other outermost commands that touched it after this one first did (batch 35 review E #3). A failed
   * command doesn't put a whole file back over any of them (one that rolled itself back fully is taken off again).
   */
  others?: Map<string, Set<Entry>>;
}

/** A change as the review lens reads it (Niulang D0192): read-only. */
export interface JournalChange {
  seq: number;
  by: string;
  label: string;
  at: string;
  agent: boolean;
  kind: "do" | "undo" | "redo";
  gone: boolean;
  /** Files it wrote (relative to the root), with their bytes before and after. */
  files: ReadonlyMap<string, { before: Buffer | null; after: Buffer | null }>;
}

export interface UndoAnswer {
  /** "Undid: push/pull Lid top face 2 mm (you)". */
  text: string;
  undone: { by: string; label: string }[];
}

export class UndoRefusedError extends Error {
  blocking: { by: string; label: string }[];
  constructor(message: string, blocking: { by: string; label: string }[]) {
    super(message);
    this.blocking = blocking;
  }
}

const read = (abs: string): Buffer | null => (existsSync(abs) ? readFileSync(abs) : null);
const same = (a: Buffer | null, b: Buffer | null) => (a === null || b === null ? a === b : a.equals(b));
/** As `me`, whose change it is: one's own, somebody's, or another agent of the very model. */
const shortBy = (e: Pick<Entry, "by" | "who">, me: Pick<Entry, "by" | "who">) => (e.who === me.who ? "you" : `${/^claude/i.test(e.by) ? "Claude" : e.by}${e.by === me.by ? " (another agent)" : ""}`);

/** Who a command is for: a person or an agent of theirs, as a key to compare (the session's `whose`), for whose undo it is on. */
interface Doer { id: string; /** Asked before a file is written (relative to the root): throws when it may not be. */ writes?: ((rel: string) => void) | undefined }
const doers = new AsyncLocalStorage<Doer>();
export const asDoer = <T>(who: Doer | undefined, fn: () => T): T => (who === undefined ? fn() : doers.run(who, fn));
/** Right before a file is written or put back. */
const mayWrite = (rel: string): void => doers.getStore()?.writes?.(rel);

export class UndoJournal {
  private root: string;
  private log: Entry[] = [];
  private undoStacks = new Map<string, number[]>();
  private redoStacks = new Map<string, number[]>();
  private current = new AsyncLocalStorage<Entry>();
  private unitCache = new WeakMap<Entry, Unit[]>();
  /** Each writer's commands still running (outer ones): their entry joins the log only when they finish. */
  private running = new Map<string, Set<Promise<unknown>>>();
  /**
   * The commands still running that touched each file (batch 35 r1, batch 34 review k1 #2; review E #3): each one's
   * `others` learns of every other outermost command touching it afterwards, so a failed command doesn't put a whole
   * file back (a derived file, a STEP) over what another command wrote into it since, even one that has finished.
   */
  private touchers = new Map<string, Set<Entry>>();

  /** Where each cell was at the last undo or redo: one whose making was undone is redone by its name (Qixi Q0089). */
  private dirs = new Map<string, string>();

  constructor(root: string) {
    this.root = root;
  }

  /** The folders of `cells`; `now`: every cell there is, with its folder. */
  foldersOf(cells: readonly string[] | undefined, now: Iterable<readonly [string, string]>): string[] | undefined {
    const today = new Map(now);
    for (const [cell, dir] of today) this.dirs.set(cell, dir);
    return cells?.map((c) => today.get(c) ?? this.dirs.get(c)).filter((x): x is string => !!x);
  }

  private who(by: string): string {
    const id = doers.getStore()?.id;
    return id === undefined ? `by ${by}` : `doer ${id}`;
  }

  private stack(m: Map<string, number[]>, who: string): number[] {
    let s = m.get(who);
    if (!s) m.set(who, (s = []));
    return s;
  }

  /**
   * Run one command as one change of `by` (nested commands join the outer one). Nothing written: no change.
   * A command that fails (a write refused by the ownership rules in block mode, an engine error, a check) puts back
   * every file it had written, node by node, and is no change (batch 34 k1): a refused write leaves nothing on disk.
   */
  async track<T>(by: string, label: (result: T | undefined) => string, fn: () => Promise<T>, agent = false): Promise<T> {
    const outer = this.current.getStore();
    if (outer && !outer.scratch) return fn();
    const who = this.who(by), e: Entry = { seq: this.log.length + 1, by, who, label: "", files: new Map(), kind: "do", at: new Date().toISOString(), agent, ...(outer ? { parent: outer } : {}) };
    if (outer) (outer.children ??= []).push(e);
    let result: T | undefined;
    let failed = false;
    const run = this.current.run(e, fn);
    let mine = this.running.get(who);
    if (!mine) this.running.set(who, (mine = new Set()));
    mine.add(run);
    try {
      result = await run;
      return result;
    } catch (err) {
      failed = true;
      throw this.withFailures(err, this.rollback(e));
    } finally {
      mine.delete(run);
      this.finished(e);
      e.label = label(result);
      if (!failed && e.files.size) {
        for (const [rel, c] of e.files) c.after = read(join(this.root, rel));
        e.cells = this.cellsOf(e.files);
        if ([...e.files.values()].some((c) => !same(c.before, c.after))) {
          e.seq = this.log.length + 1;
          this.log.push(e);
          this.stack(this.undoStacks, who).push(e.seq);
          this.redoStacks.set(who, []);
        }
      }
    }
  }

  /**
   * Run a command that isn't tracked for undo (drawings, exports, …) so that, if it fails, every file it wrote is put
   * back (batch 34 k1). Nothing joins the undo stacks; tracked commands it calls are still their own changes, unless
   * it fails: then they are rolled back with it and leave the stacks.
   */
  async atomic<T>(fn: () => Promise<T>): Promise<T> {
    if (this.current.getStore()) return fn();
    const e: Entry = { seq: 0, by: "", who: "", label: "", files: new Map(), kind: "do", at: new Date().toISOString(), agent: false, scratch: true };
    try {
      return await this.current.run(e, fn);
    } catch (err) {
      const failedFiles = this.rollback(e);
      for (const c of e.children ?? []) this.drop(c);
      throw this.withFailures(err, failedFiles);
    } finally {
      this.finished(e);
    }
  }

  /** A command has ended: later touches can't overtake it any more (what it learnt stays with it). */
  private finished(e: Entry): void {
    for (const rel of e.files.keys()) {
      const t = this.touchers.get(rel);
      t?.delete(e);
      if (t && !t.size) this.touchers.delete(rel);
    }
  }

  /**
   * Put back what a failed command wrote: each node of a collection file it changed, each whole file it made or wrote.
   * A whole file another command touched since (two writers at once, k1 #2) is left as that command made it. Each file
   * is put back on its own: one that can't be (a full disk, k1 #3) doesn't stop the others. Returns what wasn't put back.
   */
  private rollback(e: Entry): string[] {
    const failed: string[] = [];
    const left: string[] = [];
    const put = (u: Unit) => {
      try {
        this.put(u);
      } catch (err) {
        failed.push(`${u.file}${u.key !== undefined ? ` (${u.key})` : ""}: ${(err as Error).message}`);
      }
    };
    const top = (x: Entry): Entry => (x.parent ? top(x.parent) : x);
    const restored: string[] = [];
    for (const [rel, c] of e.files) {
      let now: Buffer | null;
      try {
        now = read(join(this.root, rel));
      } catch (err) {
        failed.push(`${rel}: ${(err as Error).message}`);
        continue;
      }
      // Only its own nodes where it said which (`wrote`): another writer's node written meanwhile stays.
      const mine = e.keys?.get(rel);
      // Any other outermost command that touched it since this one first did (finished or not): its write stays.
      const overtaken = [...(e.others?.get(rel) ?? [])].some((o) => o !== top(e));
      const leftBefore = left.length;
      const failedBefore = failed.length;
      // A file the command made goes, even one with no nodes in it (`{}`); the folders it leaves empty too.
      // Where it said which nodes were its own, only those go: another writer may have written into the file it made
      // meanwhile (batch 34 review, chain A #1), and the file goes only once no node is left in it.
      if (c.before === null && !mine) {
        if (now !== null && !overtaken) put({ file: rel, before: null, after: now });
        else if (now !== null) left.push(rel);
        if (left.length === leftBefore && failed.length === failedBefore) restored.push(rel);
        continue;
      }
      for (const u of fileUnits(rel, c.before, now)) {
        if (mine && u.key !== undefined && !mine.has(u.key)) continue;
        if (u.key === undefined && overtaken) {
          left.push(rel);
          continue;
        }
        put(u);
      }
      if (c.before === null) {
        const after = read(join(this.root, rel));
        const m = after === null ? null : collection(after, rel);
        if (after !== null && m && !Object.keys(m).length) put({ file: rel, before: null, after });
      }
      if (left.length === leftBefore && failed.length === failedBefore) restored.push(rel);
    }
    // An outermost command that put a file back as it found it never touched it, as far as the others go: one that
    // touched it earlier and fails later may put it back whole (review E #3: B fails first, then A).
    if (!e.parent)
      for (const rel of restored)
        for (const x of this.touchers.get(rel) ?? []) x.others?.get(rel)?.delete(e);
    if (left.length) console.warn(`Niulang: a failed command's files written since by another command were left as they are: ${left.join(", ")}`);
    return failed;
  }

  /** The command's own error, saying which files couldn't be put back (k1 #3: e.g. a full disk). */
  private withFailures(err: unknown, failed: string[]): unknown {
    if (!failed.length) return err;
    const why = `; and these files couldn't be put back as they were: ${failed.join("; ")}`;
    if (err instanceof Error) {
      err.message += why;
      return err;
    }
    return new Error(`${String(err)}${why}`);
  }

  /** Take a change off every stack (it was rolled back with the command that called it). */
  private drop(e: Entry): void {
    if (!this.log.includes(e)) return;
    e.gone = true;
    for (const x of [...this.undoStacks.values(), ...this.redoStacks.values()]) {
      const i = x.indexOf(e.seq);
      if (i >= 0) x.splice(i, 1);
    }
  }

  /**
   * Call before writing a file (relative to the root) inside a tracked command: its bytes before are kept.
   * `created`: the file was just made by this command, outside it (a new project's README, `_project.json` before kbSchemaVersion 6): it had none.
   */
  touch(rel: string, created = false): void {
    mayWrite(rel);
    let before: Buffer | null | undefined;
    const cur = this.current.getStore();
    if (cur) {
      let t = cur;
      while (t.parent) t = t.parent;
      let set = this.touchers.get(rel);
      if (!set) this.touchers.set(rel, (set = new Set()));
      // Every command still running that touched it before learns that another (outermost) one touched it now.
      for (const x of set) {
        let xt = x;
        while (xt.parent) xt = xt.parent;
        if (xt === t) continue;
        x.others ??= new Map();
        let o = x.others.get(rel);
        if (!o) x.others.set(rel, (o = new Set()));
        o.add(t);
      }
      for (let e: Entry | undefined = cur; e; e = e.parent) set.add(e);
    }
    for (let e = cur; e; e = e.parent) {
      if (e.files.has(rel)) continue;
      before ??= created ? null : read(join(this.root, rel));
      e.files.set(rel, { before, after: null });
    }
  }

  /** Say which node (by id) a command wrote into a collection file it touched, so a rollback takes back only its own. */
  wrote(rel: string, key: string): void {
    for (let e = this.current.getStore(); e; e = e.parent) {
      e.keys ??= new Map();
      let k = e.keys.get(rel);
      if (!k) e.keys.set(rel, (k = new Set()));
      k.add(key);
    }
  }

  /** Every change, newest first (the review lens, Niulang D0192). */
  changes(): JournalChange[] {
    return this.log.map((e) => ({ seq: e.seq, by: e.by, label: e.label, at: e.at, agent: e.agent, kind: e.kind, gone: !!e.gone, files: e.files })).reverse();
  }

  /** The label of what `by`'s next undo / redo acts on. */
  peek(by: string, kind: "undo" | "redo"): string | undefined {
    const seq = this.stack(kind === "undo" ? this.undoStacks : this.redoStacks, this.who(by)).at(-1);
    return seq === undefined ? undefined : this.log[seq - 1]!.label;
  }

  /**
   * Until `by`'s commands still running have finished. A command's files are written before it ends (a feature edit
   * writes features.json, then rebuilds the body), and its entry joins the log only at the end: Ctrl+Z pressed in
   * between (the row already shows the edit) would find the change before it, see its file changed with no entry,
   * and refuse. So undo and redo wait for the person's own changes in flight first (batch 25 group D e2e fix).
   */
  async settled(by: string): Promise<void> {
    for (;;) {
      const mine = [...(this.running.get(this.who(by)) ?? [])];
      if (!mine.length) return;
      await Promise.allSettled(mine);
    }
  }

  /** `within`: only a change that wrote in one of these folders (relative to the root), the newest of them (Qixi Q0089). */
  undo(by: string, anyway = false, within?: readonly string[]): UndoAnswer | null {
    return this.replay(by, "undo", anyway, within);
  }

  redo(by: string, anyway = false, within?: readonly string[]): UndoAnswer | null {
    return this.replay(by, "redo", anyway, within);
  }

  /** Units of an entry: each node of a collection file (features.json: id → node), else the whole file. */
  private unitsOf(e: Entry): Unit[] {
    let u = this.unitCache.get(e);
    if (!u) this.unitCache.set(e, (u = [...e.files].flatMap(([rel, c]) => fileUnits(rel, c.before, c.after))));
    return u;
  }

  /** The cell in a folder (relative to the root), if its README says it is one. */
  private cellIn(dir: string): CellMark | undefined {
    return markOf(read(join(this.root, dir, "README.md")));
  }

  /**
   * A later change to another cell that stood in this one's place for a while, where this one stands again by now: it is
   * no change of this one. Only when everything it wrote was in such a place.
   */
  private ofAnother(own: Entry, l: Entry): boolean {
    const places = [...(own.cells ?? [])].filter(([dir, was]) => {
      const now = was && this.cellIn(dir), then = l.cells?.get(dir) ?? markOf(l.files.get(`${dir}/README.md`)?.before ?? null);
      return !!was && !!now && !!then && sameCell(was, now) && !sameCell(was, then);
    });
    return places.length > 0 && [...l.files.keys()].every((f) => places.some(([dir]) => f.startsWith(`${dir}/`)));
  }

  /** The cells these files are in, and those whose README went. */
  private cellsOf(files: ReadonlyMap<string, FileChange>): Map<string, CellMark | null> {
    const out = new Map<string, CellMark | null>();
    for (const [rel, c] of files) {
      if (basename(rel) === "README.md" && c.after === null && cellMeta(c.before)) out.set(dirname(rel), null);
      for (let d = dirname(rel); d !== "." && d !== dirname(d) && !out.has(d); d = dirname(d)) {
        const m = this.cellIn(d);
        if (m) { out.set(d, m); break; }
      }
    }
    return out;
  }

  /** Where a unit is now. */
  private now(u: Unit): unknown {
    const abs = join(this.root, u.file);
    if (u.key === undefined) return read(abs);
    const m = collection(read(abs), u.file);
    return m ? m[u.key] : undefined;
  }

  /**
   * The later entries a revert of `seq` would break: for each of its places that no longer holds what it left,
   * the newest later entry that wrote it (and, in turn, theirs). `outside`: places changed with no entry here.
   */
  private blame(seq: number): { later: Entry[]; outside: string[] } {
    const found = new Set<Entry>();
    const outside = new Set<string>(), own = this.log[seq - 1]!, skip = new Set(this.log.slice(seq).filter((l) => !l.gone && this.ofAnother(own, l)));
    const visit = (e: Entry) => {
      for (const u of this.unitsOf(e)) {
        if (eq(this.now(u), u.after)) continue;
        let hit: Entry | undefined;
        for (let k = this.log.length; k > e.seq; k--) {
          const l = this.log[k - 1]!;
          if (!l.gone && !skip.has(l) && this.unitsOf(l).some((v) => v.file === u.file && v.key === u.key)) { hit = l; break; }
        }
        if (!hit) outside.add(u.file);
        else if (!found.has(hit)) {
          found.add(hit);
          visit(hit);
        }
      }
    };
    visit(own);
    return { later: [...found].sort((x, y) => y.seq - x.seq), outside: [...outside] };
  }

  /** The newest of a stack's changes that wrote in one of these folders. */
  private newestIn(st: readonly number[], within: readonly string[]): number | undefined {
    const dirs = within.map((d) => d.replace(/\\/g, "/").replace(/\/+$/, ""));
    const inside = (rel: string) => { const f = rel.replace(/\\/g, "/"); return dirs.some((d) => f.startsWith(`${d}/`)); };
    return [...st].reverse().find((seq) => [...this.log[seq - 1]!.files.keys()].some(inside));
  }

  private replay(by: string, kind: "undo" | "redo", anyway: boolean, within?: readonly string[]): UndoAnswer | null {
    const me = { by, who: this.who(by) }, st = this.stack(kind === "undo" ? this.undoStacks : this.redoStacks, me.who);
    const seq = within ? this.newestIn(st, within) : st.at(-1);
    if (seq === undefined) return null;
    const own = this.log[seq - 1]!;
    const { later, outside } = this.blame(seq);
    const verb = kind === "undo" ? "Undid" : "Redid";
    const lower = (x: string) => x.charAt(0).toLowerCase() + x.slice(1);
    const labelOf = (l: Entry) => (l.kind === "do" ? l.label : `${l.kind === "undo" ? "undone" : "redone"} ${l.label}`);
    // Another cell may stand in the place by now: made in Niulang, in Zhinü, or come with a pull. Nothing is put into it
    // or taken from it, "anyway" or not (cells of one name stand in one place, Qixi Q0577).
    for (const l of [own, ...later])
      for (const [dir, was] of l.cells ?? []) {
        const now = this.cellIn(dir);
        if (now && (was === null || !sameCell(was, now))) throw new Error(`Can't ${kind} ${lower(own.label)}: another cell "${cellNameOf(dir)}" is in ${dir} by now. Move or rename that one first. Nothing was changed`);
      }
    if ((later.length || outside.length) && !anyway) {
      const blocking = later.map((l) => ({ by: l.by, label: labelOf(l) }));
      const who = later.length
        ? `${[...new Set(later.map((l) => shortBy(l, me)))].join(" and ")} has since ${blocking.map((x) => lower(x.label)).join("; ")}`
        : `${outside.join(", ")} changed outside Niulang since`;
      throw new UndoRefusedError(`Can't ${kind} ${lower(own.label)}: ${who}. Drop that first, or ${kind} anyway (takes ${later.length > 1 ? "all of them" : "both"} in one step).`, blocking);
    }
    // Newest first: each puts its places back as they were before it.
    const taken = [...later, own];
    for (const l of taken) for (const rel of l.files.keys()) mayWrite(rel);
    const files = new Map<string, FileChange>();
    for (const l of taken) for (const rel of l.files.keys()) if (!files.has(rel)) files.set(rel, { before: read(join(this.root, rel)), after: null });
    // A cell brought back must not share its id with one made meanwhile, wherever that lies (Q0007). Asked of what then stands there, as an id may come from several files.
    const back = [...files.values()].some((c) => c.before === null), had = back ? duplicateCellIds(this.root) : undefined;
    for (const l of taken) for (const u of this.unitsOf(l)) this.put(u);
    for (const [rel, c] of files) c.after = read(join(this.root, rel));
    if (had) {
      invalidateCellIndex(this.root);
      const twice = [...duplicateCellIds(this.root)].find(([id, dirs]) => dirs.length > (had.get(id)?.length ?? 1));
      if (twice) {
        for (const [rel, c] of files) this.put({ file: rel, before: c.before, after: c.after });
        invalidateCellIndex(this.root);
        const other = twice[1].filter((d) => existsSync(join(this.root, d)));
        throw new Error(`Can't ${kind} ${lower(own.label)}: a cell with the id "${twice[0]}" is in ${other.join(" and ")} by now, and two can't share one. Nothing was changed`);
      }
    }
    const withThem = [...later.map((l) => ({ by: l.by, who: l.who, label: labelOf(l) })), ...(own.with ?? [])];
    const e: Entry = { seq: this.log.length + 1, ...me, label: own.label, files, kind, at: new Date().toISOString(), agent: own.agent && own.who === me.who, cells: this.cellsOf(files), undid: [own.seq, ...later.map((l) => l.seq).reverse()], ...(withThem.length ? { with: withThem } : {}) };
    this.log.push(e);
    st.splice(st.indexOf(seq), 1);
    own.gone = true;
    for (const l of later) {
      l.gone = true;
      for (const x of [...this.undoStacks.values(), ...this.redoStacks.values()]) {
        const i = x.indexOf(l.seq);
        if (i >= 0) x.splice(i, 1);
      }
    }
    this.stack(kind === "undo" ? this.redoStacks : this.undoStacks, me.who).push(e.seq);
    const undone = [{ ...me, label: own.label }, ...withThem];
    return { text: `${verb}: ${undone.map((u) => `${lower(u.label)} (${shortBy(u, me)})`).join(", and with it ")}`, undone: undone.map(({ by, label }) => ({ by, label })) };
  }

  /** The folders a file's undo left empty (a new assembly's item folder, its project), up to the root (D0117). */
  private dropEmptyDirs(dir: string): void {
    const top = join(this.root);
    for (let d = dir; isInside(d, top); d = dirname(d)) {
      try {
        if (readdirSync(d).length) return;
        rmdirSync(d);
      } catch {
        return;
      }
    }
  }

  /** Put one unit's before-value back. */
  private put(u: Unit): void {
    const abs = join(this.root, u.file);
    if (u.key === undefined) {
      const b = u.before as Buffer | null;
      if (b === null) {
        rmSync(abs, { force: true });
        this.dropEmptyDirs(dirname(abs));
      } else {
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, b);
      }
      return;
    }
    const text = read(abs);
    const m = collection(text, u.file) ?? {};
    if (u.before === undefined) delete m[u.key];
    else m[u.key] = u.before;
    // A collection file the change made, empty again: it goes, with the folders it leaves empty (D0117).
    if (u.made && !Object.keys(m).length) {
      rmSync(abs, { force: true });
      this.dropEmptyDirs(dirname(abs));
      return;
    }
    mkdirSync(dirname(abs), { recursive: true });
    // A view file (3d.jsonl / assembly.jsonl, e18): written back canonically, its conflict records kept.
    if (isView3dFile(u.file)) {
      writeFileSync(abs, nodeMapText(this.root, u.file, m as Record<string, Record<string, unknown>>).text);
      return;
    }
    const indent = text ? (/^\{\s*\n(\s+)/.exec(text.toString("utf8"))?.[1]?.length ?? 2) : 2;
    writeFileSync(abs, JSON.stringify(m, null, indent) + "\n");
  }
}

/** One place a change wrote: a node of a collection file (`key`), or a whole file (bytes). `made`: the change made the file. */
interface Unit { file: string; key?: string; before: unknown; after: unknown; made?: boolean }

const eq = (a: unknown, b: unknown): boolean => {
  if (a instanceof Buffer || b instanceof Buffer || a === null || b === null) return a instanceof Buffer && b instanceof Buffer ? a.equals(b) : a === b;
  return JSON.stringify(a) === JSON.stringify(b);
};

/** A collection file's map (id → node), or null when it isn't one (a single node, an array, not JSON). */
function collection(b: Buffer | null, rel = ""): Record<string, unknown> | null {
  if (!b) return null;
  // A view file (e18): its nodes by id (the header's body trees and parameters too).
  if (isView3dFile(rel)) {
    try {
      return decodeView3d(rel, b.toString("utf8")).nodes;
    } catch {
      return null;
    }
  }
  try {
    const v = JSON.parse(b.toString("utf8")) as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return null;
    const o = v as Record<string, unknown>;
    if (o.id !== undefined || o.uuid !== undefined) return null;
    return Object.values(o).every((x) => x && typeof x === "object") ? o : null;
  } catch {
    return null;
  }
}

function fileUnits(rel: string, before: Buffer | null, after: Buffer | null): Unit[] {
  if (eq(before, after)) return [];
  const mb = before === null ? {} : collection(before, rel), ma = after === null ? {} : collection(after, rel);
  if (!(rel.endsWith(".json") || isView3dFile(rel)) || !mb || !ma) return [{ file: rel, before, after }];
  const out: Unit[] = [];
  for (const k of new Set([...Object.keys(mb), ...Object.keys(ma)])) if (!eq(mb[k] ?? null, ma[k] ?? null)) out.push({ file: rel, key: k, before: mb[k], after: ma[k], ...(before === null ? { made: true } : {}) });
  return out;
}

const journals = new Map<string, UndoJournal>();
/** The journal of a knowledge base root (one per process). */
export function journalFor(root: string): UndoJournal {
  let j = journals.get(root);
  if (!j) journals.set(root, (j = new UndoJournal(root)));
  return j;
}

/** An undo's answer, or why not (refused: in words, with what is in the way). */
export function replyOf(fn: () => UndoAnswer | null): UndoReply | null {
  try {
    return fn();
  } catch (e) {
    if (e instanceof UndoRefusedError) return { refused: e.message, blocking: e.blocking };
    throw e;
  }
}

type AnyHandlers = Record<string, (p: never) => Promise<unknown>>;
export const TRACKED: Method[] = [
  "pad", "feature.add", "feature.edit", "feature.rename", "feature.suppress", "feature.delete", "feature.move", "body.rollback", "feature.decide", "draw.keep", "sketch.edit", "body.import", "body.exact", "direct", "ref.name", "ref.rename",
  // Niulang D0117: assemblies, mates, Keep this angle, intent notes, kept measurements, clash settings.
  "assembly.create", "assembly.add", "assembly.remove", "assembly.supplied", "assembly.mirror", "assembly.place", "assembly.shape", "drive", "mate.add", "mate.edit", "mate.decide", "mate.remove", "route.set", "route.remove", "route.decide", "interface.add", "intent.add", "measure", "measurements.clear", "clash.settings", "explode",
  // Niulang 0260: an assembly's walkthroughs.
  "walkthrough.set",
  // Niulang D0227: colours.
  "colour.set",
  // Niulang 0246: tolerances.
  "tolerance.set",
  // Niulang 0251: what holds and loads a part in its strength simulation.
  "strength.set",
  // Niulang 0258: how an assembly moves.
  "motion.set", "motion.import",
  // Niulang 0261: how its natural frequencies are worked out, and what heats and cools it.
  "vibration.set", "heat.set",
];

/** Titles of the features a command changed, from its answer. */
function changedTitles(r: unknown): string {
  const a = r as { changed?: string[]; features?: { feature?: { id: string; title?: string } }[] } | undefined;
  const ids = a?.changed ?? [];
  return ids.map((id) => a?.features?.find((f) => f.feature?.id === id)?.feature?.title ?? id).join(", ");
}

/** A change in words, for the note after an undo ("push/pull Lid top face 2 mm"). */
export function changeLabel(method: Method, p: Record<string, unknown>, r: unknown): string {
  const t = changedTitles(r);
  const of = (x: unknown) => (typeof x === "string" ? x : "");
  switch (method) {
    case "direct": {
      const d = p as unknown as DirectCommand;
      const faces = d.faces?.join(", ") || d.name || (d.pick ? `${d.pick.length} picked face${d.pick.length === 1 ? "" : "s"}` : "");
      const n = d.op === "push-pull" && d.distance !== undefined ? ` ${d.distance} mm` : (d.op === "rotate" || d.op === "rotate-body") && d.angle !== undefined ? ` ${d.angle}°` : d.op === "scale-body" && d.factor !== undefined ? ` × ${d.factor}` : d.op === "mend-body" && d.hole !== undefined ? ` (holes up to ${d.hole} mm)` : d.op === "thin-body" && d.within !== undefined ? ` (within ${d.within} mm)` : "";
      // The edit's own title ("Push/pull: Lid top face"), else the faces as given.
      return `${t ? t.replace(/^(.*?): /, (_m, op: string) => `${op.toLowerCase()} `) : `${DIRECT_TITLES[d.op].toLowerCase()} ${faces}`}${n}`.trim();
    }
    case "pad": return `padded ${of((r as { feature?: { title?: string } } | undefined)?.feature?.title) || t || of(p.item)}`;
    case "feature.add": return `added ${t || ((p.feature as { feature?: string })?.feature ?? "a feature")}`;
    case "feature.edit": return `changed ${t || of(p.feature)}`;
    case "colour.set": {
      const a = r as { target?: { kind: string; title: string } } | undefined;
      return `${p.colour === null ? "cleared the colour of" : "coloured"} ${a?.target ? `${a.target.kind} ${a.target.title}` : of(p.ref) || of(p.feature) || of(p.body) || of(p.item)}${p.colour === null ? "" : ` ${of(p.colour)}`}`;
    }
    case "tolerance.set": {
      const z = (r as { size?: { words: string } } | undefined)?.size?.words ?? "a size";
      return p.tolerance === null ? `took the tolerance off ${z}` : `set ${z} to ${of(p.tolerance)}`;
    }
    case "feature.rename": return `renamed ${of(p.feature)} to ${of(p.title)}`;
    case "feature.suppress": return `${p.suppressed ? "suppressed" : "unsuppressed"} ${t || of(p.feature)}`;
    case "feature.delete": return `deleted ${t || of(p.feature)}`;
    case "feature.move": return `moved ${t || of(p.feature)}`;
    case "body.rollback": return `moved the rollback mark of ${of(p.body)}`;
    case "feature.decide": return `${p.keep ? "kept" : "dropped"} ${t || of(p.feature) || "the proposals"}`;
    case "draw.keep": return `added ${t || "a feature"} from a drawing`;
    case "sketch.edit": return `edited sketch ${of((r as { sketch?: { title?: string } } | undefined)?.sketch?.title) || of(p.sketch)}`;
    case "body.exact": return `made ${of((r as { made?: { body?: { title?: string } } } | undefined)?.made?.body?.title) || of(p.body)} exact`;
    case "body.import": return `started a feature tree on ${of(p.body)}`;
    case "ref.name": return `named ${of(p.name)}`;
    case "ref.rename": return `renamed ${of(p.ref)} to ${of(p.name)}`;
    case "assembly.create": return `made assembly ${of(p.title)}`;
    case "assembly.add": return `added ${of((r as { placed?: { alias: string }[] } | undefined)?.placed?.map((x) => x.alias).join(", ")) || of(p.item)} to ${of((r as { item?: { title?: string } } | undefined)?.item?.title) || of(p.assembly)}`;
    case "assembly.supplied": return `marked ${of(p.instance)} ${(p as { supplied?: boolean }).supplied ? "supplied with" : "bought on its own for"} ${of((r as { item?: { title?: string } } | undefined)?.item?.title) || of(p.assembly)}`;
    case "assembly.mirror": return `mirrored ${Array.isArray(p.instances) ? p.instances.join(", ") : "parts"} in ${of((r as { item?: { title?: string } } | undefined)?.item?.title) || of(p.assembly)}`;
    case "assembly.place": return `moved ${of(p.instance)} in ${of((r as { item?: { title?: string } } | undefined)?.item?.title) || of(p.assembly)}`;
    case "assembly.shape": return `added ${of((r as { placed?: { alias: string }[] } | undefined)?.placed?.[0]?.alias) || "a shape"} to ${of((r as { item?: { title?: string } } | undefined)?.item?.title) || of(p.assembly)}`;
    case "assembly.remove": return `took ${of((r as { removed?: { instances: string[] } } | undefined)?.removed?.instances.join(", ")) || of(p.instance)} out of ${of((r as { item?: { title?: string } } | undefined)?.item?.title) || of(p.assembly)}`;
    case "drive": {
      const a = r as { drive?: { label?: string; unit?: string; min?: number; max?: number } } | undefined;
      const what = a?.drive?.label ?? (of(p.mate) || of(p.instance)), u = a?.drive?.unit ?? "";
      if (!p.keep) return `set the limits of ${what} to ${a?.drive?.min ?? "?"}–${a?.drive?.max ?? "?"}${u}`;
      return `kept ${what} at ${typeof p.value === "number" ? +p.value.toFixed(3) : "?"}${u}`;
    }
    case "mate.add": return `added mate ${of((r as { mate?: { title?: string } } | undefined)?.mate?.title) || of((p.mate as { title?: string } | undefined)?.title) || "a mate"}`;
    case "mate.edit": return `changed mate ${of((r as { mate?: { title?: string } } | undefined)?.mate?.title) || of(p.mate)}`;
    case "mate.decide": return `${p.keep ? "kept" : "dropped"} mate ${of(p.mate)}`;
    case "mate.remove": return `removed mate ${of(p.mate)}`;
    case "route.set": return `routed ${of((r as { route?: { title?: string } } | undefined)?.route?.title) || of((p.route as { title?: string } | undefined)?.title) || "a cable"}`;
    case "route.remove": return `removed route ${of(p.route)}`;
    case "route.decide": return `${p.keep ? "kept" : "dropped"} route ${of(p.route)}`;
    case "interface.add": return `added an interface to ${of(p.assembly)}`;
    case "intent.add": return `noted ${p.kind === "decision" ? "a decision" : "an intent"}: ${of(p.text)}`;
    case "measure": return `kept a measurement on ${of(p.item)}${(r as { text?: string } | undefined)?.text ? ` (${(r as { text: string }).text})` : ""}`;
    case "measurements.clear": return `cleared ${p.id ? "a measurement" : "the measurements"} on ${of(p.item)}`;
    case "motion.import": return `brought in the world ${of((r as { title?: string } | undefined)?.title) || of(p.title)}`;
    case "motion.set": return `changed the motion of ${of(p.item)}`;
    case "vibration.set": return `changed the natural frequencies' setup of ${of(p.item)}`;
    case "heat.set": return `changed what heats and cools ${of(p.item)}`;
    case "strength.set": return `changed the strength simulation of ${of(p.item)}`;
    case "clash.settings": return `set the clash tolerance of ${of(p.assembly)} to ${String(p.tolerance)} mm`;
    case "explode": return p.remove ? `removed an exploded view of ${of(p.assembly)}` : `changed the exploded view of ${of(p.assembly)}`;
    case "walkthrough.set": return `${p.remove ? "removed" : "changed"} ${of((r as { walkthrough?: { walkthrough?: { title?: string } } } | undefined)?.walkthrough?.walkthrough?.title) || "a walkthrough"} of ${of(p.item)}`;
    default: return method;
  }
}

/** Wrap the commands that change parts so each is one change on its writer's undo stack. */
export function trackHandlers(h: object, journal: UndoJournal, isAgent: (by: string) => boolean = () => false): void {
  const all = h as AnyHandlers;
  for (const m of TRACKED) {
    const f = all[m];
    if (!f) continue;
    all[m] = ((p: Record<string, unknown>) => journal.track(String(p?.by ?? ""), (r) => changeLabel(m, p ?? {}, r), () => f(p as never), isAgent(String(p?.by ?? "")))) as never;
  }
  // Every other command (drawings, exports, sheet flats, …) all-or-nothing too (batch 34 k1); undo and redo put files back themselves.
  for (const [m, f] of Object.entries(all)) {
    if ((TRACKED as string[]).includes(m) || m === "undo" || m === "redo" || typeof f !== "function") continue;
    all[m] = ((p: never) => journal.atomic(() => f(p))) as never;
  }
}

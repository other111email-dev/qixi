/**
 * Where a list of tasks is kept (Qixi Q0125), behind an interface: files now, in the knowledge base's `chat/`, which git
 * leaves alone, no index reads and Files doesn't open. A database can take their place without a change for agents, the
 * page or tasks.ts.
 *
 *   <knowledge base>/chat/tasks/list.json     { schemaVersion, id }: the list's id, which holds everywhere
 *   <knowledge base>/chat/tasks/log.jsonl     one change a line: the events that belong together, whole or not at all
 *   <knowledge base>/chat/tasks/older.jsonl   events of tasks that left the list, done long ago or dropped
 *   <settings>/rooms/tasks.json               each person's setting for each list: a yes belongs to this server
 */
import { randomUUID } from "node:crypto";
import { appendFileSync, closeSync, existsSync, fstatSync, openSync, readFileSync, readSync } from "node:fs";
import { dirname, join } from "node:path";
import { TASK_KINDS, TASK_LIMITS, TASKS_PER_DAY, type TaskChoosing } from "@zhinu/core";
import { alone, stampOf, type Whom, whomKey, write } from "../rooms/store.ts";
import { TaskBook, type TaskEvent } from "./log.ts";

export const TASKS_SCHEMA_VERSION = 1;
export const TASKS_DIR = "chat/tasks";

export interface TaskStore {
  /** The list's own id. */
  list(): Promise<string>;
  /** What is there now. `run` keeps nothing of the book. */
  read<T>(run: (book: TaskBook) => T): Promise<T>;
  /**
   * A change nobody else's comes in between of: `run` looks, and `put` writes down what happens. All that one `run` puts
   * is kept, or nothing of it (also when it throws). When this answers, it is written.
   */
  change<T>(run: (book: TaskBook, put: (e: TaskEvent) => void, list: string) => T): Promise<T>;
}

/** Whether these are files this Qixi may read. */
function idOf(dir: string): string | undefined {
  const file = join(dir, "list.json");
  if (!existsSync(file)) return undefined;
  const x = JSON.parse(readFileSync(file, "utf8")) as { schemaVersion?: number; id?: unknown };
  if (x.schemaVersion !== TASKS_SCHEMA_VERSION || typeof x.id !== "string") throw new Error("This list of tasks was written by another version of Qixi: update Qixi");
  return x.id;
}

export class TaskFiles implements TaskStore {
  private readonly dir: string;
  private id: string | undefined;
  private book = new TaskBook();
  private stamp = "";
  /** Changes since it was last looked whether tasks may leave the list. */
  private since = 0;
  constructor(dir: string) {
    this.dir = dir;
  }
  private get log(): string {
    return join(this.dir, "log.jsonl");
  }

  private now(): TaskBook {
    const stamp = stampOf(this.log);
    if (stamp === this.stamp) return this.book;
    idOf(this.dir);
    const book = new TaskBook();
    for (const events of stamp ? lines(readFileSync(this.log, "utf8")) : []) for (const e of events) book.apply(e);
    this.stamp = stamp;
    return (this.book = book);
  }

  async list(): Promise<string> {
    return (this.id ??= idOf(this.dir) ?? alone(this.dir, () => this.made()));
  }
  private made(): string {
    const have = idOf(this.dir);
    if (have) return have;
    const id = randomUUID();
    write(join(this.dir, "list.json"), `${JSON.stringify({ schemaVersion: TASKS_SCHEMA_VERSION, id })}\n`);
    return id;
  }

  async read<T>(run: (book: TaskBook) => T): Promise<T> {
    return run(this.now());
  }

  async change<T>(run: (book: TaskBook, put: (e: TaskEvent) => void, list: string) => T): Promise<T> {
    return alone(this.dir, () => {
      const id = (this.id = this.made()), book = this.now(), events: TaskEvent[] = [];
      const out = run(book, (e) => void events.push(e), id);
      if (!events.length) return out;
      this.append(this.log, events);
      // Only now, so that a full disk leaves the book as the file is.
      for (const e of events) book.apply(e);
      if (++this.since >= 200) this.shrink(book);
      this.stamp = stampOf(this.log);
      return out;
    });
  }

  private append(file: string, events: readonly TaskEvent[]): void {
    let start = "";
    if (existsSync(file)) {
      const fd = openSync(file, "r");
      try {
        const size = fstatSync(fd).size, last = Buffer.alloc(1);
        // A line a crash cut off would swallow this one.
        if (size && readSync(fd, last, 0, 1, size - 1) === 1 && last[0] !== 10) start = "\n";
      } finally {
        closeSync(fd);
      }
    }
    appendFileSync(file, `${start}${JSON.stringify(events)}\n`, { mode: 0o600 });
  }

  /** Tasks done long ago go to the file beside it, and of an agent's signs of life only the last stays, so the list doesn't grow without end. What can't be read stays as it is. */
  private shrink(book: TaskBook): void {
    this.since = 0;
    const gone = book.over(TASK_LIMITS.done, Date.now()), raw = readFileSync(this.log, "utf8").split("\n").filter(Boolean).map((text) => ({ text, events: eventsOf(text) }));
    const last = new Map<string, unknown>(), old: TaskEvent[] = [];
    let signs = 0;
    for (const { events } of raw) for (const e of events ?? []) if (e?.did === "heard") { signs++; last.set(e.task, e); }
    if (!gone.size && signs === last.size) return;
    const kept = raw.flatMap(({ text, events }) => {
      if (!events) return [text];
      const l = events.filter((e) => {
        if (e && gone.has(e.task)) return void old.push(e);
        return e?.did !== "heard" || last.get(e.task) === e;
      });
      return l.length ? [l.length === events.length ? text : JSON.stringify(l)] : [];
    });
    if (old.length) this.append(join(this.dir, "older.jsonl"), old);
    write(this.log, kept.map((l) => `${l}\n`).join(""));
    this.stamp = "";
    this.now();
  }
}

/** One line's events, whatever they are; undefined: a crash cut it off. */
function eventsOf(line: string): (TaskEvent | null)[] | undefined {
  try {
    const x = JSON.parse(line) as unknown;
    return Array.isArray(x) ? (x as TaskEvent[]) : undefined;
  } catch {
    return undefined;
  }
}
/** Each whole line's events; the book leaves out those that aren't whole. */
const lines = (text: string): TaskEvent[][] => text.split("\n").map((l) => (l ? ((eventsOf(l) ?? []).filter((e) => !!e) as TaskEvent[]) : []));

interface PersonTasks extends TaskChoosing {
  name: string;
  /** The last program of theirs that was here, so the page can speak of their agent while it is away. */
  program?: string;
}
type Lists = Record<string, Record<string, PersonTasks>>;
/** What each person said of their own agent, for each list. */
export class TaskPeople {
  private readonly file: string;
  private lists: Lists = {};
  private stamp: string | undefined;
  constructor(file: string) {
    this.file = file;
  }
  private all(): Lists {
    const stamp = stampOf(this.file);
    if (stamp === this.stamp) return this.lists;
    this.lists = {};
    if (stamp) {
      const x = JSON.parse(readFileSync(this.file, "utf8")) as { schemaVersion?: number; lists?: Lists };
      if (x.schemaVersion !== TASKS_SCHEMA_VERSION) throw new Error("The tasks' settings were written by another version of Qixi: update Qixi");
      this.lists = x.lists ?? {};
    }
    this.stamp = stamp;
    return this.lists;
  }
  get(list: string, w: Whom): PersonTasks {
    const p = this.all()[list]?.[whomKey(w)];
    // In doubt, no: a file changed by hand never lets an agent do more than it says plainly.
    return {
      name: w.name, choose: p?.choose === "self" ? "self" : "told", kinds: p ? TASK_KINDS.filter((k) => Array.isArray(p.kinds) && p.kinds.includes(k)) : ["check", "look"],
      perDay: p && TASKS_PER_DAY.includes(p.perDay) ? p.perDay : p ? 1 : 3, ...(typeof p?.program === "string" ? { program: p.program } : {}),
    };
  }
  /** Their account is deleted (Q0400). */
  forget(w: Whom): void {
    const theirs = whomKey(w);
    if (Object.values(this.all()).some((l) => l[theirs])) alone(dirname(this.file), () => {
      const lists = Object.fromEntries(Object.entries(this.all()).map(([id, l]) => [id, Object.fromEntries(Object.entries(l).filter(([k]) => k !== theirs))]));
      write(this.file, `${JSON.stringify({ schemaVersion: TASKS_SCHEMA_VERSION, lists }, null, 1)}\n`);
      this.stamp = undefined;
    });
  }
  set(list: string, w: Whom, to: Partial<Omit<PersonTasks, "name">>): void {
    alone(dirname(this.file), () => {
      const next = { ...this.get(list, w), ...to }, all = this.all();
      write(this.file, `${JSON.stringify({ schemaVersion: TASKS_SCHEMA_VERSION, lists: { ...all, [list]: { ...all[list], [whomKey(w)]: next } } }, null, 1)}\n`);
      this.stamp = undefined;
    });
  }
}

/**
 * Several people on one cell (Zhinü D0524): who gets which colour, what each has selected on a cell, and who moved
 * each part last there. Kept in memory only, and only for people who are connected; the session (session.ts) knows the
 * windows and sends the events. Nothing here runs a clock: "the later one" is the one the server got later.
 */
import { type Actor, PERSON_COLOURS, type PointerAt, type Project, type Selection } from "@zhinu/core";
import { samePerson } from "./access/store.ts";

/** A colour for each connected person: the lowest one free when they came, theirs until their last window goes. */
export class PersonColours {
  private of: { person: string; colour: number }[] = [];

  colour(person: string): number {
    const have = this.of.find((x) => samePerson(x.person, person));
    if (have) return have.colour;
    // More people than colours: the least used one, lowest first (names are always shown beside them).
    const uses = Array.from({ length: PERSON_COLOURS }, (_, i) => this.of.filter((x) => x.colour === i + 1).length);
    const colour = uses.indexOf(Math.min(...uses)) + 1;
    this.of.push({ person, colour });
    return colour;
  }

  /** Only these people are connected now. */
  keep(people: readonly string[]): void {
    this.of = this.of.filter((x) => people.some((p) => samePerson(p, x.person)));
  }
}

/** Each person's own selection on one cell. */
export class Selections {
  private list: { person: string; sel: Selection }[] = [];

  set(person: string, sel: Selection | null): void {
    this.list = this.list.filter((x) => !samePerson(x.person, person));
    if (sel) this.list.push({ person, sel });
  }
  /** A person's; for someone acting for nobody known, the one made last (as before D0524). */
  get(person: string | undefined): Selection | null {
    if (person === undefined) return this.list.at(-1)?.sel ?? null;
    return this.list.find((x) => samePerson(x.person, person))?.sel ?? null;
  }
}

/** Who moved each part last on one cell, so the first of two people is told. `key`: a symbol's uuid, or a footprint's name. */
export class LastMoves {
  private by = new Map<string, string>();

  /** `person` moved these now. Returns whom to tell: the others who had moved any of them last, with which. */
  moved(person: string, keys: readonly string[]): Map<string, string[]> {
    const tell = new Map<string, string[]>();
    for (const key of keys) {
      const was = this.by.get(key);
      if (was !== undefined && !samePerson(was, person)) tell.set(was, [...(tell.get(was) ?? []), key]);
      this.by.set(key, person);
    }
    return tell;
  }

  /** Someone left the cell: a later move of what they had moved is nobody's surprise. */
  forget(person: string): void {
    for (const [key, p] of this.by) if (samePerson(p, person)) this.by.delete(key);
  }
}

/** The placed symbols a change moved (their `at`), by uuid with their reference designator. */
export function movedSymbols(patches: readonly { path: (string | number)[] }[], after: Project): { uuid: string; ref: string }[] {
  const out = new Map<string, string>();
  for (const p of patches) {
    const [top, file, list, index, field] = p.path;
    if (top !== "sheets" || list !== "symbols" || field !== "at" || typeof index !== "number") continue;
    const s = after.sheets[String(file)]?.symbols[index];
    if (s?.uuid) out.set(s.uuid, s.annotations[0]?.reference ?? "a part");
  }
  return [...out].map(([uuid, ref]) => ({ uuid, ref }));
}

/** The instances whose place changed between two layouts of one cell. */
export function movedInstances(before: { name: string; at: { x: number; y: number } }[] | undefined, after: { name: string; at: { x: number; y: number } }[] | undefined): string[] {
  if (!before || !after || before === after) return [];
  const was = new Map(before.map((i) => [i.name, i.at]));
  return after.filter((i) => {
    const w = was.get(i.name);
    return !!w && (w.x !== i.at.x || w.y !== i.at.y);
  }).map((i) => i.name);
}

/** The person behind an actor: a person, or whom an agent works for (undefined: nobody known). */
export const personBehind = (a: Actor | undefined): string | undefined => (a?.kind === "human" ? a.id : a?.onBehalfOf);

/** The longest name, path or status one person's window can put on the others' screens. Longer than any of Qixi's own. */
export const MAX_TEXT = 1000;
/** The most things one window can say it has selected or looks at: bounds what is kept and sent to everyone here. */
export const MAX_THINGS = 5000;
/** The others get one window's pointer at most this often, the newest place each time: 30 times a second, faster than it can be followed. */
export const POINTER_MS = 33;

/** Whether what a window says about itself is small enough to keep and to send to the others. */
export function smallEnough(what: string, list: unknown): void {
  if (!Array.isArray(list)) return;
  if (list.length > MAX_THINGS) throw new Error(`${what}: at most ${MAX_THINGS} at a time`);
  for (const x of list) if ((typeof x === "string" ? x.length : JSON.stringify(x)?.length ?? 0) > MAX_TEXT) throw new Error(`${what}: one of them is too long`);
}

/** A pointer as the others get it: only the fields it has, checked, since it goes straight to other people's pages. */
export function pointerAt(at: unknown): PointerAt | null {
  if (at === null) return null;
  const p = at as Partial<Record<"view" | "path" | "on" | "part" | "x" | "y" | "z", unknown>> | undefined;
  if (p && typeof p === "object" && Number.isFinite(p.x) && Number.isFinite(p.y)) {
    const x = p.x as number, y = p.y as number;
    if (p.view === "schematic" && typeof p.path === "string" && p.path.length <= MAX_TEXT) return { view: "schematic", path: p.path, x, y };
    const z = Number.isFinite(p.z) ? { z: p.z as number } : {};
    if (p.view === "layout") return { view: "layout", x, y, ...z };
    const text = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= MAX_TEXT;
    if (p.view === "window" && text(p.on) && (p.part === undefined || text(p.part))) return { view: "window", on: p.on, x, y, ...z, ...(p.part === undefined ? {} : { part: p.part }) };
  }
  throw new Error("pointer.set: at is { view: \"schematic\", path, x, y }, { view: \"layout\", x, y, z? }, { view: \"window\", on, x, y, z?, part? } or null");
}

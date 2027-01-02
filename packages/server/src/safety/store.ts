/**
 * What people here said once (Qixi Q0420): that they agree to the rules (Q0590), OK to each AI service their chats go to, and whom they blocked.
 * `<config>/safety.json` (0600), where people sign in beside `access.json`; on a server with several knowledge bases that
 * is the front's folder, and a process knows only what the front tells it of the people in it (`SafetyOfKb`).
 *
 * By a person's id, never by their name: who is removed and invited again is another person and is asked again. Only where
 * nobody signs in there is no id: then by name.
 */
import { mkdirSync, readFileSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type AiAsk, RULES_VERSION, type SafetyMine } from "@zhinu/core";
import { z } from "zod";
import { writeSecret } from "../access/accounts.ts";
import { agentService } from "../ai/goes-to.ts";
import { type Named, personKey } from "../access/store.ts";

/** Who sent a report, or is blocked, and is gone from this server. */
export const LEFT = "Somebody who isn't here any more";
/** Chosen, far above what a person needs: then the oldest OK goes and is asked for again; a block is refused instead. */
const MAX_AIS = 200, MAX_BLOCKS = 500;

const Block = z.object({ id: z.string(), name: z.string(), /** Their id in the server's list. */ person: z.string().optional(), /** Their number at Discord. */ discord: z.string().optional(), at: z.string() });
export type Block = z.infer<typeof Block>;
const Person = z.object({
  rules: z.object({ at: z.string(), version: z.number() }).optional(),
  ais: z.record(z.string(), z.object({ name: z.string(), at: z.string() })).default({}),
  blocks: z.array(Block).default([]),
});
type Person = z.infer<typeof Person>;
const File = z.object({ schemaVersion: z.literal(1), people: z.record(z.string(), Person) });
type File = z.infer<typeof File>;

/** What a knowledge base's process has to know of somebody in it. */
export interface SafetyHere {
  id: string;
  rules?: true;
  ais?: string[];
  /** No names. Also of people who aren't here now: what they wrote before still is. */
  blocks?: { person?: string; discord?: string }[];
}

/** Whoever is asked about: by the id in the list, or by name where nobody signs in. */
export type Whose = Pick<Named, "name" | "id">;
const keyOf = (w: Whose): string => w.id ?? `name:${personKey(w.name)}`;

/** Who wrote something: a person here, somebody on Discord, or both, when that account is linked. */
export interface Writer { person?: string | undefined; discord?: string | undefined }

export class SafetyStore {
  protected people: Record<string, Person> = {};
  private readonly file: string;
  private readonly now: () => number;
  /** Somebody's yes, no or block changed. */
  readonly onChange = new Set<() => void>();

  constructor(dir: string = process.env["ZHINU_CONFIG_DIR"] ?? join(homedir(), ".config", "zhinu"), now: () => number = Date.now) {
    this.file = join(dir, "safety.json");
    this.now = now;
    this.read();
  }

  protected read(): void {
    let text: string;
    try {
      text = readFileSync(this.file, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
      throw e;
    }
    try {
      this.people = File.parse(JSON.parse(text)).people;
    } catch {
      // Damaged, or a newer Qixi's: everybody is asked again, and nothing is written over it.
      const aside = `${this.file}.set-aside-${this.now()}`;
      renameSync(this.file, aside);
      console.error(`Qixi: safety.json isn't one this Qixi understands, so it is kept as ${aside}: people are asked again before their chats go to an AI, and whom they blocked is only in that file`);
    }
  }
  protected write(w: Whose, f: (p: Person) => void): void {
    if (w.id === "") throw new Error("You aren't on this server's list of people");
    const key = keyOf(w), p = structuredClone(this.people[key] ?? { ais: {}, blocks: [] });
    f(p);
    const people = { ...this.people, [key]: p };
    if (!p.rules && !Object.keys(p.ais).length && !p.blocks.length) delete people[key];
    this.save(people);
  }
  private save(people: Record<string, Person>): void {
    mkdirSync(join(this.file, ".."), { recursive: true, mode: 0o700 });
    writeSecret(this.file, { schemaVersion: 1, people } satisfies File);
    this.people = people;
    for (const f of [...this.onChange]) f();
  }
  protected of(w: Whose): Person | undefined {
    const key = keyOf(w);
    return w.id !== "" && Object.hasOwn(this.people, key) ? this.people[key] : undefined;
  }

  /** The rules as they are now. */
  accepted(w: Whose): boolean {
    return (this.of(w)?.rules?.version ?? 0) >= RULES_VERSION;
  }
  /** They agreed once, maybe to older ones. */
  agreedBefore(w: Whose): boolean {
    return !!this.of(w)?.rules;
  }
  accept(w: Whose): void {
    this.write(w, (p) => void (p.rules = { at: new Date(this.now()).toISOString(), version: RULES_VERSION }));
  }
  /** Whether what they write may go to this service. */
  agreed(w: Whose, service: string): boolean {
    const ais = this.of(w)?.ais;
    return !!ais && Object.hasOwn(ais, service);
  }
  agree(w: Whose, a: AiAsk): void {
    this.write(w, (p) => {
      p.ais = Object.fromEntries([...Object.entries(p.ais).filter(([id]) => id !== a.id), [a.id, { name: a.name, at: new Date(this.now()).toISOString() }] as const].slice(-MAX_AIS));
    });
  }
  withdraw(w: Whose, service: string): void {
    this.write(w, (p) => void delete p.ais[service]);
  }
  block(w: Whose, x: { name: string; person?: string | undefined; discord?: string | undefined }): void {
    if (x.person === undefined && x.discord === undefined) throw new Error("Qixi doesn't know who that is, so they can't be blocked");
    this.write(w, (p) => {
      const had = p.blocks.find((b) => (x.person !== undefined && b.person === x.person) || (x.discord !== undefined && b.discord === x.discord));
      if (!had && p.blocks.length >= MAX_BLOCKS) throw new Error(`You blocked ${MAX_BLOCKS} people, the most there may be: undo some in Your account`);
      const next: Block = { id: had?.id ?? crypto.randomUUID(), name: x.name, at: had?.at ?? new Date(this.now()).toISOString(), ...(x.person ?? had?.person ? { person: x.person ?? had!.person! } : {}), ...(x.discord ?? had?.discord ? { discord: x.discord ?? had!.discord! } : {}) };
      p.blocks = [...p.blocks.filter((b) => b !== had), next];
    });
  }
  unblock(w: Whose, id: string): void {
    this.write(w, (p) => void (p.blocks = p.blocks.filter((b) => b.id !== id)));
  }
  /** Whether `w` blocked who wrote this: as a person here, or by the number of their account on Discord. */
  blocked(w: Whose, by: Writer): boolean {
    return !!this.of(w)?.blocks.some((b) => (b.person !== undefined && b.person === by.person) || (b.discord !== undefined && b.discord === by.discord));
  }

  mine(w: Whose): Pick<SafetyMine, "ais" | "blocks"> & { rules?: string } {
    const p = this.of(w);
    return {
      ...(p?.rules && this.accepted(w) ? { rules: p.rules.at } : {}), ais: Object.entries(p?.ais ?? {}).map(([id, a]) => ({ id, ...a })),
      blocks: (p?.blocks ?? []).map((b) => ({ id: b.id, name: b.name || LEFT, at: b.at, ...(b.person === undefined ? { discord: true as const } : {}) })),
    };
  }
  /** For a knowledge base's process: of those who are in it. Whom they blocked by id only, whoever is in it: a message of somebody who was taken out stays folded. */
  here(ids: readonly string[]): SafetyHere[] {
    return ids.flatMap((id) => {
      const w = { name: "", id }, p = this.of(w);
      if (!p) return [];
      const blocks = p.blocks.map(({ person, discord }) => ({ ...(person !== undefined ? { person } : {}), ...(discord !== undefined ? { discord } : {}) }));
      return [{ id, ...(this.accepted(w) ? { rules: true as const } : {}), ...(Object.keys(p.ais).length ? { ais: Object.keys(p.ais) } : {}), ...(blocks.length ? { blocks } : {}) }];
    });
  }

  /**
   * For one who is removed or deletes their account: all that is kept of them, others' OKs to their agent, and their name wherever somebody
   * blocked them. That block stays, with an id that says nothing: what they wrote stays in the rooms, and folded for who blocked them.
   */
  forget(...ids: string[]): void {
    const gone = new Set(ids), agents = new Set(ids.map((id) => agentService(id)));
    const people = Object.fromEntries(Object.entries(this.people).filter(([k]) => !gone.has(k)).map(([k, p]) => [k, {
      ...p, ais: Object.fromEntries(Object.entries(p.ais).filter(([id]) => !agents.has(id))), blocks: p.blocks.map((b) => (b.person !== undefined && gone.has(b.person) ? { ...b, name: "" } : b)),
    }] as const).filter(([, p]) => p.rules || Object.keys(p.ais).length || p.blocks.length));
    if (JSON.stringify(people) !== JSON.stringify(this.people)) this.save(people);
  }
}

/** In a knowledge base's process: what the front said. Nothing is changed here. */
export class SafetyOfKb extends SafetyStore {
  constructor() {
    super("/nowhere/the-front-has-it");
  }
  protected override read(): void {}
  protected override write(): never {
    throw new Error("On this server that is asked of Qixi itself, not of a knowledge base. Load the page again");
  }
  set(all: readonly SafetyHere[]): void {
    this.people = Object.fromEntries(all.map((p) => [p.id, {
      ...(p.rules ? { rules: { at: "", version: RULES_VERSION } } : {}), ais: Object.fromEntries((p.ais ?? []).map((id) => [id, { name: id, at: "" }])),
      blocks: (p.blocks ?? []).map((b) => ({ id: "", at: "", name: "", ...b })),
    }]));
    for (const f of [...this.onChange]) f();
  }
}

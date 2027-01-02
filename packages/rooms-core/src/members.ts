/**
 * People's AIs in shared rooms (Q0220). One answers when a message calls it by name, with that room's newest messages and nothing
 * else. It has no tools, unless its person lets it change designs for that very caller there (Q0572, `Rooms.tools`). Nobody adds it to a room: whom a message calls, and who may call, the host says (`Rooms.called`, `Rooms.may`).
 *
 * - Its own person always may; others as that person says. Whoever began a chain has to be allowed at every step of it, and so has the
 *   person whose AI called, so nobody reaches an AI through another one.
 * - An AI that is lent (`Ais.of`, `lent`) answers only for a person who has it themselves, on their share.
 * - Limits hold here, before anything is sent: in a row, for each message that began it, in an hour, paused, how long.
 * - What became of a call is written down before it is sent and once it is over. After a restart a call is asked again only
 *   if the last program handed it over a moment ago; one that was cut off is told, never answered late.
 */
import { answerText, askFor } from "./ask.ts";
import { MEMBER_LIMITS as MOST } from "./limits.ts";
import { type Ais, type Caller, type Clock, type Member, type Rooms, type Said, type State, type Stop, type Store, Told, type Turn, type Who } from "./types.ts";

const HOUR = 3600_000;
const same = (a: Who, b: Who): boolean => a.id === b.id;
const keyOf = (t: Pick<Turn, "room" | "message" | "member">): string => `${t.room} ${t.message} ${t.member}`;
const memberOf = (t: Turn): Member => ({ id: t.member, name: t.name, ai: t.ai, by: t.by });
const who = (w: Who): Who => ({ id: w.id, name: w.name });
const secondsOf = (t: Pick<Turn, "tools">): number => (t.tools ? MOST.toolSeconds : MOST.seconds);
/** Its answer to this call; where it was called a second time by the same message, one that came since. */
const answers = (t: Turn, x: Said): boolean => x.to === t.message && x.by.id === t.member && (!t.again || Date.parse(x.at) >= t.at);
const NOT_NOW = (t: Turn): string => `${t.by.name} doesn't let it change designs for this call any more`;

/** What is kept of this person goes; for whoever has the store and no `Members` over it. */
export function forgetIn(store: Store, p: Who): void {
  const of = (t: Turn) => same(t.by, p) || same(t.from, p), now = store.get();
  if (!now.answers[p.id] && !now.turns.some(of)) return;
  store.change((s) => {
    s.turns = s.turns.filter((t) => !of(t));
    delete s.answers[p.id];
  });
}

class Stops implements Stop {
  why: string | undefined;
  private fns: (() => void)[] = [];
  on(run: () => void): void {
    if (this.why !== undefined) run();
    else this.fns.push(run);
  }
  end(why: string): void {
    if (this.why !== undefined) return;
    this.why = why;
    for (const f of this.fns.splice(0)) f();
  }
}

export class Members {
  private readonly rooms: Rooms;
  private readonly ais: Ais;
  private readonly store: Store;
  private readonly clock: Clock;
  private readonly newId: () => string;
  /** This run of the program, so a turn that another one left can be told from one that is being written here. */
  private readonly run: string;
  private readonly live = new Map<string, { turn: Turn; stop: Stops }>();
  /** Rooms that are looked at again by themselves. */
  private readonly waits = new Set<string>();
  private closed = false;
  private readonly fault: (e: unknown) => void;

  /** `fault`: hears of an error whose words the room isn't given. */
  constructor(o: { rooms: Rooms; ais: Ais; store: Store; clock: Clock; newId: () => string; fault?: (e: unknown) => void }) {
    this.rooms = o.rooms;
    this.ais = o.ais;
    this.store = o.store;
    this.clock = o.clock;
    this.newId = o.newId;
    this.fault = o.fault ?? (() => undefined);
    this.run = o.newId();
    this.rooms.listen((room, m) => this.heard(room, m));
  }

  // ---- What there is ---------------------------------------------------------------------------------------------

  paused(room: string): { by: string; at: string } | undefined {
    return this.store.get().paused[room];
  }
  /** What became of the calls in this room, the newest of them. */
  turns(room: string): readonly Turn[] {
    this.settle(room);
    return this.store.get().turns.filter((t) => t.room === room);
  }

  // ---- What people do. Whoever calls these has made sure that it is a person who may write in the room. ----

  pause(room: string, by: Who, on: boolean): void {
    this.store.change((s) => {
      if (on) s.paused[room] = { by: by.name, at: new Date(this.clock.now()).toISOString() };
      else delete s.paused[room];
    });
    if (on) this.end((t) => t.room === room, `${by.name} paused the AIs here`);
    this.rooms.changed(room);
  }
  /** Stops what is being written: one member's answer to one message. */
  stop(room: string, message: string, member: string, by: Who): void {
    this.end((t) => t.room === room && t.message === message && t.member === member, `Stopped by ${by.name}`);
  }

  // ---- What happens around them ------------------------------------------------------------------------------------

  /** The message that called was taken back, or says something else now: nothing is answered to it. */
  taken(room: string, message: string, why = "The message was taken back"): void {
    this.end((t) => t.room === room && t.message === message, why);
  }
  /** The person of these AIs said yes to this very call, which waited for them. `again`: it may change designs for it, this once, so it is asked anew if it answered in words already. */
  allowed(room: string, m: Said, members: readonly Member[], again?: true): void {
    if (this.closed || m.removed || m.by.kind === "member") return;
    if (again) this.end((t) => t.room === room && t.message === m.id && !t.tools && members.some((x) => x.id === t.member), "It begins anew, and may change designs now");
    for (const x of members) this.call(room, x, m, { ...who(m.by), kind: m.by.kind }, undefined, true, again);
    this.rooms.changed(room);
  }
  /** Their account is deleted: nothing here names them any more. */
  forget(p: Who): void {
    this.end((t) => same(t.by, p) || same(t.from, p), `${p.name} isn't here any more`);
    forgetIn(this.store, p);
  }
  roomGone(room: string): void {
    this.end((t) => t.room === room, "The room is gone");
    if (!this.store.get().paused[room] && !this.store.get().turns.some((t) => t.room === room)) return;
    this.store.change((s) => {
      s.turns = s.turns.filter((t) => t.room !== room);
      delete s.paused[room];
    });
  }
  /** Somebody may have left, or may do less, or has an AI no more: what is being written for them ends. */
  peopleChanged(): void {
    for (const { turn } of [...this.live.values()]) {
      const why = this.mayNot(turn, memberOf(turn), turn.from, undefined, turn.allowed) ?? (turn.tools && !this.rooms.tools?.(memberOf(turn), turn) ? NOT_NOW(turn) : undefined);
      if (why) this.end((t) => t === turn, why);
    }
  }
  /** The program ends: what was being written may be asked again by the next one, if that comes soon. */
  close(): void {
    this.closed = true;
    const open = [...this.live.values()];
    this.live.clear();
    for (const x of open) x.stop.end("The server stops");
    if (open.length) this.store.change((s) => {
      for (const { turn } of open) {
        const t = s.turns.find((y) => keyOf(y) === keyOf(turn));
        if (t?.state === "writing") t.open = true;
      }
    });
  }
  /** Calls that were left in the middle: by an earlier run of the program, or by this one when it couldn't write down how they ended. */
  settle(room?: string): void {
    if (this.closed) return;
    const now = this.clock.now();
    for (const t of this.store.get().turns.filter((x) => x.state === "writing" && !this.live.has(keyOf(x)) && (room === undefined || x.room === room))) {
      const all = this.rooms.read(t.room, MOST.turns);
      if (!all) continue; // not open now: when somebody looks at it
      const age = now - t.at;
      // Perhaps another program over the same folder is writing it at this moment.
      if (t.run !== this.run && !t.open && age < secondsOf(t) * 1000) {
        if (!this.waits.has(t.room)) this.clock.after(secondsOf(t) * 1000 - age, () => (this.waits.delete(t.room), this.settle(t.room)));
        this.waits.add(t.room);
        continue;
      }
      const m = memberOf(t), answered = all.some((x) => answers(t, x));
      // What it changed by then is there, and would be changed twice.
      const again = !answered && !t.tools && t.open && age < MOST.againSeconds * 1000 && t.tries < MOST.tries && !this.paused(t.room) && !this.mayNot(t, m, t.from, undefined, t.allowed);
      const next = this.store.change((s): Turn | undefined => {
        const x = s.turns.find((y) => keyOf(y) === keyOf(t));
        if (!x || x.state !== "writing" || x.run !== t.run) return undefined;
        delete x.open;
        if (again) {
          Object.assign(x, { run: this.run, tries: x.tries + 1, at: now });
          this.count(s, m.by, now);
          return structuredCopy(x);
        }
        if (answered) x.state = "answered";
        else Object.assign(x, { state: "stopped", why: t.tools ? "It was cut off when the server started again. What it had changed by then stays: look, then call it once more" : "It was cut off when the server started again. Call it once more" });
        return undefined;
      });
      if (next) this.write(m, next);
      else this.rooms.changed(t.room);
    }
  }

  // ---- Calls -----------------------------------------------------------------------------------------------------------

  private heard(room: string, m: Said): void {
    if (this.closed || m.removed) return;
    // An answer goes on with what the person began whose message it answers.
    const by = m.by.kind === "member" ? this.store.get().turns.find((t) => t.room === room && t.message === m.to && t.member === m.by.id) : undefined;
    if (m.by.kind === "member" && !by) return;
    const from: Caller = by?.from ?? { ...who(m.by), kind: m.by.kind as Caller["kind"] };
    const called = this.rooms.called(room, m).filter((x) => x.id !== m.by.id);
    for (const x of called) this.call(room, x, m, from, by);
    if (called.length) this.rooms.changed(room);
  }

  /** Whom a call of it is paid by: a lent AI by whoever began, one's own by its person. */
  private payer(m: Member, from: Caller): { payer: Who; model: string } | undefined {
    const own = this.ais.of(m.by, m.ai), payer = own?.lent ? from : m.by, facts = own?.lent ? this.ais.of(from, m.ai) : own;
    return facts && { payer: who(payer), model: facts.model };
  }
  /** Why it doesn't answer this caller, apart from the limits; undefined: it does. `through`: the person whose AI called it, and that one's name. */
  private mayNot({ room, message, root }: Pick<Turn, "room" | "message" | "root">, m: Member, from: Caller, through?: { by: Who; name: string }, allowed?: true): string | undefined {
    if (!this.rooms.mayWrite(room, m.by)) return `${m.by.name} can't write in this room any more`;
    if (!this.rooms.mayWrite(room, from)) return `${from.name} can't write in this room any more`;
    for (const c of [from, ...(through && !same(through.by, from) ? [{ ...who(through.by), kind: "person" as const }] : [])]) {
      const may = this.rooms.may(m, c, { room, message, root });
      if (typeof may === "object") return may.not;
      // The yes was to one who is asked first: a no since then counts.
      if (may === "yes" || (allowed && may === "ask")) continue;
      const it = c.kind === "agent" ? `${c.name}'s agent` : c.name;
      return may === "no" ? `${m.by.name} hasn't let ${it} call it` : `${m.by.name} is asked first, and what an AI writes asks nobody: a person can call it`;
    }
    const own = this.ais.of(m.by, m.ai);
    if (!own) return `${m.by.name} doesn't have this AI any more`;
    if (own.not !== undefined) return own.not;
    // A program doesn't spend what was lent to its person.
    if (own.lent && from.kind !== "person") return "It is an AI of this server: only a person can call it";
    // Another person's AI, whose words that person may choose, doesn't spend the caller's share.
    if (own.lent && through && !same(through.by, from)) return `It would answer on ${from.name}'s share, and ${through.name}, which called it, is ${through.by.name}'s: ${from.name} can call it`;
    if (!this.payer(m, from)) return `It isn't open to ${from.name} on this server`;
    return undefined;
  }
  private count(s: State, by: Who, now: number): void {
    for (const [k, l] of Object.entries(s.answers)) {
      const left = l.filter((t) => now - t < HOUR && t <= now);
      if (left.length) s.answers[k] = left;
      else delete s.answers[k];
    }
    s.answers[by.id] = [...(s.answers[by.id] ?? []), now];
  }
  private limit(s: Readonly<State>, room: string, m: Member, now: number, after: number, among?: { row?: true; not?: string }): string | undefined {
    if (s.paused[room]) return `The AIs here are paused, by ${s.paused[room]!.by}`;
    if (among?.not !== undefined) return among.not;
    const all = this.rooms.read(room, MOST.turns) ?? [], person = all.findLastIndex((x) => x.by.kind === "person"), since = new Set(all.slice(Math.max(0, person)).map((x) => x.id));
    if (!among?.row && s.turns.filter((t) => t.room === room && t.state !== "stopped" && since.has(t.message)).length >= MOST.inARow) return `That is ${MOST.inARow} answers of AIs in a row: they wait until a person writes`;
    if (after >= MOST.perMessage) return `One message leads to ${MOST.perMessage} answers of AIs at most: a person can call ${m.name} again`;
    const lately = (s.answers[m.by.id] ?? []).filter((t) => now - t < HOUR);
    if (lately.length >= MOST.perHour) return `${m.by.name}'s AIs have answered ${MOST.perHour} times within an hour, the most they may. The next one can come in ${Math.max(1, Math.ceil((HOUR - (now - lately[0]!)) / 60_000))} min`;
    return undefined;
  }

  private call(room: string, m: Member, said: Said, from: Caller, by: Turn | undefined, allowed?: true, again?: true): void {
    const now = this.clock.now(), root = by?.root ?? said.id, no = this.mayNot({ room, message: said.id, root }, m, from, by && { by: by.by, name: by.name }, allowed), goesTo = this.ais.of(m.by, m.ai)?.goesTo, among = this.rooms.among?.(m, { room, message: said.id, root }), tools = !!this.rooms.tools?.(m, { room, message: said.id, root });
    const turn = this.store.change((s): Turn | undefined => {
      // One message calls it once, and once more when its person says that it may change designs for it.
      const had = s.turns.find((t) => t.room === room && t.message === said.id && t.member === m.id);
      if (had && (!again || had.tools || had.state === "writing")) return undefined;
      if (had) s.turns.splice(s.turns.indexOf(had), 1);
      // All that this message led to, its other branches too; at least the answers on the way here, should older calls be forgotten by now.
      const after = Math.max(by ? by.after + 1 : 0, s.turns.filter((t) => t.room === room && t.root === root && t.tries > 0).length);
      const limit = this.limit(s, room, m, now, after, among), why = s.paused[room] ? limit : (no ?? limit);
      const t: Turn = { room: room, message: said.id, member: m.id, name: m.name, by: who(m.by), ai: m.ai, ...(goesTo && !why ? { goesTo } : {}), ...(allowed ? { allowed } : {}), ...(tools && !why ? { tools: true as const } : {}), ...(had ? { again: true as const } : {}), state: why ? "stopped" : "writing", ...(why ? { why } : {}), at: now, from, root, after, tries: why ? 0 : 1, run: this.run };
      s.turns.push(t);
      const here = s.turns.filter((x) => x.room === room);
      if (here.length > MOST.turns) {
        const drop = new Set(here.filter((x) => x.state !== "writing").slice(0, here.length - MOST.turns));
        s.turns = s.turns.filter((x) => !drop.has(x));
      }
      if (!why) this.count(s, m.by, now);
      return structuredCopy(t);
    });
    if (turn?.state === "writing") this.write(m, turn);
  }

  private write(m: Member, turn: Turn): void {
    const mine = { turn, stop: new Stops() }, key = keyOf(turn);
    this.live.set(key, mine);
    const late = this.clock.after(secondsOf(turn) * 1000, () => this.end((t) => t === turn, turn.tools ? `It wasn't done within ${MOST.toolSeconds / 60} minutes. What it had changed by then stays` : `It didn't answer within ${MOST.seconds} seconds`));
    void this.answer(m, turn, mine.stop)
      .then(
        ({ text, model }) => {
          if (this.live.get(key) !== mine) return; // stopped meanwhile
          // Asked again now: seconds have passed, and who may what may have changed.
          const all = this.rooms.read(turn.room, MOST.turns), call = all?.find((x) => x.id === turn.message);
          const why = !call || call.removed ? "The message was taken back" : this.mayNot(turn, m, turn.from, undefined, turn.allowed) ?? (turn.tools && !this.rooms.tools?.(m, turn) ? NOT_NOW(turn) : undefined);
          if (why) return this.end((t) => t === turn, why);
          if (all!.some((x) => answers(turn, x))) return this.finish(turn, "answered");
          const said = this.rooms.write(turn.room, { member: m, model, text, to: turn.message });
          this.finish(turn, "answered");
          this.heard(turn.room, said);
        },
      )
      .catch((e: unknown) => this.live.get(key) === mine && this.end((t) => t === turn, this.words(e)))
      // Not even that it failed could be written down: the next look at the room settles it.
      .catch(() => this.live.delete(key))
      .finally(late);
  }
  private async answer(m: Member, turn: Turn, stop: Stop): Promise<{ text: string; model: string }> {
    await undefined; // the caller's own message is out first
    const work = turn.tools ? this.rooms.tools?.(m, turn) : undefined;
    if (turn.tools && !work) throw new Told(NOT_NOW(turn));
    const pays = this.payer(m, turn.from), all = this.rooms.read(turn.room, MOST.turns, m, turn.from, turn.root, !!work), at = all?.findIndex((x) => x.id === turn.message) ?? -1;
    if (!pays) throw new Told("It isn't there any more");
    if (!all || at < 0) throw new Told("The message isn't among the newest here any more. Call it again");
    if (stop.why !== undefined) throw new Told(stop.why);
    // Those that take part here already: what else people have isn't told.
    const upTo = all.slice(0, at + 1), others = new Map([...upTo.slice(-MOST.messages).flatMap((x) => (x.by.kind === "member" && !x.hidden ? [x.by] : [])), ...this.rooms.called(turn.room, all[at]!)].map((x) => [x.id, x.name]));
    others.delete(m.id);
    const { system, text } = askFor(m, work ? work.title : this.rooms.title(turn.room), upTo, [...others.values()], !!work);
    const r = await this.ais.ask({ ai: m.ai, payer: pays.payer, system, text, tokens: MOST.tokens, stop, ...(work ? { work: { member: m, room: turn.room, message: turn.message, root: turn.root } } : {}) }), said = answerText(r.text, !!r.cut);
    if (!said) throw new Told("It gave no answer");
    return { text: said, model: r.model || pays.model };
  }

  /** Why, for the room. An error that isn't meant for it may name a folder or an account. */
  private words(e: unknown): string {
    if (e instanceof Told) return e.message.replace(/\s+/g, " ").trim().slice(0, 400);
    this.fault(e);
    return "It couldn't answer: something went wrong in Qixi itself";
  }

  private finish(turn: Turn, state: "answered" | "stopped", why?: string): void {
    this.live.delete(keyOf(turn));
    this.store.change((s) => {
      const t = s.turns.find((x) => keyOf(x) === keyOf(turn));
      if (t) Object.assign(t, { state, ...(why ? { why } : {}) });
    });
    this.rooms.changed(turn.room);
  }
  /** Ends what is being written, with why. */
  private end(which: (t: Turn) => boolean, why: string): void {
    for (const { turn, stop } of [...this.live.values()].filter((x) => which(x.turn))) {
      this.live.delete(keyOf(turn));
      stop.end(why);
      this.finish(turn, "stopped", why);
    }
  }
}

const structuredCopy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

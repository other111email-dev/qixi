/**
 * AI members of shared rooms (Q0220). A member is a name in a room with an AI behind it. It answers when a message calls it
 * by name, with that room's newest messages and nothing else; it has no tools.
 *
 * - Who may call it: the person who added it, and their other members when that person began it; others once that person
 *   says so. Whoever began a chain has to be allowed at every step of it, so nobody reaches a member through another one.
 * - An AI that is lent (`Ais.of`, `lent`) answers only for a person who has it themselves, on their share.
 * - Limits hold here, before anything is sent: in a row, in an hour, paused, how long.
 * - What became of a call is written down before it is sent and once it is over. After a restart a call is asked again only
 *   if the last program handed it over a moment ago; one that was cut off is told, never answered late.
 */
import { answerText, askFor } from "./ask.ts";
import { MEMBER_LIMITS as MOST } from "./limits.ts";
import { calledIn, fold, memberName } from "./names.ts";
import type { Ais, Caller, Clock, Member, Rooms, Said, State, Stop, Store, Turn, Who } from "./types.ts";

const HOUR = 3600_000;
const same = (a: Who, b: Who): boolean => a.id === b.id;
const keyOf = (t: Pick<Turn, "room" | "message" | "member">): string => `${t.room} ${t.message} ${t.member}`;
const who = (w: Who): Who => ({ id: w.id, name: w.name });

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

  constructor(o: { rooms: Rooms; ais: Ais; store: Store; clock: Clock; newId: () => string }) {
    this.rooms = o.rooms;
    this.ais = o.ais;
    this.store = o.store;
    this.clock = o.clock;
    this.newId = o.newId;
    this.run = o.newId();
    this.rooms.listen((room, m) => this.heard(room, m));
  }

  // ---- What there is ---------------------------------------------------------------------------------------------

  in(room: string): readonly Member[] {
    return this.store.get().members.filter((m) => m.room === room);
  }
  paused(room: string): { by: string; at: string } | undefined {
    return this.store.get().paused[room];
  }
  /** What became of the calls in this room, the newest of them. */
  turns(room: string): readonly Turn[] {
    this.settle(room);
    return this.store.get().turns.filter((t) => t.room === room);
  }
  /** Whether its person can still write here; if not, it doesn't answer. */
  away(m: Member): boolean {
    return !this.rooms.mayWrite(m.room, m.by);
  }
  private need(room: string, id: string): Member {
    const m = this.in(room).find((x) => x.id === id);
    if (!m) throw new Error("That AI isn't in this room any more");
    return m;
  }

  // ---- What people do. Whoever calls these has made sure that it is a person who may write in the room. ----

  add(room: string, by: Who, ai: string, name: string | undefined, usual: string): Member {
    if (!this.ais.of(by, ai)) throw new Error("You don't have that AI any more: choose another");
    // One whose person has left doesn't keep its name.
    const all = this.in(room), gone = all.filter((m) => this.away(m)), here = all.filter((m) => !gone.includes(m));
    if (here.length >= MOST.perRoom) throw new Error(`There are ${here.length} AIs in this room, the most there may be`);
    if (here.filter((m) => same(m.by, by)).length >= MOST.perPerson) throw new Error(`You have ${MOST.perPerson} AIs in this room, the most one person may add`);
    const taken = [...here.map((m) => m.name), ...this.rooms.names(room)];
    let called: string | undefined;
    if (name !== undefined) called = memberName(name, taken);
    else
      for (const n of [usual, `${by.name}'s ${usual}`, ...Array.from({ length: MOST.perRoom }, (_, i) => `${usual} ${i + 2}`)]) {
        try {
          called = memberName(n, taken);
          break;
        } catch {
          /* taken, or a person's name that an AI's can't have */
        }
      }
    if (called === undefined) throw new Error("Give this AI a name");
    const m: Member = { id: this.newId(), room, name: called, ai, by: who(by), at: new Date(this.clock.now()).toISOString() };
    this.store.change((s) => {
      s.members = [...s.members.filter((x) => x.room !== room || !gone.some((g) => g.id === x.id && fold(g.name) === fold(m.name))), m];
    });
    this.rooms.changed(room);
    return m;
  }
  /** Only its own person lets others call it. */
  setOthers(room: string, id: string, by: Who, others: boolean): Member {
    const m = this.need(room, id);
    if (!same(m.by, by)) throw new Error(`Only ${m.by.name} can say who may call ${m.name}`);
    const next = this.store.change((s) => {
      const x = s.members.find((y) => y.id === id)!;
      if (others) x.others = true;
      else delete x.others;
      return structuredCopy(x);
    });
    this.rooms.changed(room);
    return next;
  }
  /** `any`: whoever looks after the room. */
  remove(room: string, id: string, by: Who, any = false): void {
    const m = this.need(room, id);
    if (!any && !same(m.by, by)) throw new Error(`Only ${m.by.name}, or an owner, can take ${m.name} out of the room`);
    this.end((t) => t.member === id && t.room === room, `${m.name} was taken out of the room`);
    this.store.change((s) => void (s.members = s.members.filter((x) => x.id !== id)));
    this.rooms.changed(room);
  }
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

  /** The message that called was taken back: nothing is answered to it. */
  taken(room: string, message: string): void {
    this.end((t) => t.room === room && t.message === message, "The message was taken back");
  }
  roomGone(room: string): void {
    this.end((t) => t.room === room, "The room is gone");
    if (!this.in(room).length && !this.store.get().paused[room] && !this.store.get().turns.some((t) => t.room === room)) return;
    this.store.change((s) => {
      s.members = s.members.filter((m) => m.room !== room);
      s.turns = s.turns.filter((t) => t.room !== room);
      delete s.paused[room];
    });
  }
  /** Somebody may have left, or may do less: what is being written for them ends. */
  peopleChanged(): void {
    for (const { turn } of [...this.live.values()]) {
      const m = this.in(turn.room).find((x) => x.id === turn.member), why = m && this.mayNot(m, turn.from);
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
      if (t.run !== this.run && !t.open && age < MOST.seconds * 1000) {
        if (!this.waits.has(t.room)) this.clock.after(MOST.seconds * 1000 - age, () => (this.waits.delete(t.room), this.settle(t.room)));
        this.waits.add(t.room);
        continue;
      }
      const m = this.in(t.room).find((x) => x.id === t.member), answered = all.some((x) => x.to === t.message && x.by.id === t.member);
      const again = !answered && t.open && age < MOST.againSeconds * 1000 && t.tries < MOST.tries && m && !this.paused(t.room) && !this.mayNot(m, t.from);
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
        else Object.assign(x, { state: "stopped", why: "It was cut off when the server started again. Call it once more" });
        return undefined;
      });
      if (next) this.write(m!, next);
      else this.rooms.changed(t.room);
    }
  }

  // ---- Calls -----------------------------------------------------------------------------------------------------------

  private heard(room: string, m: Said): void {
    if (this.closed || m.removed) return;
    const here = this.in(room);
    if (!here.length) return;
    // An answer goes on with what the person began whose message it answers.
    const from: Caller | undefined = m.by.kind === "member" ? this.store.get().turns.find((t) => t.room === room && t.message === m.to && t.member === m.by.id)?.from : { ...who(m.by), kind: m.by.kind };
    if (!from) return;
    const called = calledIn(m.text, here, this.rooms.names(room)).filter((x) => x.id !== m.by.id);
    for (const x of called) this.call(x, m, from);
    if (called.length) this.rooms.changed(room);
  }

  /** Whom a call of it is paid by: a lent AI by whoever began, one's own by its person. */
  private payer(m: Member, from: Caller): { payer: Who; model: string } | undefined {
    const own = this.ais.of(m.by, m.ai), payer = own?.lent ? from : m.by, facts = own?.lent ? this.ais.of(from, m.ai) : own;
    return facts && { payer: who(payer), model: facts.model };
  }
  /** Why it doesn't answer this caller, apart from the limits; undefined: it does. */
  private mayNot(m: Member, from: Caller, through?: Member): string | undefined {
    if (this.away(m)) return `${m.by.name}, who added ${m.name}, can't write in this room any more`;
    if (!this.rooms.mayWrite(m.room, from)) return `${from.name} can't write in this room any more`;
    if (!m.others && (from.kind !== "person" || !same(from, m.by) || (through && !same(through.by, m.by)))) return `Only ${m.by.name} can call ${m.name}, until ${m.by.name} lets others`;
    const own = this.ais.of(m.by, m.ai);
    if (!own) return `${m.by.name} doesn't have the AI behind ${m.name} any more`;
    // A program doesn't spend what was lent to its person.
    if (own.lent && from.kind !== "person") return `${m.name} is an AI of this server: only a person can call it`;
    if (!this.payer(m, from)) return `The AI behind ${m.name} isn't open to ${from.name} on this server`;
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
  private limit(s: Readonly<State>, m: Member, now: number): string | undefined {
    if (s.paused[m.room]) return `The AIs here are paused, by ${s.paused[m.room]!.by}`;
    const all = this.rooms.read(m.room, MOST.turns) ?? [], person = all.findLastIndex((x) => x.by.kind === "person"), since = new Set(all.slice(Math.max(0, person)).map((x) => x.id));
    if (s.turns.filter((t) => t.room === m.room && t.state !== "stopped" && since.has(t.message)).length >= MOST.inARow) return `That is ${MOST.inARow} answers of AIs in a row: they wait until a person writes`;
    const lately = (s.answers[m.by.id] ?? []).filter((t) => now - t < HOUR);
    if (lately.length >= MOST.perHour) return `${m.by.name}'s AIs have answered ${MOST.perHour} times within an hour, the most they may. The next one can come in ${Math.max(1, Math.ceil((HOUR - (now - lately[0]!)) / 60_000))} min`;
    return undefined;
  }

  private call(m: Member, said: Said, from: Caller): void {
    const now = this.clock.now(), through = said.by.kind === "member" ? this.in(m.room).find((x) => x.id === said.by.id) : undefined;
    const no = said.by.kind === "member" && !through ? "The AI that called it isn't in the room any more" : this.mayNot(m, from, through);
    const turn = this.store.change((s): Turn | undefined => {
      if (s.turns.some((t) => t.room === m.room && t.message === said.id && t.member === m.id)) return undefined; // one message calls it once
      const why = s.paused[m.room] ? this.limit(s, m, now) : (no ?? this.limit(s, m, now));
      const t: Turn = { room: m.room, message: said.id, member: m.id, name: m.name, state: why ? "stopped" : "writing", ...(why ? { why } : {}), at: now, from, tries: why ? 0 : 1, run: this.run };
      s.turns.push(t);
      const room = s.turns.filter((x) => x.room === m.room);
      if (room.length > MOST.turns) {
        const drop = new Set(room.filter((x) => x.state !== "writing").slice(0, room.length - MOST.turns));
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
    const late = this.clock.after(MOST.seconds * 1000, () => this.end((t) => t === turn, `${m.name} didn't answer within ${MOST.seconds} seconds`));
    void this.answer(m, turn, mine.stop)
      .then(
        ({ text, model }) => {
          if (this.live.get(key) !== mine) return; // stopped meanwhile
          // Asked again now: seconds have passed, and who may what may have changed.
          const now = this.in(turn.room).find((x) => x.id === m.id), all = this.rooms.read(turn.room, MOST.turns), call = all?.find((x) => x.id === turn.message);
          const why = !now ? `${m.name} was taken out of the room` : !call || call.removed ? "The message was taken back" : this.mayNot(now, turn.from);
          if (why) return this.end((t) => t === turn, why);
          if (all!.some((x) => x.to === turn.message && x.by.id === m.id)) return this.finish(turn, "answered");
          const said = this.rooms.write(turn.room, { member: now!, model, text, to: turn.message });
          this.finish(turn, "answered");
          this.heard(turn.room, said);
        },
      )
      .catch((e: unknown) => this.live.get(key) === mine && this.end((t) => t === turn, words(e)))
      // Not even that it failed could be written down: the next look at the room settles it.
      .catch(() => this.live.delete(key))
      .finally(late);
  }
  private async answer(m: Member, turn: Turn, stop: Stop): Promise<{ text: string; model: string }> {
    await undefined; // the caller's own message is out first
    const pays = this.payer(m, turn.from), all = this.rooms.read(turn.room, MOST.turns), at = all?.findIndex((x) => x.id === turn.message) ?? -1;
    if (!pays) throw new Error(`The AI behind ${m.name} isn't there any more`);
    if (!all || at < 0) throw new Error("The message is gone");
    if (stop.why !== undefined) throw new Error(stop.why);
    const { system, text } = askFor(m, this.rooms.title(turn.room), all.slice(0, at + 1), this.in(turn.room).filter((x) => x.id !== m.id));
    const r = await this.ais.ask({ ai: m.ai, payer: pays.payer, system, text, tokens: MOST.tokens, stop }), said = answerText(r.text, !!r.cut);
    if (!said) throw new Error(`${m.name} gave no answer`);
    return { text: said, model: r.model || pays.model };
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

const words = (e: unknown): string => {
  const t = (e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ").trim();
  return t ? t.slice(0, 400) : "It couldn't answer";
};
const structuredCopy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

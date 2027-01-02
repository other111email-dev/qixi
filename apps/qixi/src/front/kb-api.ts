/**
 * What a person asks the front about their knowledge bases (Q0117): which ones they are in, making one, inviting to it.
 * `/api/kbs`, outside any knowledge base; the words are in `@zhinu/core` (kbs-protocol.ts).
 *
 *  - Only for a browser that is signed in, and a change only from a page of this Qixi. A program's key never gets here (the
 *    gate), so an agent invites nobody.
 *  - Everything is looked up through "is this person in it": one that isn't theirs is answered like one that isn't there.
 *  - Changing who is in it, its name and deleting it are for who keeps it. A private one has nobody else, ever.
 *  - The server admin (an owner of the server) has a list of all (Q0141): name, owner, size and last use, and may pause one. It says
 *    nothing of what is in one, and of a private one not even its name. Being the admin lets nobody into one.
 *  - Whoever has a link signs in as the person it is for. So a link is only ever made for somebody new, or again for one
 *    the same person brought who hasn't come yet (store.ts, `bring`).
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { AccessRefusal, type AccountLeaves, type AccessLevel, KBS_PATH, type KbCarried, type KbMine, type KbPeople, type KbOnServer, type KbsAnswer, type KbsAsk, type KbsMine, type KbsServer, type SignInService } from "@zhinu/core";
import type { AccessStore } from "@zhinu/server/access";
import type { KbMember } from "@zhinu/server/behind-front";
import { heirOf, type WhoBelongs } from "./belongs.ts";
import { goesWith, othersIn } from "./leaving.ts";
import { KbAway } from "./processes.ts";
import { type KbEntry, type KbList, kbName, type KbPersonHere, KbRefusal, SHARED } from "./kbs.ts";

export { KBS_PATH };
export const NOT_HERE = "There is no knowledge base here, or you aren't in it";
const BODY_MAX = 4096, BODY_MS = 10_000;
const AGREE_FIRST = { refused: true, agree: true, error: "Agree to the rules of this Qixi first: load the page again" };

export interface KbApiOptions {
  kbs: KbList;
  store: AccessStore;
  who: WhoBelongs;
  /** Whether that person blocked this one (Q0420). */
  blocked?(who: string, by: string): boolean;
  /** The server's one address: "https://qixi.example.com". */
  origin: string;
  /** This browser's person hasn't agreed to the rules yet (Q0590): they may only look at what goes with their account, and delete it. */
  mustAgree?(device: string): boolean;
  /** Where people can sign in with an account now. */
  services?(): SignInService[];
  /** Who is in one, or whether it is there, changed: open pages of who is out close now. Not waited for: how long it takes says what others have open. */
  changed(): void;
  /** It was deleted: its process saves and ends. */
  gone(id: string): Promise<void>;
  /** How much room one takes on the disk, and the day it was last open. */
  measure(kb: KbEntry): Promise<{ bytes: number; used?: string }>;
  /** Carries a project from one to another (Q0118, carry.ts); `by`: the person's id, whose places it takes; `may` is asked before each step. */
  carry(o: { from: KbEntry; to: KbEntry; project: string; person: string; by: string; move: boolean; sure: boolean; may(): boolean }): Promise<{ stays: string[] } | Omit<KbCarried, "id" | "name">>;
}
type Person = ReturnType<AccessStore["people"]>[number];
const PAUSED = (name: string) => `The server admin paused ${name}: it can be looked at, and projects can be copied out of it, but nothing in it changes`;

/** How many may come here through one person: the store's own number (Q0143), which it takes from here when it has one. */
type Through = { mostFromOne?: number };
const mostThrough = (store: AccessStore) => (store as Through).mostFromOne;
const asBuilt = new WeakMap<object, number>();
export function setMostThrough(store: AccessStore, kbs: KbList): void {
  const s = store as Through, now = s.mostFromOne;
  if (now === undefined) return;
  if (!asBuilt.has(store)) asBuilt.set(store, now);
  s.mostFromOne = kbs.settings.mostThrough ?? asBuilt.get(store)!;
}

export class KbApi {
  private readonly o: KbApiOptions;
  constructor(o: KbApiOptions) {
    this.o = o;
  }

  /** The knowledge bases somebody is in: Shared, their own, then the others in the order they were made. */
  private of(id: string): { kb: KbEntry; me: KbMember; all: readonly KbMember[] }[] {
    const rank = (k: KbEntry) => (k.id === SHARED ? 0 : k.own ? 1 : 2);
    return this.o.kbs.list().sort((a, b) => rank(a) - rank(b)).flatMap((kb) => {
      const all = this.o.who(kb), me = all.find((m) => m.id === id);
      return me ? [{ kb, me, all }] : [];
    });
  }
  /** Where an address without a knowledge base leads somebody; undefined: they are in none. */
  home(id: string): string | undefined {
    const all = this.of(id);
    return (all.find((x) => !x.me.looks) ?? all[0])?.kb.id; // the shared one only for who is in it, or in nothing else
  }

  mine(me: Person): KbsMine {
    const people = this.o.store.people(), name = (id: string) => people.find((p) => p.id === id)?.name ?? "";
    return {
      person: me.name,
      kbs: this.of(me.id).map(({ kb, me: m, all }): KbMine => {
        const kind = kb.id === SHARED ? "shared" : kb.own ? "own" : "together", keeper = all.find((x) => x.keeps);
        return {
          id: kb.id, name: kb.name, kind, level: m.level, keeps: !!m.keeps, count: all.filter((x) => !x.looks).length, editors: all.filter((x) => !x.looks && x.level !== "viewer").length, ...(kb.id === SHARED && this.o.kbs.settings.everybodyLooks ? { everybody: true as const } : {}),
          ...(kb.paused ? { paused: true as const } : {}), ...(m.looks ? { looks: true as const } : {}), ...(m.level === "viewer" && this.takesOut(kb, m) ? { copies: true as const } : {}),
          ...(kind === "together" ? { others: all.filter((x) => x.id !== me.id).map((x) => name(x.id)), ...(keeper && !m.keeps ? { keeper: name(keeper.id) } : {}) } : {}),
        };
      }),
      deleted: this.o.kbs.deleted().filter((k) => k.deleted!.by === me.id).map((k) => ({ id: k.id, name: k.name, at: k.deleted!.at })),
    };
  }

  /**
   * Whether somebody may copy a project out of one: who edits it. Of a paused one who did before, so nobody's work is locked in; of the
   * shared one everybody, when everybody on the server may look at it: it is there for that (Q0142).
   */
  private takesOut(kb: KbEntry, me: KbMember): boolean {
    if (me.level !== "viewer") return true;
    if (kb.paused) return !!me.keeps || kb.people?.find((p) => p.id === me.id)?.level === "editor";
    return kb.id === SHARED && !!this.o.kbs.settings.everybodyLooks;
  }

  /** What the server admin sees of all of them. */
  private async server(): Promise<KbsServer> {
    const people = this.o.store.people(), { kbs } = this.o, out: KbOnServer[] = [];
    for (const kb of kbs.list()) {
      const kind = kb.id === SHARED ? "shared" : kb.own ? "own" : "together";
      out.push({
        id: kb.id, kind, ...(kb.own ? {} : { name: kb.name }), owners: this.o.who(kb).flatMap((m) => (m.keeps ? (people.find((p) => p.id === m.id)?.name ?? []) : [])),
        ...(kb.paused ? { paused: kb.paused.at } : {}), ...(await this.o.measure(kb).catch(() => ({}))),
      });
    }
    return { kbs: out, everybodyLooks: !!kbs.settings.everybodyLooks, mostInOne: kbs.mostInOne(), ...(mostThrough(this.o.store) === undefined ? {} : { mostThrough: mostThrough(this.o.store)! }) };
  }
  private async asAdmin(me: Person, a: Extract<KbsAsk, { do: "server" | "pause" | "settings" }>): Promise<KbsAnswer> {
    const { kbs, store } = this.o;
    if (me.level !== "owner") throw new KbRefusal("Only the server admin can do that");
    if (a.do === "pause") {
      const kb = kbs.get(String(a.id)), on = a.on === true;
      if (!kb) throw new KbRefusal("It isn't there any more");
      if (kb.id === SHARED) throw new KbRefusal("Global is the server's own: it can't be paused");
      if (on !== !!kb.paused) {
        kbs.change(kb.id, (k) => {
          if (on) k.paused = { at: new Date().toISOString(), by: me.id };
          else delete k.paused;
        });
        this.o.changed();
        // What runs in it ends, and what was changed is saved. Not waited for: it may take a while.
        if (on) this.o.gone(kb.id).catch((e: Error) => console.error(`Qixi: ${kb.id} is paused, and what runs in it couldn't be ended: ${e.message}`));
      }
    }
    if (a.do === "settings") {
      if (a.mostThrough !== undefined && mostThrough(store) === undefined) throw new KbRefusal("This Qixi can't change how many come through one person");
      kbs.setSettings({ ...(a.everybodyLooks === undefined ? {} : { everybodyLooks: a.everybodyLooks === true }), ...(a.mostInOne === undefined ? {} : { mostInOne: a.mostInOne }), ...(a.mostThrough === undefined ? {} : { mostThrough: a.mostThrough === asBuilt.get(store) ? null : a.mostThrough }) });
      setMostThrough(store, kbs);
      this.o.changed();
    }
    return { ...this.mine(me), server: await this.server() };
  }

  private news(device: string): Pick<KbsMine, "newDevices" | "newHere" | "provenAt"> {
    const { store } = this.o, newDevices = store.newDevices(device), some = newDevices.length ? { newDevices } : {};
    if (store.mayAnswer(device)) return some;
    const at = store.provenAt(device).filter((s) => this.o.services?.().includes(s));
    return { ...some, newHere: true, ...(at.length ? { provenAt: at } : {}) };
  }

  /** Whom somebody shares a knowledge base with, and so knows. An owner of the server has everybody on their Server page. */
  private known(me: Person): Person[] {
    const ids = new Set(this.of(me.id).flatMap((x) => (x.me.looks ? [] : x.all.flatMap((m) => (m.looks ? [] : m.id)))));
    return this.o.store.people().filter((p) => p.id !== me.id && (me.level === "owner" || ids.has(p.id)));
  }

  /** Whether somebody may see another one's name (Q0300): they share a knowledge base, or it is the server admin. */
  seesName(who: string, whose: string): boolean {
    const me = this.o.store.people().find((p) => p.id === who);
    return !!me && this.known(me).some((p) => p.id === whose);
  }

  /** What deleting the account of `me` would do as things are now (Q0400): by the rules that count on the day. */
  private leaves(me: Person, device: string | undefined): AccountLeaves {
    const { kbs, store } = this.o, all = store.people(), goes = goesWith(kbs, all, me.id), name = (id: string | undefined) => all.find((p) => p.id === id)?.name;
    const not = device === undefined ? "Only a person in a browser can ask that" : store.whyNotLeave(device);
    return {
      goes: goes.map((k) => ({ name: k.name, ...(k.own ? { own: true as const } : {}), ...(k.deleted?.by === me.id ? { deleted: true as const, ...(othersIn(k, all, me.id) ? { others: true as const } : {}) } : {}) })),
      stays: this.of(me.id).filter(({ kb, me: m }) => !m.looks && !goes.some((k) => k.id === kb.id)).map(({ kb, me: m, all: here }) => {
        if (kb.id === SHARED) return { name: kb.name, global: true as const };
        const was = !!m.keeps && !here.some((x) => x.keeps && x.id !== me.id), owner = was ? name(heirOf((kb.people ?? []).filter((p) => p.id !== me.id && all.some((x) => x.id === p.id)))) : undefined;
        return { name: kb.name, ...(was ? { was: true as const } : {}), ...(owner !== undefined ? { owner } : {}) };
      }),
      key: goes.map((k) => k.id).sort().join(" "),
      ...(not === undefined ? {} : { not }),
    };
  }

  private people(kb: KbEntry, me: Person): KbPeople {
    const all = this.o.store.people(), here = this.o.who(kb).filter((m) => !m.looks);
    return {
      people: here.flatMap((m) => {
        const p = all.find((x) => x.id === m.id)!;
        return [{ name: p.name, level: m.level, keeps: !!m.keeps, ...(p.id === me.id ? { you: true as const } : {}), ...(p.guest && !p.guest.came ? { waits: { mine: p.guest.by === me.id } } : {}) }];
      }),
      known: this.known(me).filter((p) => !here.some((m) => m.id === p.id)).map((p) => p.name),
    };
  }

  /** Does what is asked, for who is signed in as `me`; throws a refusal in words for them. */
  async ask(me: Person, a: KbsAsk, device?: string): Promise<KbsAnswer> {
    const { kbs, store } = this.o;
    if (a.do === "device") {
      store.answerNewDevice(device ?? "", String(a.id), a.mine === true, { said: String(a.sure ?? ""), out: a.out === true });
      return this.mine(me);
    }
    if (a.do === "leaves") return { ...this.mine(me), leaves: this.leaves(me, device) };
    if (a.do === "deleteAccount") {
      const now = this.leaves(me, device), told = new Set(String(a.sure ?? "").split(" "));
      if (now.not === undefined && now.key.split(" ").some((id) => id && !told.has(id))) throw new KbRefusal("More would go than this page said. Nothing was done. Look at the list again");
      const l = store.askToLeave(device ?? "", String(a.name ?? ""));
      this.o.changed();
      return { ...this.mine(me), until: store.leavesSoon(device ?? "")?.until ?? l.until };
    }
    if (a.do === "server" || a.do === "pause" || a.do === "settings") return this.asAdmin(me, a);
    const made = async (id: string, more: Partial<KbsAnswer> = {}): Promise<KbsAnswer> => (this.o.changed(), { ...this.mine(me), made: id, ...more });
    if (a.do === "own") return made((kbs.list().find((k) => k.own && k.by === me.id) ?? kbs.add({ name: `${me.name.slice(0, 54)}'s own`, by: me.id, own: true })).id);
    if (a.do === "make") return made(kbs.add({ name: a.name, by: me.id }).id);
    if (a.do === "bringBack") {
      const k = kbs.deleted().find((x) => x.id === a.id && x.deleted!.by === me.id);
      if (!k) throw new KbRefusal(NOT_HERE);
      if (k.own && kbs.list().some((x) => x.own && x.by === me.id)) throw new KbRefusal("You have made another one of your own since. Delete that first, then bring this one back");
      return made(kbs.change(k.id, (x) => void delete x.deleted).id);
    }

    const found = this.of(me.id).find((x) => x.kb.id === a.id);
    if (!found) throw new KbRefusal(NOT_HERE);
    const { kb } = found, shared = kb.id === SHARED;
    if (a.do === "leave") {
      if (shared) throw new KbRefusal("Nobody leaves Global by themselves: the server admin can take you out");
      if (found.me.keeps && found.all.filter((m) => m.keeps).length === 1) throw new KbRefusal(found.all.length > 1 ? "You are its only owner. Make somebody else an owner too, or delete it" : "You are the only one in it: delete it instead");
      kbs.change(kb.id, (x) => (x.people = x.people.filter((p) => p.id !== me.id)));
      this.o.changed();
      return this.mine(me);
    }
    if (a.do === "carry") {
      const project = String(a.project ?? ""), move = a.move === true;
      /** Why not, as things are now. */
      const why = (): string | undefined => {
        const mine = this.of(me.id), from = mine.find((x) => x.kb.id === a.id), to = mine.find((x) => x.kb.id === a.to);
        if (!from || !to || from === to) return NOT_HERE;
        if (from.kb.paused && move) return PAUSED(from.kb.name);
        if (to.kb.paused) return PAUSED(to.kb.name);
        if (!this.takesOut(from.kb, from.me)) return `You only view ${from.kb.name}, so you can't take a project out of it`;
        if (to.me.level === "viewer") return `You only view ${to.kb.name}, so you can't put a project in it`;
        return move && !from.me.keeps ? `Only an owner of ${from.kb.name} can move a project out of it. You can copy it` : undefined;
      };
      const no = why(), to = kbs.get(String(a.to));
      if (no !== undefined || !to) throw new KbRefusal(no ?? NOT_HERE);
      const r = await this.o.carry({ from: kb, to, project, person: me.name, by: me.id, move, sure: a.sure === true, may: () => why() === undefined });
      return "stays" in r ? { ...this.mine(me), stays: r.stays } : { ...this.mine(me), carried: { id: to.id, name: to.name, ...r } };
    }
    if (!found.me.keeps) throw new KbRefusal("Only an owner of this knowledge base can do that");
    if (kb.paused && a.do !== "people" && a.do !== "takeOut" && a.do !== "delete") throw new KbRefusal(PAUSED(kb.name));
    if (kb.own && a.do !== "rename" && a.do !== "delete" && a.do !== "people") throw new KbRefusal("This one is only yours. To work with somebody, make one with other people");
    if (a.do === "people") return { ...this.mine(me), people: this.people(kb, me) };
    if (shared && (a.do === "rename" || a.do === "delete")) throw new KbRefusal("Global is the server's: it keeps its name, and it can't be deleted");
    if (a.do === "rename") return made(kbs.change(kb.id, (x) => (x.name = kbName(a.name))).id);
    if (a.do === "delete") {
      kbs.change(kb.id, (x) => (x.deleted = { at: new Date().toISOString(), by: me.id }));
      this.o.changed();
      await this.o.gone(kb.id);
      return this.mine(me);
    }

    const same = (p: Person) => p.name.normalize("NFKC").toLowerCase() === String(a.person ?? "").normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
    const link = (l: ReturnType<AccessStore["bring"]>) => ({ link: { person: l.person, url: `${this.o.origin}/sign-in?go=${encodeURIComponent(`/k/${kb.id}/`)}#${l.code}`, expires: l.expires } });
    const after = async (more: Partial<KbsAnswer> = {}): Promise<KbsAnswer> => (this.o.changed(), { ...this.mine(me), people: this.people(kbs.get(kb.id)!, me), ...more });
    const level = (l: AccessLevel): "editor" | "viewer" => {
      if (l !== "editor" && l !== "viewer") throw new KbRefusal("Somebody in a knowledge base edits or views");
      return l;
    };
    const inIt = store.people().find((p) => same(p) && found.all.some((m) => m.id === p.id && !m.looks));
    if (a.do === "invite") {
      if (inIt) throw new KbRefusal(`${inIt.name} is in it already`);
      // Who blocked them is to them like somebody they don't know: the answer below is what it is for a stranger's name. Not in the shared one, which only server admins manage: what they do as such still works.
      const known = this.known(me).filter((p) => shared || !this.o.blocked?.(p.id, me.id)).find(same), as = level(a.level);
      if (shared) {
        if (known) return store.setShared(known.id, as, me.id), after();
        const i = store.invite({ person: a.person, level: as, by: me.name });
        return after({ link: { person: i.person, url: `${this.o.origin}/sign-in#${i.code}`, expires: i.expires } });
      }
      const add = (id: string) => kbs.change(kb.id, (x) => void x.people.push({ id, level: as }));
      if (known) return add(known.id), after();
      const l = store.bring({ person: a.person, by: me });
      try {
        add(l.personId);
      } catch (e) {
        store.unbring(l.personId, me.id);
        throw e;
      }
      return after(link(l));
    }

    if (!inIt) throw new KbRefusal("They aren't in it");
    if (a.do === "link") return after(link(store.bring({ person: inIt.name, by: me, again: true })));
    if (inIt.id === me.id) throw new KbRefusal("That is you. Another owner of it can change what you may do, and you can leave");
    if (a.do === "takeOut") {
      if (shared) return store.setShared(inIt.id, undefined, me.id), after();
      kbs.change(kb.id, (x) => (x.people = x.people.filter((p) => p.id !== inIt.id)));
      // Nobody came of it: the name is free again, and the link ends.
      if (!this.of(inIt.id).length) store.unbring(inIt.id, me.id);
      return after();
    }
    if (a.do === "set") {
      const l = level(a.level);
      if (shared) {
        if (inIt.level === "owner") throw new KbRefusal("What a server admin may do is set in Settings, under Server");
        return store.setLevel(inIt.name, l), after();
      }
      if (typeof a.keeps !== "boolean") throw new KbRefusal("Say whether they own it");
      if (a.keeps && inIt.guest && !inIt.guest.came) throw new KbRefusal(`${inIt.name} hasn't signed in yet`);
      kbs.change(kb.id, (x) => {
        // Who keeps it only because the one before was removed: from now on it says so.
        const all: KbPersonHere[] = x.people.map((p) => (found.all.find((m) => m.id === p.id)?.keeps ? { ...p, keeps: true } : p));
        x.people = all.map((p) => (p.id === inIt.id ? { id: p.id, level: l, ...(a.keeps ? { keeps: true as const } : {}), ...(p.been ? { been: true as const } : {}) } : p));
      });
      return after();
    }
    throw new KbRefusal("Qixi doesn't know that question");
  }

  /** `device`: of the browser that asks, which the gate has let in. */
  async answer(req: IncomingMessage, res: ServerResponse, device: string, headers: Record<string, string>): Promise<void> {
    const say = (status: number, body: unknown) => {
      if (res.headersSent) return void res.destroy();
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers, ...(status >= 400 && req.method !== "GET" ? { connection: "close" } : {}) });
      res.end(JSON.stringify(body));
    };
    const person = () => {
      const d = this.o.store.byDevice(device);
      return d && this.o.store.people().find((p) => p.name === d.person);
    };
    try {
      if (req.method === "GET") {
        const me = person();
        if (this.o.mustAgree?.(device)) return say(403, AGREE_FIRST);
        return me ? say(200, { ...this.mine(me), ...this.news(device) }) : say(403, { error: "Sign in first" });
      }
      if (req.method !== "POST") return say(405, { error: "Ask with GET or POST" });
      if (req.headers.origin !== this.o.origin || !/^application\/json\b/.test(req.headers["content-type"] ?? "")) return say(403, { error: "Only a page of this Qixi can ask that" });
      let text = "";
      const late = setTimeout(() => req.destroy(), BODY_MS);
      try {
        for await (const c of req) if ((text += c).length > BODY_MAX) return say(413, { error: "Too long" });
      } catch {
        return void res.destroy();
      } finally {
        clearTimeout(late);
      }
      let a: unknown;
      try {
        a = JSON.parse(text);
      } catch {
        /* said below */
      }
      if (!a || typeof a !== "object") return say(400, { error: "Qixi doesn't know that question" });
      const me = person(); // as of now, not of when the question began
      if (me && this.o.mustAgree?.(device)) {
        const ask = a as KbsAsk;
        if (ask.do !== "leaves" && ask.do !== "deleteAccount") return say(403, AGREE_FIRST);
        // No more than that page shows: nothing of the knowledge bases they are in.
        const { leaves, until } = await this.ask(me, ask, device);
        return say(200, { person: me.name, ...(leaves ? { leaves } : {}), ...(until ? { until } : {}) });
      }
      return me ? say(200, { ...(await this.ask(me, a as KbsAsk, device)), ...this.news(device) }) : say(403, { error: "Sign in first" });
    } catch (e) {
      if (e instanceof KbAway) return say(503, { error: e.message });
      if (e instanceof KbRefusal || e instanceof AccessRefusal) return say(409, { error: e.message });
      // A name that can't be one, a full list: plain errors with words for people, none with a path in it.
      const m = (e as Error).message;
      if (/^(A name is|Say who|There are \d+|.+ is already here with)/.test(m)) return say(409, { error: m });
      console.error(`Qixi: knowledge bases: ${m}`);
      return say(500, { error: "That didn't work. Whoever runs this server finds why in Qixi's log" });
    }
  }
}

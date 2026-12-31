/**
 * The `safety.*` and `report.*` methods (Qixi Q0420): in the one process that signs people in, so in the front where there are several
 * knowledge bases (access-api.ts), else in the session. Only for a person in a browser: a program with their key says nothing in their name.
 *
 * What is reported or blocked is looked up in the room itself, as the person who asks sees it, never taken from the page.
 */
import { type Actor, type AiAsk, REPORT_LIMITS as MOST, REPORT_REASONS, type Report, type ReportAbout, type ReportList, type ReportPreview, RULES_VERSION, type SafetyMethods } from "@zhinu/core";
import type { Access } from "../access/gate.ts";
import type { Operator } from "../access/operator.ts";
import { type Named, samePerson } from "../access/store.ts";
import type { Reported, RoomsSide } from "../discord/side.ts";
import type { NoticeFact } from "../notices/notices.ts";
import { endsAt, type KeptAbout, type KeptReport, type Reports } from "./reports.ts";
import type { SafetyStore, Whose } from "./store.ts";

export interface SafetyCaller { actor: Actor; access?: Access | undefined }
type P = { name: string; id: string };

export interface SafetyHost {
  safety: SafetyStore;
  /** None where nobody signs in: then there is nobody to report to or to block, and there are no rules. */
  reports?: Reports | undefined;
  /** This person in the list. */
  named(name: string): Named;
  /** Everybody on the server, and its admins. */
  people(): P[];
  admins(): P[];
  operator?: Operator | undefined;
  /** The rules aren't asked for yet (server-mode.ts). */
  rulesLater?: true;
  /** The knowledge base the page shows, if its person is in it: "" where there is one. */
  kb?: { id: string; name?: string } | undefined;
  /** Who is in that one. */
  here(): P[];
  /** What a knowledge base's rooms do for this. Throws when it can't be reached. */
  rooms<T>(kb: string, f: (r: Pick<RoomsSide, "reported" | "file" | "takeBack">) => Promise<T>): Promise<T>;
  /** Tells an admin's browsers and phone. */
  tell?: ((f: NoticeFact) => void) | undefined;
  /** Settles when every process knows what changed: the page sends its message again right after. */
  told?(): Promise<void>;
}

const GONE = "That message isn't there any more";
const text = (s: unknown, most: number, what: string): string => {
  const t = typeof s === "string" ? s.trim() : "";
  if (t.length > most) throw new Error(`${what} may have ${most} characters, and this has ${t.length}`);
  return t;
};

type Handlers = { [M in keyof SafetyMethods]: (p: SafetyMethods[M]["params"], c: SafetyCaller) => SafetyMethods[M]["result"] | Promise<SafetyMethods[M]["result"]> };

export function safetyHandlers(host: () => SafetyHost): Handlers {
  const person = (c: SafetyCaller, h = host()): Whose & { name: string } => {
    if (c.actor.kind !== "human" || c.access?.via === "key" || c.access?.via === "program") throw new Error("That is for the person to say, in Qixi: no program says it for them");
    return h.named(c.actor.id);
  };
  /** Where people sign in, by their id. */
  const signedIn = (c: SafetyCaller, h: SafetyHost): { me: P; reports: Reports } => {
    const w = person(c, h);
    if (!h.reports) throw new Error("Nobody signs in to this Qixi, so there is nobody here to report or block");
    if (!w.id) throw new Error("You aren't on this server's list of people");
    return { me: { name: w.name, id: w.id }, reports: h.reports };
  };
  /** Another word for another list, also when it is as long. */
  const listAs = (l: readonly KeptReport[]): string => [l.length, l.filter((r) => r.done).length, l.filter((r) => r.removed).length, l.map((r) => r.done?.at ?? r.removed?.at ?? r.at).sort().at(-1) ?? ""].join(" ");
  const mine = (c: SafetyCaller, h = host()): SafetyMethods["safety.mine"]["result"] => {
    const w = person(c, h), { rules, ...m } = h.safety.mine(w);
    const list = h.reports && h.admins().some((p) => p.id === w.id) ? h.reports.list().filter((r) => target(r.about) !== w.id) : undefined;
    return { ...(list ? { reports: list.filter((r) => !r.done).length, reportsAs: listAs(list) } : {}), ...(h.reports && !h.rulesLater ? { rules: rules === undefined ? {} : { at: rules } } : {}), ...m, others: h.reports ? h.here().filter((p) => p.id !== w.id).map((p) => p.name) : [] };
  };
  const seen = async (h: SafetyHost, me: P, m: unknown): Promise<{ kb: { id: string; name?: string }; room: string; id: string; r: Reported }> => {
    const { room, id } = (m ?? {}) as { room?: unknown; id?: unknown }, kb = h.kb;
    if (typeof room !== "string" || typeof id !== "string" || room.length > 60 || id.length > 60) throw new Error("Say which message");
    if (!kb) throw new Error("You aren't in that knowledge base any more");
    const r = await h.rooms(kb.id, (x) => x.reported({ room, message: id, person: me.id }));
    if (!r) throw new Error(GONE);
    return { kb, room, id, r };
  };
  /** Who a report is about, by their id here. */
  const target = (a: KeptAbout): string | undefined => (a.kind === "answer" ? undefined : a.by.person);
  /** The admins who get it: never one it is about. */
  const readers = (h: SafetyHost, a: KeptAbout): P[] => h.admins().filter((p) => p.id !== target(a));
  const about = async (h: SafetyHost, me: P, a: ReportAbout | undefined): Promise<{ kept: KeptAbout; ids: { id: string; size: number }[] }> => {
    if (a && "message" in a) {
      const { kb, room, id, r } = await seen(h, me, a.message);
      if (r.by.person === me.id) throw new Error("That is your own message: you can take it back");
      return { kept: { kind: "message", kb: kb.id, ...(kb.name !== undefined ? { kbName: kb.name } : {}), room, title: r.title, message: id, by: r.by, ...(r.agent !== undefined ? { agent: r.agent } : {}), ...(r.discord !== undefined ? { discord: r.discord } : {}), at: r.at, text: r.text, files: r.files.map(({ name, size, kind }) => ({ name, size, kind })) }, ids: r.files };
    }
    if (a && "person" in a) {
      const p = h.here().find((x) => samePerson(x.name, String(a.person)));
      if (!p || p.id === me.id) throw new Error("There is nobody else of that name here");
      return { kept: { kind: "person", by: { name: p.name, person: p.id } }, ids: [] };
    }
    if (a && "answer" in a) {
      const words = text(a.answer?.text, MOST.answer, "An answer that is reported"), question = text(a.answer?.question, MOST.answer, "A question that goes with a report");
      if (!words) throw new Error("There is no answer to report");
      return { kept: { kind: "answer", ai: text(a.answer.ai, 200, "The name of an AI") || "The AI in their chat", text: words, ...(question ? { question } : {}) }, ids: [] };
    }
    throw new Error("Say what you report");
  };
  /** For an admin: one about themselves isn't there, whatever they ask. */
  const adminSees = (c: SafetyCaller, id?: unknown) => {
    const h = host(), { me, reports } = signedIn(c, h);
    if (!h.admins().some((p) => p.id === me.id)) throw new Error("Reports are for the server admins");
    const all = reports.list().filter((r) => target(r.about) !== me.id), one = id === undefined ? undefined : all.find((r) => r.id === id);
    if (id !== undefined && !one) throw new Error("That report isn't here any more");
    return { h, me, reports, all, one: one! };
  };
  const list = (c: SafetyCaller): ReportList => {
    const { h, all } = adminSees(c), people = h.people(), here = (w: { person?: string | undefined }) => people.some((p) => p.id === w.person);
    const show = (r: KeptReport): Report => {
      const a = r.about;
      return {
        id: r.id, at: r.at, by: r.by.name, reason: r.reason, ...(r.words ? { words: r.words } : {}), ...(r.removed ? { removed: r.removed } : {}), ...(r.done ? { done: r.done } : {}), until: new Date(endsAt(r)).toISOString(),
        about: a.kind === "answer" ? a : a.kind === "person" ? { kind: "person", name: a.by.name, ...(here(a.by) ? { here: true } : {}) }
          : { kind: "message", ...(a.kbName !== undefined ? { kb: a.kbName } : {}), room: a.room, title: a.title, message: a.message, by: a.by.name, ...(here(a.by) ? { here: true } : {}), ...(a.agent !== undefined ? { agent: a.agent } : {}), ...(a.discord !== undefined ? { discord: true } : {}), at: a.at, text: a.text, files: a.files },
      };
    };
    // Newest first; of the same millisecond the one that came later (they are kept as they came, and sorting leaves equals as they are).
    return { reports: all.map(show).reverse().sort((x, y) => Number(!!x.done) - Number(!!y.done) || y.at.localeCompare(x.at)), as: listAs(all) };
  };
  const told = async (c: SafetyCaller, h: SafetyHost) => (await h.told?.(), mine(c, h));

  return {
    "safety.mine": (_p, c) => mine(c),
    "safety.rules": ({ version }, c) => {
      const h = host(), { me } = signedIn(c, h);
      if (version !== RULES_VERSION) throw new Error("The rules have changed: load the page again and read them");
      h.safety.accept(me);
      return told(c, h);
    },
    "safety.ai.ok": (p, c) => {
      const h = host(), w = person(c, h), line = (s: unknown) => (typeof s === "string" ? s.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, 200) : "");
      const a: AiAsk = { id: line(p.id), name: line(p.name) };
      if (!a.id || !a.name) throw new Error("Say which AI");
      h.safety.agree(w, a);
      return told(c, h);
    },
    "safety.ai.withdraw": ({ id }, c) => {
      const h = host();
      h.safety.withdraw(person(c, h), String(id));
      return told(c, h);
    },
    "safety.block": async (p, c) => {
      const h = host(), { me } = signedIn(c, h);
      if ("message" in p) {
        const { r } = await seen(h, me, p.message);
        if (r.by.person === me.id) throw new Error("That is you");
        h.safety.block(me, { ...r.by, discord: r.discord });
      } else {
        const x = h.here().find((y) => samePerson(y.name, String(p.person)));
        if (!x || x.id === me.id) throw new Error("There is nobody else of that name here");
        h.safety.block(me, { name: x.name, person: x.id });
      }
      return told(c, h);
    },
    "safety.unblock": ({ id }, c) => {
      const h = host(), { me } = signedIn(c, h);
      h.safety.unblock(me, String(id));
      return told(c, h);
    },
    "report.preview": async ({ about: a }, c) => {
      const h = host(), { me } = signedIn(c, h), { kept } = await about(h, me, a), to = readers(h, kept), t = target(kept);
      const by = h.operator && { name: h.operator.name, contact: h.operator.contact };
      return {
        admins: to.length, ...(to.some((p) => p.id === me.id) ? { you: true } : {}), ...(t !== undefined && h.admins().some((p) => p.id === t) ? { aboutAdmin: true } : {}), ...(by ? { operator: by } : {}),
        ...(kept.kind === "message" ? { message: { by: kept.by.name, ...(kept.agent !== undefined ? { agent: kept.agent } : {}), ...(kept.discord !== undefined ? { discord: true } : {}), text: kept.text, files: kept.files.map((f) => f.name), at: kept.at, title: kept.title, ...(kept.kbName !== undefined ? { kb: kept.kbName } : {}) } } : {}),
      } satisfies ReportPreview;
    },
    "report.send": async ({ about: a, reason, words }, c) => {
      const h = host(), { me, reports } = signedIn(c, h), own = text(words, MOST.words, "What you write with a report");
      if (!REPORT_REASONS.some((r) => r.id === reason)) throw new Error("Choose what is wrong with it");
      return reports.oneAtATime(me.id, async () => {
        const { kept, ids } = await about(h, me, a), to = readers(h, kept);
        if (!to.length) throw new Error("There is no other server admin here who could look at this, so it wasn't sent");
        reports.mayAdd(me.id, kept); // before a file is read
        const files: (Uint8Array | undefined)[] = [];
        if (kept.kind === "message") {
          let left: number = MOST.fileBytes;
          for (const [n, f] of ids.entries()) {
            // More than may be kept, or gone just now: its name says that there was one.
            const b = f.size <= left ? await fileOf(h, kept, f.id, left).catch(() => undefined) : undefined;
            files.push(b);
            if (b) (left -= b.length), (kept.files[n]!.kept = true);
          }
        }
        reports.add({ by: { name: me.name, person: me.id }, reason, words: own, about: kept }, files);
        for (const p of to) if (p.id !== me.id) h.tell?.({ person: p.id, kind: "called", what: "report", who: me.name, from: me.id });
        return { admins: to.length };
      });
    },
    "report.list": (_p, c) => list(c),
    "report.file": ({ id, file }, c) => {
      const { reports, one } = adminSees(c, id), f = one.about.kind === "message" ? one.about.files[file] : undefined;
      if (!f?.kept) throw new Error("That file isn't kept with the report");
      return { ...f, data: Buffer.from(reports.file(one.id, file)).toString("base64") };
    },
    "report.done": ({ id, done }, c) => {
      const { me, reports, one } = adminSees(c, id);
      reports.change(one.id, (r) => {
        if (done === true) r.done = { at: new Date().toISOString(), by: me.name };
        else delete r.done;
      });
      return list(c);
    },
    "report.remove": async ({ id }, c) => {
      const { h, me, reports, one } = adminSees(c, id), a = one.about;
      if (a.kind !== "message") throw new Error("That report is about no message");
      const there = await h.rooms(a.kb, (r) => r.takeBack({ room: a.room, message: a.message, by: me.name }));
      if (there) reports.change(one.id, (r) => void (r.removed = { at: new Date().toISOString(), by: me.name }));
      else throw new Error("It isn't there any more: somebody took it back already");
      return list(c);
    },
  };
}

/** A file of a room, piece by piece, as it goes over a line to a process. */
async function fileOf(h: SafetyHost, a: { kb: string; room: string }, file: string, most: number): Promise<Uint8Array | undefined> {
  return h.rooms(a.kb, async (r) => {
    const all: Buffer[] = [];
    for (let from = 0; ; ) {
      const p = await r.file({ room: a.room, file, from });
      if (!p) return undefined;
      const b = Buffer.from(p.data, "base64");
      all.push(b);
      from += b.length;
      if (from > most || (p.more && !b.length)) return undefined;
      if (!p.more) return Buffer.concat(all);
    }
  });
}

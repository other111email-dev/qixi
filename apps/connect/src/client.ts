/** Keeps asking one Qixi for work and does it: the program's side of packages/core/src/connect-protocol.ts (Q0270). */
import { randomUUID } from "node:crypto";
import {
  CONNECT_AIS, CONNECT_LATER, CONNECT_LIMITS, CONNECT_LINK, CONNECT_PATHS, CONNECT_PROGRAM, CONNECT_VERSION,
  type ConnectAi, type ConnectJob, type ConnectRefusal, type ConnectSaid, type NextReply, type NextRequest, type PairGoesOn, type PairReply, type PairRequest, type TellReply, type WhoReply, type WhoRequest,
} from "../../../packages/core/src/connect-protocol.ts";
import type { Agent, Host, Look } from "./agent.ts";
import { shown } from "./shown.ts";
import { CONVERSATION, forgetLink, knowsConversation, laterOnes, loadLink, offOnes, rememberConversation, saidYes, sameQixi, saveLink, type Link } from "./store.ts";

export const PROGRAM = CONNECT_PROGRAM;

export const needsYes = (ai: ConnectAi) => `it isn't used until you say yes on that computer. Type there: qixi-connect allow ${ai}`;
/** Its switch in Qixi (Q0571). */
export const TURNED_OFF = "turned off in Qixi, in Your account";

export class Refused extends Error {
  readonly status: number;
  readonly kind: string;
  readonly after: number;
  constructor(status: number, kind: string, says: string, after: number) {
    super(says);
    this.status = status;
    this.kind = kind;
    this.after = after;
  }
}

/** One POST. Throws `Refused` for an answer that isn't 200, any other error when there was none. */
async function post(address: string, link: string | undefined, body: unknown, signal: AbortSignal, ms: number): Promise<any> {
  const r = await fetch(address, {
    method: "POST", redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(ms)]), body: JSON.stringify(body),
    headers: { "content-type": "application/json", ...(link && { authorization: `Bearer ${link}` }) },
  });
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const p of r.body ?? []) {
    size += (p as Uint8Array).length;
    if (size > 1_000_000) throw new Error("An answer that is too long");
    parts.push(p as Uint8Array);
  }
  let v: any;
  try {
    v = JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    /* a proxy's own page */
  }
  if (r.status === 200 && v && typeof v === "object") return v;
  const no = v as ConnectRefusal | undefined;
  throw new Refused(r.status, typeof no?.error === "string" ? no.error : "", typeof no?.says === "string" ? shown(no.says).slice(0, 300) : "", Number(r.headers.get("retry-after")) || 0);
}

/** Whose a code is, before it is used; undefined: this Qixi doesn't say (an older one). Throws when the code is no good. */
export async function whose(qixi: string, code: string): Promise<{ person: string; level: "edit" | "look" } | undefined> {
  try {
    const w = (await post(qixi + CONNECT_PATHS.who, undefined, { v: CONNECT_VERSION, code } satisfies WhoRequest, new AbortController().signal, 30_000)) as WhoReply;
    const person = shown(w.person).slice(0, 100);
    return person ? { person, level: w.level === "look" ? "look" : "edit" } : undefined;
  } catch (e) {
    if (e instanceof Refused && [401, 404].includes(e.status) && e.kind !== "code") return undefined;
    throw e;
  }
}
export async function pair(qixi: string, code: string, name: string, had: { link?: Link | undefined; off?: ConnectAi[] } = {}): Promise<Link> {
  const p = (await post(qixi + CONNECT_PATHS.pair, undefined, { v: CONNECT_VERSION, code, name, ...(had.link && { replaces: had.link.link }), ...(had.off?.length && { off: had.off }) } satisfies PairRequest, new AbortController().signal, 30_000)) as PairReply | PairGoesOn, { link, key } = "goesOn" in p && p.goesOn === true && had.link ? had.link : (p as PairReply);
  if (!CONNECT_LINK.test(link) || typeof key !== "string" || !/^[\w.~+/=-]{16,500}$/.test(key) || !sameQixi(qixi, p.mcp)) throw new Error("That Qixi answered something this program doesn't understand.");
  const more = laterOnes(p.more), off = offOnes(p.off);
  return { qixi, link, key, mcp: p.mcp, person: shown(p.person).slice(0, 100), level: p.level === "look" ? "look" : "edit", ...(more.length && { more }), ...(off.length && { off }) };
}
export const endLink = (l: Link) => post(l.qixi + CONNECT_PATHS.end, l.link, { v: CONNECT_VERSION }, new AbortController().signal, 15_000);

export type Status = { connected: boolean; says: string; jobs: number; ais: Look[] };
export interface Client {
  status(): Status;
  stop(): void;
  /** Why it ended: "stopped" by `stop`, "ended" there, "newer" when another run took over. */
  over: Promise<"stopped" | "ended" | "newer">;
}
export interface Options {
  dir: string;
  host: Host;
  link: Link;
  /** Only those that may be started. */
  agents: Agent[];
  log: (s: string) => void;
  /** Tests: shorter waits. */
  pace?: { retry: number; tell: number };
}

/** An AI's own names in the form that Qixi reads: one that isn't would make it refuse everything that is told with it. */
function readable(s: ConnectSaid): ConnectSaid | undefined {
  const id = (x: string) => x.replace(/[^\w.:-]/g, "_").slice(0, 100) || "_";
  if (s.type === "conversation") return CONVERSATION.test(s.id) ? s : undefined;
  if (s.type === "tool") return { ...s, id: id(s.id), name: s.name.replace(/[^\w-]/g, "_").slice(0, 80) || "_" };
  if (s.type === "toolDone") return { ...s, id: id(s.id) };
  if (s.type === "model") return ((model) => (model ? { type: "model", model } : undefined))(s.model.replace(/[^\p{L}\p{N}\p{P} ]/gu, "").trim().slice(0, 80));
  return s;
}

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((r) => {
    if (signal.aborted) return r();
    const t = setTimeout(go, ms);
    function go() {
      clearTimeout(t);
      signal.removeEventListener("abort", go);
      r();
    }
    signal.addEventListener("abort", go);
  });

export function connect(o: Options): Client {
  const run = randomUUID(), { link } = o, pace = o.pace ?? { retry: 1000, tell: 500 };
  const all = new AbortController();
  /** The last message of each chat, until its AI is gone: a stopped one takes some seconds, and the next goes on with the same conversation. */
  const ofChat = new Map<string, Promise<void>>();
  const jobs = new Map<string, AbortController>(), words = new Set<string>(), seen = new Set<string>(), working = new Set<Promise<void>>();
  /** When this program began each message of the last hour. The server counts too, but it is the server that this is against. */
  let began: { at: number; words: boolean }[] = [];
  let connected = false, says = "Not connected yet.", looks: Look[] = [], lookedAt = 0, looking: Promise<void> | undefined;
  let resolve!: (w: "stopped" | "ended" | "newer") => void;
  const over = new Promise<"stopped" | "ended" | "newer">((r) => (resolve = r));

  /** Of those that came later only the ones that this Qixi offers now: no other is looked for, spoken of or started. */
  let more: ConnectAi[] = [], off = offOnes(link.off);
  const offered = (ai: ConnectAi) => !CONNECT_LATER.includes(ai) || more.includes(ai);
  /** And the person said yes to it here, and hasn't turned it off in Qixi: only then is it looked for, spoken of or started. */
  const agreed = (ai: ConnectAi) => offered(ai) && saidYes(o.dir, link.qixi, ai), may = (ai: ConnectAi) => agreed(ai) && !off.includes(ai);
  const allowed = () => o.agents.map((a) => a.ai).filter(may).join();
  let mayNow = allowed();
  const waiting = () => o.agents.filter((a) => offered(a.ai) && !agreed(a.ai) && (a.there?.(o.host) ?? true)).map((a): Look => ({ ai: a.ai, state: "missing", off: needsYes(a.ai) }));
  const turnedOff = () => o.agents.filter((a) => agreed(a.ai) && off.includes(a.ai)).map((a): Look => ({ ai: a.ai, state: "missing", off: TURNED_OFF }));
  const look = () =>
    (looking ??= Promise.all(o.agents.filter((a) => may(a.ai)).map((a) => a.look(o.host).catch((e: Error): Look => ({ ai: a.ai, state: "missing", off: e.message })))).then((l) => {
      looks = l;
      lookedAt = Date.now();
      looking = undefined;
    }));
  const offers = async (now: ConnectAi[], nowOff: ConnectAi[]) => {
    if (now.join() !== more.join() || nowOff.join() !== off.join()) {
      const other = now.join() !== more.join();
      more = now;
      off = nowOff;
      // For the commands in a terminal, which don't ask Qixi, and for the next start.
      const { more: _, off: __, ...l } = link;
      if (loadLink(o.dir)?.link === link.link) saveLink(o.dir, { ...l, ...(more.length && { more }), ...(off.length && { off }) });
      if (other) for (const l of waiting()) o.log(`${CONNECT_AIS[l.ai]}: ${l.off}`);
    }
    // A yes, or a no, can come in a terminal at any time.
    const may_ = allowed();
    if (may_ === mayNow) return;
    mayNow = may_;
    // A look that goes on began without it. Qixi is asked again soon, however long this takes.
    await Promise.race([Promise.resolve(looking).then(look), wait(10_000, all.signal)]);
  };
  const finish = (w: "stopped" | "ended" | "newer") => {
    all.abort();
    for (const j of jobs.values()) j.abort();
    void Promise.allSettled(working).then(() => resolve(w));
  };
  const ended = () => {
    forgetLink(o.dir, link.link);
    says = "This connection was ended in Qixi. To use it again, copy a new line there.";
    o.log(says);
    finish("ended");
  };

  async function work(job: ConnectJob, stop: AbortController, tooMany: boolean, before: Promise<void> | undefined) {
    const said: ConnectSaid[] = [];
    let n = 0, gone = false, told = 0, wake = () => {}, last = false;
    /** One tell, again and again with the same number until it is answered. False: this job is over at Qixi. */
    const tell = async (what: ConnectSaid[]): Promise<boolean> => {
      n++;
      for (let tries = 0; ; tries++) {
        try {
          // Not ended by Stop: Qixi still has to hear how it ended.
          const r = (await post(link.qixi + CONNECT_PATHS.tell, link.link, { v: CONNECT_VERSION, run, job: job.id, n, said: what }, new AbortController().signal, 15_000)) as TellReply;
          if (r.stop) stop.abort();
          return true;
        } catch (e) {
          if (e instanceof Refused && e.status >= 400 && e.status < 500 && ![408, 429].includes(e.status)) {
            if (e.status === 401) ended();
            else o.log(`Qixi took no more of this message (${e.status}).`);
            return false;
          }
          if (tries > 12) return false;
          await wait(e instanceof Refused && e.after ? Math.min(e.after, 60) * 1000 : Math.min(pace.retry * 2 ** tries, 30_000), all.signal);
          if (all.signal.aborted && tries > 2) return false;
        }
      }
    };
    // Stop may come with the answer to `taken` itself, when it had to be sent again: then nothing starts.
    if (!(await tell([{ type: "taken" }])) || stop.signal.aborted) {
      if (stop.signal.aborted) await tell([{ type: "error", kind: "stopped" }]);
      return;
    }
    const say = (given: ConnectSaid) => {
      const s = readable(given);
      if (last || !s) return;
      // Of an answer for a shared room no conversation is kept, here or in Qixi, and none is gone on with.
      if (s.type === "conversation" && job.words) return;
      if (s.type === "conversation") rememberConversation(o.dir, s.id);
      if (s.type === "text" && (told += s.text.length) > CONNECT_LIMITS.answer) return stop.abort();
      if (s.type === "done" || s.type === "error") last = true;
      said.push(s);
      wake();
    };
    const telling = (async () => {
      for (;;) {
        if (!said.length) await new Promise<void>((r) => (wake = r));
        await wait(pace.tell, new AbortController().signal);
        const now: ConnectSaid[] = [];
        // JSON of a letter can take 6 bytes, so the bytes themselves are counted.
        for (let bytes = 1000; said.length && now.length < CONNECT_LIMITS.tellSaid; now.push(said.shift()!)) if ((bytes += Buffer.byteLength(JSON.stringify(said[0]))) > CONNECT_LIMITS.tellBytes && now.length) break;
        const end = now.some((s) => s.type === "done" || s.type === "error");
        if (!(await tell(now))) return (gone = true), stop.abort();
        if (end) return;
      }
    })();
    say({ type: "starting" });
    // For the person it is over at once; the AI gets its moment to end. The place is free as soon as Qixi has heard it.
    void telling.then(() => (jobs.delete(job.id), words.delete(job.id)));
    const stopped = () => say({ type: "error", kind: "stopped" });
    stop.signal.addEventListener("abort", stopped, { once: true });
    if (stop.signal.aborted) stopped();
    await before;
    const agent = o.agents.find((a) => a.ai === job.ai && may(a.ai));
    if (tooMany) say({ type: "error", kind: "failed", says: job.words ? `Not started: this computer takes ${CONNECT_LIMITS.wordsPerHour} questions from shared rooms an hour.` : `Not started: this computer takes ${CONNECT_LIMITS.jobsPerHour} messages an hour.` });
    else if (!agent) say({ type: "error", kind: "failed", says: Object.hasOwn(CONNECT_AIS, job.ai) && offered(job.ai) && !saidYes(o.dir, link.qixi, job.ai) ? `Not started: ${needsYes(job.ai)}` : off.includes(job.ai) ? `Not started: ${TURNED_OFF}.` : "Not started: it is off in Qixi Connect on this computer." });
    else if (!stop.signal.aborted) {
      const longest = job.words ? CONNECT_LIMITS.wordsMinutes : CONNECT_LIMITS.jobMinutes, minutes = Math.min(longest, Number(job.minutes) > 0 ? Number(job.minutes) : longest);
      // A no in a terminal (`disallow`) ends what runs, not only the next one.
      const heard = setInterval(() => !saidYes(o.dir, link.qixi, job.ai) && stop.abort(), pace.tell);
      const answer = await agent
        .ask(o.host, { text: job.text, ...(!job.words && { qixi: { mcp: link.mcp, key: link.key } }), ms: minutes * 60_000, signal: stop.signal, say, ...(!job.words && job.conversation && knowsConversation(o.dir, job.conversation) && { conversation: job.conversation }) })
        .catch((e: Error) => ({ type: "error", kind: "failed", says: e.message.replaceAll(link.key, "…").slice(0, 300) }) as const)
        .finally(() => clearInterval(heard));
      if (answer.type === "error") lookedAt = 0;
      say(answer);
    }
    await telling;
    if (gone) o.log("Qixi no longer waited for this answer.");
  }

  function take(job: ConnectJob) {
    if (seen.has(job.id)) return;
    seen.add(job.id);
    if (typeof job.text !== "string" || !job.text.trim() || job.text.length > CONNECT_LIMITS.message || (job.words ? words.size >= CONNECT_LIMITS.wordsAtOnce : jobs.size - words.size >= CONNECT_LIMITS.jobsAtOnce)) return;
    const now = Date.now();
    began = began.filter((t) => now - t.at < 3_600_000);
    const tooMany = began.filter((t) => t.words === !!job.words).length >= (job.words ? CONNECT_LIMITS.wordsPerHour : CONNECT_LIMITS.jobsPerHour);
    if (!tooMany) began.push({ at: now, words: !!job.words });
    const stop = new AbortController();
    jobs.set(job.id, stop);
    if (job.words) words.add(job.id);
    o.log(`${job.words ? "A question from a shared room" : "A message"} for ${Object.hasOwn(CONNECT_AIS, job.ai) ? CONNECT_AIS[job.ai] : "an AI that Qixi Connect doesn't know"}.`); // Never its words.
    const p = work(job, stop, tooMany, ofChat.get(job.chat))
      .catch((e: Error) => o.log(`Something went wrong: ${e.message.replaceAll(link.key, "…").replaceAll(link.link, "…")}`))
      .finally(() => {
        jobs.delete(job.id);
        words.delete(job.id);
        working.delete(p);
        if (ofChat.get(job.chat) === p) ofChat.delete(job.chat);
        o.log("Finished.");
      });
    working.add(p);
    ofChat.set(job.chat, p);
  }

  void (async () => {
    await look();
    for (let tries = 0; !all.signal.aborted; ) {
      if (Date.now() - lookedAt > (looks.some((l) => l.state === "ready") ? 600_000 : 30_000)) void look();
      try {
        const asks = waiting().map((l) => l.ai);
        const body: NextRequest = { v: CONNECT_VERSION, run, program: PROGRAM, ...(asks.length && { asks }), jobs: [...jobs.keys()], ais: looks.filter((l) => may(l.ai)).map(({ ai, state, model }) => ({ ai, state, ...(model && { model: model.replace(/[^\p{L}\p{N}\p{P} ]/gu, "").trim().slice(0, 60) }) })) };
        const r = (await post(link.qixi + CONNECT_PATHS.next, link.link, body, all.signal, CONNECT_LIMITS.holdMs + 15_000)) as NextReply;
        if (!connected) o.log(`Connected to ${link.qixi} as ${link.person}.`);
        connected = true;
        says = "Connected.";
        tries = 0;
        const stops = Array.isArray(r.stop) ? r.stop : [];
        for (const id of stops) seen.add(id), jobs.get(id)?.abort();
        for (const j of Array.isArray(r.jobs) ? r.jobs : []) if (j && typeof j.id === "string") take(j);
        await offers(laterOnes(r.more), offOnes(r.off));
        await wait(r.jobs?.length || stops.length ? pace.tell : 50, all.signal);
      } catch (e) {
        if (all.signal.aborted) break;
        if (connected) o.log("The connection is gone; trying again.");
        connected = false;
        if (e instanceof Refused && e.status === 401) return ended();
        if (e instanceof Refused && e.status === 409) {
          says = "Qixi Connect was started again elsewhere with this same connection.";
          o.log(says);
          return finish("newer");
        }
        const off = e instanceof Refused && [403, 426].includes(e.status);
        says = off ? (e as Refused).message || "This Qixi doesn't offer it now." : "Qixi can't be reached just now; trying again by itself.";
        if (off) o.log(says);
        await wait(off ? 3_600_000 : e instanceof Refused && e.after ? Math.min(e.after, 600) * 1000 : Math.min(pace.retry * 2 ** tries++, 30_000), all.signal);
      }
    }
  })();

  return { over, stop: () => finish("stopped"), status: () => ({ connected, says, jobs: jobs.size, ais: [...looks.filter((l) => may(l.ai)), ...waiting(), ...turnedOff()] }) };
}

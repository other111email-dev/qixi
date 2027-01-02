/**
 * Whose AI answers a chat (Q0080, batch 49 item 11): the server's AIs the owner set up, who may use which and
 * how much, what each person chose, and people's own keys. Settings in `<config>/ai.json`, secrets apart from them in
 * `ai-keys.json` and `ai-own-keys.json` (PartKeyStore: 0600, sealed by the OS keychain in the desktop app), what was
 * used in `ai-use.json`. Everything is read again from memory at each call, so a change counts at the next one.
 *
 * What can't be read lets nobody but an owner's own choice through.
 */
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ModelAccess } from "@zhinu/agent";
import { type AccessLevel, type Actor, AI_SPANS, type AiAsk, type AiChoice, aiFullText, type AiKeyInfo, type AiLimits, type AiMethods, type AiMine, type AiModelInfo, type AiOwnKind, type AiPrice, type AiState, type ChatConfig, CONNECT_AIS, CONNECT_LIMITS, type ConnectAi, type KnownAi, namedAis, needsAiOk, safeHost, withoutAsk } from "@zhinu/core";
import type { ConnectHost } from "../connect/host.ts";
import { z } from "zod";
import { ENDED } from "../chat-turns.ts";
import { personKey, rightsOf, type Named } from "../access/store.ts";
import { type ChatRoute, NO_AI } from "../chat.ts";
import { PartKeyStore, type SecretBox } from "../parts/keys.ts";
import { allowedAddresses, cleanBaseUrl, guardedFetch, homeHost, plainFetch } from "./address.ts";
import { NEW_BROWSER as NEW_COMPUTER, startsClaudeCode } from "../access/new-browser.ts";
import { NEW_BROWSER } from "../connect/offer.ts";
import { computerGoesTo, connectGoesTo, goesTo } from "./goes-to.ts";
import { AiRefusal, type AiTarget, anthropicUrl, callingFetch, type Checked, inTurn, keyText, NOT_NOW, type Offered, offered } from "./calls.ts";
import { checkGemini, NOT_KEPT } from "./gemini-check.ts";
import { geminiUrl, isGoogle, mayPick, pacificMidnight } from "./gemini.ts";
import { AiUseStore, isFull, unitOf } from "./use.ts";
import { Told } from "@zhinu/rooms-core";
import { askOnce, roomWords } from "./say.ts";

/** The longest conversation sent, and all of one person's open ones together (bytes). Anthropic's API takes 32 MB; the second is a choice. */
const CHAT_MAX = 32 * 1024 * 1024, CHATS_MAX = 64 * 1024 * 1024;

const Name = z.string().min(1).max(60);
const Limits = z.partialRecord(z.enum(AI_SPANS), z.number().min(0));
const Price = z.object({ in: z.number().min(0), out: z.number().min(0), cached: z.number().min(0).optional() });
const Model = z.object({
  id: z.string(), name: Name, where: z.enum(["anthropic", "compat", "local"]), model: z.string().min(1).max(200),
  key: z.string().optional(), baseUrl: z.string().optional(), price: Price.optional(), limits: Limits, everyone: z.number().min(0).optional(),
  /** Whose key it is, for the people who use it. */
  by: z.string(),
  effort: z.boolean().optional(), problem: z.string().optional(),
  /** An owner said yes to it having no limit. */
  unlimited: z.boolean().optional(),
});
type Model = z.infer<typeof Model>;
const Key = z.object({ id: z.string(), name: Name, where: z.enum(["anthropic", "compat"]), baseUrl: z.string().optional(), works: z.boolean(), since: z.string(), why: z.string().optional(), unchecked: z.boolean().optional() });
const Listed = z.array(z.object({ id: z.string(), name: z.string(), effort: z.boolean().optional() }));
const Own = z.object({ model: z.string(), models: Listed, baseUrl: z.string().optional(), unchecked: z.boolean().optional() });
type Own = z.infer<typeof Own>;
const File = z.object({
  schemaVersion: z.literal(1),
  off: z.boolean(),
  models: z.array(Model),
  keys: z.array(Key),
  /** By person key: what they may use, limits of their own, and what they chose. */
  people: z.record(z.string(), z.object({ may: z.array(z.string()), own: z.record(z.string(), Limits), /** Picked for them, but the owner hasn't said whether without a limit. */ waiting: z.array(z.string()).optional() })),
  /** Whose the entries of the other three are (AccessStore's id): the same name invited again after a removal is somebody else. */
  who: z.record(z.string(), z.string()).default({}),
  /** What another person of the name had, who wasn't removed as far as anybody knows: kept, and used only by them. */
  aside: z.array(z.object({ person: z.string(), who: z.string(), at: z.string(), entry: z.record(z.string(), z.unknown()) })).default([]),
  choices: z.record(z.string(), z.object({ choice: z.string(), /** The name of a server AI, to say which when it is gone. */ name: z.string().optional() })),
  /** Own keys saved on the server: what goes with them, the key itself is in ai-own-keys.json. */
  kept: z.record(z.string(), z.partialRecord(z.enum(["anthropic", "compat"]), Own)),
  /** The same for a Gemini key (Q0210). Not in `kept`: a Qixi from before it couldn't read the file then, and reads this one without it. */
  gemini: z.record(z.string(), Own).default({}),
});
type File = z.infer<typeof File>;

/** Bounds, not measurements: far above what an owner sets up. */
const MAX_MODELS = 50, MAX_KEYS = 20;
/** Google counts a day by key and model. */
const spentKey = (key: string, model: string) => `${createHash("sha256").update(key).digest("hex")}|${model}`;
const OWN_KINDS = ["anthropic", "compat", "gemini"] as const;

/** A window, as the AI host needs it. */
export interface AiWindow {
  id: string;
  person: string;
  level: AccessLevel;
  /** Its signed-in device; none: this computer without sign-in. */
  device?: string | undefined;
  /** A browser signed in as them, not a program of theirs, nor one that nobody has said is theirs (Q0117). */
  browser?: boolean | undefined;
  /** A browser signed in as them that nobody has said is theirs. */
  newBrowser?: boolean | undefined;
  /** Which person of that name (AccessStore); none: nobody signs in here. */
  who?: Named | undefined;
}

export interface AiHostOptions {
  configDir: string;
  box?: SecretBox | undefined;
  /** The window now, or undefined when it is gone or signed out. */
  window(id: string): AiWindow | undefined;
  /** `id` is a chat, and nobody knows any more where it was asked (Q0250): not the same as signed out. */
  lost?(id: string): boolean;
  /** The people who may connect; undefined: nobody signs in here, or the list can't be read. */
  people(): { name: string; level: AccessLevel; id?: string; before?: boolean; all?: boolean }[] | undefined;
  /** Whether an owner removed the person who had this id (none: from before ids). */
  removed?(person: string, id: string | undefined): boolean;
  /** The AIs on people's own computers (Q0270). */
  connect?: ConnectHost;
  /** Throws unless this person said OK to what they write going there (Q0420). Without it nothing leaves this computer. */
  mayGo?: ((person: string, to: AiAsk | undefined) => void) | undefined;
  /** This computer's own choice (chat.json), for an owner. */
  computer(): ChatRoute;
  /** Something a person (undefined: anyone) or an owner sees changed. */
  changed(person?: string): void;
  /** The server's public host name, and QIXI_OWN_AI_ADDRESSES. */
  host?: string | undefined;
  env?: Record<string, string | undefined>;
  now?: () => number;
}

type Caller = { id: string; actor: Actor };

/** Somebody by their id on the sign-in list; without one where nobody signs in, or the app's own person. */
export interface AiPerson { name: string; person?: string }
/** One of a person's AIs, for a room. `goesTo`: in words for everybody there; `to`: whom its caller says OK to first (Q0420), none if nothing leaves this computer. */
export interface RoomAiFacts { model: string; lent: boolean; goesTo: string; to?: AiAsk; not?: string }
/** What a window's id is for a person without one (Q0220). No connection's id begins so: those are random. */
const AS = "person ";
/** A service as people know it, by its address. */
const GOOGLE_READS = "Google, which may use them if the key is a free one";
const SERVICES: Record<string, string> = { "api.anthropic.com": "Anthropic", "api.openai.com": "OpenAI", "generativelanguage.googleapis.com": GOOGLE_READS };
const OWN_COMPUTER = "the server admin's own computer";

export class AiHost {
  private readonly o: AiHostOptions;
  private readonly file: string;
  private readonly keys: PartKeyStore<string>;
  private readonly ownKeys: PartKeyStore<string>;
  readonly use: AiUseStore;
  private data: File = { schemaVersion: 1, off: false, models: [], keys: [], people: {}, who: {}, aside: [], choices: {}, kept: {}, gemini: {} };
  private broken: string | undefined;
  /** Own keys that aren't saved: by device (gone when it signs out) and kind. Bounded by the devices that may sign in. */
  private readonly held = new Map<string, Partial<Record<AiOwnKind, Own & { key: string }>>>();
  /** A new one for each key of a person's own that is set, so a chat goes on with it. */
  private readonly stamps = new Map<string, number>();
  /** What a service listed last, for the effort setting of a model picked from it. By address and key id; a few entries. */
  private readonly lists = new Map<string, Offered[]>();
  private readonly guarded: typeof fetch;
  /** Who asked for more of which model (`person|model`): until a limit isn't reached any more, or the server restarts. */
  private readonly asked = new Set<string>();
  /** The Gemini key of a person that is being checked. Another one, removing it or choosing another AI takes its place here, and then that check changes nothing. */
  private readonly checking = new Map<string, symbol>();

  constructor(o: AiHostOptions) {
    this.o = o;
    this.file = join(o.configDir, "ai.json");
    this.keys = new PartKeyStore(o.configDir, o.box, "ai-keys.json");
    this.ownKeys = new PartKeyStore(o.configDir, o.box, "ai-own-keys.json");
    this.use = new AiUseStore(o.configDir, o.now);
    this.guarded = guardedFetch({ allowed: allowedAddresses((o.env ?? process.env)["QIXI_OWN_AI_ADDRESSES"]), own: o.host });
    if (!existsSync(this.file)) return;
    try {
      this.data = File.parse(JSON.parse(readFileSync(this.file, "utf8")));
    } catch {
      this.broken = `${this.file} can't be read, so the server's AIs are off for everyone: mend it, or remove it and set them up again`;
      console.error(`Qixi: ${this.broken}`);
    }
  }

  /** Why nothing can be done with its file now. */
  get unreadable(): string | undefined {
    return this.broken;
  }

  private at = () => new Date((this.o.now ?? Date.now)()).toISOString();

  private save(person?: string): void {
    if (this.broken) throw new Error(this.broken);
    const ids = new Map((this.o.people() ?? []).map((p) => [personKey(p.name), rightsOf(p)]));
    for (const p of this.stored()) this.data.who[p] ??= ids.get(p) ?? ""; // new here: fit() has been before
    mkdirSync(this.o.configDir, { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(this.data, null, 2)}\n`, { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.file);
    this.o.changed(person);
  }

  /** Who may connect changed: what belonged to people and devices that are gone goes too. */
  prune(devices: (id: string) => boolean): void {
    for (const id of [...this.held.keys()]) if (!id.startsWith("open:") && !devices(id)) this.held.delete(id);
    this.tidyPeople();
  }
  private tidyPeople(): void {
    const people = this.o.people();
    if (!people || this.broken) return;
    let changed = false;
    // A removal goes by the id: a list that is empty or lost takes nothing from anybody.
    const removed = (p: string, who: string | undefined) => who !== undefined && !!this.o.removed?.(p, who || undefined);
    for (const p of this.stored()) if (removed(p, this.data.who[p])) this.leave(p), (changed = true);
    for (const a of this.data.aside.filter((x) => removed(x.person, x.who))) this.drop(a), (changed = true);
    for (const p of people) changed = this.fit(p) || changed;
    if (changed) this.save();
  }

  private stored = () => [...new Set(Object.values(this.parts()).flatMap((x) => Object.keys(x)))];
  private parts = () => ({ people: this.data.people, choices: this.data.choices, kept: this.data.kept, gemini: this.data.gemini }) as Record<string, Record<string, unknown>>;
  private moveKeys(from: string, to: string): void {
    for (const k of OWN_KINDS) {
      const key = this.ownKeys.get(`${from}|${k}`);
      if (key) this.ownKeys.set(`${to}|${k}`, key, this.at());
      if (this.ownKeys.has(`${from}|${k}`)) this.ownKeys.remove(`${from}|${k}`);
    }
  }
  /**
   * What stands under a name is the present person's: an entry kept for another one (or that doesn't say for whom)
   * is laid aside, unused, and comes back with its person. Only a removal throws anything away.
   */
  private fit(p: Named): boolean {
    if (p.id === undefined) return false; // by name
    const key = personKey(p.name), mine = rightsOf(p) ?? "", has = this.stored().includes(key), who = this.data.who[key] ?? (has ? "?" : undefined);
    if (has && who === mine && !(p.all && this.data.aside.some((a) => a.person === key))) return false;
    if (has && who === mine) {
      /* theirs: only what is laid aside goes */
    } else if (has && this.o.removed?.(key, who === "?" ? undefined : who || undefined)) this.leave(key);
    else if (has) {
      const entry = Object.fromEntries(Object.entries(this.parts()).flatMap(([n, part]) => (part[key] === undefined ? [] : [[n, part[key]]])));
      this.data.aside.push({ person: key, who: who!, at: this.at(), entry });
      this.moveKeys(key, `${key}|${who}`);
      this.clear(key);
    }
    // Whoever runs the machine said that the name is theirs: what is still laid aside under it, keys too, has no use left.
    const old = p.all ? this.data.aside.filter((a) => a.person === key && a.who !== mine) : [];
    for (const a of old) this.drop(a);
    const back = this.data.aside.findLast((a) => a.person === key && a.who === mine);
    if (back) {
      for (const [n, part] of Object.entries(this.parts())) if (back.entry[n] !== undefined) part[key] = back.entry[n];
      this.data.who[key] = mine;
      this.moveKeys(`${key}|${mine}`, key);
      this.data.aside = this.data.aside.filter((a) => a !== back);
    }
    return has || !!back || !!old.length;
  }
  private drop(a: File["aside"][number]): void {
    for (const k of OWN_KINDS) if (this.ownKeys.has(`${a.person}|${a.who}|${k}`)) this.ownKeys.remove(`${a.person}|${a.who}|${k}`);
    this.data.aside = this.data.aside.filter((x) => x !== a);
  }
  private clear(p: string): void {
    for (const part of [...Object.values(this.parts()), this.data.who]) delete part[p];
    for (const id of [...this.asked]) if (id.startsWith(`${p}|`)) this.asked.delete(id);
  }
  /** Everything a removed person had here goes, the key they left on the server first. What they used stays counted. */
  private leave(p: string): void {
    for (const k of OWN_KINDS) if (this.ownKeys.has(`${p}|${k}`)) this.ownKeys.remove(`${p}|${k}`);
    this.clear(p);
    if (!this.use.broken) this.use.lower(p);
  }

  /** Their account is deleted (Q0400): beside what a removal takes, what is laid aside for them, and what they used. */
  erase(who: Named): void {
    if (this.broken ?? this.use.broken) throw new Error(this.broken ?? this.use.broken);
    const key = personKey(who.name), mine = rightsOf(who) ?? "", is = (w: string | undefined) => who.all || w === undefined || w === "?" || w === mine;
    const has = this.stored().includes(key) && is(this.data.who[key]), aside = this.data.aside.filter((a) => a.person === key && is(a.who));
    if (has) this.leave(key);
    for (const a of aside) this.drop(a);
    if (has || aside.length) this.save(who.name);
    this.use.erase(key);
  }

  /**
   * The window now. Removed and invited again by another program (`qixi-server people`) between two looks at the list,
   * the person of this name is another one: what the first one had goes before anything is answered.
   */
  private window(id: string): AiWindow | undefined {
    const w = id.startsWith(AS) ? this.without(id) : this.o.window(id);
    if (w?.who && !this.broken && this.fit(w.who)) this.save(w.person);
    return w;
  }

  /**
   * A person as they are on the list now, no window or device of theirs: for what is asked for them while they are away.
   * It finds only a key kept on the server, not one that a device holds.
   */
  private without(id: string): AiWindow | undefined {
    const [person, name] = JSON.parse(id.slice(AS.length)) as [string | null, string], people = this.o.people();
    if (!people) return person === null ? { id, person: name, level: "owner", device: AS } : undefined;
    const p = people.find((x) => (person === null ? x.id === undefined && personKey(x.name) === personKey(name) : x.id === person));
    return p && { id, person: p.name, level: p.level, device: AS, who: p as Named };
  }

  // ---- An AI in a shared room (Q0220) ----

  private asId = (p: AiPerson): string => `${AS}${JSON.stringify([p.person ?? null, p.name])}`;
  /** Whether an old Qixi Connect of this person's keeps `ai` from answering in rooms, or kept it when it said `why` (Q0571). */
  outdated(p: AiPerson, ai: string, why?: string): "old" | "updated" | undefined {
    return isConnect(ai) ? this.o.connect?.outdated(this.window(this.asId(p))?.person ?? p.name, wantedOf(ai)!, why) : undefined;
  }
  /** `ai` for this person now, as a room needs it (`not`: why it can't answer there); undefined: they don't have it. */
  aiOf(p: AiPerson, ai: string): RoomAiFacts | undefined {
    const w = this.window(this.asId(p)), no = (not: string): RoomAiFacts => ({ model: "", lent: false, goesTo: "", not });
    if (!w) return undefined;
    const its = isConnect(ai) ? wantedOf(ai) : undefined;
    if (its) {
      const c = this.o.connect, not = c ? c.notInRoom(w.person, its) : "It isn't there any more", to = connectGoesTo(its, CONNECT_AIS[its]);
      return not !== undefined ? no(not) : { model: this.connectModel(w.person, its, c!.modelOf(w.person, its)), lent: false, goesTo: `${to.name}, through ${CONNECT_AIS[its]} on ${w.person}'s computer`, to };
    }
    if (ai === "computer" && w.level === "owner" && this.o.computer().config.provider === "claude-code") return no(`It runs with ${p.name}'s own plan, which is for ${p.name}'s own chat. Here an AI answers whose key is on this server`);
    const r = ai === "computer" ? this.computerApi(p) : ai.startsWith("server:") || ai.startsWith("own:") ? this.route(w.id, w.id, ai as AiChoice) : undefined;
    if (!r?.access) return ai.startsWith("own:") ? no(`Its key isn't on this server, only on a device of ${p.name}'s at most. To let it answer here, ${p.name} saves the key on the server, where they entered it`) : undefined;
    return { model: r.config.model, lent: ai.startsWith("server:"), goesTo: r.access.google ? GOOGLE_READS : r.access.host ? (SERVICES[r.access.host] ?? r.access.host) : OWN_COMPUTER, ...(r.to ? { to: r.to } : {}) };
  }
  /** It is the word of a program on somebody's computer, and is written down as that. */
  private connectModel = (person: string, ai: ConnectAi, model: string | undefined): string => (model ? `${model}, as ${CONNECT_AIS[ai]} on ${person}'s computer says` : `${CONNECT_AIS[ai]} on ${person}'s computer, model not reported`);
  /** The AI on their own computer (Q0570): it is given words, and nothing with which it could do something here. Who may call it is asked in rooms.ts. */
  private async askConnect(w: AiWindow, ai: ConnectAi, q: { system: string; text: string; signal: AbortSignal }): Promise<{ text: string; model: string }> {
    this.mayGo(w.person, connectGoesTo(ai, CONNECT_AIS[ai]));
    // The room's title first, the call last: what is over the limit goes from the oldest on.
    const [title = "", ...lines] = q.text.split("\n"), whole = () => `${q.system}\n\n${[title, ...lines].join("\n")}`;
    while (lines.length > 1 && whole().length > CONNECT_LIMITS.message) lines.shift();
    const r = await this.o.connect!.words(w.person, ai, whole(), q.signal);
    return { text: r.text, model: this.connectModel(w.person, ai, r.model) };
  }
  /** One answer on this person's account: the same way, limits and counting as their chat's. Throws in a person's words. */
  async askAs(p: AiPerson, ai: string, q: { system: string; text: string; tokens: number; signal: AbortSignal; /** With tools: does it with this AI itself (Q0572). */ work?: (r: { config: ChatConfig; access: ModelAccess }) => Promise<{ text: string; model: string; cut?: boolean }> }): Promise<{ text: string; model: string; cut?: boolean }> {
    const id = this.asId(p), its = isConnect(ai) ? wantedOf(ai) : undefined, w = its && this.window(id);
    if (its && w && this.o.connect) try {
      return await this.askConnect(w, its, q);
    } catch (e) {
      if (!q.signal.aborted) console.error(`Qixi: an AI in a room (${ai}) didn't answer`); // Never why in its program's words.
      throw e instanceof Told ? e : new Told(roomWords(e, p.name));
    }
    const r = ai === "computer" ? this.computerApi(p) : ai.startsWith("server:") || ai.startsWith("own:") ? this.route(id, id, ai as AiChoice) : undefined;
    if (!r?.access) throw new Told(`${p.name} doesn't have this AI any more`);
    try {
      if (q.work) return await q.work({ config: r.config, access: r.access as ModelAccess });
      return await askOnce(r.config.provider === "anthropic", r.config.model, r.access, q);
    } catch (e) {
      if (e instanceof Told) throw e;
      // Its person gets the reason in a chat of theirs. The log gets what kind it is: a service's own words may name an account.
      const told = roomWords(e, p.name);
      if (!q.signal.aborted) console.error(`Qixi: an AI in a room (${ai}) didn't answer${e instanceof AiRefusal ? (e.status ? ` (${e.status})` : "") : ` (${(e as Error)?.name})`}: ${told}`);
      throw new Told(told);
    } finally {
      this.forget(id);
    }
  }
  /**
   * An owner's own choice of this computer, where it is an API with a key from the environment or a local model. Never Claude
   * Code: that is a plan's sign-in, which is for its person at their own program.
   */
  private computerApi(p: AiPerson): { config: ChatConfig; to?: AiAsk; access: Pick<ModelAccess, "fetch" | "effort" | "host" | "google"> } | undefined {
    const id = this.asId(p);
    if (this.window(id)?.level !== "owner") return undefined;
    const { config: c } = this.o.computer(), env = this.o.env ?? process.env, claude = c.provider === "anthropic", key = env[claude ? "ANTHROPIC_API_KEY" : "ZHINU_OPENAI_API_KEY"];
    if (c.provider === "claude-code" || !c.model || (claude ? !key : !c.baseUrl)) return undefined;
    const baseUrl = claude ? anthropicUrl() : c.baseUrl!.replace(/\/+$/, ""), host = safeHost(baseUrl), to = goesTo(baseUrl, c.model);
    return {
      config: config(claude, c.model), ...(to ? { to } : {}),
      access: {
        ...(host && !homeHost(new URL(baseUrl).hostname) ? { host } : {}),
        fetch: callingFetch({
          turn: `${id}|computer`, reasons: true, room: (n) => this.room(id, n), used: undefined, state: () => undefined,
          target: () => {
            const now = this.window(id);
            if (now?.level !== "owner") throw new AiRefusal(NOT_NOW);
            this.mayGo(now.person, to);
            return { where: claude ? "anthropic" : "compat", baseUrl, ...(key ? { key } : {}), fetch: plainFetch };
          },
        }),
      },
    };
  }
  /**
   * This person's AIs by the names an @ has for them, their coding agent among them ("program"), and which one "agent" is (`main`; none: the
   * coding agent). `window`: one of theirs, whose device may hold a key that the server doesn't have; without it those aren't known.
   */
  aisOf(p: AiPerson, window?: string): { main?: string; ais: { id: string; name: string }[] } {
    const w = this.window(this.asId(p)), here = window === undefined ? undefined : this.window(window);
    if (!w) return { ais: [] };
    const known: KnownAi[] = this.data.models.filter((m) => this.may(w, m.id)).map((m) => ({ id: `server:${m.id}` as const, name: m.name, model: m.model }));
    for (const kind of OWN_KINDS) {
      const kept = this.ownOf(w, kind), own = kept ?? (here && this.ownOf(here, kind));
      if (own) known.push({ id: `own:${kind}`, model: own.model, ...(kept ? {} : { held: true }) });
    }
    const { provider, model } = this.o.computer().config;
    if (w.level === "owner" && (provider === "claude-code" || model)) known.push({ id: "computer", model: provider === "claude-code" ? "claude" : model });
    for (const ai of this.o.connect?.named(w.person) ?? []) known.push({ id: `connect:${ai}` });
    known.push({ id: "program" });
    const ais = namedAis(known), chosen = this.choiceOf(w), id = chosen === "connect" ? `connect:${this.o.connect?.pick(w.person)}` : chosen;
    // Claude Code on this computer is their coding agent, and it answers as that; so it is for an owner who never chose any, as before AIs
    // could be called here. One that they don't have any more is nobody's name.
    const main = id === "program" || (id === "computer" && !this.data.choices[personKey(w.person)]) || (id === "computer" && this.o.computer().config.provider === "claude-code") ? undefined : id;
    return { ...(main !== undefined && (ais.some((a) => a.id === main) || main.startsWith("own:")) ? { main } : {}), ais };
  }

  // ---- What a window uses ----

  private model = (id: string) => this.data.models.find((m) => m.id === id);
  private limitsOf(person: string, m: Model): AiLimits {
    return { ...m.limits, ...(this.data.people[personKey(person)]?.own[m.id] ?? {}) };
  }
  private may(w: { person: string; level: AccessLevel }, id: string): boolean {
    if (this.broken) return false;
    return w.level === "owner" || (!this.data.off && !!this.data.people[personKey(w.person)]?.may.includes(id));
  }

  private choiceOf(w: AiWindow): AiChoice {
    const saved = this.data.choices[personKey(w.person)]?.choice as AiChoice | undefined;
    if (saved && (saved !== "computer" || w.level === "owner")) return saved;
    if (w.level === "owner") return "computer";
    const first = this.data.models.find((m) => this.may(w, m.id));
    return first ? `server:${first.id}` : "none";
  }

  /**
   * Somebody asks something for the first time: what answers them now is their choice from then on. Another model opened
   * to them later, first in the list, would else take over without a word, and may cost or go somewhere else.
   */
  settle(window: string): void {
    const w = this.window(window);
    if (!w || w.level === "owner" || this.broken) return;
    const p = personKey(w.person), had = this.data.choices[p]?.choice;
    if (had && had !== "computer") return;
    const c = this.choiceOf(w), m = c.startsWith("server:") ? this.model(c.slice(7)) : undefined;
    if (!m) return;
    this.data.choices[p] = { choice: c, name: m.name };
    try {
      this.save(w.person);
    } catch (e) {
      console.error(`Qixi: which AI ${w.person} uses isn't kept: ${(e as Error).message}`);
    }
  }

  private keptOf = (p: string, kind: AiOwnKind): Own | undefined => (kind === "gemini" ? this.data.gemini[p] : this.data.kept[p]?.[kind]);
  private place = (w: AiWindow) => w.device ?? `open:${personKey(w.person)}`;
  private ownOf(w: AiWindow, kind: AiOwnKind): (Own & { key: string; kept: boolean }) | undefined {
    const now = this.held.get(this.place(w))?.[kind];
    if (now) return { ...now, kept: false };
    const p = personKey(w.person), kept = this.keptOf(p, kind), key = this.ownKeys.get(`${p}|${kind}`)?.["key"];
    return kept && key !== undefined ? { ...kept, key, kept: true } : undefined;
  }

  /**
   * The model a window's chat goes to, or undefined. `chat`: what `window` finds that chat's window by when it calls the model; it may be in
   * another one by then (Q0250). `as`: the one that a message calls (Q0220, Q0450), instead of the one its person chose.
   */
  /** Claude Code runs with the rights of the server's computer, which a browser that isn't confirmed doesn't start (Q0572), as it doesn't Connect's. */
  private newForClaudeCode = (w: { newBrowser?: boolean | undefined }): boolean => !!w.newBrowser && startsClaudeCode(this.o.computer().config);
  route(window: string, chat = window, as?: AiChoice): ChatRoute | undefined {
    const w = this.window(window);
    if (!w) return undefined;
    const choice = as ?? this.choiceOf(w);
    if (choice === "computer") return w.level === "owner" && !this.newForClaudeCode(w) ? this.o.computer() : undefined;
    if (choice.startsWith("server:")) {
      const m = this.model(choice.slice(7));
      if (!m || !this.may(w, m.id)) return undefined;
      const to = this.serverGoesTo(m);
      const host = m.where === "local" ? undefined : m.where === "anthropic" ? safeHost(anthropicUrl()) : safeHost(m.baseUrl ?? "");
      const access: ModelAccess = {
        fetch: this.serverFetch(chat, m.id, w), name: `Server AI: ${m.name}`, label: `Server AI: ${m.name} (${m.where === "local" ? "the server admin's own computer" : "cloud"})`,
        ...(host ? { host } : {}), ...(m.effort ? { effort: true } : {}), ...(isGoogle(m.baseUrl) ? { google: true as const } : {}),
      };
      return { key: `server:${m.id}:${m.where}:${m.model}:${m.baseUrl ?? ""}`, config: config(m.where === "anthropic", m.model), computer: false, access, ...(to ? { to } : {}) };
    }
    if (isConnect(choice)) return this.computerRoute(w, choice);
    if (!choice.startsWith("own:")) return undefined;
    const kind = choice.slice(4) as AiOwnKind, own = OWN_KINDS.includes(kind) ? this.ownOf(w, kind) : undefined;
    if (!own) return undefined;
    const claude = kind === "anthropic", to = this.ownGoesTo(kind, own), host = safeHost(claude ? anthropicUrl() : kind === "gemini" ? geminiUrl() : own.baseUrl ?? "");
    return {
      key: `${choice}:${own.model}:${own.baseUrl ?? ""}:${this.stamps.get(`${this.place(w)}|${kind}`) ?? 0}`, config: config(claude, own.model), computer: false, ...(to ? { to } : {}),
      access: { fetch: this.ownFetch(chat, kind), name: OWN_NAMES[kind].name, label: `${OWN_NAMES[kind].label}, ${w.person}'s own key (cloud)`, ...(host ? { host } : {}), ...(own.models.find((x) => x.id === own.model)?.effort ? { effort: true } : {}), ...(kind === "gemini" || isGoogle(own.baseUrl) ? { google: true as const } : {}) },
    };
  }

  /** The person's own computer, from a browser signed in as them and nowhere else. Nothing but a chat's messages goes there: every other question to "their AI" ends at `access`. */
  private computerRoute(w: AiWindow, choice: AiChoice): ChatRoute | undefined {
    const c = this.o.connect;
    if (!c || !w.browser || c.why(w.person, wantedOf(choice))) return undefined;
    const ai = c.pick(w.person, wantedOf(choice)), name = `${CONNECT_AIS[ai]} on your computer`;
    const only = () => Promise.reject(new AiRefusal(`${name} answers only in the chat. Choose another AI for this`));
    return { key: `connect:${ai}`, config: config(false, CONNECT_AIS[ai]), computer: false, access: { fetch: only, name, label: `${CONNECT_AIS[ai]} on ${w.person}'s own computer` }, own: (chat, id) => c.model(w.person, ai, chat, id), to: connectGoesTo(ai, CONNECT_AIS[ai]) };
  }
  private serverGoesTo = (m: Pick<Model, "where" | "baseUrl" | "model">) => goesTo(m.where === "anthropic" ? anthropicUrl() : m.baseUrl ?? "", m.model);
  private ownGoesTo = (kind: AiOwnKind, own: { baseUrl?: string | undefined; model: string }) => goesTo(kind === "anthropic" ? anthropicUrl() : kind === "gemini" ? geminiUrl() : own.baseUrl ?? "", own.model);

  /** Why a window's chat has no model, in the person's words. */
  whyNone(window: string, as?: AiChoice): string {
    const w = this.window(window);
    if (window.startsWith(AS)) return "This AI isn't open to them any more";
    if (!w) return this.o.lost?.(window) ? ENDED.place : "You're signed out of this Qixi. Ask the server admin for a new link";
    const c = as ?? this.choiceOf(w), m = c.startsWith("server:") ? this.model(c.slice(7)) : undefined;
    // Its name only to whoever was let use it: an id can be made up.
    if (c.startsWith("server:")) return `Server AI: ${(as === undefined || this.may(w, c.slice(7)) ? m?.name : undefined) ?? (as === undefined || this.data.choices[personKey(w.person)]?.choice === as ? this.data.choices[personKey(w.person)]?.name : undefined) ?? "the one you called"} isn't open to you now. Your chat is kept: call another AI with @, or pick another in Your account`;
    if (c === "computer" && w.level !== "owner") return "That AI is for the server admin only";
    if (c === "computer" && this.newForClaudeCode(w)) return NEW_COMPUTER;
    if (isConnect(c)) return (w.browser && this.o.connect?.why(w.person, wantedOf(c))) || NEW_BROWSER;
    if (c === "program") return "Your chat is set to your own coding agent, and it works in its own window. Call it here with @ and its name, or another AI";
    if (c === "none") return NO_AI;
    return "Enter your key first, in Your account, under Your AIs: it isn't here any more, or not on this device";
  }

  /** How long each window's conversation was when it was last sent: they are held in memory, pictures and all. */
  private readonly sizes = new Map<string, { person: string; bytes: number }>();
  private room(window: string, bytes: number): void {
    const w = this.window(window);
    if (!w || w.level === "owner") return;
    for (const id of [...this.sizes.keys()]) if (!this.window(id)) this.sizes.delete(id);
    const person = personKey(w.person);
    const others = [...this.sizes].reduce((n, [id, s]) => (id !== window && s.person === person ? n + s.bytes : n), 0);
    if (bytes > CHAT_MAX || others + bytes > CHATS_MAX) throw new AiRefusal(bytes > CHAT_MAX ? "This chat has become too long: start a new chat" : "Your open chats have become too long together: close a window, or start a new chat in one", true);
    this.sizes.set(window, { person, bytes });
  }

  /** A window's conversation ended (New chat, another chat, closed): its place is free. */
  forget(window: string): void {
    this.sizes.delete(window);
  }

  /** At each call, by the address it is made to: the admin may have given the AI another one since the message was sent. */
  private mayGo(person: string, to: AiAsk | undefined): void {
    try {
      if (this.o.mayGo) this.o.mayGo(person, to);
      else if (to) throw needsAiOk(to);
    } catch (e) {
      throw new AiRefusal(withoutAsk((e as Error).message));
    }
  }
  private serverFetch(window: string, id: string, w: AiWindow): typeof fetch {
    const who = w.person, p = personKey(who);
    return callingFetch({
      turn: `${p}|${id}`,
      reasons: w.level === "owner",
      room: (n) => this.room(window, n),
      target: (): AiTarget => {
        const now = this.window(window), m = this.model(id);
        if (!now || !m || !this.may(now, id)) throw new AiRefusal(this.whyNone(window, `server:${id}`));
        if (now.level !== "owner") {
          if (this.use.broken) throw new AiRefusal(NOT_NOW);
          const u = this.use.of(p, m, this.limitsOf(who, m));
          if (isFull(u)) throw new AiRefusal(`${aiFullText(u.full, m.name)}. Your account says when it can be used again`);
        }
        this.mayGo(now.person, this.serverGoesTo(m));
        return this.targetOf(m);
      },
      used: (t) => {
        // An owner who mends the file by hand while it runs: what is used now isn't written over it.
        if (this.use.broken) return;
        this.use.add(p, id, t);
        this.o.changed(who);
      },
      state: (problem) => this.answered(id, problem),
    });
  }

  private ownFetch(window: string, kind: AiOwnKind): typeof fetch {
    return callingFetch({
      turn: `${window}|${kind}`,
      reasons: true,
      room: (n) => this.room(window, n),
      target: () => {
        const w = this.window(window), own = w && this.ownOf(w, kind);
        if (!w) throw new AiRefusal(this.whyNone(window));
        if (!own) throw new AiRefusal("Your own key isn't here any more: enter it again above");
        this.mayGo(w.person, this.ownGoesTo(kind, own));
        return this.ownTarget(kind, own.key, own.baseUrl);
      },
      used: undefined, // theirs: nobody here counts it
      state: (p) => p || this.ownWorks(window, kind),
      ...(kind === "gemini" ? { gone: () => this.nextGemini(window), day: () => this.otherGemini(window) } : {}),
    });
  }

  /** Which models of which Gemini key had their day's limit, and until when: Google counts by key, whoever uses it. In memory: after a restart Google says it again. */
  private readonly spent = new Map<string, number>();
  /** This model's day is over: the next free one of the key whose day isn't, as far as is known. The person decides. */
  private otherGemini(window: string): { model: string; name: string } | undefined {
    const w = this.window(window), own = w && this.ownOf(w, "gemini");
    if (!w || !own) return undefined;
    const now = Date.now(), of = (m: string) => spentKey(own.key, m);
    for (const [k, t] of this.spent) if (t <= now) this.spent.delete(k);
    this.spent.set(of(own.model), pacificMidnight(now));
    const next = own.models.find((m) => mayPick(m.id) && !this.spent.has(of(m.id)));
    return next && { model: next.id, name: next.name };
  }

  /** The model this person's Gemini chat asked isn't there any more: the next one of the table that their key has. The conversation goes on with it at the next message. */
  private nextGemini(window: string): string | undefined {
    const w = this.window(window), own = w && (this.held.get(this.place(w))?.gemini ?? this.data.gemini[personKey(w.person)]);
    if (!w || !own) return undefined;
    own.models = own.models.filter((m) => m.id !== own.model);
    const next = own.models.find((m) => mayPick(m.id));
    if (next) own.model = next.id;
    this.save(w.person);
    return next?.name;
  }

  /** An own key that couldn't be checked has answered: it works. */
  private ownWorks(window: string, kind: AiOwnKind): void {
    const w = this.window(window);
    if (!w) return;
    const held = this.held.get(this.place(w))?.[kind], own = held ?? this.keptOf(personKey(w.person), kind);
    if (!own?.unchecked) return;
    delete own.unchecked;
    if (held) this.o.changed(w.person);
    else this.save(w.person);
  }

  private targetOf(m: Pick<Model, "where" | "key" | "baseUrl">): AiTarget {
    const key = m.key && this.keys.get(m.key)?.["key"];
    if (m.key && !key) throw new AiRefusal(NOT_NOW);
    return { where: m.where, baseUrl: m.where === "anthropic" ? anthropicUrl() : m.baseUrl!, ...(key ? { key } : {}), fetch: plainFetch };
  }
  private ownTarget(kind: AiOwnKind, key: string, baseUrl: string | undefined): AiTarget {
    if (kind === "gemini") return { where: "compat", baseUrl: geminiUrl(), key, gemini: true, fetch: plainFetch };
    return kind === "anthropic" ? { where: "anthropic", baseUrl: anthropicUrl(), key, fetch: plainFetch } : { where: "compat", baseUrl: baseUrl!, ...(key ? { key } : {}), fetch: this.guarded };
  }

  /** A server AI answered, or its service refused: kept for the owner, written only when it changed. */
  private answered(id: string, p: { key: boolean; why: string } | undefined): void {
    const m = this.model(id), k = m?.key ? this.data.keys.find((x) => x.id === m.key) : undefined;
    if (!m || this.broken) return;
    const now = () => JSON.stringify([m.problem, k?.works, k?.why, k?.unchecked]), before = now();
    if (!p || p.key) delete m.problem;
    else m.problem = p.why;
    if (k && (!p || p.key) && (k.works !== !p || k.why !== p?.why)) {
      if (k.works !== !p) k.since = this.at();
      k.works = !p;
      if (p) k.why = p.why;
      else delete k.why;
    }
    if (k && (!p || p.key)) delete k.unchecked;
    if (now() !== before) this.save();
  }

  // ---- What the owner sees ----

  state(): AiState {
    const key = (k: File["keys"][number]): AiKeyInfo => ({ ...k, usedBy: this.data.models.filter((m) => m.key === k.id).map((m) => m.name) });
    const people = this.o.people() ?? [];
    return {
      models: this.data.models.map(({ by: _b, effort: _e, unlimited: _u, ...m }): AiModelInfo => ({ ...m, unit: unitOf(m), used: this.use.everyone(m) }) as AiModelInfo),
      keys: this.data.keys.map(key),
      people: people.map((p) => {
        const k = personKey(p.name), x = this.data.people[k], owner = p.level === "owner";
        const asks = this.data.models.filter((m) => this.asks(p.name, m)).map((m) => m.id);
        const waiting = owner ? [] : (x?.waiting ?? []).flatMap((id) => {
          const m = this.model(id);
          return m ? [{ model: id, ask: this.unlimited(p.name, m) ? this.askText(p.name, m) : `${m.name} has a limit now. Let ${p.name} use it?` }] : [];
        });
        const may = owner ? this.data.models.map((m) => m.id) : (x?.may ?? []);
        return { name: p.name, level: p.level, may, own: (x?.own ?? {}) as Record<string, AiLimits>, use: Object.fromEntries(may.flatMap((id) => (this.model(id) ? [[id, this.use.of(k, this.model(id)!, this.limitsOf(p.name, this.model(id)!), { unlimited: owner })]] : []))), ...(asks.length ? { asks } : {}), ...(waiting.length ? { waiting } : {}) };
      }),
      off: this.data.off,
      ...(this.broken || this.use.broken ? { broken: (this.broken ?? this.use.broken)! } : {}),
    };
  }

  /** Whether a person could use as much of it as they like, on somebody's bill, and the owner hasn't said yes to that. */
  private unlimited = (person: string, m: Model) => m.where !== "local" && !m.unlimited && m.everyone === undefined && !Object.keys(this.limitsOf(person, m)).length;
  private askText = (person: string, m: Model, then = "") => `${m.name} has no limit${then}, so ${person} could use as much of it as they like, on your key. Let them?`;

  private asks(person: string, m: Model): boolean {
    const id = `${personKey(person)}|${m.id}`;
    if (this.asked.has(id) && !isFull(this.use.of(personKey(person), m, this.limitsOf(person, m)))) this.asked.delete(id);
    return this.asked.has(id);
  }

  mine(w: AiWindow): AiMine {
    const choice = this.choiceOf(w), p = personKey(w.person);
    const server = this.data.models.filter((m) => this.may(w, m.id)).map((m) => ({
      id: m.id, name: m.name, use: this.use.of(p, m, this.limitsOf(w.person, m), { unlimited: w.level === "owner" }),
      ...(m.where === "local" ? {} : { goesTo: m.where === "anthropic" ? "Anthropic" : (safeHost(m.baseUrl ?? "") ?? "its service") }), by: m.by, ...(this.asks(w.person, m) ? { asked: true } : {}),
    }));
    const own: AiMine["own"] = {};
    for (const kind of OWN_KINDS) {
      const o = this.ownOf(w, kind);
      const over = o && kind === "gemini" ? this.spent.get(spentKey(o.key, o.model)) : undefined;
      if (o) own[kind] = { kind, model: o.model, models: o.models.map(({ id, name }) => ({ id, name })), ...(o.baseUrl ? { baseUrl: o.baseUrl } : {}), ...(o.unchecked ? { unchecked: true } : {}), ...(over !== undefined && over > Date.now() ? { over: new Date(over).toISOString() } : {}), kept: o.kept };
    }
    const chosen = choice.startsWith("server:") ? choice.slice(7) : undefined;
    const gone = chosen !== undefined && !server.some((m) => m.id === chosen) ? (this.model(chosen)?.name ?? this.data.choices[p]?.name ?? "the AI you used") : undefined;
    const offered = w.browser || w.newBrowser ? this.o.connect?.mine(w.person) : undefined, connect = w.browser ? offered : undefined, why = connect && isConnect(choice) ? this.o.connect!.why(w.person, wantedOf(choice)) : undefined;
    return { choice, server, ...(connect ? { connect: { ...connect, ...(why ? { why } : {}) } } : offered ? { connectNew: true as const, ...(offered.has ? { connectNewHas: true as const } : {}) } : {}), ...(gone !== undefined ? { gone } : {}), own, ...(anthropicUrl() === "https://api.anthropic.com" ? {} : { anthropicAt: safeHost(anthropicUrl()) ?? "another address" }), ...(geminiUrl().startsWith("https://generativelanguage.googleapis.com/") ? {} : { geminiAt: safeHost(geminiUrl()) ?? "another address" }), computer: w.level === "owner", ...(this.o.host ? { hosted: true as const } : {}), ...(w.device && !w.device.startsWith("app-") && this.o.people() ? { programs: true as const } : {}), ready: !!this.route(w.id) };
  }

  // ---- The methods ----

  /** `ai.mine` for `chat.status`, which answers a window that has none too. */
  mineOf(c: Caller): AiMine | undefined {
    return this.window(c.id) && this.mine(this.person(c));
  }
  private person(c: Caller): AiWindow {
    if (c.actor.kind !== "human") throw new Error("Which AI somebody uses, its keys and its limits are for a person to decide, in the chat or in Settings");
    const w = this.window(c.id);
    if (!w) throw new Error("You're signed out of this Qixi. Ask the server admin for a new link");
    // Before an owner reads or changes what somebody has: it is that person's, not an earlier one's of the name.
    if (w.level === "owner") this.tidyPeople();
    return w;
  }

  private async list(t: AiTarget, id: string): Promise<Checked> {
    const l = await offered(t);
    this.lists.set(id, l.models);
    if (this.lists.size > MAX_MODELS) this.lists.delete(this.lists.keys().next().value!);
    return l;
  }

  handlers(): { [M in keyof AiMethods]: (p: AiMethods[M]["params"], c: Caller) => AiMethods[M]["result"] | Promise<AiMethods[M]["result"]> } {
    const plain = (l: Offered[]) => l.map(({ id, name }) => ({ id, name }));
    const needModel = (id: unknown): Model => {
      const m = this.model(String(id));
      if (!m) throw new Error("That AI isn't in the list any more");
      return m;
    };
    const named = (raw: unknown, what: string) => {
      const name = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
      if (!name || name.length > 60 || /\p{C}/u.test(name)) throw new Error(`Give ${what} a name of at most 60 letters`);
      return name;
    };
    const limits = (raw: unknown): AiLimits => {
      const r = Limits.safeParse(raw);
      if (!r.success) throw new Error("A limit is a number, or empty for none");
      return Object.fromEntries(Object.entries(r.data).filter(([, v]) => v !== undefined)) as AiLimits;
    };
    const mended = () => {
      if (this.broken) throw new Error(this.broken);
    };
    return {
      "ai.state": (_p, c) => {
        this.person(c);
        return this.state();
      },
      "ai.offered": async ({ key, baseUrl }, c) => {
        this.person(c);
        if (key !== undefined) {
          const k = this.data.keys.find((x) => x.id === key);
          if (!k) throw new Error("That key isn't saved any more");
          return { models: plain((await this.list(this.targetOf({ where: k.where, key: k.id, ...(k.baseUrl ? { baseUrl: k.baseUrl } : {}) }), k.id)).models) };
        }
        const url = cleanBaseUrl(baseUrl, { v1: true });
        const l = await this.list({ where: "local", baseUrl: url, fetch: plainFetch }, url);
        if (l.baseUrl !== url) this.lists.set(l.baseUrl, l.models);
        return { models: plain(l.models), ...(l.baseUrl !== url ? { baseUrl: l.baseUrl } : {}) };
      },
      "ai.key.save": async ({ name, where, key: raw, baseUrl, replace }, c) => {
        this.person(c);
        mended();
        const old = replace === undefined ? undefined : this.data.keys.find((k) => k.id === replace);
        if (replace !== undefined && !old) throw new Error("That key isn't saved any more");
        const at = old?.where ?? where;
        if (at !== "anthropic" && at !== "compat") throw new Error("A key is for Anthropic's API or an OpenAI-compatible service");
        const label = old?.name ?? named(name, "the key"), key = keyText(raw);
        if (!old && this.data.keys.length >= MAX_KEYS) throw new Error(`There are ${MAX_KEYS} keys already: remove one first`);
        if (!old && this.data.keys.some((k) => k.name === label)) throw new Error(`There is a key called ${label} already`);
        const url = at === "compat" ? (old?.baseUrl ?? cleanBaseUrl(baseUrl)) : undefined;
        // A key goes over the internet only encrypted.
        if (url && url.startsWith("http:") && !homeHost(new URL(url).hostname)) throw new Error("This address has to start with https://, or the key could be read on its way");
        const id = old?.id ?? randomUUID();
        const { models, baseUrl: there, checked } = await this.list({ where: at, baseUrl: url ?? anthropicUrl(), key, fetch: plainFetch }, id);
        this.keys.set(id, { key }, this.at());
        const entry = { id, name: label, where: at, ...(url ? { baseUrl: there } : {}), works: true, since: this.at(), ...(checked ? {} : { unchecked: true }) };
        this.data.keys = old ? this.data.keys.map((k) => (k.id === id ? entry : k)) : [...this.data.keys, entry];
        for (const m of this.data.models)
          if (m.key === id) {
            delete m.problem;
            if (url) m.baseUrl = there;
          }
        this.save();
        return { id, models: plain(models), state: this.state() };
      },
      "ai.key.remove": ({ id }, c) => {
        this.person(c);
        const used = this.data.models.filter((m) => m.key === id).map((m) => m.name);
        if (used.length) throw new Error(`${used.join(", ")} ${used.length > 1 ? "use" : "uses"} this key: remove ${used.length > 1 ? "them" : "it"} or give another key first`);
        this.keys.remove(String(id));
        this.data.keys = this.data.keys.filter((k) => k.id !== id);
        this.save();
        return this.state();
      },
      "ai.model.save": async ({ id, name, where, model, key, baseUrl, price }, c) => {
        const w = this.person(c);
        mended();
        const old = id === undefined ? undefined : needModel(id);
        const label = named(name, "the AI");
        if (this.data.models.some((m) => m !== old && m.name.toLowerCase() === label.toLowerCase())) throw new Error(`There is an AI called ${label} already: people couldn't tell them apart`);
        if (!old && this.data.models.length >= MAX_MODELS) throw new Error(`There are ${MAX_MODELS} AIs already: remove one first`);
        const what = typeof model === "string" ? model.trim() : "";
        if (!what || what.length > 200 || /\s/.test(what)) throw new Error("Pick the model");
        let k: File["keys"][number] | undefined, url: string | undefined;
        if (where === "local") url = cleanBaseUrl(baseUrl, { v1: true });
        else {
          k = this.data.keys.find((x) => x.id === key && x.where === where);
          if (!k) throw new Error("Pick a saved key for it, or add one");
          url = k.baseUrl;
        }
        let paid: AiPrice | undefined;
        if (price !== undefined) {
          const r = Price.safeParse(price);
          if (!r.success) throw new Error("A price is a number in dollars for a million tokens; both, or none");
          paid = r.data as AiPrice;
        }
        const listed = this.lists.get(k?.id ?? url ?? "")?.find((x) => x.id === what);
        const effort = listed ? !!listed.effort : old?.model === what && !!old.effort;
        // Limits are numbers of a unit: with another unit they would mean something else.
        // One that was free here and is paid now was given without the question about limits: it is asked then too.
        const nowPaid = !!old && old.where === "local" && where !== "local" && old.everyone === undefined && !Object.keys(old.limits).length;
        const keep = old && !nowPaid && unitOf(old) === (paid ? "$" : "tokens");
        const m: Model = {
          id: old?.id ?? randomUUID().slice(0, 8), name: label, where, model: what, ...(k ? { key: k.id } : {}), ...(url ? { baseUrl: url } : {}), ...(paid ? { price: paid } : {}),
          limits: keep ? old.limits : {}, ...(keep && old.everyone !== undefined ? { everyone: old.everyone } : {}), ...(keep && old.unlimited ? { unlimited: true } : {}), ...(effort ? { effort } : {}), by: old?.by ?? w.person,
        };
        // Without its limits it is nobody's until the owner says again: the "without a limit?" question comes then.
        if (old && !keep)
          for (const p of Object.values(this.data.people)) {
            p.may = p.may.filter((x) => x !== old.id);
            delete p.own[old.id];
          }
        this.data.models = old ? this.data.models.map((x) => (x === old ? m : x)) : [...this.data.models, m];
        this.save();
        return this.state();
      },
      "ai.model.remove": ({ id }, c) => {
        this.person(c);
        mended();
        const m = needModel(id);
        this.data.models = this.data.models.filter((x) => x !== m);
        for (const p of Object.values(this.data.people)) {
          p.may = p.may.filter((x) => x !== m.id);
          if (p.waiting) p.waiting = p.waiting.filter((x) => x !== m.id);
          delete p.own[m.id];
        }
        if (!this.use.broken) this.use.forget(m.id);
        this.save();
        return this.state();
      },
      "ai.model.limits": ({ id, limits: l, everyone, sure }, c) => {
        this.person(c);
        mended();
        const m = needModel(id), next = limits(l), all = everyone ?? undefined;
        if (all !== undefined && (typeof all !== "number" || !(all >= 0) || !Number.isFinite(all))) throw new Error("A limit is a number, or empty for none");
        const none = !Object.keys(next).length && all === undefined;
        if (none && m.where !== "local" && !m.unlimited) {
          const open = (this.o.people() ?? []).filter((p) => p.level !== "owner" && this.data.people[personKey(p.name)]?.may.includes(m.id) && !Object.keys(this.data.people[personKey(p.name)]!.own[m.id] ?? {}).length).map((p) => p.name);
          if (open.length && sure !== true) return { ask: `Then ${m.name} has no limit, and ${open.join(", ")} could use as much of it as they like, on your key. Let them?`, state: this.state() };
          if (open.length) m.unlimited = true;
        }
        m.limits = next;
        if (all === undefined) delete m.everyone;
        else m.everyone = all;
        if (!none) delete m.unlimited;
        this.save();
        return { state: this.state() };
      },
      "ai.person": ({ person, model, may, limits: l, sure }, c) => {
        this.person(c);
        mended();
        const m = needModel(model);
        const known = this.o.people()?.find((p) => personKey(p.name) === personKey(String(person)));
        if (!known) throw new Error(`Nobody called ${person} is here`);
        const x = (this.data.people[personKey(known.name)] ??= { may: [], own: {} });
        const mayNow = x.may.includes(m.id), had = x.own[m.id];
        if (l === null) delete x.own[m.id];
        else if (l !== undefined) {
          const own = limits(l);
          if (Object.keys(own).length) x.own[m.id] = own;
          else delete x.own[m.id];
        }
        // Given to them, or their own last limit taken away: without any limit it is asked first.
        if (may === true ? !mayNow : mayNow && may === undefined && had && known.level !== "owner") {
          if (this.unlimited(known.name, m)) {
            if (sure !== true) {
              if (had) x.own[m.id] = had;
              // Kept, so that the question is still there after this window closes: until then they have nothing.
              if (!mayNow && !x.waiting?.includes(m.id)) (x.waiting ??= []).push(m.id);
              if (!mayNow) this.save();
              return { ask: this.askText(known.name, m, mayNow ? " then" : ""), state: this.state() };
            }
            m.unlimited = true;
          }
          if (!mayNow) x.may.push(m.id);
        } else if (may === false) x.may = x.may.filter((i) => i !== m.id);
        if (may !== undefined && x.waiting) {
          x.waiting = x.waiting.filter((i) => i !== m.id);
          if (!x.waiting.length) delete x.waiting;
        }
        this.save();
        return { state: this.state() };
      },
      "ai.more": ({ person, model }, c) => {
        this.person(c);
        const m = needModel(model), p = personKey(String(person));
        const u = this.use.of(p, m, this.limitsOf(String(person), m));
        if (u.full?.span === "everyone") throw new Error(`${m.name} is used up for this month by everyone together: raise "everyone a month" to go on`);
        if (!u.full) throw new Error(`${person} hasn't reached a limit of ${m.name}`);
        this.use.more(p, m, this.limitsOf(String(person), m));
        if (this.use.of(p, m, this.limitsOf(String(person), m)).full) throw new Error(`More for today is as much again as the limit, and ${person}'s limit of ${m.name} is 0: change the limit itself`);
        this.o.changed(String(person));
        return this.state();
      },
      "ai.ask": ({ model }, c) => {
        const w = this.person(c), m = needModel(model);
        if (!this.may(w, m.id)) throw new Error("That AI isn't open to you");
        if (w.level === "owner" || !isFull(this.use.of(personKey(w.person), m, this.limitsOf(w.person, m)))) throw new Error(`You haven't reached a limit of ${m.name}`);
        this.asked.add(`${personKey(w.person)}|${m.id}`);
        this.o.changed(w.person);
        return this.mine(w);
      },
      "ai.off": ({ off }, c) => {
        this.person(c);
        mended();
        this.data.off = off === true;
        this.save();
        return this.state();
      },

      "ai.mine": (_p, c) => this.mine(this.person(c)),
      "ai.choose": ({ choice }, c) => {
        const w = this.person(c), ch = String(choice);
        mended();
        const m = ch.startsWith("server:") ? this.model(ch.slice(7)) : undefined;
        const ok = (isConnect(ch) && !!w.browser && !!this.o.connect?.offers(w.person, wantedOf(ch))) || ch === "none" || ch === "program" || OWN_KINDS.some((k) => ch === `own:${k}`) || (ch === "computer" && w.level === "owner") || (!!m && this.may(w, m.id));
        if (!ok) throw new Error("That AI isn't open to you");
        if (ch !== "own:gemini") this.checking.delete(personKey(w.person));
        this.data.choices[personKey(w.person)] = { choice: ch, ...(m ? { name: m.name } : {}) };
        this.save(w.person);
        return this.mine(w);
      },
      "ai.own.set": async ({ kind, key: raw, baseUrl, model, keep }, c) => {
        const w = this.person(c);
        mended();
        if (!OWN_KINDS.includes(kind)) throw new Error("Your own AI is an Anthropic key or an OpenAI-compatible service");
        const before = this.ownOf(w, kind);
        if (kind === "gemini") return this.setGemini(w, c, { raw, model, keep });
        const url = kind === "compat" ? cleanBaseUrl(baseUrl ?? before?.baseUrl) : undefined;
        // A key that is here already never goes to another address than the one it was entered for.
        const key = raw !== undefined && String(raw).trim() ? keyText(raw) : kind === "compat" && url !== before?.baseUrl ? "" : before?.key;
        if (key === undefined || (kind === "anthropic" && !key)) throw new Error("Paste your key first");
        const known = key === before?.key && url === before?.baseUrl ? before : undefined;
        const { models, baseUrl: there, checked } = known ? { models: known.models, baseUrl: url, checked: !known.unchecked } : await inTurn(`own|${personKey(w.person)}`, () => offered(this.ownTarget(kind, key, url)), "Your key is still being checked: wait for that");
        const wanted = typeof model === "string" ? model.trim() : "";
        if (wanted.length > 200) throw new Error("That isn't a model's name");
        // Nothing typed and nothing to pick from: the form asks for the model's name.
        const chosen = wanted || (before && models.some((m) => m.id === before.model) ? before.model : (models[0]?.id ?? ""));
        if (!chosen) throw new Error("This service doesn't say which models it has: type the model's name");
        const own: Own = { model: chosen, models: models as Own["models"], ...(url ? { baseUrl: there } : {}), ...(checked ? {} : { unchecked: true }) };
        // Signed out while the service was asked: nothing is kept for nobody.
        if (!this.window(c.id)) throw new Error("You're signed out of this Qixi. Ask the server admin for a new link");
        return this.keepOwn(w, kind, own, key, keep, before);
      },
      "ai.own.remove": ({ kind }, c) => {
        const w = this.person(c);
        mended();
        if (!OWN_KINDS.includes(kind)) throw new Error("There is no such key");
        if (kind === "gemini") this.checking.delete(personKey(w.person));
        // On every device of theirs: "remove" means it is nowhere here any more.
        for (const [place, own] of this.held) if (place === this.place(w) || this.placeOf(place) === personKey(w.person)) delete own[kind];
        this.forgetKept(personKey(w.person), kind);
        this.save(w.person);
        return this.mine(w);
      },
    };
  }

  /** A person's own AI from now on, as it was checked. */
  private keepOwn(w: AiWindow, kind: AiOwnKind, own: Own, key: string, keep: boolean | undefined, before: { key: string; kept: boolean } | undefined): AiMine {
    const p = personKey(w.person), place = this.place(w), kept = keep ?? before?.kept ?? false;
    const mine = this.held.get(place) ?? {};
    if (kind !== "gemini") this.checking.delete(p);
    if (kept) {
      this.ownKeys.set(`${p}|${kind}`, { key }, this.at());
      if (kind === "gemini") this.data.gemini[p] = own;
      else (this.data.kept[p] ??= {})[kind] = own;
      delete mine[kind];
    } else {
      this.forgetKept(p, kind);
      mine[kind] = { ...own, key };
    }
    this.held.set(place, mine);
    const stamp = `${place}|${kind}`;
    if (key !== before?.key) this.stamps.set(stamp, (this.stamps.get(stamp) ?? 0) + 1);
    // Another model of a key that was here already changes nothing about who answers in their chat (Q0450).
    if (key !== before?.key) this.data.choices[p] = { choice: `own:${kind}` };
    this.save(w.person);
    return this.mine(w);
  }

  /** "Gemini, free with your Google account" (Q0210): one key, tried at once; Qixi picks the model. */
  private async setGemini(w: AiWindow, c: Caller, p: { raw: unknown; model: unknown; keep: boolean | undefined }): Promise<AiMine> {
    const before = this.ownOf(w, "gemini"), entered = p.raw !== undefined && String(p.raw).trim() !== "";
    if (!entered) {
      // Another model, or kept from now on or not: the same key.
      if (!before) throw new Error("Paste your key first");
      const model = p.model === undefined ? before.model : before.models.find((m) => m.id === p.model)?.id;
      if (!model) throw new Error("Pick a model from the list");
      return this.keepOwn(w, "gemini", { model, models: before.models, ...(before.unchecked ? { unchecked: true } : {}) }, before.key, p.keep, before);
    }
    if (/^\s*https?:/i.test(String(p.raw))) throw new Error("That is an address, not the key. On Google's page, use the copy button beside the key");
    const key = keyText(p.raw), person = personKey(w.person), mine = Symbol();
    this.checking.set(person, mine);
    const stop = () => this.checking.get(person) !== mine;
    try {
      const r = await inTurn(`own|${person}`, async () => {
        if (stop()) throw new Error(NOT_KEPT);
        return checkGemini(this.ownTarget("gemini", key, undefined), { stop });
      }, "Your key is still being checked: wait for that");
      // Removed, or another AI chosen, while Google was asked: that was later, so it holds.
      if (stop()) throw new Error(NOT_KEPT);
      // A phone's page may have slept meanwhile: the key is kept for whoever is still signed in there, and for nobody else.
      if (!this.window(c.id) && (w.device ? this.placeOf(w.device) !== person : !!this.o.people())) throw new Error("You're signed out of this Qixi. Ask the server admin for a new link");
      return this.keepOwn(w, "gemini", { model: r.model, models: r.models, ...(r.unchecked ? { unchecked: true } : {}) }, key, p.keep, before);
    } finally {
      if (!stop()) this.checking.delete(person);
    }
  }

  /** Whose device a held key's place is (the session tells). */
  placeOf: (device: string) => string | undefined = () => undefined;

  private forgetKept(p: string, kind: AiOwnKind): void {
    if (this.ownKeys.has(`${p}|${kind}`)) this.ownKeys.remove(`${p}|${kind}`);
    if (kind === "gemini") delete this.data.gemini[p];
    else if (this.data.kept[p]) delete this.data.kept[p]![kind];
  }
}

const isConnect = (c: string): boolean => c === "connect" || Object.keys(CONNECT_AIS).some((ai) => c === `connect:${ai}`);
const wantedOf = (c: string): ConnectAi | undefined => (c === "connect" ? undefined : (c.slice("connect:".length) as ConnectAi));

/** `name`: in messages. `label`: in the history of changes. */
const OWN_NAMES: Record<AiOwnKind, { name: string; label: string }> = {
  anthropic: { name: "your own Anthropic key", label: "Anthropic" },
  compat: { name: "your own model", label: "OpenAI-compatible" },
  gemini: { name: "Gemini", label: "Google Gemini" },
};

const config = (claude: boolean, model: string): ChatConfig => ({ provider: claude ? "anthropic" : "openai-compatible", model });

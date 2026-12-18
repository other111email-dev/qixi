/**
 * Part search on the host (D0092, D0101). Runs the distributor adapters the
 * person has keys for, merges what they find, and falls back to what's on
 * this computer: the dated cache of parts looked at or used, the open design,
 * the symbol libraries. Rate-limited under each distributor's limits; the
 * same search within ten minutes is answered from memory. Only the search
 * text is sent out; keys stay in PartKeyStore.
 */
import { readFileSync, renameSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  cacheRemember, cacheSearch, emptyCache, filterForPart, loadCache, type PartTarget, targetLabel, mergeResults, normMpn, ONLINE_PROVIDERS, PART_SEARCH_SCHEMA_VERSION,
  type OnlineProviderId, type PartCache, type PartProviderInfo, type PartResult, type PartSearchResponse, type ProviderOutcome,
} from "@zhinu/core";
import { type Credentials, PartKeyStore, scrub, type SecretBox } from "./keys.ts";
import { JlcPartsList } from "./jlc-list.ts";
import { ADAPTERS, type AdapterContext, DEFAULT_ENDPOINTS, type Endpoints, ProviderError } from "./providers.ts";

export const CACHE_FILE = "part-cache.json";
/** The same search again within this long is answered from memory (saves the distributors' daily limits). */
const QUERY_MEMORY_MS = 10 * 60_000;
const RECENT_MAX = 1000;

export interface PartSearchOptions {
  configDir?: string;
  /** OS keychain encryption (desktop app). */
  secretBox?: SecretBox;
  /** Base URLs (tests point these at local mock servers). Default: the real APIs; also $ZHINU_PART_ENDPOINTS (JSON). */
  endpoints?: Partial<Endpoints>;
  fetch?: typeof fetch;
  now?: () => string;
}

/** Parts already on this computer, matched to a query: the open design's and the libraries'. With a target, enough library symbols to still find some of its kind. */
export type LocalParts = (query: string, target?: PartTarget) => PartResult[];

function envEndpoints(): Partial<Endpoints> {
  try {
    return process.env.ZHINU_PART_ENDPOINTS ? (JSON.parse(process.env.ZHINU_PART_ENDPOINTS) as Partial<Endpoints>) : {};
  } catch {
    return {};
  }
}

export class PartSearchHost {
  readonly keys: PartKeyStore;
  /** The JLC parts list the person imported (basic / extended, JLC stock; D0179). */
  readonly jlc: JlcPartsList;
  private cacheFile: string;
  private cache: PartCache;
  private ctx: AdapterContext;
  private now: () => string;
  /** Results of recent searches, by key, so a row can be looked at or used without searching again. */
  private recent = new Map<string, PartResult>();
  private memory = new Map<string, { at: number; results: PartResult[] }>();
  private calls = new Map<OnlineProviderId, { minute: number[]; day: string; dayCount: number; blockedUntil?: number }>();

  constructor(opts: PartSearchOptions = {}) {
    const dir = opts.configDir ?? process.env.ZHINU_CONFIG_DIR ?? join(homedir(), ".config", "zhinu");
    this.keys = new PartKeyStore(dir, opts.secretBox);
    this.jlc = new JlcPartsList(dir);
    this.cacheFile = join(dir, CACHE_FILE);
    try {
      this.cache = loadCache(JSON.parse(readFileSync(this.cacheFile, "utf8")));
    } catch {
      this.cache = emptyCache();
    }
    this.now = opts.now ?? (() => new Date().toISOString());
    this.ctx = { endpoints: { ...DEFAULT_ENDPOINTS, ...envEndpoints(), ...opts.endpoints }, fetch: opts.fetch ?? fetch, now: this.now, tokens: new Map() };
  }

  providers(): PartProviderInfo[] {
    return ONLINE_PROVIDERS.map((id) => ({ ...ADAPTERS[id].info, configured: this.keys.has(id), storage: this.keys.storage, ...this.keys.info(id) }));
  }

  private check(id: string): OnlineProviderId {
    if (!(ONLINE_PROVIDERS as readonly string[]).includes(id)) throw new Error(`No distributor "${id}" (there are ${ONLINE_PROVIDERS.join(", ")})`);
    return id as OnlineProviderId;
  }

  private clean(id: OnlineProviderId, raw: Credentials): Credentials {
    const out: Credentials = {};
    for (const f of ADAPTERS[id].info.fields) {
      const v = String(raw?.[f.key] ?? "").trim();
      if (!v && !f.optional) throw new Error(`${ADAPTERS[id].info.label}: ${f.label} is missing`);
      if (v.length > 500) throw new Error(`${f.label} is too long`);
      if (v) out[f.key] = v;
    }
    return out;
  }

  /** Try a key with a tiny search (one result). */
  async testKey(idRaw: string, raw?: Credentials): Promise<{ ok: boolean; message: string }> {
    const id = this.check(idRaw);
    const creds = raw ? this.clean(id, raw) : this.keys.get(id);
    const label = ADAPTERS[id].info.label;
    if (!creds) return { ok: false, message: `${label} has no key yet` };
    try {
      this.take(id);
      const r = await ADAPTERS[id].search("LM358", creds, 1, this.ctx);
      if (!raw) this.keys.setError(id, undefined);
      return { ok: true, message: `${label} works${r.length ? "" : " (it found nothing for a test search, though)"}` };
    } catch (e) {
      const message = scrub((e as Error).message, creds);
      if (!raw) this.keys.setError(id, message);
      return { ok: false, message };
    }
  }

  /** Add or replace a key; it's tested first so a typo is caught now, not at the next search. */
  async setKey(idRaw: string, raw: Credentials): Promise<PartProviderInfo> {
    const id = this.check(idRaw);
    const creds = this.clean(id, raw);
    const t = await this.testKey(id, creds);
    if (!t.ok) throw new Error(t.message);
    this.keys.set(id, creds, this.now());
    this.memory.clear();
    return this.providers().find((p) => p.id === id)!;
  }

  removeKey(idRaw: string): PartProviderInfo {
    const id = this.check(idRaw);
    this.keys.remove(id);
    for (const k of [...this.ctx.tokens.keys()]) if (k.startsWith(`${id}|`)) this.ctx.tokens.delete(k);
    this.memory.clear();
    return this.providers().find((p) => p.id === id)!;
  }

  /** Count a call against our own limits, or refuse with when to try again. */
  private take(id: OnlineProviderId) {
    const a = ADAPTERS[id];
    const nowMs = Date.parse(this.now());
    const day = this.now().slice(0, 10);
    const c = this.calls.get(id) ?? { minute: [], day, dayCount: 0 };
    if (c.day !== day) (c.day = day), (c.dayCount = 0);
    c.minute = c.minute.filter((t) => nowMs - t < 60_000);
    if (c.blockedUntil && c.blockedUntil > nowMs) throw new ProviderError(`${a.info.label} asked us to wait: try again after ${new Date(c.blockedUntil).toISOString().slice(11, 16)} UTC`);
    if (c.minute.length >= a.limits.perMinute) throw new ProviderError(`${a.info.label}: too many searches this minute; try again shortly`);
    if (c.dayCount >= a.limits.perDay) throw new ProviderError(`${a.info.label}: today's ${a.limits.perDay} searches are used up (resets at midnight UTC)`);
    c.minute.push(nowMs);
    c.dayCount++;
    this.calls.set(id, c);
  }

  private blocked(id: OnlineProviderId, seconds: number) {
    const c = this.calls.get(id);
    if (c) c.blockedUntil = Date.parse(this.now()) + seconds * 1000;
  }

  private async one(id: OnlineProviderId, query: string, limit: number): Promise<{ outcome: ProviderOutcome; results: PartResult[] }> {
    const a = ADAPTERS[id];
    const creds = this.keys.get(id);
    if (!creds) return { outcome: { id, ok: false, count: 0, message: "no key" }, results: [] };
    const n = Math.min(limit, a.maxResults);
    const memKey = `${id}|${n}|${query.trim().toLowerCase().replace(/\s+/g, " ")}`;
    const mem = this.memory.get(memKey);
    if (mem && Date.parse(this.now()) - mem.at < QUERY_MEMORY_MS) return { outcome: { id, ok: true, count: mem.results.length, message: "from the last few minutes" }, results: mem.results };
    try {
      this.take(id);
      const results = await a.search(query, creds, n, this.ctx);
      this.memory.set(memKey, { at: Date.parse(this.now()), results });
      if (this.keys.info(id).lastError) this.keys.setError(id, undefined);
      return { outcome: { id, ok: true, count: results.length }, results };
    } catch (e) {
      const pe = e as ProviderError;
      if (pe.retryAfter) this.blocked(id, pe.retryAfter);
      const message = scrub(pe.message, creds);
      if (pe.badKey) this.keys.setError(id, message);
      return { outcome: { id, ok: false, count: 0, message: pe.badKey ? `${message} (check the key in Keys)` : message }, results: [] };
    }
  }

  /** Search: distributors with keys (unless `offline`), then the cache, the open design and the libraries. */
  async search(queryRaw: string, opts: { qty?: number; limit?: number; offline?: boolean; part?: PartTarget } = {}, local: LocalParts = () => []): Promise<PartSearchResponse> {
    const query = String(queryRaw ?? "").trim().slice(0, 200);
    if (!query) throw new Error("What part are you looking for?");
    const qty = Math.max(1, Math.min(1_000_000, Math.floor(opts.qty ?? 1)));
    const limit = Math.max(1, Math.min(50, Math.floor(opts.limit ?? 25)));
    const configured = ONLINE_PROVIDERS.filter((id) => this.keys.has(id));
    const online = opts.offline ? [] : await Promise.all(configured.map((id) => this.one(id, query, limit)));
    const answered = online.filter((o) => o.outcome.ok);
    // A cached copy of a part a distributor just answered for is out of date: leave it out.
    const fresh = new Set(online.flatMap((o) => o.results.map((r) => normMpn(r.mpn))));
    const cached = cacheSearch(this.cache, query, limit).filter((r) => !fresh.has(normMpn(r.mpn)));
    const mine = local(query, opts.part);
    const fromJlc = this.jlc.search(query, limit);
    // Online results first; the JLC list, cache, design and libraries add what they know (and fill in when offline).
    const merged = mergeResults([...online.map((o) => o.results), fromJlc, cached, mine]);
    // For a part in the design: only results of its kind and pin count (D0206 rule 9, D0209); the rest say why they're left out.
    const fit = opts.part ? filterForPart(merged, opts.part) : { results: merged, hidden: [] };
    const results = fit.results.slice(0, Math.max(limit, 50));
    const hidden = fit.hidden.slice(0, 50);
    const left = new Set(fit.hidden.map((h) => h.result.key));
    this.jlc.annotate(results);
    this.jlc.annotate(hidden.map((h) => h.result));
    for (const r of [...results, ...hidden.map((h) => h.result)]) {
      this.recent.delete(r.key);
      this.recent.set(r.key, r);
    }
    while (this.recent.size > RECENT_MAX) this.recent.delete(this.recent.keys().next().value!);
    const providers: ProviderOutcome[] = [
      ...online.map((o) => o.outcome),
      ...(this.jlc.status().imported ? [{ id: "jlc" as const, ok: true, count: fromJlc.length }] : []),
      { id: "cache", ok: true, count: cached.length },
      // Counted as shown: what was left out for not fitting the part isn't counted (D0209).
      { id: "design", ok: true, count: mine.filter((r) => r.sources.includes("design") && !left.has(r.key)).length },
      { id: "library", ok: true, count: mine.filter((r) => r.sources.includes("library") && !left.has(r.key)).length },
    ];
    const offline = answered.length === 0;
    let message: string | undefined;
    const here = `showing parts from ${this.jlc.status().imported ? "your JLC parts list, " : ""}your cache, this design and your libraries`;
    if (opts.offline) message = `Searched only this computer: ${here}.`;
    else if (!configured.length) message = `No distributor keys set up, so ${here}. Add your own Digi-Key, Mouser, Octopart or LCSC key (Keys) for stock and prices.`;
    else if (offline) message = `${online.map((o) => o.outcome.message).filter(Boolean).join("; ")}. Meanwhile ${here}.`;
    else {
      const failed = online.filter((o) => !o.outcome.ok);
      if (failed.length) message = failed.map((o) => `${ADAPTERS[o.outcome.id as OnlineProviderId].info.label}: ${o.outcome.message}`).join("; ");
    }
    const t = opts.part;
    const target = t ? { for: { ref: t.ref, ...(t.kind ? { kind: t.kind } : {}), ...(t.pins ? { pins: t.pins } : {}), label: targetLabel(t) }, hidden } : {};
    return { schemaVersion: PART_SEARCH_SCHEMA_VERSION, query, qty, results, providers, offline, ...(message ? { message } : {}), at: this.now(), ...target };
  }

  /** Parts in the dated cache with this MPN (masks read it, D0389: data already on this computer, never fetched for them). */
  cached(mpn: string): PartResult[] {
    const n = normMpn(mpn);
    return Object.values(this.cache.entries).filter((e) => normMpn(e.result.mpn) === n).map((e) => e.result);
  }

  /** How many parts the cache holds. */
  cacheSize(): number {
    return Object.keys(this.cache.entries).length;
  }

  /** A part from a recent search or the cache. */
  get(key: string): PartResult | null {
    return this.recent.get(key) ?? this.cache.entries[key]?.result ?? null;
  }

  /** Keep a part in the cache (looked at or used): only those, never whole search results. */
  remember(key: string, used = false): void {
    const r = this.get(key);
    if (!r) throw new Error("That part isn't in a recent search any more: search again");
    this.cache = cacheRemember(this.cache, r, this.now(), used);
    mkdirSync(dirname(this.cacheFile), { recursive: true });
    const tmp = `${this.cacheFile}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.cache) + "\n");
    renameSync(tmp, this.cacheFile);
  }
}

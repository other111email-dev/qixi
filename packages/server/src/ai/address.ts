/**
 * Requests to an address somebody other than the owner typed (Q0080): the server sends them, so without a
 * check they would reach what only the server can, itself and its home network. Only https, only public addresses, and
 * the address that was checked is the one connected to (`lookup` hands the socket nothing else), so a name that
 * changes its answer in between gets nowhere. Redirects aren't followed.
 *
 * Left open, and said in docs/server.md: another machine that shares the home's public address from outside.
 */
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { lookup as dnsLookupNow } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { networkInterfaces } from "node:os";
import { promisify } from "node:util";
import { brotliDecompress, gunzip, inflate } from "node:zlib";

/** The largest answer read, whoever sends it: far over any answer in words or list of models. A choice. */
export const ANSWER_MAX = 4 * 1024 * 1024;

/** Not reachable from the internet, by the IANA registries of special addresses. */
const special = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]] as const) special.addSubnet(net, bits, "ipv4");
/** IPv6: only what is given out for the internet (2000::/3), less the parts of it that carry an IPv4 address or are for examples. */
const internet = new BlockList();
internet.addSubnet("2000::", 3, "ipv6");
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) special.addSubnet(net, bits, "ipv6");

/** An address that belongs to the internet, whoever has it: a neighbour of this computer's too. */
export function internetIp(ip: string): boolean {
  const v = isIP(ip);
  return !!v && !ip.includes("%") && !special.check(ip, v === 4 ? "ipv4" : "ipv6") && (v === 4 || internet.check(ip, "ipv6"));
}
/** An address on the internet, and not on a network this computer is in. */
export function publicIp(ip: string): boolean {
  if (!internetIp(ip)) return false;
  const kind = isIP(ip) === 4 ? "ipv4" : "ipv6";
  // A computer with public addresses of its own (IPv6 at home): its neighbours have them too.
  const near = new BlockList();
  for (const a of Object.values(networkInterfaces()).flat()) {
    const [net, bits] = (a?.cidr ?? "").split("/");
    if (!net || !bits) continue;
    // A server's single public address says /32 or /128: the usual home network's /64 is blocked around an IPv6 one.
    near.addSubnet(net, a!.family === "IPv6" ? Math.min(64, Number(bits)) : Number(bits), a!.family === "IPv6" ? "ipv6" : "ipv4");
  }
  return !near.check(ip, kind);
}

/** A host on this computer or its own network, where a key may go unencrypted: an address, or a name without a domain. */
export const homeHost = (host: string): boolean => {
  const h = host.replace(/^\[|\]$/g, "");
  return isIP(h) ? !publicIp(h) : /^[\w-]+(\.local)?$/.test(h);
};

const REFUSED = "That address can't be used here: only a service on the internet, over https. The server admin can allow another one";

export interface AddressRules {
  /** Origins the owner lists (QIXI_OWN_AI_ADDRESSES), http and home addresses included. */
  allowed: string[];
  /** This server's own public name: what it resolves to is the home's address from outside. */
  own?: string | undefined;
}

/** The origins in a setting (QIXI_OWN_AI_ADDRESSES, QIXI_PUSH_ADDRESSES), separated by commas or spaces. What isn't an address is left out, and said. */
export function allowedAddresses(env: string | undefined, name = "QIXI_OWN_AI_ADDRESSES"): string[] {
  return (env ?? "").split(/[\s,]+/).filter(Boolean).flatMap((a) => {
    try {
      const u = new URL(a);
      if (/^https?:$/.test(u.protocol)) return [u.origin];
    } catch {
      /* below */
    }
    console.error(`Qixi: ${name}: ${a} isn't an address (like http://192.168.1.20:11434)`);
    return [];
  });
}

/** A model address as it is kept: no key, query or fragment in it. Throws in words. */
export function cleanBaseUrl(raw: unknown, o: { v1?: boolean } = {}): string {
  let u: URL;
  try {
    u = new URL(String(raw).trim());
  } catch {
    throw new Error("That isn't an address: it starts with https://, or http:// at home");
  }
  if (!/^https?:$/.test(u.protocol)) throw new Error("An AI's address starts with https://, or http:// at home");
  if (u.href.length > 2000) throw new Error("That address is too long");
  if (u.username || u.password || u.search || u.hash) throw new Error("Leave out what comes after the address (a key goes in its own box)");
  const path = u.pathname.replace(/\/+$/, "");
  return `${u.origin}${path || (o.v1 ? "/v1" : "")}`;
}

/** A `fetch` for one person's own address. */
export const OWN_UNKNOWN = "Qixi can't look up its own address just now, so it can't tell whether that one is its own. Try again in a while; the server admin can also list the address, and then it is used without that check";

export function guardedFetch(rules: AddressRules): typeof fetch {
  return async (input, init) => {
    const url = new URL(String(input));
    const listed = rules.allowed.includes(url.origin);
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (!listed && (url.protocol !== "https:" || (isIP(host) && !publicIp(host)))) throw new Error(REFUSED);
    // Where this server is itself is looked up each time, and nothing is asked while that isn't known.
    const own = new Set(listed || !rules.own ? [] : (await dnsLookupNow(rules.own, { all: true }).catch((): LookupAddress[] => {
      throw new Error(OWN_UNKNOWN);
    })).map((a) => a.address));
    if (own.has(host)) throw new Error(REFUSED);
    const lookup: LookupFunction = (name, o, done) => {
      dnsLookup(name, { ...o, all: true }, (e, found) => {
        if (e) return done(e, "", 0);
        // One answer that isn't public refuses the name: which one the socket takes would be chance.
        if (!found.length || found.some((a) => !publicIp(a.address) || own.has(a.address))) return done(new Error(REFUSED), "", 0);
        if (o.all) return (done as unknown as (e: null, all: LookupAddress[]) => void)(null, found);
        done(null, found[0]!.address, found[0]!.family);
      });
    };
    return request(url, init, listed ? {} : { lookup });
  };
}

/**
 * The same without rules, for the addresses an owner enters. Not Node's own `fetch`: that gives up when the first line
 * of an answer takes over five minutes, and an answer that comes whole can take longer.
 */
export const plainFetch: typeof fetch = (input, init) => {
  try {
    return request(new URL(String(input)), init, {});
  } catch (e) {
    return Promise.reject(e as Error);
  }
};

const UNPACK = { gzip: promisify(gunzip), "x-gzip": promisify(gunzip), deflate: promisify(inflate), br: promisify(brotliDecompress) };

/** An answer some service packed although it was asked not to; the limit is on what comes out. */
async function unpacked(body: Buffer, how: string): Promise<Buffer> {
  if (!how || how === "identity" || !body.length) return body;
  const unpack = Object.hasOwn(UNPACK, how) ? UNPACK[how as keyof typeof UNPACK] : undefined;
  if (!unpack) throw new Error("The answer is packed in a way Qixi doesn't read");
  try {
    return await unpack(body, { maxOutputLength: ANSWER_MAX });
  } catch (e) {
    throw new Error((e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" ? "The answer is too long" : "The answer is packed, and damaged");
  }
}

/** One request, answered whole; no redirect is followed. An error says `sent` when the service had all of the question. */
function request(url: URL, init: RequestInit | undefined, how: { lookup?: LookupFunction }): Promise<Response> {
  return new Promise<Response>((resolve, no) => {
    let sent = false, whole = false;
    const reject = (e: Error) => no(Object.assign(e, { sent }));
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const req = (url.protocol === "https:" ? httpsRequest : httpRequest)(url, { method: init?.method ?? "GET", headers: { ...headers, "accept-encoding": "identity" }, agent: false, ...how, ...(init?.signal ? { signal: init.signal } : {}) }, (res) => {
      const parts: Buffer[] = [];
      let size = 0;
      res.on("data", (b: Buffer) => {
        size += b.length;
        if (size > ANSWER_MAX) req.destroy(new Error("The answer is too long"));
        else parts.push(b);
      });
      res.on("end", async () => {
        whole = true; // closing now is no fault
        // Any three digits get here, and Response throws for those it doesn't know, in an event nobody catches.
        const said = res.statusCode ?? 0, status = said >= 200 && said <= 599 ? said : 502;
        try {
          const body = await unpacked(Buffer.concat(parts), String(res.headers["content-encoding"] ?? "").trim().toLowerCase());
          resolve(new Response([204, 205, 304].includes(status) ? null : new Uint8Array(body), { status, headers: { "content-type": String(res.headers["content-type"] ?? ""), ...(res.headers["retry-after"] ? { "retry-after": String(res.headers["retry-after"]) } : {}) } }));
        } catch (e) {
          reject(e as Error);
        }
      });
      res.on("error", reject);
    });
    req.on("finish", () => (sent = true));
    req.setSocketKeepAlive(true, 30_000);
    // Switching to another protocol, or closing without a word: without these the promise would never end.
    req.on("upgrade", (_res, socket) => {
      socket.destroy();
      reject(new Error("That address doesn't answer like an AI service"));
    });
    req.on("close", () => whole || reject(new Error("The connection was closed before there was an answer")));
    req.on("error", (e) => reject(e.message === REFUSED ? new Error(REFUSED) : e));
    req.end(init?.body == null ? undefined : init.body instanceof Uint8Array ? init.body : String(init.body));
  });
}

export const isRefused = (e: unknown): boolean => (e as Error)?.message === REFUSED;

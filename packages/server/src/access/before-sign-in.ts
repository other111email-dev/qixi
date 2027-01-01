/**
 * How much one address may ask before it has signed in (Q0104). Everything on the internet reaches the gate, so what it
 * answers to strangers (the sign-in page, a link looked up, a refusal) is counted for each address.
 *
 * It keeps a flood cheap; it doesn't guard the links, which are 256 random bits and can't be guessed. So it is wide
 * enough for a whole office behind one address, and:
 *  - someone who is signed in is never counted or refused, whatever else comes from their address (the gate asks first);
 *  - a link that works is never counted or refused either: the gate looks it up first;
 *  - signing in has an allowance of its own: old tabs of the same office that ask again and again, or somebody loading
 *    the page over and over, don't use it up.
 *
 * All in memory, and no more than MAX_ADDRESSES of them.
 */
import type { IncomingMessage } from "node:http";
import { isIP } from "node:net";
import { fromLoopback } from "./local.ts";

/** All chosen, not measured needs: `burst` at once, then `perSecond`. A sign-in takes two calls: whose link it is, and yes. */
export const BEFORE_SIGN_IN = {
  signIn: { burst: 120, perSecond: 1 },
  other: { burst: 600, perSecond: 5 },
  /** Requests to join (Q0110): in a day fewer than the list holds (MAX_ASKS), so one address alone never fills it. */
  join: { burst: 10, perSecond: 1 / 3600 },
  /** Waiting pages that ask how it stands (Q0110, point 12), one every 15 seconds at most: enough for several people in one house, and signing in keeps its own. */
  waiting: { burst: 120, perSecond: 1 },
  /** What isn't a good setup code (Q0127): used, late or wrong. Against floods only: the code can't be guessed, and a good one never waits. */
  connect: { burst: 20, perSecond: 1 / 60 },
};
export type Kind = keyof typeof BEFORE_SIGN_IN;
/** Past this the ones not heard of for longest are forgotten: that lets them ask again, it never shuts anybody out. */
const MAX_ADDRESSES = 20_000;

/**
 * Whom a request is counted for. A proxy on this machine puts the address it was called from at the end of
 * X-Forwarded-For (Caddy, nginx, Tailscale), so only that last one is believed, and only from this machine: what comes
 * before it, or from anywhere else, is whatever the caller wrote. Undefined: a program here, or a proxy that doesn't say;
 * nobody is counted then, as everybody would be one.
 */
export function addressOf(req: IncomingMessage): string | undefined {
  if (!fromLoopback(req)) return block(req.socket?.remoteAddress ?? "");
  return block(String(req.headers["x-forwarded-for"] ?? "").split(",").at(-1)!.trim());
}

/** An IPv4 address, or the /64 of an IPv6 one: a household has all of those, so each alone would be no limit. */
function block(address: string): string | undefined {
  const a = address.replace(/^\[(.*)\](:\d+)?$/, "$1").replace(/%.*$/, "").toLowerCase();
  const v4 = /^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/.exec(a)?.[1];
  if (v4 && isIP(v4)) return v4;
  if (isIP(a) !== 6) return undefined;
  const [head = "", tail] = a.split("::");
  const front = head ? head.split(":") : [], back = tail ? tail.split(":") : [];
  const all = tail === undefined ? front : [...front, ...Array<string>(Math.max(0, 8 - front.length - back.length)).fill("0"), ...back];
  return `${all.slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(":")}::/64`;
}

export class BeforeSignIn {
  private readonly now: () => number;
  /** What is left for each address and kind, as of `at`; the one asked for last is last. */
  private readonly left = new Map<string, { left: number; at: number }>();
  private toldAt = -Infinity;
  private refused = 0;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** Counts a request; the seconds to wait when it is one too many, else 0. */
  ask(req: IncomingMessage, kind: Kind): number {
    return this.count(addressOf(req), kind);
  }
  /** The same for an address worked out before: a request that has ended by now has none any more, and would count for nobody. */
  count(address: string | undefined, kind: Kind): number {
    if (!address) return 0;
    const { burst, perSecond } = BEFORE_SIGN_IN[kind], key = `${kind} ${address}`, at = this.now();
    const was = this.left.get(key);
    const left = was ? Math.min(burst, was.left + (Math.max(0, at - was.at) / 1000) * perSecond) : burst;
    this.left.delete(key);
    this.left.set(key, { left: left < 1 ? left : left - 1, at });
    if (this.left.size > MAX_ADDRESSES) this.left.delete(this.left.keys().next().value!);
    if (left >= 1) return 0;
    this.tell(address, at);
    return Math.max(1, Math.ceil((1 - left) / perSecond));
  }

  /** For the log, at most once a minute: a flood must not fill the disk with lines about itself. */
  private tell(address: string, at: number): void {
    this.refused++;
    if (at - this.toldAt < 60_000) return;
    console.warn(`Qixi sign-in: too many requests from ${address} before signing in; ${this.refused} refused since the last such line`);
    this.toldAt = at;
    this.refused = 0;
  }
}

/**
 * The line on which Discord tells what happens (its gateway, v10), for the bridge (Q0340). From docs.discord.com/developers,
 * read 2026-12-29:
 *
 *  - "events/gateway": Hello says how often to give a sign of life, the first after a random part of that; one that isn't answered
 *    means the line is dead. After a break the session goes on (Resume, at the address Ready gave) and what was missed comes again;
 *    where that can't be, a new one begins (Identify). At most 1000 of those a day, or Discord changes the token: so what is
 *    left is asked before each (`/gateway/bot`), and the pauses grow.
 *  - "topics/opcodes-and-status-codes": 4004 and 4010 to 4014 are no's that trying again doesn't mend.
 *  - Intents: GUILDS, GUILD_MESSAGES and MESSAGE_CONTENT, which has to be turned on in the Developer Portal (else 4014).
 */
import WebSocket from "ws";
import { DiscordError, type DiscordRest } from "./rest.ts";

export const INTENTS = (1 << 0) | (1 << 9) | (1 << 15);
/** Pauses between tries, chosen: they double up to the last. */
const FIRST_MS = 1000, LAST_MS = 5 * 60_000;
/** No Hello, or no answer to Identify, in this time: the line is no good. */
const GREET_MS = 30_000;
/** So many new sessions stay unused of a day's. */
const SPARE = 20;

export type GatewayState = { is: "trying"; why?: string } | { is: "on" } | { is: "refused"; why: "token" | "intent" | "other" };
export interface GatewayHost {
  rest: DiscordRest;
  token: string;
  state(s: GatewayState): void;
  /** Things that happened, in order. */
  event(type: string, data: Record<string, unknown>): void;
  log(line: string): void;
  /** For tests: pauses are this many times shorter. */
  faster?: number;
}

export class Gateway {
  private readonly h: GatewayHost;
  private ws: WebSocket | undefined;
  private session: { id: string; url: string } | undefined;
  private seq: number | null = null;
  private beat: NodeJS.Timeout | undefined;
  private next: NodeJS.Timeout | undefined;
  private tries = 0;
  private closed = false;

  constructor(h: GatewayHost) {
    this.h = h;
  }
  start(): void {
    this.h.state({ is: "trying" });
    this.begin();
  }
  /** Whatever goes wrong with it: later again, and never the end of the server. */
  private begin(): void {
    void this.open().catch((e: Error) => {
      if (this.closed) return;
      this.h.log(e.message);
      this.forget();
      this.again();
    });
  }
  close(): void {
    this.closed = true;
    clearTimeout(this.next);
    this.drop(1000);
  }
  private drop(code: number): void {
    clearTimeout(this.beat);
    const ws = this.ws;
    this.ws = undefined;
    if (!ws) return;
    ws.removeAllListeners();
    ws.on("error", () => undefined);
    if (ws.readyState === WebSocket.OPEN) ws.close(code);
    // One that is dead never answers the goodbye.
    setTimeout(() => ws.terminate(), 2000).unref();
  }
  private again(ms = Math.min(LAST_MS, FIRST_MS * 2 ** this.tries++) * (0.5 + Math.random() / 2)): void {
    if (this.closed) return;
    clearTimeout(this.next);
    this.next = setTimeout(() => this.begin(), ms / (this.h.faster ?? 1));
    this.next.unref?.();
  }

  private async open(): Promise<void> {
    if (this.closed) return;
    let url = this.session?.url;
    if (!url) {
      try {
        const g = await this.h.rest.ask<{ url: string; session_start_limit?: { remaining: number; reset_after: number } }>({ method: "GET", route: "/gateway/bot" });
        const left = g.session_start_limit;
        if (left && left.remaining <= SPARE) {
          this.h.log(`Discord lets this app begin no more sessions for ${Math.ceil(left.reset_after / 60_000)} min`);
          this.h.state({ is: "trying", why: "It connected too often today and has to wait" });
          return this.again(left.reset_after + 1000);
        }
        url = g.url;
      } catch (e) {
        if (this.closed) return;
        if (e instanceof DiscordError && e.status === 401) return this.refused("token");
        this.h.log((e as Error).message);
        this.h.state({ is: "trying" });
        return this.again();
      }
    }
    if (this.closed) return;
    const at = new URL(url), resume = this.session;
    at.searchParams.set("v", "10");
    at.searchParams.set("encoding", "json");
    // A large server's channels come in one message.
    const ws = (this.ws = new WebSocket(at, { maxPayload: 128 * 1024 * 1024, handshakeTimeout: GREET_MS }));
    const late = setTimeout(() => this.lost(ws, 0), GREET_MS);
    late.unref?.();
    let alive = true, every = 0;
    const send = (op: number, d: unknown) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ op, d }));
    const beat = () => {
      if (ws !== this.ws) return;
      if (!alive) return this.lost(ws, 0);
      alive = false;
      send(1, this.seq);
      this.beat = setTimeout(beat, every);
    };
    ws.on("message", (raw) => {
      if (ws !== this.ws) return;
      let m: { op: number; d: unknown; s?: number | null; t?: string };
      try {
        m = JSON.parse(String(raw));
      } catch {
        return this.lost(ws, 0);
      }
      if (!m || typeof m !== "object") return this.lost(ws, 0);
      if (typeof m.s === "number") this.seq = m.s;
      switch (m.op) {
        case 10:
          every = Math.max(100, Number((m.d as { heartbeat_interval?: number })?.heartbeat_interval) || 41_250);
          clearTimeout(this.beat);
          this.beat = setTimeout(beat, every * Math.random());
          if (resume) send(6, { token: this.h.token, session_id: resume.id, seq: this.seq });
          else send(2, { token: this.h.token, intents: INTENTS, properties: { os: process.platform, browser: "qixi", device: "qixi" } });
          break;
        case 11:
          alive = true;
          break;
        case 1:
          send(1, this.seq);
          break;
        case 7:
          this.lost(ws, 0);
          break;
        case 9:
          if (m.d !== true) this.forget();
          clearTimeout(late);
          this.drop(4000);
          this.h.state({ is: "trying" });
          // One to five seconds: a moment, never at once.
          this.again(1000 + Math.random() * 4000);
          break;
        case 0: {
          const d = (m.d ?? {}) as Record<string, unknown>;
          if (m.t === "READY" || m.t === "RESUMED") {
            clearTimeout(late);
            this.tries = 0;
            if (m.t === "READY") this.session = { id: String(d["session_id"]), url: String(d["resume_gateway_url"] ?? url) };
            this.h.state({ is: "on" });
          }
          try {
            this.h.event(String(m.t), d);
          } catch (e) {
            this.h.log(`${m.t} couldn't be taken: ${(e as Error).message}`);
          }
        }
      }
    });
    ws.on("error", () => undefined); // "close" follows
    ws.on("close", (code) => {
      clearTimeout(late);
      this.lost(ws, code);
    });
  }

  private forget(): void {
    this.session = undefined;
    this.seq = null;
  }
  private lost(ws: WebSocket, code: number): void {
    if (ws !== this.ws || this.closed) return;
    this.drop(4000); // not 1000 or 1001, which end the session
    if (code === 4004) return this.refused("token");
    if (code === 4014) {
      // The switch in the portal may be turned meanwhile: looked at again, seldom.
      this.forget();
      this.h.state({ is: "refused", why: "intent" });
      return this.again(LAST_MS);
    }
    if (code >= 4010 && code <= 4013) return this.refused("other");
    if (code === 4007 || code === 4009 || code === 1000 || code === 1001) this.forget();
    // One that can't go on is begun anew after a few tries.
    else if (this.tries >= 3) this.forget();
    this.h.state({ is: "trying" });
    this.again();
  }
  private refused(why: "token" | "other"): void {
    this.forget();
    this.h.state({ is: "refused", why });
  }
}

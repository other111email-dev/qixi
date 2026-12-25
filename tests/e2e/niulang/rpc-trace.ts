/**
 * The page's RPCs, as the session's WebSocket carries them (batch 41 v1): every call sent and its reply, with times,
 * so a spec can count the calls and the send waves before an item is first drawn (Ben's (a) and (d), batch 41 v1).
 *
 * A **send wave** is a batch of calls the page sends before waiting on a reply: a call starts a new wave when a reply
 * has arrived since the call before it (it may have waited on that reply). On a remote server each wave costs a round
 * trip, so the count says what a remote person would wait for, on any machine (it counts work, not time).
 */
import type { Page } from "@playwright/test";

export interface Rpc { id: number; method: string; sent: number; reply?: number; err?: boolean; bytes?: number }

export function traceRpcs(page: Page) {
  const calls = new Map<number, Rpc>();
  const order: Rpc[] = [];
  const events: { t: number; kind: "send" | "reply" }[] = [];
  /** Session events received (kbChanged…), with when. */
  const told: { t: number; event: string }[] = [];
  page.on("websocket", (ws) => {
    ws.on("framesent", (f) => {
      try {
        const m = JSON.parse(String(f.payload)) as { id?: number; method?: string };
        if (typeof m.id !== "number" || typeof m.method !== "string") return;
        const r: Rpc = { id: m.id, method: m.method, sent: Date.now() };
        calls.set(m.id, r);
        order.push(r);
        events.push({ t: r.sent, kind: "send" });
      } catch { /* not JSON */ }
    });
    ws.on("framereceived", (f) => {
      try {
        const text = String(f.payload);
        const m = JSON.parse(text) as { id?: number; error?: unknown; event?: string };
        if (typeof m.event === "string") told.push({ t: Date.now(), event: m.event });
        if (typeof m.id !== "number") return; // an event
        const r = calls.get(m.id);
        if (!r || r.reply !== undefined) return;
        r.reply = Date.now();
        r.err = m.error !== undefined;
        r.bytes = text.length;
        events.push({ t: r.reply, kind: "reply" });
      } catch { /* not JSON */ }
    });
  });
  /**
   * Calls sent before `t` (ms epoch), with the waves they took. One sent in the same millisecond as the drawing is not
   * before it: the calls that wait for the drawing are let go by it, and on a quick machine go out within that
   * millisecond (batch 46: a run on GitHub counted three of them, and so a fifth wave).
   */
  const before = (t: number) => {
    const sent = order.filter((r) => r.sent < t);
    let waves = 0, replied = true;
    for (const e of events.filter((x) => x.t < t)) {
      if (e.kind === "reply") replied = true;
      else if (replied) { waves++; replied = false; }
    }
    const counts: Record<string, number> = {};
    for (const r of sent) counts[r.method] = (counts[r.method] ?? 0) + 1;
    return { rpcs: sent.length, waves, counts, errors: sent.filter((r) => r.err).map((r) => r.method) };
  };
  return { calls: order, before, after: (t: number) => order.filter((r) => r.sent >= t), events: (name: string, t = 0) => told.filter((e) => e.event === name && e.t > t).length };
}

/** Counts of each method in a list of calls, sorted by method. */
export function countOf(list: readonly Rpc[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of [...list].sort((a, b) => a.method.localeCompare(b.method))) out[r.method] = (out[r.method] ?? 0) + 1;
  return out;
}

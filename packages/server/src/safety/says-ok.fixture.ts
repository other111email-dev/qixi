/**
 * For tests whose people have long said OK (Q0420): each AI when it is asked, as the page does with its card. Through the same
 * methods as everybody, so nothing in the product knows of tests. The rules (Q0590) are agreed to before a page connects: access/agree.test.ts.
 */
import type { Gate } from "../access/gate.ts";
import { askedOf, type SessionClient } from "@zhinu/core";

export async function saysOk<C extends Pick<SessionClient, "call">>(c: C): Promise<C> {
  const call = c.call.bind(c) as (m: string, p: unknown) => Promise<unknown>;
  c.call = (async (m: string, p: unknown) => {
    for (let asked = 0; ; asked++) {
      try {
        return await call(m, p);
      } catch (e) {
        const a = askedOf(e);
        if (!a || asked === 5) throw e;
        await call("safety.ai.ok", { id: a.ai.id, name: a.ai.name });
      }
    }
  }) as never;
  return c;
}

/** The same for everybody on the list, at once: the rules, each other's agents and their own, and these services. For agents that call agents, and for a server with several knowledge bases before it starts. */
export function saidOk(gate: Pick<Gate, "safety" | "store">, ...ais: string[]): void {
  const all = gate.store.people();
  for (const p of all) {
    gate.safety.accept(p);
    for (const id of [...all.map((x) => `agent:${x.id}`), ...ais]) gate.safety.agree(p, { id, name: id });
  }
}

/** The session's parts.* methods (D0101), registered in session.ts. */
import type { Actor, Methods, PartResult, PartTarget } from "@zhinu/core";
import type { LocalParts, PartSearchHost } from "./host.ts";

type PartMethod = Extract<keyof Methods, `parts.${string}`>;
type Handlers = { [M in PartMethod]: (params: Methods[M]["params"], client: { actor: Actor }) => Promise<Methods[M]["result"]> | Methods[M]["result"] };

/** Keys are the person's own: an agent can search with them but never add, test with new ones, or remove them (keys never go through chat). */
const personOnly = (a: Actor, what: string) => {
  if (a.kind !== "human") throw new Error(`Only a person can ${what}: distributor keys never go through an agent or chat`);
};

/** `target` finds the part a search is for in the open design (D0209). */
export function partHandlers(host: () => PartSearchHost, local: LocalParts, target: (refOrUuid: string) => PartTarget | undefined = () => undefined): Handlers {
  return {
    "parts.search": ({ query, qty, limit, offline, part }) => {
      const t = part ? target(String(part)) : undefined;
      if (part && !t) throw new Error(`No part ${part} in the open design`);
      return host().search(query, { ...(qty !== undefined ? { qty } : {}), ...(limit !== undefined ? { limit } : {}), ...(offline ? { offline } : {}), ...(t ? { part: t } : {}) }, local);
    },
    "parts.get": ({ key }): PartResult | null => host().get(String(key)),
    "parts.remember": ({ key, used }) => {
      host().remember(String(key), !!used);
      return null;
    },
    "parts.providers": () => host().providers(),
    "parts.setKey": ({ provider, credentials }, c) => {
      personOnly(c.actor, "add a distributor key");
      return host().setKey(provider, credentials);
    },
    "parts.testKey": ({ provider, credentials }, c) => {
      if (credentials) personOnly(c.actor, "try a new distributor key");
      return host().testKey(provider, credentials);
    },
    "parts.removeKey": ({ provider }, c) => {
      personOnly(c.actor, "remove a distributor key");
      return host().removeKey(provider);
    },
    // The JLC parts list (D0179): the person's own file; agents can read its status, only people replace it.
    "parts.jlcList.status": () => host().jlc.status(),
    "parts.jlcList.import": ({ name, text }, c) => {
      if (c.actor.kind !== "human") throw new Error("Only a person can import a JLC parts list");
      if (typeof text !== "string" || !text.trim()) throw new Error("The file is empty");
      const r = host().jlc.import(text, String(name || "jlc-parts.csv").replace(/^.*[\\/]/, "").slice(0, 200), new Date().toISOString());
      return { ...r, status: host().jlc.status() };
    },
    "parts.jlcList.clear": (_p, c) => {
      if (c.actor.kind !== "human") throw new Error("Only a person can remove the JLC parts list");
      host().jlc.clear();
      return host().jlc.status();
    },
  };
}
